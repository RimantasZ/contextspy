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
import sqlite3
import json
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone

import pytest

from contextspy.db import migrations


def _legacy_db_with_request(db_path):
    with sqlite3.connect(db_path) as conn:
        conn.execute("CREATE TABLE requests (id TEXT PRIMARY KEY)")
        conn.execute("INSERT INTO requests (id) VALUES ('old-request')")


def test_inspect_migration_state_is_read_only_for_legacy_database(tmp_path):
    db_path = tmp_path / "contextspy.db"
    _legacy_db_with_request(db_path)
    original_bytes = db_path.read_bytes()

    version_from, pending = migrations.inspect_migration_state(db_path)

    assert version_from == 1
    assert pending == [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]
    assert db_path.read_bytes() == original_bytes
    with sqlite3.connect(db_path) as conn:
        tables = {
            row[0]
            for row in conn.execute("SELECT name FROM sqlite_master WHERE type = 'table'")
        }
    assert tables == {"requests"}


def test_create_migration_backup_uses_versioned_filename_and_sqlite_snapshot(tmp_path):
    db_path = tmp_path / "contextspy.db"
    _legacy_db_with_request(db_path)
    timestamp = datetime(2026, 8, 27, 12, 34, 56, 789, tzinfo=timezone.utc)

    backup_path = migrations.create_migration_backup(
        db_path, 1, 2, timestamp=timestamp
    )

    assert backup_path.name == "contextspy_backup_v1_to_v2_2026-08-27-1234.back"
    with sqlite3.connect(backup_path) as backup:
        assert backup.execute("SELECT id FROM requests").fetchall() == [("old-request",)]


def test_create_migration_backup_adds_suffix_when_name_exists(tmp_path):
    db_path = tmp_path / "contextspy.db"
    _legacy_db_with_request(db_path)
    timestamp = datetime(2026, 8, 27, 12, 34, tzinfo=timezone.utc)
    base = tmp_path / "contextspy_backup_v1_to_v2_2026-08-27-1234.back"
    suffixed = tmp_path / "contextspy_backup_v1_to_v2_2026-08-27-1234-1.back"
    base.write_bytes(b"first backup")
    suffixed.write_bytes(b"second backup")

    backup_path = migrations.create_migration_backup(
        db_path, 1, 2, timestamp=timestamp
    )

    assert backup_path.name == "contextspy_backup_v1_to_v2_2026-08-27-1234-2.back"
    with sqlite3.connect(backup_path) as backup:
        assert backup.execute("SELECT id FROM requests").fetchall() == [("old-request",)]
    assert base.read_bytes() == b"first backup"
    assert suffixed.read_bytes() == b"second backup"


def test_migration_backup_includes_committed_uncheckpointed_wal_rows(tmp_path):
    db_path = tmp_path / "wal.db"
    with sqlite3.connect(db_path) as setup:
        setup.execute("CREATE TABLE records (value TEXT)")
    source = sqlite3.connect(db_path)
    try:
        source.execute("PRAGMA journal_mode=WAL")
        source.execute("PRAGMA wal_autocheckpoint=0")
        source.execute("INSERT INTO records VALUES ('from-wal')")
        source.commit()
        backup_path = migrations.create_migration_backup(db_path, 6, 8)
        with sqlite3.connect(backup_path) as backup:
            assert backup.execute("SELECT value FROM records").fetchall() == [
                ("from-wal",),
            ]
            assert backup.execute("PRAGMA integrity_check").fetchone() == ("ok",)
            assert backup.execute("PRAGMA journal_mode").fetchone() == ("delete",)
        assert not backup_path.with_name(f"{backup_path.name}-wal").exists()
    finally:
        source.close()


