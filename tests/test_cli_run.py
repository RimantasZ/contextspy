import os
import subprocess
from types import SimpleNamespace

import httpx
import pytest
from typer.testing import CliRunner

from contextspy import cli
from contextspy.config import Settings

STATUS_URL = "http://127.0.0.1:5173/api/proxy/status"
RUNNING_PAYLOAD = {
    "running": True,
    "port": 8888,
    "cert_installed": True,
    "paused": False,
}


def _make_response(status_code: int = 200, **kwargs) -> httpx.Response:
    return httpx.Response(
        status_code,
        request=httpx.Request("GET", STATUS_URL),
        **kwargs,
    )


def _patch_env(monkeypatch, tmp_path, fake_get, *, returncode: int = 0):
    settings = Settings(config_dir=tmp_path)
    settings.web.port = 5173
    settings.proxy.port = 8888
    monkeypatch.setattr(Settings, "load", classmethod(lambda cls: settings))

    get_calls = []

    def recording_get(url, **kwargs):
        get_calls.append((url, kwargs))
        return fake_get(url, **kwargs)

    run_calls = []

    def fake_run(cmd, **kwargs):
        run_calls.append((cmd, kwargs))
        return subprocess.CompletedProcess(args=cmd, returncode=returncode)

    exec_calls = []

    def fake_execvpe(file, args, env):
        exec_calls.append((file, args, env))

    monkeypatch.setattr(cli.httpx, "get", recording_get)
    monkeypatch.setattr(cli.subprocess, "run", fake_run)
    monkeypatch.setattr(os, "execvpe", fake_execvpe)
    monkeypatch.setattr(cli, "_cert_path", lambda: tmp_path / "mitmproxy-ca-cert.pem")
    return get_calls, run_calls, exec_calls


def test_run_passes_health_check_when_proxy_running(tmp_path, monkeypatch):
    get_calls, run_calls, exec_calls = _patch_env(
        monkeypatch,
        tmp_path,
        lambda _url, **_kw: _make_response(200, json=RUNNING_PAYLOAD),
    )

    result = CliRunner().invoke(cli.app, ["run", "echo", "hello"])

    assert result.exit_code == 0, result.output
    assert get_calls == [(STATUS_URL, {"timeout": 1.0})]
    assert len(run_calls) + len(exec_calls) == 1


@pytest.mark.parametrize(
    "payload",
    [
        {"running": False, "port": 8888, "cert_installed": True, "paused": False},
        {"port": 8888, "cert_installed": True, "paused": False},
        {"running": 1, "port": 8888, "cert_installed": True, "paused": False},
    ],
)
def test_run_exits_when_proxy_not_running(tmp_path, monkeypatch, payload):
    get_calls, run_calls, exec_calls = _patch_env(
        monkeypatch,
        tmp_path,
        lambda _url, **_kw: _make_response(200, json=payload),
    )

    result = CliRunner().invoke(cli.app, ["run", "echo", "hello"])
    output = " ".join(result.output.split())

    assert result.exit_code == 1
    assert get_calls == [(STATUS_URL, {"timeout": 1.0})]
    assert "proxy is not running" in output.lower()
    assert run_calls == []
    assert exec_calls == []


@pytest.mark.parametrize("status_code", [404, 500])
def test_run_exits_on_non_200_status(tmp_path, monkeypatch, status_code):
    get_calls, run_calls, exec_calls = _patch_env(
        monkeypatch,
        tmp_path,
        lambda _url, **_kw: _make_response(status_code, text="error"),
    )

    result = CliRunner().invoke(cli.app, ["run", "echo", "hello"])
    output = " ".join(result.output.split())

    assert result.exit_code == 1
    assert get_calls == [(STATUS_URL, {"timeout": 1.0})]
    assert str(status_code) in output
    assert "/api/proxy/status" in output
    assert run_calls == []
    assert exec_calls == []


@pytest.mark.parametrize(
    "resp_kwargs",
    [
        {"content": b"not valid json"},
        {"json": ["not", "a", "dict"]},
        {"json": "unexpected"},
        {"json": None},
    ],
)
def test_run_exits_on_invalid_json_or_non_dict(tmp_path, monkeypatch, resp_kwargs):
    get_calls, run_calls, exec_calls = _patch_env(
        monkeypatch,
        tmp_path,
        lambda _url, **_kw: _make_response(200, **resp_kwargs),
    )

    result = CliRunner().invoke(cli.app, ["run", "echo", "hello"])
    output = " ".join(result.output.split())

    assert result.exit_code == 1
    assert get_calls == [(STATUS_URL, {"timeout": 1.0})]
    assert "/api/proxy/status" in output
    assert "invalid response" in output.lower()
    assert run_calls == []
    assert exec_calls == []


