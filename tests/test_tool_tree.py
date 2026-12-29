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
"""Tool tree: tool -> source -> invocation -> result with size and carried-over totals (plans/archive/tool-tree.md)."""
import json
from datetime import datetime, timedelta

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event, text
from sqlalchemy.orm import Session as OrmSession

from contextspy.analysis import tool_tree as tt
from contextspy.analysis.block_hotspots import POSITION_SHIFT
from contextspy.db import block_occurrence_service as occurrences
from contextspy.db import hotspots_service
from contextspy.db import tool_tree_service as service
from contextspy.db.models import Base, BlockRecord, Request, Session

T0 = datetime(2026, 12, 1, 8, 0, 0)


# --------------------------------------------------------------------------- pure roll-up

def _leaf(tool, hash_, occ, tokens, *, source=None, call_hash=None, reqs=None, pos=0, block=1):
    return tt.Leaf(tool=tool, hash=hash_, occurrences=occ, requests=reqs or occ, total_tokens=tokens * occ,
                   size_tokens=tokens, first_pos=pos, latest_key=pos * POSITION_SHIFT + block,
                   source_key=source, call_hash=call_hash)


def test_rollup_arithmetic_and_parent_pointers():
    tree = tt.build_tree(
        [_leaf("Bash", "dB", 4, 100)],
        [_leaf("Bash", "c1", 3, 10, source="bash:git"), _leaf("Bash", "c2", 2, 8, source="bash:sed")],
        [_leaf("Bash", "x1", 3, 200, call_hash="c1"), _leaf("Bash", "x2", 2, 50, call_hash="c2")],
    )
    n = tree.nodes
    assert n["def:Bash|dB"].total_tokens == 400 and n["def:Bash|dB"].size_tokens == 100
    inv = n["inv:Bash|c1"]
    assert (inv.size_tokens, inv.occurrences, inv.total_tokens) == (10, 3, 30 + 600)
    assert n["res:Bash|c1|x1"].total_tokens == 600
    assert n["src:Bash|bash:git"].total_tokens == 630 and n["src:Bash|bash:git"].occurrences == 3
    tool = n["tool:Bash"]
    assert tool.total_tokens == 400 + 630 + (16 + 100) and tool.occurrences == 5
    # parent pointers: leaf -> invocation -> source -> tool
    assert tree.path_to("res:Bash|c1|x1") == ["tool:Bash", "src:Bash|bash:git", "inv:Bash|c1", "res:Bash|c1|x1"]
    assert not tool.unused and tree.unused_summary() == {"tools": 0, "tokens": 0}


def test_a_single_baseline_source_is_hidden_and_a_multi_source_tool_shows_the_level():
    tree = tt.build_tree([], [_leaf("Read", "c", 2, 5, source="tool:Read"),
                              _leaf("Bash", "a", 1, 5, source="bash:git"), _leaf("Bash", "b", 1, 5, source="bash:sed"),
                              _leaf("mcp__gh__issue", "m", 1, 5, source="mcp:gh/issue"),
                              _leaf("Single", "s", 1, 5, source="bash:git")], [])
    assert tree.nodes["src:Read|tool:Read"].hidden
    assert tree.nodes["tool:Read"].sortable == ["inv:Read|c"]               # invocations directly under the tool
    assert tree.path_to("inv:Read|c") == ["tool:Read", "inv:Read|c"]        # keys keep working, the level is not rendered
    assert tree.nodes["tool:mcp__gh__issue"].sortable == ["inv:mcp__gh__issue|m"]  # mcp baseline counts as baseline
    assert tree.nodes["tool:Bash"].sortable == ["src:Bash|bash:git", "src:Bash|bash:sed"]
    assert tree.nodes["tool:Single"].sortable == ["src:Single|bash:git"]    # one source, but not the baseline: shown
    assert not tree.nodes["src:Single|bash:git"].hidden


def test_show_sources_false_hides_the_level_for_every_tool_and_keeps_totals():
    leaves = ([_leaf("Bash", "dB", 2, 100)], [_leaf("Bash", "a", 1, 5, source="bash:git"), _leaf("Bash", "b", 1, 5, source="bash:sed")],
              [_leaf("Bash", "x", 1, 40, call_hash="a")])
    shown, flat = tt.build_tree(*leaves), tt.build_tree(*leaves, show_sources=False)
    assert shown.nodes["tool:Bash"].sortable == ["src:Bash|bash:git", "src:Bash|bash:sed"]
    assert flat.nodes["tool:Bash"].sortable == ["inv:Bash|a", "inv:Bash|b"]
    assert flat.path_to("res:Bash|a|x") == ["tool:Bash", "inv:Bash|a", "res:Bash|a|x"]
    assert flat.nodes["tool:Bash"].total_tokens == shown.nodes["tool:Bash"].total_tokens == 200 + 45 + 5
    assert flat.nodes["inv:Bash|a"].source_key == "bash:git"


