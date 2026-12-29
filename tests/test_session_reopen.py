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
"""Reopening and switching sessions (issues #106 and #54)."""
from datetime import datetime, timedelta, timezone

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from typer.testing import CliRunner

from contextspy import cli
from contextspy.api.routers import sessions as sessions_router
from contextspy.db import crud, database, session_archive
from contextspy.db.database import get_db, init_db
from contextspy.db.models import Request, Session

T0 = datetime(2026, 11, 1, 8, 0, 0)


@pytest.fixture
def db_path(tmp_path):
    path = tmp_path / "reopen.db"
    init_db(path)
    yield path
    database.dispose_engine()


class _FakeWs:
    loop = object()

    def broadcast(self, message):
        return message


@pytest.fixture
def api(db_path, monkeypatch):
    sent = []
    monkeypatch.setattr(sessions_router, "_get_ws", lambda: _FakeWs())
    monkeypatch.setattr(sessions_router.asyncio, "run_coroutine_threadsafe", lambda message, loop: sent.append(message))
    app = FastAPI()
    app.include_router(sessions_router.router, prefix="/api")
    client = TestClient(app)
    client.sent = sent
    return client


def _session(name, start_hour, end_hour=None, *, archived=False):
    with get_db() as db:
        session = crud.create_session(db, name)
        session.started_at = T0 + timedelta(hours=start_hour)
        if end_hour is not None:
            session.ended_at = T0 + timedelta(hours=end_hour)
            session.is_active = 0
        if archived:
            session.archived_at = T0 + timedelta(hours=end_hour)
        return session.id


def _request(request_id, session_id, hour):
    with get_db() as db:
        crud.create_request(db, {
            "id": request_id, "session_id": session_id, "timestamp": T0 + timedelta(hours=hour),
            "provider": "anthropic", "endpoint": "/v1/messages",
            "tokens_total_input": 10, "tokens_total_output": 2,
        })


def _active():
    with get_db() as db:
        return [s.id for s in crud.list_sessions(db) if s.is_active]


def _get(session_id):
    with get_db() as db:
        return crud.get_session(db, session_id).to_dict()


def _switch(api, target, source):
    return api.post(f"/api/sessions/{target}/switch", json={"from_session_id": source})


def test_reopen_continues_any_ended_session_and_its_numbering(api):
    sid = _session("older", 0, 1)
    _session("newer", 2, 3)
    _request("before", sid, 0.5)
    _request("between", None, 4)
    assert "reopenable_session_id" not in api.get("/api/sessions").json()
    assert "reopenable_session_id" not in api.get(f"/api/sessions/{sid}").json()

    body = api.post(f"/api/sessions/{sid}/reopen").json()
    assert body["warning"] is None
    assert body["session"]["status"] == "active" and body["session"]["ended_at"] is None
    assert body["session"]["started_at"].startswith("2026-11-01T08:00")
    assert [m["event"] for m in api.sent] == ["session_reopened"]
    _request("after", sid, 5)
    with get_db() as db:
        assert db.get(Request, "after").session_seq == db.get(Request, "before").session_seq + 1
        assert db.get(Request, "between").session_id is None


def test_switch_ends_the_active_session_and_can_switch_back(api):
    first = _session("first", 0, 1)
    second = _session("second", 2)
    _request("in-second", second, 3)

    body = _switch(api, first, second).json()
    assert "'second'" in body["warning"]
    assert _active() == [first]
    assert [m["event"] for m in api.sent] == ["session_ended", "session_reopened"]
    assert [m["data"]["id"] for m in api.sent] == [second, first]
    assert _get(second)["ended_at"] is not None
    with get_db() as db:
        assert db.get(Request, "in-second").session_id == second

    assert _switch(api, second, first).status_code == 200
    assert _active() == [second]


def test_refused_reopen_and_switch_change_nothing(api):
    ended = _session("ended", 0, 1)
    archived = _session("archived", 2, 3, archived=True)
    live = _session("live", 4)

    def refused(response, text):
        assert response.status_code == 409 and text in response.json()["detail"], response.json()

    assert api.post("/api/sessions/nope/reopen").status_code == 404
    assert _switch(api, "nope", live).status_code == 404
    refused(api.post(f"/api/sessions/{ended}/reopen"), "'live' is active")
    refused(api.post(f"/api/sessions/{live}/reopen"), "already active")
    refused(_switch(api, live, live), "already active")
    refused(_switch(api, ended, archived), "active session has changed")
    refused(_switch(api, archived, live), "archived")
    assert api.post(f"/api/sessions/{ended}/switch").status_code == 422
    with session_archive._in_progress_lock:
        session_archive._in_progress.add(ended)
    try:
        refused(_switch(api, ended, live), "being archived")
        refused(api.post(f"/api/sessions/{ended}/reopen"), "being archived")
    finally:
        session_archive._in_progress.discard(ended)
    assert _active() == [live] and not api.sent

    api.post(f"/api/sessions/{live}/end")
    api.sent.clear()
    refused(_switch(api, ended, live), "No session is active")
    refused(api.post(f"/api/sessions/{archived}/reopen"), "archived")
    assert _active() == [] and not api.sent


def test_ending_an_ended_session_keeps_its_end_time(api):
    sid = _session("work", 0, 1)
    before = _get(sid)["ended_at"]
    assert api.post(f"/api/sessions/{sid}/end").status_code == 200
    assert _get(sid)["ended_at"] == before