def test_db_upgrade_copies_database_before_initialization(monkeypatch, tmp_path):
    from contextspy import cli
    from contextspy.config import Settings
    from contextspy.db import database

    db_path = tmp_path / "profile.db"
    _legacy_db_with_request(db_path)
    previous_backup = tmp_path / "profile_backup_v0_to_v1_2026-08-26-0000.back"
    previous_backup.write_bytes(b"old backup")

    settings = Settings(config_dir=tmp_path)
    settings.storage.db_path = db_path
    monkeypatch.setattr(Settings, "load", classmethod(lambda cls: settings))
    monkeypatch.setattr(migrations, "inspect_migration_state", lambda path: (1, [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]))

    events = []
    real_create_backup = migrations.create_migration_backup

    def create_backup(path, version_from, version_to):
        events.append("backup")
        return real_create_backup(
            path,
            version_from,
            version_to,
            timestamp=datetime(2026, 8, 27, tzinfo=timezone.utc),
        )

    def init_db(path):
        events.append("init")
        path.write_bytes(b"database changed by init")

    @contextmanager
    def get_db():
        yield object()

    monkeypatch.setattr(migrations, "create_migration_backup", create_backup)
    monkeypatch.setattr(migrations, "check_and_flag_pending_migrations", lambda db: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13])
    monkeypatch.setattr(migrations, "apply_data_migrations", lambda db: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13])
    monkeypatch.setattr(database, "init_db", init_db)
    monkeypatch.setattr(database, "get_db", get_db)

    output = []

    class RecordingConsole:
        def print(self, *values, **kwargs):
            output.append(" ".join(str(value) for value in values))

    monkeypatch.setattr(cli, "console", RecordingConsole())

    cli.db_upgrade()

    backup_path = tmp_path / "profile_backup_v1_to_v13_2026-08-27-0000.back"
    assert events == ["backup", "init"]
    with sqlite3.connect(backup_path) as backup:
        assert backup.execute("SELECT id FROM requests").fetchall() == [("old-request",)]
    assert db_path.read_bytes() == b"database changed by init"
    rendered_output = "\n".join(output)
    assert f"Path: {backup_path}" in rendered_output
    assert "Size on disk:" in rendered_output
    assert str(previous_backup) in rendered_output
    assert "10 bytes" in rendered_output
    assert "deleted when no longer needed to save disk space" in rendered_output


def test_list_migration_backups_only_returns_backups_for_database(tmp_path):
    db_path = tmp_path / "profile_with_underscores.db"
    matching = [
        tmp_path / "profile_with_underscores_1_2_20260826T000000000000Z.back",
        tmp_path / "profile_with_underscores_backup_v2_to_v3_2026-08-27-0000.back",
        tmp_path / "profile_with_underscores_backup_v2_to_v3_2026-08-27-0000-1.back",
    ]
    for backup in matching:
        backup.write_bytes(b"backup")
    (tmp_path / "profile_with_underscores_notes.back").write_bytes(b"not a backup")
    (tmp_path / "other_1_2_20260827T000000000000Z.back").write_bytes(b"other db")

    assert migrations.list_migration_backups(db_path) == matching


def test_v6_backfills_only_hashed_codex_hints_and_skips_purged_bodies(tmp_path):
    import hashlib
    from contextspy.db import crud
    from contextspy.db.database import get_db, init_db

    init_db(tmp_path / "stream_hints.db")
    cases = [
        ("canonical", "codex", json.dumps({"prompt_cache_key": "stream-a"}), None),
        ("raw-fallback", "codex", json.dumps({"input": []}), json.dumps({"prompt_cache_key": "stream-b"})),
        ("purged", "codex", None, None),
        ("other-agent", "other", json.dumps({"prompt_cache_key": "stream-c"}), None),
        ("guardian", "codex", json.dumps({"prompt_cache_key": "guardian:stream"}), None),
    ]
    with get_db() as db:
        for request_id, agent, canonical, raw in cases:
            crud.create_request(db, {
                "id": request_id, "timestamp": datetime.now(timezone.utc),
                "provider": "openai_chatgpt", "agent": agent,
                "endpoint": "/backend-api/codex/responses",
                "canonical_request_body": canonical, "raw_request_body": raw,
            })
    with get_db() as db:
        migrations._migrate_to_v6(db)
        migrations._migrate_to_v6(db)
    with get_db() as db:
        rows = {row.id: row for row in db.query(migrations.Request).all()}
        for request_id, key in (("canonical", "stream-a"), ("raw-fallback", "stream-b")):
            assert rows[request_id].stream_hint_source == "openai_prompt_cache_key"
            assert rows[request_id].stream_hint_digest == hashlib.sha256(key.encode()).hexdigest()
            assert key not in rows[request_id].stream_hint_digest
        assert all(rows[request_id].stream_hint_digest is None
                   for request_id in ("purged", "other-agent", "guardian"))
        assert "stream_hint_digest" not in rows["canonical"].to_dict(include_raw=False)