def test_definition_versions_and_a_definition_never_sits_under_a_source():
    tree = tt.build_tree([_leaf("Bash", "d1", 2, 100), _leaf("Bash", "d2", 3, 110)],
                         [_leaf("Bash", "c", 1, 5, source="bash:git")], [])
    group = tree.nodes["defs:Bash"]
    assert group.total_tokens == 200 + 330 and group.occurrences == 5 and len(group.sortable) == 2
    assert tree.nodes["tool:Bash"].head == ["defs:Bash"]
    assert tree.path_to("def:Bash|d1") == ["tool:Bash", "defs:Bash", "def:Bash|d1"]
    assert all(tree.nodes[k].kind != tt.KIND_DEFINITION for k in tree.nodes["src:Bash|bash:git"].sortable)


def test_same_call_text_twice_is_one_invocation_with_separate_results():
    tree = tt.build_tree([], [_leaf("Read", "c", 1, 5, source="tool:Read"), _leaf("Read", "c", 2, 5, source="tool:Read")],
                         [_leaf("Read", "x", 2, 40, call_hash="c"), _leaf("Read", "y", 1, 45, call_hash="c")])
    inv = tree.nodes["inv:Read|c"]
    assert inv.occurrences == 3 and inv.total_tokens == 15 + 80 + 45
    assert sorted(inv.sortable) == ["res:Read|c|x", "res:Read|c|y"]


def test_a_tool_without_calls_is_unused_and_says_so():
    tree = tt.build_tree([_leaf("Notebook", "d", 4, 30), _leaf("Bash", "dB", 4, 10)],
                         [_leaf("Bash", "c", 1, 5, source="tool:Bash")], [])
    notebook = tree.nodes["tool:Notebook"]
    assert notebook.unused and notebook.occurrences == 0 and notebook.total_tokens == 120
    marker = tree.nodes["nocalls:Notebook"]
    assert (marker.kind, marker.total_tokens, marker.parent) == (tt.KIND_NOCALLS, 120, "tool:Notebook")
    assert notebook.head == ["def:Notebook|d", "nocalls:Notebook"]      # same level as the definition
    assert not tree.nodes["tool:Bash"].unused and "nocalls:Bash" not in tree.nodes
    assert tree.unused_summary() == {"tools": 1, "tokens": 120}


def test_results_without_a_call_are_unlinked_and_do_not_make_a_tool_used():
    tree = tt.build_tree([_leaf("Bash", "d", 2, 10)], [], [_leaf("Bash", "u", 3, 7, call_hash=None),
                                                           _leaf("Ghost", "g", 1, 4, call_hash=None)])
    bash = tree.nodes["tool:Bash"]
    assert bash.unused and bash.total_tokens == 20 + 21 and bash.occurrences == 0
    group = tree.nodes["unlinked:Bash"]
    assert group.total_tokens == 21 and tree.path_to("ures:Bash|u") == ["tool:Bash", "unlinked:Bash", "ures:Bash|u"]
    assert not tree.nodes["tool:Ghost"].unused  # no definition: nothing was carried for nothing


def test_sorting_orders_every_level_and_keeps_structural_children_first():
    tree = tt.build_tree(
        [_leaf("Bash", "d", 1, 10)],
        [_leaf("Bash", "few-big", 1, 50, source="tool:Bash"), _leaf("Bash", "many-small", 5, 2, source="tool:Bash")],
        [_leaf("Bash", "u", 1, 1)],
    )
    keys = lambda sort: [n.key for n in tree.ordered_children("tool:Bash", sort)]  # noqa: E731
    assert keys("occurrences") == ["def:Bash|d", "unlinked:Bash", "inv:Bash|many-small", "inv:Bash|few-big"]
    assert keys("size")[2:] == ["inv:Bash|few-big", "inv:Bash|many-small"]
    assert keys("total")[2:] == ["inv:Bash|few-big", "inv:Bash|many-small"]  # 50 vs 10


# --------------------------------------------------------------------------- fixtures

@pytest.fixture
def db():
    occurrences.clear_membership_cache()
    service.clear_tool_tree_cache()
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    with OrmSession(engine) as session:
        yield session
    occurrences.clear_membership_cache()
    service.clear_tool_tree_cache()


def _session(db, sid="s1"):
    db.add(Session(id=sid, name=sid, started_at=T0, is_active=1))
    db.flush()


def _req(db, rid, seq, *, sid="s1", parent=None, fidelity="complete"):
    db.add(Request(
        id=rid, session_id=sid, session_seq=seq, timestamp=T0 + timedelta(minutes=seq),
        provider="anthropic", endpoint="/v1/messages", tokens_total_input=1, tokens_total_output=1,
        context_fidelity=fidelity, provider_response_id=rid, predecessor_response_id=parent,
    ))
    db.flush()


_positions: dict[str, int] = {}


def _block(db, rid, block_type, content_hash, *, tokens=10, tool=None, call_id=None, source=None,
           direction="input", content=None):
    from contextspy.db.models import BlockContent
    _positions[rid] = _positions.get(rid, -1) + 1
    row = BlockRecord(request_id=rid, direction=direction, position=_positions[rid], block_type=block_type,
                      content_hash=content_hash, token_count=tokens, source_key=source, tool_name=tool,
                      tool_call_id=call_id)
    db.add(row)
    if content is not None:
        db.merge(BlockContent(hash=content_hash, content=content, created_at=T0))
    db.flush()
    return row.id


