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
"""A small in-process cache for the per-session analysis services (Hot spots, tool tree, conversation membership).

All three cache a result that is expensive to build and independent of sort and paging, and all three follow the same
rules, so they share this class instead of three copies of the same locking and eviction code:

* entries expire after ``ttl_seconds`` (measured from the end of the build, so a build slower than the TTL is
  still reused);
* at most ``limit`` entries; the one closest to expiry is evicted first;
* keys start with ``(bind, session_id, request_count, ...)``. Storing an entry drops the session's entries that were
  built for another request count: the session has new requests, so they can never be hit again;
* in-place changes that keep the request count (archiving, deleting, re-analysis) are not visible to the key. The
  write paths that run inside the server call ``invalidate_session_caches``; anything else lags by the TTL.
"""
from __future__ import annotations

import time
from threading import Lock
from typing import Any, Generic, Hashable, TypeVar

T = TypeVar("T")

_registry: list["TtlCache[Any]"] = []


class TtlCache(Generic[T]):
    def __init__(self, ttl_seconds: float, limit: int) -> None:
        self.ttl_seconds = ttl_seconds
        self.limit = limit
        self._entries: dict[tuple, tuple[float, T]] = {}
        self._lock = Lock()
        _registry.append(self)

    def __len__(self) -> int:
        with self._lock:
            return len(self._entries)

    def get(self, key: tuple) -> T | None:
        with self._lock:
            cached = self._entries.get(key)
            if cached is not None and cached[0] > time.monotonic():
                return cached[1]
        return None

    def put(self, key: tuple, value: T) -> None:
        expires = time.monotonic() + self.ttl_seconds  # taken after the build, see the module docstring
        with self._lock:
            for old in [k for k in self._entries if k[:2] == key[:2] and k[2] != key[2]]:
                del self._entries[old]
            self._entries.pop(key, None)
            while len(self._entries) >= self.limit:
                del self._entries[min(self._entries, key=lambda k: self._entries[k][0])]
            self._entries[key] = (expires, value)

    def clear(self, session_id: Hashable | None = None) -> None:
        """Drop every entry, or only those of one session."""
        with self._lock:
            if session_id is None:
                self._entries.clear()
            else:
                for key in [k for k in self._entries if k[1] == session_id]:
                    del self._entries[key]


def invalidate_session_caches(session_id: str | None = None) -> None:
    """Forget the cached analysis of a session (all sessions when ``None``).

    Call it after the transaction that changed the session's blocks or requests in place has committed: a reader
    that rebuilds in between would otherwise cache the old state again.
    """
    for cache in _registry:
        cache.clear(session_id)