def test_v6_interrupted_transaction_rolls_back_and_retries(tmp_path, monkeypatch):
    from contextspy.analysis import stream_hint
    from contextspy.db import crud
    from contextspy.db.database import get_db, init_db

    init_db(tmp_path / "interrupted_hint_backfill.db")
    with get_db() as db:
        for index in range(2):
            crud.create_request(db, {
                "id": f"r{index}", "timestamp": datetime.now(timezone.utc),
                "provider": "openai_chatgpt", "agent": "codex",
                "endpoint": "/v1/responses",
                "canonical_request_body": json.dumps({"prompt_cache_key": f"stream-{index}"}),
            })
    original = stream_hint.extract_stream_hint
    calls = 0

    def interrupt(**kwargs):
        nonlocal calls
        calls += 1
        if calls == 2:
            raise RuntimeError("interrupted")
        return original(**kwargs)

    monkeypatch.setattr(stream_hint, "extract_stream_hint", interrupt)
    with pytest.raises(RuntimeError, match="interrupted"):
        with get_db() as db:
            migrations._migrate_to_v6(db)
    with get_db() as db:
        assert all(row.stream_hint_digest is None for row in db.query(migrations.Request).all())
    monkeypatch.setattr(stream_hint, "extract_stream_hint", original)
    with get_db() as db:
        migrations._migrate_to_v6(db)
    with get_db() as db:
        assert all(row.stream_hint_digest for row in db.query(migrations.Request).all())


def test_v3_backfill_retains_canonical_json_and_marks_sparse_ws_partial(tmp_path):
    from contextspy.db import crud
    from contextspy.db.database import get_db, init_db

    init_db(tmp_path / "canonical_backfill.db")
    request_text = json.dumps({
        "type": "response.create",
        "previous_response_id": "resp_previous",
        "input": [{"type": "custom_tool_call_output", "output": "result"}],
    })
    response_text = json.dumps({"id": "resp_current", "output": []})

    with get_db() as db:
        row = crud.create_request(db, {
            "id": str(uuid.uuid4()),
            "timestamp": datetime.now(timezone.utc),
            "provider": "openai_chatgpt",
            "endpoint": "/backend-api/codex/responses",
            "transport": "websocket",
            "response_complete": 1,
            "raw_request_body": request_text,
            "raw_response_body": response_text,
        })
        request_id = row.id

    with get_db() as db:
        migrations._backfill_canonical_bodies(db)

    with get_db() as db:
        row = crud.get_request(db, request_id)
        assert row is not None
        assert row.canonical_request_body == request_text
        assert row.canonical_response_body == response_text
        assert row.predecessor_response_id == "resp_previous"
        assert row.context_fidelity == "partial"