def _chain(db, count, *, sid="s1"):
    _positions.clear()
    _session(db, sid)
    for index in range(1, count + 1):
        _req(db, f"r{index}", index, sid=sid, parent=f"r{index - 1}" if index > 1 else None)


def _scenario(db):
    """Four requests. Everything below carries over, so occurrences are what the comments say.

    Definitions (r1-r4): Bash 100, Read 50, Notebook 30 (never called).
    Bash: call c1 (10, bash:git) with result x1 (200), r2-r4; call c2 (8, bash:sed) with result x2 (50), r3-r4;
    one result u1 (7) without a call in r4.
    Read: call c3 (6) with result x3 (40) in r3-r4, and the same call text again in r4 with another result x3b (45).
    A user message (1000) in r1 and an *output* copy of c1 (excluded: input blocks only).
    """
    _chain(db, 4)
    ids = {}
    _block(db, "r1", "user_message", "m1", tokens=1000)
    for rid in ("r1", "r2", "r3", "r4"):
        ids[f"dB{rid}"] = _block(db, rid, "tool_definition", "dB", tokens=100, tool="Bash", source="tool:Bash")
        _block(db, rid, "tool_definition", "dR", tokens=50, tool="Read", source="tool:Read")
        _block(db, rid, "tool_definition", "dN", tokens=30, tool="Notebook", source="tool:Notebook")
    for rid in ("r2", "r3", "r4"):
        ids[f"c1{rid}"] = _block(db, rid, "tool_call", "c1", tokens=10, tool="Bash", call_id="t1", source="bash:git",
                                 content='{"command": "git diff --stat"}')
        ids[f"x1{rid}"] = _block(db, rid, "tool_result", "x1", tokens=200, tool="Bash", call_id="t1", source="bash:git",
                                 content="3 files changed")
    for rid in ("r3", "r4"):
        _block(db, rid, "tool_call", "c2", tokens=8, tool="Bash", call_id="t2", source="bash:sed")
        _block(db, rid, "tool_result", "x2", tokens=50, tool="Bash", call_id="t2", source="bash:sed")
        _block(db, rid, "tool_call", "c3", tokens=6, tool="Read", call_id="t3", source="tool:Read")
        ids[f"x3{rid}"] = _block(db, rid, "tool_result", "x3", tokens=40, tool="Read", call_id="t3", source="tool:Read")
    ids["c3again"] = _block(db, "r4", "tool_call", "c3", tokens=6, tool="Read", call_id="t9", source="tool:Read")
    ids["x3b"] = _block(db, "r4", "tool_result", "x3b", tokens=45, tool="Read", call_id="t9", source="tool:Read")
    ids["u1"] = _block(db, "r4", "tool_result", "u1", tokens=7, tool="Bash", call_id="zz", source="tool:Bash")
    ids["out"] = _block(db, "r2", "tool_call", "c1", tokens=10, tool="Bash", call_id="t1", direction="output")
    return ids


def _by_key(rows):
    return {row["key"]: row for row in rows}


def _children(db, node, sources=True, **kw):
    return service.get_tool_tree_children(db, "s1", node, scope="session", sources=sources, **kw)


# --------------------------------------------------------------------------- service numbers

def test_totals_over_a_session(db):
    _scenario(db)
    result = service.get_tool_tree(db, "s1", scope="session")
    tools = _by_key(result["rows"])
    # Bash: defs 400 + git (30 + 600) + sed (16 + 100) + unlinked 7; Read: defs 200 + c3 (18) + x3 (80) + x3b (45)
    assert tools["tool:Bash"]["total_tokens"] == 1153 and tools["tool:Bash"]["occurrence_count"] == 5
    assert tools["tool:Read"]["total_tokens"] == 343 and tools["tool:Read"]["occurrence_count"] == 3
    assert tools["tool:Notebook"]["total_tokens"] == 120 and tools["tool:Notebook"]["occurrence_count"] == 0
    assert result["summary"]["tool_tokens_total"] == 1616
    assert result["summary"]["visible_tokens_total"] == 2616          # includes the user message, not the output block
    assert tools["tool:Bash"]["share_pct"] == round(100 * 1153 / 2616, 1)
    assert result["scope"] == "session" and result["summary"]["scope_request_count"] == 4
    assert [row["key"] for row in result["rows"]] == ["tool:Bash", "tool:Read", "tool:Notebook"]  # occurrences desc


