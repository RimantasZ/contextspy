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
"""CA bundle for clients whose cert variable *replaces* the trusted CAs.

``SSL_CERT_FILE`` and ``REQUESTS_CA_BUNDLE`` replace a client's trust list. The
forward proxy only decrypts LLM API hosts, so such a client needs the mitmproxy
CA (for those hosts) and the usual public/system CAs (for every other host).
``NODE_EXTRA_CA_CERTS`` adds to the list and does not need this.
"""
from __future__ import annotations

import os
import re
import ssl
import tempfile
from collections.abc import Mapping
from pathlib import Path

import certifi

from contextspy.config import Settings

_PEM_CERT = re.compile(
    r"-----BEGIN CERTIFICATE-----.+?-----END CERTIFICATE-----", re.DOTALL,
)

# Variables with which a user may already point at their own (e.g. corporate) bundle.
_USER_BUNDLE_VARS = ("SSL_CERT_FILE", "REQUESTS_CA_BUNDLE")

# Distribution CA files; a Python build's compiled-in default may point elsewhere.
_SYSTEM_BUNDLES = (
    "/etc/ssl/certs/ca-certificates.crt",  # Debian, Ubuntu, Alpine
    "/etc/pki/tls/certs/ca-bundle.crt",    # Fedora, RHEL
    "/etc/ssl/ca-bundle.pem",              # openSUSE
    "/etc/ssl/cert.pem",                   # macOS, BSD
)


def ca_bundle_path() -> Path:
    return Settings().config_dir / "ca-bundle.pem"


def _certs_in(path: str | Path) -> list[str]:
    try:
        text = Path(path).read_text(encoding="ascii", errors="ignore")
    except OSError:
        return []
    return _PEM_CERT.findall(text)


def write_ca_bundle(mitm_cert: Path, environ: Mapping[str, str] | None = None) -> Path:
    """(Re)write the bundle and return its path.

    Raises ``OSError`` if the mitmproxy CA cannot be read or the bundle not written.
    """
    environ = os.environ if environ is None else environ
    dest = ca_bundle_path()

    mitm = _PEM_CERT.findall(mitm_cert.read_text(encoding="ascii", errors="ignore"))
    if not mitm:
        raise OSError(f"No certificate found in {mitm_cert}")

    sources = [certifi.where(), ssl.get_default_verify_paths().openssl_cafile, *_SYSTEM_BUNDLES]
    # A variable already pointing at our own bundle must not feed it back into itself.
    sources += [
        value for var in _USER_BUNDLE_VARS
        if (value := environ.get(var)) and Path(value).expanduser() != dest
    ]

    certs = [cert for source in sources if source for cert in _certs_in(source)]
    # Certificates Python itself loads by default; on Windows this is the system store.
    certs += [
        ssl.DER_cert_to_PEM_cert(der)
        for der in ssl.create_default_context().get_ca_certs(binary_form=True)
    ]
    certs += mitm

    unique = {"".join(cert.split()): cert.strip() for cert in certs}

    dest.parent.mkdir(parents=True, exist_ok=True)
    # Replace atomically: running clients may be reading the previous bundle.
    handle, tmp_name = tempfile.mkstemp(dir=dest.parent, prefix=".ca-bundle-")
    tmp = Path(tmp_name)
    try:
        with os.fdopen(handle, "w", encoding="ascii", newline="\n") as f:
            f.write("\n".join(unique.values()) + "\n")
        tmp.chmod(0o644)
        os.replace(tmp, dest)
    finally:
        tmp.unlink(missing_ok=True)
    return dest


def ensure_ca_bundle(mitm_cert: Path) -> Path:
    """Write the bundle only if it is missing or lacks the current mitmproxy CA.

    Used at server start, so that a bundle built by ``run`` or ``setup-*`` from a
    shell with its own CA variables is not rebuilt without them.
    """
    dest = ca_bundle_path()
    current = {"".join(cert.split()) for cert in _certs_in(dest)}
    wanted = {"".join(cert.split()) for cert in _certs_in(mitm_cert)}
    if wanted and wanted <= current:
        return dest
    return write_ca_bundle(mitm_cert)