def test_v3_backfill_reconstructs_exact_websocket_lineage_and_blocks(tmp_path):
    from contextspy.db import crud
    from contextspy.db.database import get_db, init_db

    init_db(tmp_path / "lineage_backfill.db")

    def event_text(events):
        return json.dumps([
            {"sequence": index, "direction": "server_to_client", "kind": "json", "payload": event}
            for index, event in enumerate(events)
        ])

    root_request = json.dumps({
        "type": "response.create",
        "model": "gpt-test",
        "tools": [{"type": "custom", "name": "shell"}],
        "input": [{"role": "user", "content": "where am I?"}],
    })
    root_events = event_text([
        {"type": "response.created", "response": {"id": "resp_root", "output": []}},
        {"type": "response.output_item.done", "output_index": 0, "item": {
            "type": "custom_tool_call", "call_id": "call_1", "name": "shell", "input": "pwd",
        }},
        {"type": "response.completed", "response": {
            "id": "resp_root", "output": [],
            "usage": {"input_tokens": 20, "output_tokens": 4},
        }},
    ])
    child_request = json.dumps({
        "type": "response.create",
        "previous_response_id": "resp_root",
        "model": "gpt-test",
        "tools": [{"type": "custom", "name": "shell"}],
        "input": [{
            "type": "custom_tool_call_output", "call_id": "call_1", "output": "/project",
        }],
    })
    child_events = event_text([
        {"type": "response.created", "response": {"id": "resp_child", "output": []}},
        {"type": "response.completed", "response": {
            "id": "resp_child", "output": [],
            "usage": {"input_tokens": 40, "output_tokens": 2},
        }},
    ])

    with get_db() as db:
        for request_text, response_id, events in (
            (child_request, "resp_child", child_events),
            (root_request, "resp_root", root_events),
        ):
            crud.create_request(db, {
                "id": str(uuid.uuid4()),
                "timestamp": datetime.now(timezone.utc),
                "provider": "openai_chatgpt",
                "endpoint": "/backend-api/codex/responses",
                "transport": "websocket",
                "response_complete": 1,
                "raw_request_body": request_text,
                "raw_response_body": json.dumps({"id": response_id, "output": []}),
                "response_events": events,
            })

    with get_db() as db:
        migrations._migrate_to_v3(db)

    with get_db() as db:
        child = crud.get_request_by_provider_response_id(
            db, "openai_chatgpt", "resp_child",
        )
        assert child is not None
        canonical = json.loads(child.canonical_request_body)
        blocks = crud.get_blocks(db, child.id)
        assert [item.get("type", "message") for item in canonical["input"]] == [
            "message", "custom_tool_call", "custom_tool_call_output",
        ]
        assert child.context_fidelity == "complete"
        assert any(block["block_type"] == "tool_result" for block in blocks)


def test_v7_backfills_anthropic_thread_canonical_context_and_is_idempotent(tmp_path):
    from contextspy.db import crud
    from contextspy.db.database import get_db, init_db

    init_db(tmp_path / "anthropic_thread_backfill.db")
    root_request = {
        "thread": {"type": "create"}, "model": "claude-test",
        "system": [{"type": "text", "text": "instructions"}],
        "tools": [{"name": "shell", "input_schema": {"type": "object"}}],
        "messages": [{"role": "user", "content": "inspect"}],
    }
    root_response = {
        "id": "msg_root", "role": "assistant",
        "content": [{"type": "tool_use", "id": "tool_1", "name": "shell", "input": {}}],
    }
    child_request = {
        "thread": {"type": "continue", "previous_message_id": "msg_root"},
        "model": "claude-test",
        "messages": [{"role": "user", "content": [{
            "type": "tool_result", "tool_use_id": "tool_1", "content": "ok",
        }]}],
    }
    child_response = {
        "id": "msg_child", "role": "assistant", "content": [],
        "usage": {"input_tokens": 2, "cache_read_input_tokens": 100},
    }
    with get_db() as db:
        # Deliberately insert the descendant first: exact links, not row order,
        # determine migration order.
        for request, response in (
            (child_request, child_response), (root_request, root_response),
        ):
            crud.create_request(db, {
                "id": str(uuid.uuid4()),
                "timestamp": datetime.now(timezone.utc),
                "provider": "anthropic",
                "endpoint": "/v1/messages",
                "transport": "rest",
                "response_complete": 1,
                "raw_request_body": json.dumps(request),
                "raw_response_body": json.dumps(response),
            })

    with get_db() as db:
        migrations._migrate_to_v7(db)
        migrations._migrate_to_v7(db)
        stats = db.info["anthropic_thread_backfill"]
        assert stats["retained"] == 2
        assert stats["reanalyzed"] == 2
        assert stats["already_full"] == 1
        assert stats["canonical_growth_bytes"] > 0

    with get_db() as db:
        child = crud.get_request_by_provider_response_id(db, "anthropic", "msg_child")
        assert child is not None
        canonical = json.loads(child.canonical_request_body)
        assert child.predecessor_response_id == "msg_root"
        assert child.context_fidelity == "complete"
        assert canonical["messages"] == [
            root_request["messages"][0],
            {"role": "assistant", "content": root_response["content"]},
            child_request["messages"][0],
        ]
        assert canonical["system"] == root_request["system"]
        assert canonical["tools"] == root_request["tools"]
        assert child.provider_input_tokens == 102
        blocks = crud.get_blocks(db, child.id)
        assert any(block["block_type"] == "tool_result" for block in blocks)
        assert len([block for block in blocks if block["block_type"] == "tool_definition"]) == 1