def test_levels_below_a_tool(db):
    _scenario(db)
    bash = _by_key(_children(db, "tool:Bash")["rows"])
    assert list(bash) == ["def:Bash|dB", "unlinked:Bash", "src:Bash|bash:git", "src:Bash|bash:sed"]
    assert (bash["def:Bash|dB"]["size_tokens"], bash["def:Bash|dB"]["occurrence_count"], bash["def:Bash|dB"]["total_tokens"]) \
        == (100, 4, 400)
    assert bash["src:Bash|bash:git"]["total_tokens"] == 630 and bash["unlinked:Bash"]["total_tokens"] == 7
    git = _by_key(_children(db, "src:Bash|bash:git")["rows"])
    inv = git["inv:Bash|c1"]
    assert (inv["size_tokens"], inv["occurrence_count"], inv["total_tokens"], inv["request_count"]) == (10, 3, 630, 3)
    assert inv["child_count"] == 1 and "git diff" in inv["preview"]
    res = _children(db, "inv:Bash|c1")["rows"][0]
    assert (res["key"], res["size_tokens"], res["occurrence_count"], res["total_tokens"]) == ("res:Bash|c1|x1", 200, 3, 600)
    assert res["preview"] == "3 files changed"


def test_without_sources_every_tool_lists_its_invocations_directly(db):
    _scenario(db)
    default = service.get_tool_tree(db, "s1", scope="session")                       # off by default
    shown = service.get_tool_tree(db, "s1", scope="session", sources=True)
    assert [(r["key"], r["total_tokens"]) for r in default["rows"]] == [(r["key"], r["total_tokens"]) for r in shown["rows"]]
    flat = _children(db, "tool:Bash", sources=False)["rows"]
    assert [r["key"] for r in flat] == ["def:Bash|dB", "unlinked:Bash", "inv:Bash|c1", "inv:Bash|c2"]   # no source nodes
    assert {r["key"]: r["source_key"] for r in flat if r["kind"] == "invocation"} == {"inv:Bash|c1": "bash:git", "inv:Bash|c2": "bash:sed"}
    assert next(r for r in flat if r["key"] == "inv:Bash|c1")["total_tokens"] == 630                    # unchanged
    assert [r["key"] for r in _children(db, "tool:Bash", sources=True)["rows"]][2:] == ["src:Bash|bash:git", "src:Bash|bash:sed"]
    assert service.get_tool_tree_children(db, "s1", "src:Bash|bash:git", scope="session") is not None  # the node still exists


def test_focus_without_sources_skips_the_hidden_level_and_a_source_key_resolves_to_its_tool(db):
    ids = _scenario(db)
    f = service.get_tool_tree(db, "s1", scope="session", focus_block=ids["c1r3"])["focus"]
    assert f["path"] == ["tool:Bash", "inv:Bash|c1"] and [level["parent"] for level in f["chain"]] == ["tool:Bash"]
    assert "inv:Bash|c1" in [r["key"] for r in f["chain"][0]["rows"]]
    by_source = service.get_tool_tree(db, "s1", scope="session", focus_node="src:Bash|bash:git")["focus"]
    assert by_source["found"] and by_source["node"] == "tool:Bash"                  # a saved ?node= of a hidden level
    shown = service.get_tool_tree(db, "s1", scope="session", focus_node="src:Bash|bash:git", sources=True)["focus"]
    assert shown["node"] == "src:Bash|bash:git"


def test_single_baseline_tool_lists_invocations_directly_and_merges_the_same_call(db):
    _scenario(db)
    read = _children(db, "tool:Read")["rows"]
    assert [r["key"] for r in read] == ["def:Read|dR", "inv:Read|c3"]
    inv = read[1]
    assert (inv["occurrence_count"], inv["total_tokens"]) == (3, 18 + 80 + 45)
    results = _by_key(_children(db, "inv:Read|c3")["rows"])
    assert results["res:Read|c3|x3"]["total_tokens"] == 80 and results["res:Read|c3|x3b"]["total_tokens"] == 45


def test_unused_tool_has_a_no_calls_node_and_the_header_counts_it(db):
    _scenario(db)
    result = service.get_tool_tree(db, "s1", scope="session")
    notebook = _by_key(result["rows"])["tool:Notebook"]
    assert notebook["unused"] is True and not _by_key(result["rows"])["tool:Bash"]["unused"]
    assert result["summary"]["unused"] == {"tools": 1, "tokens": 120}
    children = _children(db, "tool:Notebook")["rows"]
    assert [(c["key"], c["kind"], c["total_tokens"]) for c in children] == [
        ("def:Notebook|dN", "definition", 120), ("nocalls:Notebook", "nocalls", 120)]


def test_sorting_the_tools(db):
    _scenario(db)
    by = lambda sort: [r["key"] for r in service.get_tool_tree(db, "s1", scope="session", sort=sort)["rows"]]  # noqa: E731
    assert by("occurrences") == ["tool:Bash", "tool:Read", "tool:Notebook"]
    assert by("total") == ["tool:Bash", "tool:Read", "tool:Notebook"]
    with pytest.raises(ValueError):
        service.get_tool_tree(db, "s1", sort="nope")
    git_first = _children(db, "tool:Bash", sort="size")["rows"]
    assert [r["key"] for r in git_first][:2] == ["def:Bash|dB", "unlinked:Bash"]  # structural children stay first