@pytest.mark.parametrize("operation", ["reopen", "switch"])
def test_archive_stops_if_the_session_was_resumed_after_its_first_check(db_path, monkeypatch, operation):
    sid = _session("work", 0, 1)
    live = _session("live", 2) if operation == "switch" else None
    _request("r", sid, 0.5)
    with get_db() as db:
        db.get(Request, "r").raw_request_body = "payload"

    real_lock = session_archive._in_progress_lock

    class ReopenFirst:
        """Resumes the session just before archive registers it."""
        done = False

        def __enter__(self):
            if not self.done:
                self.done = True
                with get_db() as other:
                    if live:
                        crud.switch_session(other, sid, live)
                    else:
                        crud.reopen_session(other, sid)
            return real_lock.__enter__()

        def __exit__(self, *args):
            return real_lock.__exit__(*args)

    monkeypatch.setattr(session_archive, "_in_progress_lock", ReopenFirst())
    with pytest.raises(session_archive.SessionStillActive):
        with get_db() as db:
            session_archive.archive_session_data(db, sid)
    with get_db() as db:
        assert db.get(Request, "r").raw_request_body == "payload"
        assert db.get(Session, sid).archived_at is None
    assert sid not in session_archive._in_progress


def _timeline():
    with get_db() as db:
        entries = crud.get_sessions_summary(db)
    return [(e["type"], e["name"], e["request_count"]) for e in entries]


def test_timeline_keeps_unassigned_requests_around_a_reopened_session(db_path):
    first = _session("first", 1, 2)
    _request("lead", None, 0)
    _request("closed-1", None, 3)
    _session("second", 4, 5)
    _request("closed-2", None, 6)
    assert _timeline() == [("gap", None, 1), ("session", "second", 0), ("gap", None, 1),
                           ("session", "first", 0), ("gap", None, 1)]
    before = _timeline()
    with get_db() as db:
        # As if "first" had been closed last, so that it now spans "second" once reopened.
        db.get(Session, first).ended_at = T0 + timedelta(hours=7)
    with get_db() as db:
        crud.reopen_session(db, first)
    assert _timeline() == before  # overlapping "second": every unassigned request still listed once


class _Reply:
    def __init__(self, payload, status_code=200):
        self.payload, self.status_code = payload, status_code

    def json(self):
        return self.payload

    def raise_for_status(self):
        pass


def _listed(sid, name, ended_at=None, status=None):
    return {"id": sid, "name": name, "ended_at": ended_at, "is_active": ended_at is None,
            "status": status or ("ended" if ended_at else "active")}


@pytest.fixture
def fake_cli(monkeypatch):
    """Runs a ``session`` command against a made-up session list; records the POSTs."""

    class Fake:
        sessions: list = []
        posts: list = []
        reply = None

        def run(self, *args):
            return CliRunner().invoke(cli.app, ["session", *args])

    fake = Fake()
    fake.posts = []

    def post(url, **kw):
        fake.posts.append((url.split("/sessions/")[1], kw.get("json")))
        return fake.reply or _Reply({"session": {"id": url.split("/")[-2], "name": "[work]"}, "warning": None})

    monkeypatch.setattr(cli, "_web_port", lambda: 5173)
    monkeypatch.setattr(cli.httpx, "get", lambda url, **kw: _Reply({"sessions": fake.sessions}))
    monkeypatch.setattr(cli.httpx, "post", post)
    return fake


def test_cli_reopen_defaults_to_the_most_recently_ended_session(fake_cli):
    fake_cli.sessions = [_listed("aaaa1111", "late-start", "2026-11-01T10:00:00"),
                         _listed("bbbb2222", "[work]", "2026-11-01T12:00:00")]
    done = fake_cli.run("reopen")
    assert done.exit_code == 0, done.output
    assert "Session reopened: [work]" in done.output
    assert fake_cli.run("reopen", "aaaa").exit_code == 0
    assert [url for url, _ in fake_cli.posts] == ["bbbb2222/reopen", "aaaa1111/reopen"]


def test_cli_reopen_refusals(fake_cli):
    assert "Nothing to reopen" in fake_cli.run("reopen").output
    fake_cli.sessions = [_listed("aaaa1111", "old", "2026-11-01T10:00:00"),
                         _listed("aaaa2222", "kept", "2026-11-01T12:00:00", "archived")]
    for args, text in [(["reopen"], "is archived"), (["reopen", "aaaa"], "More than one"),
                       (["reopen", "zz"], "No session matches")]:
        out = fake_cli.run(*args)
        assert out.exit_code == 1 and text in out.output, out.output
    fake_cli.sessions.append(_listed("cccc3333", "live"))
    out = fake_cli.run("reopen", "aaaa1111")
    assert out.exit_code == 1 and "session switch aaaa1111" in out.output
    assert not fake_cli.posts


def test_cli_switch(fake_cli):
    fake_cli.sessions = [_listed("aaaa1111", "old", "2026-11-01T10:00:00")]
    out = fake_cli.run("switch", "aaaa")
    assert out.exit_code == 1 and "session reopen aaaa1111" in out.output and not fake_cli.posts

    fake_cli.sessions.append(_listed("cccc3333", "live"))
    done = fake_cli.run("switch", "aaaa")
    assert done.exit_code == 0 and "Switched to session" in done.output, done.output
    assert fake_cli.posts == [("aaaa1111/switch", {"from_session_id": "cccc3333"})]

    fake_cli.reply = _Reply({"detail": "The active session has changed"}, 409)
    refused = fake_cli.run("switch", "aaaa")
    assert refused.exit_code == 1 and "Switch failed: The active session has changed" in refused.output