def test_unique_provider_response_lookup_rejects_collisions(tmp_path):
    from contextspy.db import crud
    from contextspy.db.database import get_db, init_db

    init_db(tmp_path / "duplicate_provider_ids.db")
    with get_db() as db:
        for _ in range(2):
            crud.create_request(db, {
                "id": str(uuid.uuid4()),
                "timestamp": datetime.now(timezone.utc),
                "provider": "anthropic",
                "endpoint": "/v1/messages",
                "provider_response_id": "msg_duplicate",
            })
    with get_db() as db:
        assert crud.get_unique_request_by_provider_response_id(
            db, "anthropic", "msg_duplicate",
        ) is None


def test_v7_missing_thread_ancestor_does_not_gain_an_adjacent_parent(tmp_path):
    from contextspy.db import crud
    from contextspy.db.database import get_db, init_db

    init_db(tmp_path / "missing_thread_ancestor.db")
    rows = [
        ({"thread": {"type": "create"}, "messages": [
            {"role": "user", "content": "unrelated root"},
        ]}, {"id": "msg_root", "role": "assistant", "content": []}),
        ({"thread": {"type": "continue", "previous_message_id": "msg_absent"},
          "messages": [{"role": "user", "content": "known tail"}]},
         {"id": "msg_orphan", "role": "assistant", "content": [
             {"type": "text", "text": "known reply"},
         ]}),
        ({"thread": {"type": "continue", "previous_message_id": "msg_orphan"},
          "messages": [{"role": "user", "content": "later tail"}]},
         {"id": "msg_later", "role": "assistant", "content": []}),
    ]
    with get_db() as db:
        for request, response in rows:
            crud.create_request(db, {
                "id": str(uuid.uuid4()),
                "timestamp": datetime.now(timezone.utc),
                "provider": "anthropic", "endpoint": "/v1/messages",
                "response_complete": 1,
                "raw_request_body": json.dumps(request),
                "raw_response_body": json.dumps(response),
            })
    with get_db() as db:
        migrations._migrate_to_v7(db)
    with get_db() as db:
        orphan = crud.get_request_by_provider_response_id(db, "anthropic", "msg_orphan")
        later = crud.get_request_by_provider_response_id(db, "anthropic", "msg_later")
        assert orphan.context_fidelity == later.context_fidelity == "partial"
        assert orphan.predecessor_response_id == "msg_absent"
        assert later.predecessor_response_id == "msg_orphan"
        assert [message["content"] for message in json.loads(later.canonical_request_body)["messages"]] == [
            "known tail", [{"type": "text", "text": "known reply"}], "later tail",
        ]


def test_v4_reanalyzes_inline_media_without_tokenizing_base64(tmp_path):
    from contextspy.analysis.blocks import Block, BlockType, Direction
    from contextspy.db import crud
    from contextspy.db.database import get_db, init_db

    init_db(tmp_path / "inline_media_backfill.db")
    image_data = "data:image/jpeg;base64," + "A" * 100_000
    tool_output = [
        {"type": "input_text", "text": "Screenshot captured"},
        {"type": "input_image", "image_url": image_data},
    ]
    request_text = json.dumps({
        "model": "gpt-test",
        "tools": [{"type": "custom", "name": "js"}],
        "input": [
            {"type": "custom_tool_call", "call_id": "call_1", "name": "js", "input": "{}"},
            {"type": "custom_tool_call_output", "call_id": "call_1", "output": tool_output},
        ],
    })

    with get_db() as db:
        row = crud.create_request(db, {
            "id": str(uuid.uuid4()),
            "timestamp": datetime.now(timezone.utc),
            "provider": "openai_chatgpt",
            "endpoint": "/backend-api/codex/responses",
            "canonical_request_body": request_text,
            "tokens_tool_results": 50_000,
            "tokens_total_input": 50_000,
            "tokens_total_output": 17,
            "tokens_output_text": 17,
        })
        request_id = row.id
        old_block = Block.make(
            Direction.INPUT,
            BlockType.TOOL_RESULT,
            json.dumps(tool_output),
            message_index=1,
            tool_name="js",
            tool_call_id="call_1",
        )
        old_block.category = "tool_results"
        crud.insert_blocks(db, request_id, [old_block])
        crud.upsert_tool_stats(db, request_id, [{
            "tool_name": "js", "definition_tokens": 0,
            "result_tokens": old_block.token_count,
        }])

    with get_db() as db:
        migrations._migrate_to_v4(db)

    with get_db() as db:
        row = crud.get_request(db, request_id)
        blocks = crud.get_blocks(db, request_id)
        tool_stats = crud.get_tool_stats(db, request_id=request_id)
        assert row is not None
        assert row.tokens_tool_results < 20
        assert row.tokens_total_input < 100
        assert row.tokens_total_output == 17
        assert row.tokens_output_text == 17

    result = next(block for block in blocks if block["block_type"] == "tool_result")
    assert result["content"].startswith("Screenshot captured\n[image jpeg ")
    assert result["attrs"]["contains_media"] is True
    assert tool_stats[0]["result_tokens"] < 20