def test_paging_children_reports_what_is_left(db):
    _chain(db, 1)
    for index in range(7):
        _block(db, "r1", "tool_call", f"c{index}", tokens=index + 1, tool="Bash", call_id=f"t{index}", source="tool:Bash")
    first = _children(db, "tool:Bash", limit=3, sort="total")
    assert [r["total_tokens"] for r in first["rows"]] == [7, 6, 5]
    assert (first["total_rows"], first["has_more"]) == (7, True)
    assert first["remaining"] == {"count": 4, "total_tokens": 4 + 3 + 2 + 1, "occurrences": 4}  # the "other (k more)" row
    last = _children(db, "tool:Bash", limit=3, offset=6, sort="total")
    assert [r["total_tokens"] for r in last["rows"]] == [1] and last["has_more"] is False


def test_empty_session_unknown_session_and_unknown_node(db):
    _session(db)
    result = service.get_tool_tree(db, "s1", scope="session")
    assert result["rows"] == [] and result["summary"]["tool_count"] == 0 and result["summary"]["unused"]["tools"] == 0
    assert service.get_tool_tree(db, "nope") is None
    assert service.get_tool_tree_children(db, "s1", "tool:Nope", scope="session") is None
    assert service.get_tool_tree_children(db, "nope", "tool:Nope") is None


def test_a_session_without_tool_blocks_has_an_empty_tree(db):
    _chain(db, 2)
    _block(db, "r1", "user_message", "m", tokens=5)
    result = service.get_tool_tree(db, "s1", scope="session")
    assert result["rows"] == [] and result["summary"]["visible_tokens_total"] == 5


def test_numbers_agree_with_the_hot_spots_page(db):
    _scenario(db)
    tree = service.get_tool_tree(db, "s1", scope="session")
    assert tree  # built
    hot = {row["key"]: row for row in hotspots_service.get_session_hotspots(db, "s1", scope="session", limit=100)["rows"]}
    inv = _by_key(_children(db, "src:Bash|bash:git")["rows"])["inv:Bash|c1"]
    assert (hot["c1"]["total_tokens"], hot["c1"]["occurrence_count"]) == (30, 3)
    assert inv["occurrence_count"] == hot["c1"]["occurrence_count"] and inv["size_tokens"] == hot["c1"]["tokens_per_occurrence"]
    res = _children(db, "inv:Bash|c1")["rows"][0]
    assert (res["total_tokens"], res["occurrence_count"]) == (hot["x1"]["total_tokens"], hot["x1"]["occurrence_count"])
    assert hot["dB"]["total_tokens"] == _by_key(_children(db, "tool:Bash")["rows"])["def:Bash|dB"]["total_tokens"]


def test_hidden_or_empty_content_gets_one_bucket_per_tool(db):
    _chain(db, 2)
    for rid in ("r1", "r2"):
        _block(db, rid, "tool_call", None, tokens=4, tool="Bash", call_id="t1", source="tool:Bash")
        _block(db, rid, "tool_result", None, tokens=9, tool="Bash", call_id="t1", source="tool:Bash")
    rows = _children(db, "tool:Bash")["rows"]
    assert [(r["key"], r["total_tokens"]) for r in rows] == [("inv:Bash|?", 8 + 18)]
    assert _children(db, "inv:Bash|?")["rows"][0]["key"] == "res:Bash|?|?"


# --------------------------------------------------------------------------- scope

def _fork(db):
    """root, a, b, aa, bb (session order); C1 = root, a, aa and C2 = root, b, bb (the latest request is in C2)."""
    _positions.clear()
    _session(db)
    for rid, seq, parent in (("root", 1, None), ("a", 2, "root"), ("b", 3, "root"), ("aa", 4, "a"), ("bb", 5, "b")):
        _req(db, rid, seq, parent=parent)
    ids = {}
    for rid in ("root", "a", "aa", "b", "bb"):
        _block(db, rid, "tool_definition", "dB", tokens=100, tool="Bash", source="tool:Bash")
        _block(db, rid, "tool_definition", "dG", tokens=20, tool="Grep", source="tool:Grep")
    for rid in ("a", "aa"):  # only conversation C1 uses Bash
        ids[f"call{rid}"] = _block(db, rid, "tool_call", "c1", tokens=10, tool="Bash", call_id="t1", source="tool:Bash")
    for rid in ("b", "bb"):  # only conversation C2 uses Grep
        _block(db, rid, "tool_call", "g1", tokens=5, tool="Grep", call_id="t2", source="tool:Grep")
    return ids


def test_scope_switch_and_a_tool_unused_in_one_conversation(db):
    _fork(db)
    default = service.get_tool_tree(db, "s1")                      # auto: two conversations -> the latest one
    assert default["scope"] == "conversation" and len(default["conversations"]) == 2
    c2 = _by_key(default["rows"])
    assert c2["tool:Bash"]["unused"] and not c2["tool:Grep"]["unused"]         # 3 requests: root, b, bb
    assert c2["tool:Bash"]["total_tokens"] == 300 and c2["tool:Grep"]["total_tokens"] == 60 + 10
    other = next(c["key"] for c in default["conversations"] if not c["selected"])
    c1 = _by_key(service.get_tool_tree(db, "s1", scope="conversation", conversation=other)["rows"])
    assert not c1["tool:Bash"]["unused"] and c1["tool:Grep"]["unused"]
    whole = _by_key(service.get_tool_tree(db, "s1", scope="session")["rows"])
    assert not whole["tool:Bash"]["unused"] and not whole["tool:Grep"]["unused"]
    assert whole["tool:Bash"]["total_tokens"] == 500 + 20            # five requests carry the definition; two calls


