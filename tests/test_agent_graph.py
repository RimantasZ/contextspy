import json
from datetime import datetime

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from contextspy.analysis.stream_hint import extract_stream_hint
from contextspy.db import agent_graph
from contextspy.db.models import Base, BlockContent, BlockRecord, Request, Session as Capture


@pytest.fixture
def db():
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    with Session(engine) as session:
        session.add(Capture(id="s", name="test", started_at=datetime.now()))
        yield session


def add(db, seq, tool, call_id, body, stream=None):
    source, digest = extract_stream_hint(agent="codex", endpoint="/responses",
                                         request={"prompt_cache_key": stream})
    db.add(Request(id=str(seq), session_id="s", session_seq=seq, timestamp=datetime.now(),
                   provider="openai", endpoint="/responses", stream_hint_source=source,
                   stream_hint_digest=digest))
    if body is not None:
        db.add(BlockContent(hash=str(seq), content=json.dumps(body)))
    db.add(BlockRecord(id=seq, request_id=str(seq), direction="output" if tool else "input",
                       block_type="tool_call" if tool else "tool_result", tool_name=tool,
                       tool_call_id=call_id, content_hash=str(seq)))


def test_graph_replay_wait_and_child_stream(db):
    add(db, 1, "spawn_agent", "a", {"task_name": "Review"})
    add(db, 2, None, "a", {"agent_id": "child"})
    add(db, 3, "spawn_agent", "a", {"task_name": "Review"})
    add(db, 4, "Agent", "b", {"description": "Check"}, "child")
    add(db, 5, "wait_agent", "w", {"ids": ["child", "unknown"]})
    add(db, 6, None, "w", {"timed_out": True})
    graph = agent_graph.session_graph(db, "s", 0)
    assert graph["total"] == 3
    assert [n["label"] for n in graph["nodes"]] == [
        "Main thread", "Spawn · 1", "Agent 1 · Review", "Delegate · 4",
        "Agent 2 · Check · unconfirmed", "Wait timed out · 5",
    ]
    assert graph["nodes"][-1]["result"]["block_id"] == 6
    assert {(e["source"], e["target"]) for e in graph["edges"] if e["dotted"]} == {
        (1, 2), (3, 4), (3, 5),
    }
    assert agent_graph.session_graph(db, "other", 0)["total"] == 0


def test_graph_preserves_cross_page_targets(db, monkeypatch):
    monkeypatch.setattr(agent_graph, "PAGE_SIZE", 1)
    add(db, 1, "spawn_agent", "a", {})
    add(db, 2, None, "a", {"agent_id": "child"})
    add(db, 3, "send_input", "b", {"id": "child"})
    graph = agent_graph.session_graph(db, "s", 1)
    assert graph["nodes"][2]["block_id"] == 2
    assert graph["edges"][-1] == dict(source=2, target=1, dotted=True)


def test_graph_missing_text_cannot_establish_target(db):
    add(db, 1, "spawn_agent", "a", None)
    add(db, 2, None, "a", None)
    add(db, 3, "wait_agent", "b", None)
    add(db, 4, "Read", "c", {})
    graph = agent_graph.session_graph(db, "s", 0)
    assert graph["total"] == 2
    assert sum(e["dotted"] for e in graph["edges"]) == 1


def test_archived_graph_does_not_read_shared_content(db):
    add(db, 1, "spawn_agent", "a", {"task_name": "Private"})
    add(db, 2, None, "a", {"agent_id": "child"})
    add(db, 3, "wait_agent", "w", {"ids": ["child"]})
    db.get(Capture, "s").archived_at = datetime.now()
    graph = agent_graph.session_graph(db, "s", 0)
    assert graph["nodes"][2]["label"] == "Agent 1"
    assert sum(e["dotted"] for e in graph["edges"]) == 1


def test_codex_review_is_not_the_spawn_result(db):
    add(db, 1, "spawn_agent", "a", {"task_name": "review"})
    add(db, 2, None, "a", "This call is review evidence")
    db.get(Request, "2").model = "codex-auto-review"
    add(db, 3, None, "a", {"task_name": "/root/review"})
    add(db, 4, "wait_agent", "w", {"timeout_ms": 20000})
    add(db, 5, None, "w", {"timed_out": False})
    graph = agent_graph.session_graph(db, "s", 0)
    assert graph["nodes"][2]["block_id"] == 3
    assert graph["nodes"][-1]["label"] == "Wait completed · 4"
    assert not any(e["source"] == 2 for e in graph["edges"])


def test_task_transfers_count_shared_blocks_once_and_reply_at_delivery(db):
    add(db, 1, "spawn_agent", "a", {"task_name": "work"})
    add(db, 2, None, "a", {"task_name": "/root/work"})
    add(db, 3, "wait_agent", "w", {})
    add(db, 4, None, "w", {"timed_out": False})
    db.get(Request, "3").tokens_total_input = 250
    for digest, content in {
        "shared": "parent context",
        "task": "Message Type: NEW_TASK\nTask name: /root/work\nSender: /root\nPayload:\nGo",
        "answer": "Message Type: FINAL_ANSWER\nTask name: /root\nSender: /root/work\nPayload:\nOK",
        "foreign": "Message Type: FINAL_ANSWER\nTask name: /root\nSender: /root/other\nPayload:\nOK",
    }.items():
        db.add(BlockContent(hash=digest, content=content))

    def message(seq, position, digest, tokens):
        db.add(BlockRecord(request_id=str(seq), direction="input", block_type="assistant_message",
                           position=position, content_hash=digest, token_count=tokens))

    message(1, 0, "shared", 80)
    message(3, 0, "shared", 80)
    message(3, 1, "shared", 80)
    message(3, 2, "task", 23)
    message(4, 1, "foreign", 99)
    message(4, 2, "answer", 35)
    message(4, 3, "answer", 35)
    graph = agent_graph.session_graph(db, "s", 0)
    assert graph["sequence"] == [
        dict(source=0, target=2, event=1, shared_tokens=80),
        dict(source=0, target=0, event=3),
        dict(source=2, target=0, event=4, returned_tokens=35),
    ]
    assert graph["nodes"][2]["input_tokens"] == 250
    assert graph["nodes"][-1]["label"] == "Reply · 4"
    assert [e["shared_tokens"] for e in graph["edges"] if "shared_tokens" in e] == [80]
    assert [e["returned_tokens"] for e in graph["edges"] if "returned_tokens" in e] == [35]


