# Copyright 2026 Rimantas Zukaitis
#
# Licensed under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License.
# You may obtain a copy of the License at
#
#     http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.
"""Guards for the local API against DNS rebinding and cross-site requests.

The API has no authentication because it is meant for the local user only. A web page
the user happens to visit must not be able to drive it, so every HTTP and WebSocket
request is checked:

* ``Host`` must name a loopback host (or the configured bind address), which defeats
  DNS rebinding.
* A browser-supplied ``Origin`` must be the same origin as ``Host``, which defeats
  cross-site (CSRF) calls and cross-site WebSocket hijacking. Requests without an
  ``Origin`` (curl, the CLI, tests) are allowed.
"""
from __future__ import annotations

from urllib.parse import urlsplit

from starlette.types import ASGIApp, Receive, Scope, Send

_LOOPBACK = {"localhost", "127.0.0.1", "::1"}
_WILDCARD_BINDS = {"0.0.0.0", "::", ""}


def _hostname(host_header: str) -> str:
    """Hostname part of a Host/netloc value, without port or IPv6 brackets."""
    try:
        return (urlsplit(f"//{host_header}").hostname or "").lower()
    except ValueError:
        return ""


class LocalOnlyMiddleware:
    def __init__(self, app: ASGIApp, bind_addr: str = "127.0.0.1") -> None:
        self.app = app
        self.allowed = set(_LOOPBACK)
        self.any_host = bind_addr in _WILDCARD_BINDS
        if not self.any_host:
            self.allowed.add(bind_addr.lower())

    def _permitted(self, headers: dict[bytes, bytes]) -> bool:
        host = headers.get(b"host", b"").decode("latin-1")
        if not self.any_host and _hostname(host) not in self.allowed:
            return False
        origin = headers.get(b"origin")
        if origin is not None:
            origin_netloc = urlsplit(origin.decode("latin-1")).netloc.lower()
            if origin_netloc != host.lower():
                return False
        return True

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] in ("http", "websocket") and not self._permitted(dict(scope["headers"])):
            if scope["type"] == "websocket":
                await receive()  # consume websocket.connect, then refuse the handshake
                await send({"type": "websocket.close", "code": 1008})
            else:
                body = b'{"detail":"Forbidden host or origin"}'
                await send({"type": "http.response.start", "status": 403,
                            "headers": [(b"content-type", b"application/json"),
                                        (b"content-length", str(len(body)).encode())]})
                await send({"type": "http.response.body", "body": body})
            return
        await self.app(scope, receive, send)