def test_auto_scope_is_the_whole_session_when_there_is_one_conversation(db):
    _scenario(db)
    result = service.get_tool_tree(db, "s1")
    assert result["scope"] == "session" and result["requested_scope"] == "auto"
    explicit = service.get_tool_tree(db, "s1", scope="conversation")
    assert explicit["scope"] == "conversation" and explicit["summary"]["tool_tokens_total"] == 1616


# --------------------------------------------------------------------------- focus (deep link)

def test_focus_for_each_block_type(db):
    ids = _scenario(db)
    focus = lambda block, **kw: service.get_tool_tree(db, "s1", scope="session", focus_block=block, sources=True, **kw)["focus"]  # noqa: E731
    f = focus(ids["dBr4"])
    assert f["found"] and f["node"] == "def:Bash|dB" and f["path"] == ["tool:Bash", "def:Bash|dB"]
    f = focus(ids["c1r3"])
    assert f["node"] == "inv:Bash|c1" and f["path"] == ["tool:Bash", "src:Bash|bash:git", "inv:Bash|c1"]
    assert [level["parent"] for level in f["chain"]] == ["tool:Bash", "src:Bash|bash:git"]
    assert "inv:Bash|c1" in [r["key"] for r in f["chain"][-1]["rows"]]
    f = focus(ids["x1r2"])
    assert f["node"] == "res:Bash|c1|x1" and f["path"][-2:] == ["inv:Bash|c1", "res:Bash|c1|x1"]
    f = focus(ids["x3b"])                                       # the second result of the merged Read call
    assert f["node"] == "res:Read|c3|x3b" and f["path"] == ["tool:Read", "inv:Read|c3", "res:Read|c3|x3b"]
    f = focus(ids["u1"])
    assert f["node"] == "ures:Bash|u1" and f["path"] == ["tool:Bash", "unlinked:Bash", "ures:Bash|u1"]
    f = focus(ids["out"])                                       # an output block is found through its hash
    assert f["found"] and f["node"] == "inv:Bash|c1"


def test_focus_response_carries_the_first_level_as_rows(db):
    ids = _scenario(db)
    result = service.get_tool_tree(db, "s1", scope="session", focus_block=ids["x3b"])
    assert [r["key"] for r in result["rows"]] == ["tool:Bash", "tool:Read", "tool:Notebook"]
    assert [level["parent"] for level in result["focus"]["chain"]] == ["tool:Read", "inv:Read|c3"]


def test_focus_forces_the_branch_past_the_page_size(db):
    _chain(db, 1)
    for index in range(9):
        _block(db, "r1", "tool_call", f"c{index}", tokens=index + 1, tool="Bash", call_id=f"t{index}", source="tool:Bash")
    target = _block(db, "r1", "tool_call", "tiny", tokens=1, tool="Bash", call_id="tt", source="tool:Bash")
    first = service.get_tool_tree(db, "s1", scope="session", limit=3, sort="total", focus_block=target)
    level = first["focus"]["chain"][0]
    assert level["parent"] == "tool:Bash" and "inv:Bash|tiny" in [r["key"] for r in level["rows"]]
    assert len(level["rows"]) > 3 and level["total_rows"] == 10


def test_focus_outside_the_scope_gives_a_scope_hint(db):
    ids = _fork(db)
    default = service.get_tool_tree(db, "s1")                      # conversation C2: root, b, bb
    c1_key = next(c["key"] for c in default["conversations"] if not c["selected"])
    focus = service.get_tool_tree(db, "s1", focus_block=ids["calla"])["focus"]
    assert focus["found"] is False and focus["reason"] == "outside_scope"
    assert focus["scope_hint"] == {"scope": "conversation", "conversation": c1_key}
    again = service.get_tool_tree(db, "s1", scope="conversation", conversation=c1_key, focus_block=ids["calla"])["focus"]
    assert again["found"] and again["node"] == "inv:Bash|c1"
    assert service.get_tool_tree(db, "s1", scope="session", focus_block=ids["calla"])["focus"]["found"]


def test_focus_by_node_key_for_a_reload_and_unused_only_filter(db):
    _scenario(db)
    focus = service.get_tool_tree(db, "s1", scope="session", focus_node="res:Bash|c1|x1")["focus"]
    assert focus["found"] and focus["path"][0] == "tool:Bash" and focus["path"][-1] == "res:Bash|c1|x1"
    assert service.get_tool_tree(db, "s1", scope="session", focus_node="inv:Nope|x")["focus"] == \
        {"found": False, "reason": "not_in_tree"}
    only = service.get_tool_tree(db, "s1", scope="session", unused_only=True)
    assert [r["key"] for r in only["rows"]] == ["tool:Notebook"] and only["total_rows"] == 1
    assert only["summary"]["tool_count"] == 3                      # the summary does not depend on the filter