def test_register_merges_timeout_and_retry_and_keeps_replay_request(db):
    add(db, 9, "wait_agent", "first", {})
    add(db, 16, None, "first", {"timed_out": True})
    db.add(BlockRecord(id=17, request_id="16", direction="output", block_type="tool_call",
                       tool_name="wait_agent", tool_call_id="retry"))
    add(db, 19, None, "retry", {"timed_out": False})
    add(db, 20, None, "first", {"timed_out": True})
    retry = db.get(Request, "16")
    retry.provider_input_tokens = 21941
    retry.cache_read_tokens = 21760
    retry.provider_output_tokens = 21
    db.get(Request, "9").provider_input_tokens = 21895
    db.get(Request, "19").provider_input_tokens = 100
    db.get(Request, "19").cache_read_tokens = 0
    rows = agent_graph.session_graph(db, "s", 0)["calls"]
    assert [r["seq"] for r in rows] == [9, 16, 19, 20]
    assert rows[-1]["action"] == "Model request"
    assert rows[0]["uncached_tokens"] is None
    assert rows[1] == dict(request_id="16", model=None, block_id=16, seq=16, action="Timeout → Wait again",
                           timed_out=True, input_tokens=21941, cached_tokens=21760,
                           uncached_tokens=181, output_tokens=21)
    assert rows[2]["uncached_tokens"] == 100


def test_register_all_session_requests_across_diagram_pages(db, monkeypatch):
    monkeypatch.setattr(agent_graph, "PAGE_SIZE", 1)
    add(db, 3, "spawn_agent", "a", {})
    add(db, 4, "exec", "b", {})
    add(db, 5, "wait_agent", "c", {})
    db.add(Request(id="review", session_id="s", session_seq=1, timestamp=datetime.now(),
                   model="codex-auto-review", provider="openai", endpoint="/responses"))
    db.add(Request(id="other", session_id=None, session_seq=None, timestamp=datetime.now(),
                   provider="openai", endpoint="/responses"))
    first = agent_graph.session_graph(db, "s", 0)
    assert first["calls"] == agent_graph.session_graph(db, "s", 1)["calls"]
    assert [(r["seq"], r["action"]) for r in first["calls"]] == [
        (1, "Auto-review"), (3, "Spawn"), (4, "exec"), (5, "Start waiting"),
    ]
    assert first["calls"][0]["block_id"] is None


def test_all_calls_follow_child_chain_and_include_unassigned_and_reviews(db):
    add(db, 1, "exec", "x", {})
    add(db, 2, "spawn_agent", "a", {"task_name": "work"})
    add(db, 3, None, "a", {"task_name": "/root/work"})
    add(db, 4, "exec", "init", {})
    add(db, 5, "exec", "child", {})
    add(db, 6, "exec", "more", {})
    add(db, 7, "exec", "review", {})
    add(db, 8, "exec", "parent", {})
    db.get(Request, "7").model = "codex-auto-review"
    for seq in [4, 5, 6]:
        request = db.get(Request, str(seq))
        request.provider_response_id = f"resp{seq}"
        request.predecessor_response_id = f"resp{seq - 1}" if seq > 4 else None
    db.get(Request, "6").provider_input_tokens = 523
    db.get(Request, "6").provider_output_tokens = 0
    for rid, header in [
        ("5", "Message Type: NEW_TASK\nTask name: /root/work\nSender: /root\nPayload:\nWork"),
        ("8", "Message Type: FINAL_ANSWER\nTask name: /root\nSender: /root/work\nPayload:\nOK"),
    ]:
        db.add(BlockContent(hash="msg"+rid, content=header))
        db.add(BlockRecord(request_id=rid, direction="input", block_type="assistant_message",
                           content_hash="msg"+rid, token_count=12))
    graph = agent_graph.session_graph(db, "s", 0, "all")
    nodes = graph["nodes"]
    assert graph["total"] == 8
    assert [nodes[step["event"]]["seq"] for step in graph["sequence"]] == list(range(1, 9))
    assert [nodes[step["source"]]["label"] for step in graph["sequence"]] == [
        "Unassigned", "Main thread", "Main thread", "Agent 1 · work", "Agent 1 · work",
        "Agent 1 · work", "Auto-review", "Agent 1 · work",
    ]
    assert nodes[graph["sequence"][5]["event"]]["usage"] == {"input": 523, "output": 0}
    assert graph["sequence"][-1]["returned_tokens"] == 12
    assert nodes[graph["sequence"][-1]["target"]]["label"] == "Main thread"


def test_all_calls_paginate_without_orchestration(db, monkeypatch):
    monkeypatch.setattr(agent_graph, "PAGE_SIZE", 1)
    add(db, 1, "exec", "a", {})
    add(db, 2, "exec", "b", {})
    graph = agent_graph.session_graph(db, "s", 1, "all")
    assert graph["total"] == len(graph["calls"]) == 2
    assert [n["seq"] for n in graph["nodes"] if n["kind"] == "event"] == [2]