@pytest.mark.parametrize(
    "exc",
    [
        httpx.ConnectError("connection refused", request=httpx.Request("GET", STATUS_URL)),
        httpx.TimeoutException("timed out", request=httpx.Request("GET", STATUS_URL)),
    ],
)
def test_run_exits_on_request_error(tmp_path, monkeypatch, exc):
    def raise_exc(_url, **_kw):
        raise exc

    get_calls, run_calls, exec_calls = _patch_env(monkeypatch, tmp_path, raise_exc)

    result = CliRunner().invoke(cli.app, ["run", "echo", "hello"])
    output = " ".join(result.output.split())

    assert result.exit_code == 1
    assert get_calls == [(STATUS_URL, {"timeout": 1.0})]
    assert "ContextSpy is not running" in output
    assert "contextspy start" in output
    assert run_calls == []
    assert exec_calls == []


def test_run_posix_flushes_and_execs(tmp_path, monkeypatch):
    monkeypatch.setattr(os, "name", "posix")
    monkeypatch.setenv("CONTEXTSPY_TEST_KEEP", "preserved")

    events = []
    fake_sys = SimpleNamespace(
        stdout=SimpleNamespace(flush=lambda: events.append("stdout.flush")),
        stderr=SimpleNamespace(flush=lambda: events.append("stderr.flush")),
    )
    monkeypatch.setattr(cli, "sys", fake_sys)

    _get_calls, run_calls, exec_calls = _patch_env(
        monkeypatch,
        tmp_path,
        lambda _url, **_kw: _make_response(200, json=RUNNING_PAYLOAD),
    )

    def recording_execvpe(file, args, env):
        events.append("execvpe")
        exec_calls.append((file, args, env))

    monkeypatch.setattr(os, "execvpe", recording_execvpe)

    result = CliRunner().invoke(cli.app, ["run", "echo", "hello"])

    assert result.exit_code == 0, result.output
    assert events == ["stdout.flush", "stderr.flush", "execvpe"]
    assert run_calls == []
    assert len(exec_calls) == 1
    file, args, env = exec_calls[0]
    assert file == "echo"
    assert args == ["echo", "hello"]
    assert env["HTTPS_PROXY"] == "http://127.0.0.1:8888"
    assert env["CONTEXTSPY_TEST_KEEP"] == "preserved"


def test_run_windows_uses_subprocess_run_and_forwards_exit_code(tmp_path, monkeypatch):
    monkeypatch.setattr(os, "name", "nt")
    monkeypatch.setenv("CONTEXTSPY_TEST_KEEP", "preserved")

    _get_calls, run_calls, exec_calls = _patch_env(
        monkeypatch,
        tmp_path,
        lambda _url, **_kw: _make_response(200, json=RUNNING_PAYLOAD),
        returncode=42,
    )

    result = CliRunner().invoke(cli.app, ["run", "echo", "hello"])

    assert result.exit_code == 42
    assert exec_calls == []
    assert len(run_calls) == 1
    cmd, kwargs = run_calls[0]
    assert cmd == ["echo", "hello"]
    assert kwargs["shell"] is True
    assert kwargs["env"]["HTTPS_PROXY"] == "http://127.0.0.1:8888"
    assert kwargs["env"]["CONTEXTSPY_TEST_KEEP"] == "preserved"


def test_run_posix_file_not_found_exits_127(tmp_path, monkeypatch):
    monkeypatch.setattr(os, "name", "posix")
    _get_calls, run_calls, _exec_calls = _patch_env(
        monkeypatch,
        tmp_path,
        lambda _url, **_kw: _make_response(200, json=RUNNING_PAYLOAD),
    )

    def raise_not_found(_file, _args, _env):
        raise FileNotFoundError("no such file or directory")

    monkeypatch.setattr(os, "execvpe", raise_not_found)

    result = CliRunner().invoke(cli.app, ["run", "missing-cmd"])
    output = " ".join(result.output.split())

    assert result.exit_code == 127
    assert "Command not found" in output
    assert "missing-cmd" in output
    assert run_calls == []


def test_run_posix_os_error_exits_1(tmp_path, monkeypatch):
    monkeypatch.setattr(os, "name", "posix")
    _get_calls, run_calls, _exec_calls = _patch_env(
        monkeypatch,
        tmp_path,
        lambda _url, **_kw: _make_response(200, json=RUNNING_PAYLOAD),
    )

    def raise_os_error(_file, _args, _env):
        raise OSError("permission denied")

    monkeypatch.setattr(os, "execvpe", raise_os_error)

    result = CliRunner().invoke(cli.app, ["run", "bad-cmd"])
    output = " ".join(result.output.split())

    assert result.exit_code == 1
    assert "Failed to launch" in output
    assert "bad-cmd" in output
    assert "permission denied" in output
    assert run_calls == []