def test_a_repeated_tool_call_id_in_one_request_does_not_count_its_result_twice(db):
    _chain(db, 2)
    for rid in ("r1", "r2"):
        first = _block(db, rid, "tool_call", "c1", tokens=10, tool="Bash", call_id="dup", source="tool:Bash")
        _block(db, rid, "tool_call", "c2", tokens=12, tool="Bash", call_id="dup", source="tool:Bash")
        result = _block(db, rid, "tool_result", "x1", tokens=100, tool="Bash", call_id="dup", source="tool:Bash")
    result_row = _by_key(_children(db, "inv:Bash|c1")["rows"])["res:Bash|c1|x1"]
    assert (result_row["occurrence_count"], result_row["total_tokens"]) == (2, 200)   # once per request, not per duplicate
    assert _children(db, "inv:Bash|c2")["rows"] == []                                 # attached to the first call only
    focus = service.get_tool_tree(db, "s1", scope="session", focus_block=result)["focus"]
    assert focus["found"] and focus["node"] == "res:Bash|c1|x1" and first                # the deep link agrees


def test_unnamed_tool_spellings_the_ui_link_depends_on(db):
    """The tool summary calls an unnamed definition ``unknown`` (``ui/src/lib/toolsViewLink.ts`` has no link for it);
    the tree files the same blocks under ``(unknown)``. Update that file if either spelling changes."""
    from contextspy.analysis.blocks import AnalyzedRequest, Block, BlockType, Direction, Usage
    from contextspy.analysis.classifier import per_tool_tokens

    unnamed = Block.make(Direction.INPUT, BlockType.TOOL_DEFINITION, "{}")
    assert unnamed.tool_name is None
    rows = per_tool_tokens(AnalyzedRequest(model="m", input_blocks=[unnamed], output_blocks=[], usage=Usage(), tool_call_map={}))
    assert [row["tool_name"] for row in rows] == ["unknown"]

    _chain(db, 2)
    for rid in ("r1", "r2"):
        _block(db, rid, "tool_definition", "dU", tokens=20, tool=None)
    keys = [row["key"] for row in service.get_tool_tree(db, "s1", scope="session")["rows"]]
    assert keys == ["tool:(unknown)"] and tt.UNKNOWN_TOOL == "(unknown)"


def test_focus_degrades_to_not_in_tree_when_a_level_lacks_the_focused_child(db, monkeypatch):
    ids = _scenario(db)
    ordered = tt.ToolTree.ordered_children
    monkeypatch.setattr(
        tt.ToolTree, "ordered_children",
        lambda self, key, sort: [n for n in ordered(self, key, sort) if not n.key.startswith("inv:")],
    )
    for focus in ({"focus_block": ids["c1r3"]}, {"focus_node": "res:Bash|c1|x1"}):
        result = service.get_tool_tree(db, "s1", scope="session", **focus)
        assert result["focus"] == {"found": False, "reason": "not_in_tree"}
        assert result["rows"]                                   # the first level is still returned


def test_focus_rejects_non_tool_blocks_and_unknown_blocks(db):
    ids = _scenario(db)
    message = db.query(BlockRecord).filter_by(block_type="user_message").one().id
    assert service.get_tool_tree(db, "s1", scope="session", focus_block=message)["focus"] == \
        {"found": False, "reason": "not_a_tool_block"}
    assert service.get_tool_tree(db, "s1", scope="session", focus_block=999999)["focus"]["reason"] == "block_not_found"
    assert ids  # fixture built


def test_numbers_do_not_depend_on_stored_content(db):
    _scenario(db)
    before = service.get_tool_tree(db, "s1", scope="session")["rows"]
    db.execute(text("DELETE FROM block_contents"))
    service.clear_tool_tree_cache()
    after = service.get_tool_tree(db, "s1", scope="session")["rows"]
    assert [(r["key"], r["total_tokens"], r["occurrence_count"]) for r in before] == \
        [(r["key"], r["total_tokens"], r["occurrence_count"]) for r in after]
    res = _children(db, "inv:Bash|c1")["rows"][0]
    assert res["preview"] is None and res["content_purged"] is True


# --------------------------------------------------------------------------- query shape and caching

def test_the_scope_table_is_the_outer_loop(db):
    _chain(db, 30)
    for index in range(1, 31):
        for position in range(40):
            _block(db, f"r{index}", "tool_result", f"h{position % 25}-{index % 3}", tokens=7, tool="Read",
                   call_id=f"t{position}", source="tool:Read")
    # no ANALYZE (real databases have no statistics), and the type index created last, as in existing databases
    db.execute(text("DROP INDEX idx_blocks_type"))
    db.execute(text("CREATE INDEX idx_blocks_type ON blocks (block_type)"))
    scope = occurrences.scope_for_session(db, "s1", "session")
    service._load_scope(db, scope)
    plan = [row[3] for row in db.execute(text(f"EXPLAIN QUERY PLAN {service.MATERIALISE_SQL}"))]
    service._drop_temp(db)
    assert plan[0].startswith("SCAN s"), plan
    assert any("SEARCH b USING INDEX idx_blocks_request" in line for line in plan), plan
    assert not any("idx_blocks_content_hash" in line or line.startswith("SCAN b") for line in plan), plan