def test_v5_preserves_valid_capture_sequences_and_initializes_counter(tmp_path):
    from contextspy.db import crud
    from contextspy.db.database import get_db, init_db

    init_db(tmp_path / "sequence-v5.db")
    with get_db() as db:
        session = crud.create_session(db, "capture")
        session_id = session.id
        crud.create_request(db, {
            "id": "sequence-a",
            "session_id": session_id,
            "session_seq": 4,
            "timestamp": datetime(2026, 9, 11, 12, 0, tzinfo=timezone.utc),
            "provider": "openai",
            "endpoint": "/v1/responses",
        })
        crud.create_request(db, {
            "id": "sequence-b",
            "session_id": session_id,
            "session_seq": 8,
            "timestamp": datetime(2026, 9, 11, 12, 1, tzinfo=timezone.utc),
            "provider": "openai",
            "endpoint": "/v1/responses",
        })

    with get_db() as db:
        migrations._migrate_to_v5(db)

    with get_db() as db:
        assert crud.get_request(db, "sequence-a").session_seq == 4
        assert crud.get_request(db, "sequence-b").session_seq == 8
        created = crud.create_request(db, {
            "id": "sequence-c",
            "session_id": session_id,
            "timestamp": datetime(2026, 9, 11, 12, 2, tzinfo=timezone.utc),
            "provider": "openai",
            "endpoint": "/v1/responses",
        })
        assert created.session_seq == 9


def test_v5_repairs_duplicate_capture_sequences_before_adding_unique_index(tmp_path):
    from sqlalchemy import text

    from contextspy.db import crud
    from contextspy.db.database import get_db, init_db

    init_db(tmp_path / "duplicate-sequence-v5.db")
    with get_db() as db:
        db.execute(text("DROP INDEX idx_requests_session_seq_unique"))
        capture = crud.create_session(db, "legacy concurrent capture")
        capture_id = capture.id
        for request_id, minute in (("duplicate-a", 0), ("duplicate-b", 1)):
            crud.create_request(db, {
                "id": request_id,
                "session_id": capture_id,
                "session_seq": 3,
                "timestamp": datetime(2026, 9, 11, 12, minute, tzinfo=timezone.utc),
                "provider": "openai",
                "endpoint": "/v1/responses",
            })

    with get_db() as db:
        migrations._migrate_to_v5(db)

    with get_db() as db:
        assert crud.get_request(db, "duplicate-a").session_seq == 1
        assert crud.get_request(db, "duplicate-b").session_seq == 2
        created = crud.create_request(db, {
            "id": "duplicate-c",
            "session_id": capture_id,
            "timestamp": datetime(2026, 9, 11, 12, 2, tzinfo=timezone.utc),
            "provider": "openai",
            "endpoint": "/v1/responses",
        })
        assert created.session_seq == 3


