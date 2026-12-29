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
"""Variables that replace a client's trusted CAs must point at a combined bundle."""
import ssl
from pathlib import Path

import certifi
import pytest
from cryptography import x509
from mitmproxy.certs import CertStore

from contextspy import cli
from contextspy.proxy import ca_bundle


def _make_ca(directory: Path, name: str) -> Path:
    CertStore.create_store(directory, name, key_size=2048)
    return directory / f"{name}-ca-cert.pem"


def _der_set(path: Path) -> set[bytes]:
    return {ssl.PEM_cert_to_DER_cert(pem) for pem in ca_bundle._certs_in(path)}


@pytest.fixture(scope="module")
def cas(tmp_path_factory):
    directory = tmp_path_factory.mktemp("cas")
    return _make_ca(directory, "mitmproxy"), _make_ca(directory, "corporate")


@pytest.fixture(autouse=True)
def bundle_path(tmp_path, monkeypatch):
    dest = tmp_path / "home" / "ca-bundle.pem"
    monkeypatch.setattr(ca_bundle, "ca_bundle_path", lambda: dest)
    return dest


def test_bundle_holds_mitm_and_public_cas(cas):
    mitm, _ = cas
    bundle = ca_bundle.write_ca_bundle(mitm, environ={})
    certs = _der_set(bundle)
    assert _der_set(mitm) <= certs
    assert _der_set(Path(certifi.where())) <= certs
    # Loadable by OpenSSL, and every entry parses.
    ssl.create_default_context(cafile=str(bundle))
    assert x509.load_pem_x509_certificates(bundle.read_bytes())


@pytest.mark.parametrize("var", ["SSL_CERT_FILE", "REQUESTS_CA_BUNDLE"])
def test_bundle_keeps_the_users_own_cas(cas, var):
    mitm, corporate = cas
    bundle = ca_bundle.write_ca_bundle(mitm, environ={var: str(corporate)})
    assert _der_set(corporate) <= _der_set(bundle)


def test_missing_user_bundle_is_skipped(cas, tmp_path):
    mitm, _ = cas
    bundle = ca_bundle.write_ca_bundle(mitm, environ={"SSL_CERT_FILE": str(tmp_path / "gone")})
    assert _der_set(mitm) <= _der_set(bundle)


def test_bundle_does_not_feed_on_itself(cas, bundle_path):
    mitm, corporate = cas
    ca_bundle.write_ca_bundle(mitm, environ={"SSL_CERT_FILE": str(corporate)})
    ca_bundle.write_ca_bundle(mitm, environ={"SSL_CERT_FILE": str(bundle_path)})
    assert not _der_set(corporate) <= _der_set(bundle_path)


def test_unreadable_mitm_cert_raises(tmp_path):
    with pytest.raises(OSError):
        ca_bundle.write_ca_bundle(tmp_path / "missing.pem", environ={})


def test_ensure_keeps_a_current_bundle_and_replaces_a_stale_one(cas, bundle_path):
    mitm, corporate = cas
    ca_bundle.write_ca_bundle(mitm, environ={"SSL_CERT_FILE": str(corporate)})
    before = bundle_path.read_bytes()
    ca_bundle.ensure_ca_bundle(mitm)
    assert bundle_path.read_bytes() == before

    bundle_path.write_bytes(Path(certifi.where()).read_bytes())
    ca_bundle.ensure_ca_bundle(mitm)
    assert _der_set(mitm) <= _der_set(bundle_path)


@pytest.mark.parametrize("tool", ["python", "python3", "uv", "uvx", "opencode"])
def test_run_points_replacing_variables_at_the_bundle(cas, bundle_path, tool):
    mitm, _ = cas
    env: dict[str, str] = {}
    for inject in cli._TOOL_INJECTORS[tool]:
        inject(env, mitm)
    assert env["SSL_CERT_FILE"] == bundle_path.as_posix()
    if tool == "opencode":
        assert env["NODE_EXTRA_CA_CERTS"] == mitm.as_posix()
    else:
        assert env["REQUESTS_CA_BUNDLE"] == bundle_path.as_posix()


def test_forward_proxy_is_refused_while_reverse_listeners_run(monkeypatch):
    from fastapi import HTTPException

    from contextspy.api.routers import proxy as router

    monkeypatch.setattr(router.runner, "is_running", lambda: False)
    monkeypatch.setattr(router.runner, "local_proxies_running", lambda: ["mitmproxy-reverse-x"])
    monkeypatch.setattr(router.runner, "start_proxy", lambda *a: pytest.fail("started"))
    with pytest.raises(HTTPException) as refused:
        router.proxy_start()
    assert refused.value.status_code == 409