def test_statement_count_is_constant_as_requests_grow(db):
    _chain(db, 40)
    for index in range(1, 41):
        _block(db, f"r{index}", "tool_call", "c", tokens=5, tool="Bash", call_id="t", source="tool:Bash")
        _block(db, f"r{index}", "tool_result", "x", tokens=5, tool="Bash", call_id="t", source="tool:Bash")
    statements = []
    event.listen(db.get_bind(), "before_cursor_execute", lambda *a: statements.append(a[2]))

    def count():
        occurrences.clear_membership_cache()
        service.clear_tool_tree_cache()
        statements.clear()
        service.get_tool_tree(db, "s1", scope="session")
        return len(statements)

    first = count()
    for index in range(41, 101):
        _req(db, f"r{index}", index, parent=f"r{index - 1}")
        _block(db, f"r{index}", "tool_call", "c", tokens=5, tool="Bash", call_id="t", source="tool:Bash")
    assert count() == first and first <= 25


def test_temp_tables_are_cleaned_up(db):
    _scenario(db)
    service.get_tool_tree(db, "s1", scope="session")
    names = {row[0] for row in db.execute(text("SELECT name FROM sqlite_temp_master"))}
    assert not names & {"tt_scope", "tt_blocks", "tt_blocks_call"}


def test_sorting_paging_and_focus_reuse_one_built_tree(db, monkeypatch):
    ids = _scenario(db)
    builds = []
    original = service._build
    monkeypatch.setattr(service, "_build", lambda *a: builds.append(a) or original(*a))
    service.get_tool_tree(db, "s1", scope="session")
    service.get_tool_tree(db, "s1", scope="session", sort="total")
    service.get_tool_tree_children(db, "s1", "tool:Bash", scope="session", sort="size")
    service.get_tool_tree(db, "s1", scope="session", focus_block=ids["x1r2"])
    assert len(builds) == 1
    _req(db, "r5", 5, parent="r4")                       # a new request invalidates the entry
    service.get_tool_tree(db, "s1", scope="session")
    assert len(builds) == 2
    service.get_tool_tree(db, "s1", scope="conversation")  # another scope is another entry
    assert len(builds) == 3
    service.get_tool_tree(db, "s1", scope="conversation", sources=True)  # and so is showing the sources
    assert len(builds) == 4


# --------------------------------------------------------------------------- endpoint

@pytest.fixture
def client(tmp_path):
    from contextspy.api.routers import sessions as sessions_router
    from contextspy.db.database import get_db, init_db

    occurrences.clear_membership_cache()
    service.clear_tool_tree_cache()
    init_db(tmp_path / "tool-tree.db")
    with get_db() as session:
        ids = _scenario(session)
    app = FastAPI()
    app.include_router(sessions_router.router, prefix="/api")
    test_client = TestClient(app)
    test_client.ids = ids
    yield test_client
    occurrences.clear_membership_cache()
    service.clear_tool_tree_cache()


def test_endpoints_return_the_tree_children_and_focus(client):
    body = client.get("/api/sessions/s1/tool-tree").json()
    assert body["scope"] == "session" and [r["key"] for r in body["rows"]][0] == "tool:Bash"
    children = client.get("/api/sessions/s1/tool-tree/children", params={"node": "tool:Bash", "scope": "session"}).json()
    assert [r["key"] for r in children["rows"]][2:] == ["inv:Bash|c1", "inv:Bash|c2"]       # sources are off by default
    with_sources = client.get("/api/sessions/s1/tool-tree/children",
                              params={"node": "tool:Bash", "scope": "session", "sources": "true"}).json()
    assert with_sources["rows"][2]["key"] == "src:Bash|bash:git"
    focused = client.get("/api/sessions/s1/tool-tree", params={"scope": "session", "focus_block": client.ids["x1r2"]}).json()
    assert focused["focus"]["node"] == "res:Bash|c1|x1"
    assert json.dumps(focused)  # serialisable


@pytest.mark.parametrize("params", [
    {"scope": "all"}, {"sort": "total_tokens"}, {"limit": 0}, {"limit": 201}, {"focus_block": 0},
])
def test_endpoint_rejects_bad_parameters(client, params):
    assert client.get("/api/sessions/s1/tool-tree", params=params).status_code == 422


def test_endpoints_404(client):
    assert client.get("/api/sessions/nope/tool-tree").status_code == 404
    assert client.get("/api/sessions/s1/tool-tree/children", params={"node": "tool:Nope"}).status_code == 404
    assert client.get("/api/sessions/s1/tool-tree/children").status_code == 422