@pytest.mark.parametrize("definition", [
    "(provider, provider_request_id)",
    "(provider, provider_response_id)",
    "(provider, provider_response_id) WHERE provider = 'synthetic'",
    None,
])
def test_v12_provider_response_index_repair(tmp_path, definition):
    from contextspy.db import database
    from contextspy.db.models import Request

    path = tmp_path / "index.db"
    database.init_db(path)
    try:
        with database.get_db() as db:
            db.add(Request(id="r", timestamp=datetime(2026, 10, 29),
                           provider="synthetic", endpoint="/fake", provider_response_id="resp"))
            migrations.set_meta(db, "schema_version", "11")
            migrations.set_meta(db, "pending_data_migrations", "[]")
        database.dispose_engine()
        with sqlite3.connect(path) as conn:
            conn.execute("ALTER TABLE requests ADD COLUMN provider_request_id TEXT")
            conn.execute("DROP INDEX idx_requests_provider_response")
            if definition is not None:
                conn.execute("CREATE INDEX idx_requests_provider_response ON requests " + definition)
            rows = conn.execute("SELECT * FROM requests").fetchall()
            original_version = conn.execute("PRAGMA schema_version").fetchone()[0]
        assert migrations.inspect_migration_state(path) == (11, [12, 13])
        backup = migrations.create_migration_backup(path, 11, 12)
        database.init_db(path)
        with database.get_db() as db:
            assert migrations.check_and_flag_pending_migrations(db) == [12, 13]
            assert migrations.apply_data_migrations(db) == [12, 13]
        with sqlite3.connect(path) as conn:
            assert [r[2] for r in conn.execute("PRAGMA index_info(idx_requests_provider_response)")] == ["provider", "provider_response_id"]
            assert conn.execute("SELECT * FROM requests").fetchall() == rows
            assert conn.execute("PRAGMA integrity_check").fetchone() == ("ok",)
            plan = conn.execute("EXPLAIN QUERY PLAN SELECT * FROM requests WHERE provider=? AND provider_response_id=?", ("synthetic", "resp")).fetchall()
            assert any("provider=? AND provider_response_id=?" in r[3] for r in plan)
            repaired_version = conn.execute("PRAGMA schema_version").fetchone()[0]
            if definition == "(provider, provider_response_id)":
                assert repaired_version == original_version
        with database.get_db() as db:
            migrations._migrate_to_v12(db)
            assert migrations.check_and_flag_pending_migrations(db) == []
        with sqlite3.connect(path) as conn:
            assert conn.execute("PRAGMA schema_version").fetchone()[0] == repaired_version
        assert migrations.inspect_migration_state(path) == (13, [])
        with sqlite3.connect(backup) as conn:
            assert conn.execute("SELECT * FROM requests").fetchall() == rows
            assert conn.execute("PRAGMA integrity_check").fetchone() == ("ok",)
            assert conn.execute("SELECT value FROM schema_meta WHERE key='schema_version'").fetchone() == ("11",)
    finally:
        database.dispose_engine()


def test_v12_index_repair_rollback_and_retry(tmp_path):
    from contextspy.db import database

    path = tmp_path / "rollback.db"
    database.init_db(path)
    try:
        with database.get_db() as db:
            migrations.set_meta(db, "schema_version", "11")
            migrations.set_meta(db, "pending_data_migrations", "[12]")
        database.dispose_engine()
        with sqlite3.connect(path) as conn:
            conn.execute("ALTER TABLE requests ADD COLUMN provider_request_id TEXT")
            conn.execute("DROP INDEX idx_requests_provider_response")
            conn.execute("CREATE INDEX idx_requests_provider_response ON requests(provider, provider_request_id)")
        database.init_db(path)
        with pytest.raises(RuntimeError, match="interrupt"):
            with database.get_db() as db:
                assert migrations.apply_data_migrations(db) == [12]
                raise RuntimeError("interrupt")
        with sqlite3.connect(path) as conn:
            assert [r[2] for r in conn.execute("PRAGMA index_info(idx_requests_provider_response)")] == ["provider", "provider_request_id"]
        assert migrations.inspect_migration_state(path) == (11, [12, 13])
        with database.get_db() as db:
            assert migrations.apply_data_migrations(db) == [12]
        assert migrations.inspect_migration_state(path) == (13, [])
        with sqlite3.connect(path) as conn:
            assert [r[2] for r in conn.execute("PRAGMA index_info(idx_requests_provider_response)")] == ["provider", "provider_response_id"]
    finally:
        database.dispose_engine()
