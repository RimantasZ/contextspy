# Copyright 2026 Rimantas Zukaitis
#
# Licensed under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License.
"""Tool tree: how the tools of a scope are used and what they cost (plans/tool-tree.md).

One pass over the tool blocks of the scope (the scope table is the outer loop, the same required query shape as
``hotspots_service.py``) fills a TEMP table. Results are linked to their calls at read time by a self-join on
``(request_id, tool_call_id)`` (no schema change); the leaf groups are aggregated in SQL and rolled up bottom-up by
``analysis/tool_tree.py``. The built tree is cached like the Hot spots aggregate; sorting, paging and the focus
lookup of the deep link run on the cached tree.

Block identity is the content hash; input blocks only (output blocks reappear as input in the next request, so
counting both would double count). Tokens are visible-block tokens.
"""
from __future__ import annotations

import time
from threading import Lock
from typing import Any, NamedTuple

from sqlalchemy import func, select, text
from sqlalchemy.orm import Session as OrmSession

from contextspy.analysis.block_hotspots import POSITION_SHIFT, share_pct, unpack_latest
from contextspy.analysis.tool_tree import (
    KIND_DEFINITION, KIND_INVOCATION, KIND_RESULT, SORTS, UNKNOWN_HASH, UNKNOWN_TOOL, Leaf, Node, ToolTree, build_tree,
    definition_key, invocation_key, result_key, unlinked_result_key,
)
from contextspy.db.block_occurrence_service import SessionScope, scope_for_session
from contextspy.db.hotspots_service import _describe
from contextspy.db.models import BlockRecord, Request, Session

SCOPES = ("auto", "conversation", "session")
DEFAULT_LIMIT = 50
MAX_LIMIT = 200
TOOL_TREE_CACHE_TTL_SECONDS = 60
_CACHE_LIMIT = 8
_TOOL_TYPES = ("tool_definition", "tool_call", "tool_result")

# The statement that materialises the tool blocks of the scope. ``tt_scope`` must stay the outer loop.
MATERIALISE_SQL = (
    "CREATE TEMP TABLE tt_blocks AS "
    "SELECT s.pos AS pos, b.request_id AS rid, b.id AS id, b.block_type AS bt, b.tool_name AS tool_name, "
    "b.tool_call_id AS call_id, b.source_key AS source_key, b.content_hash AS hash, b.token_count AS tokens "
    "FROM tt_scope s CROSS JOIN blocks b ON b.request_id = s.id "
    "WHERE b.direction = 'input' AND b.block_type IN ('tool_definition', 'tool_call', 'tool_result')"
)
_AGG = (
    "COUNT(*) AS occ, COUNT(DISTINCT {rid}) AS reqs, SUM({tokens}) AS total, MAX({tokens}) AS size, "
    f"MIN({{pos}}) AS first_pos, MAX({{pos}} * {POSITION_SHIFT} + {{id}}) AS latest"
)
DEFINITIONS_SQL = (
    "SELECT COALESCE(tool_name, :unknown_tool) AS tool, COALESCE(hash, :unknown_hash) AS h, "
    + _AGG.format(rid="rid", tokens="tokens", pos="pos", id="id")
    + " FROM tt_blocks WHERE bt = 'tool_definition' GROUP BY 1, 2"
)
CALLS_SQL = (
    "SELECT COALESCE(tool_name, :unknown_tool) AS tool, source_key, COALESCE(hash, :unknown_hash) AS h, "
    + _AGG.format(rid="rid", tokens="tokens", pos="pos", id="id")
    + " FROM tt_blocks WHERE bt = 'tool_call' GROUP BY 1, 2, 3"
)
# A result is linked to the call of the same request that has its tool_call_id. (Ids are unique per call; a
# duplicated id inside one request would count its results twice.)
RESULTS_SQL = (
    "SELECT COALESCE(c.tool_name, r.tool_name, :unknown_tool) AS tool, "
    "CASE WHEN c.id IS NULL THEN NULL ELSE COALESCE(c.hash, :unknown_hash) END AS call_hash, "
    "COALESCE(r.hash, :unknown_hash) AS h, "
    + _AGG.format(rid="r.rid", tokens="r.tokens", pos="r.pos", id="r.id")
    + " FROM tt_blocks r LEFT JOIN tt_blocks c ON c.rid = r.rid AND c.call_id = r.call_id AND c.bt = 'tool_call' "
    "WHERE r.bt = 'tool_result' GROUP BY 1, 2, 3"
)
_UNKNOWN = {"unknown_tool": UNKNOWN_TOOL, "unknown_hash": UNKNOWN_HASH}


class _Built(NamedTuple):
    resolved: SessionScope
    tree: ToolTree
    fidelity: dict[str, int]
    visible_tokens: int            # every input block of the scope, tool or not: the denominator of shares
    positions: dict[str, int]      # request id -> position in the scope


_cache: dict[tuple, tuple[float, _Built]] = {}
_cache_lock = Lock()


def clear_tool_tree_cache() -> None:
    with _cache_lock:
        _cache.clear()


def _resolve_scope(db: OrmSession, session_id: str, scope: str, conversation: str | None) -> SessionScope:
    if scope == "session":
        return scope_for_session(db, session_id, "session", with_conversations=True)
    resolved = scope_for_session(db, session_id, "conversation", conversation_key=conversation, with_conversations=True)
    if scope == "auto" and conversation is None and len(resolved.conversations) <= 1:
        # one conversation: it is the whole session (plans/tool-tree.md, resolved question 4)
        return scope_for_session(db, session_id, "session", with_conversations=True)
    return resolved


def _load_scope(db: OrmSession, scope: SessionScope) -> None:
    _drop_temp(db)
    db.execute(text("CREATE TEMP TABLE tt_scope (id TEXT PRIMARY KEY, pos INTEGER NOT NULL) WITHOUT ROWID"))
    rows = [{"id": request.request_id, "pos": position} for position, request in enumerate(scope.requests)]
    for start in range(0, len(rows), 500):
        db.execute(text("INSERT INTO tt_scope (id, pos) VALUES (:id, :pos)"), rows[start:start + 500])


def _drop_temp(db: OrmSession) -> None:
    db.execute(text("DROP TABLE IF EXISTS temp.tt_blocks"))
    db.execute(text("DROP TABLE IF EXISTS temp.tt_scope"))


def _leaf(row: Any, *, source_key: str | None = None, call_hash: str | None = None) -> Leaf:
    return Leaf(
        tool=row.tool, hash=row.h, occurrences=row.occ, requests=row.reqs, total_tokens=row.total or 0,
        size_tokens=row.size or 0, first_pos=row.first_pos, latest_key=row.latest,
        source_key=source_key, call_hash=call_hash,
    )


def _build(db: OrmSession, session_id: str, scope: str, conversation: str | None, sources: bool) -> _Built:
    resolved = _resolve_scope(db, session_id, scope, conversation)
    fidelity: dict[str, int] = {}
    for request in resolved.requests:
        fidelity[request.context_fidelity] = fidelity.get(request.context_fidelity, 0) + 1
    try:
        _load_scope(db, resolved)
        db.execute(text(MATERIALISE_SQL))
        db.execute(text("CREATE INDEX tt_blocks_call ON tt_blocks (rid, call_id)"))
        definitions = [_leaf(r) for r in db.execute(text(DEFINITIONS_SQL), _UNKNOWN)]
        calls = [_leaf(r, source_key=r.source_key) for r in db.execute(text(CALLS_SQL), _UNKNOWN)]
        results = [_leaf(r, call_hash=r.call_hash) for r in db.execute(text(RESULTS_SQL), _UNKNOWN)]
        visible = db.execute(text(
            "SELECT COALESCE(SUM(b.token_count), 0) FROM tt_scope s CROSS JOIN blocks b ON b.request_id = s.id "
            "WHERE b.direction = 'input'"
        )).scalar() or 0
    finally:
        _drop_temp(db)
    return _Built(
        resolved, build_tree(definitions, calls, results, show_sources=sources), fidelity, visible,
        {request.request_id: position for position, request in enumerate(resolved.requests)},
    )


def _built(db: OrmSession, session_id: str, scope: str, conversation: str | None, sources: bool) -> _Built:
    request_count = db.execute(
        select(func.count()).select_from(Request).where(Request.session_id == session_id)
    ).scalar() or 0
    key = (db.get_bind(), session_id, request_count, scope, conversation, sources)
    with _cache_lock:
        cached = _cache.get(key)
        if cached is not None and cached[0] > time.monotonic():
            return cached[1]
    built = _build(db, session_id, scope, conversation, sources)
    now = time.monotonic()  # after the build: a build slower than the TTL must still be reused
    with _cache_lock:
        for old in [k for k in _cache if k[:2] == key[:2] and k[2] != request_count]:
            del _cache[old]  # the session has new requests: its other entries are stale
        _cache.pop(key, None)
        while len(_cache) >= _CACHE_LIMIT:
            del _cache[min(_cache, key=lambda k: _cache[k][0])]
        _cache[key] = (now + TOOL_TREE_CACHE_TTL_SECONDS, built)
    return built


def _occurrence(built: _Built, latest_key: int | None) -> dict | None:
    if latest_key is None:
        return None
    position, block_id = unpack_latest(latest_key)
    requests = built.resolved.requests
    request = requests[position] if 0 <= position < len(requests) else None
    return {
        "request_id": request.request_id if request else None,
        "block_id": block_id,
        "session_seq": request.session_seq if request else None,
    }


def _seq(built: _Built, position: int | None) -> int | None:
    requests = built.resolved.requests
    return requests[position].session_seq if position is not None and 0 <= position < len(requests) else None


def _rows(db: OrmSession, built: _Built, nodes: list[Node]) -> list[dict]:
    """Response rows for nodes; leaves and invocations also get a content preview while the text is stored."""
    pointers = {
        node.key: unpack_latest(node.latest_key)[1]
        for node in nodes if node.latest_key is not None and node.kind in (KIND_INVOCATION, KIND_RESULT, KIND_DEFINITION)
    }
    described = _describe(db, list(pointers.values()))
    rows = []
    for node in nodes:
        info = described.get(pointers.get(node.key, -1), {})
        last_pos = unpack_latest(node.latest_key)[0] if node.latest_key is not None else None
        rows.append({
            "key": node.key,
            "kind": node.kind,
            "label": node.label,
            "tool_name": node.tool,
            "source_key": node.source_key,
            "size_tokens": node.size_tokens,
            "occurrence_count": node.occurrences,
            "request_count": node.requests,
            "total_tokens": node.total_tokens,
            "share_pct": share_pct(node.total_tokens, built.visible_tokens),
            "child_count": node.child_count,
            "unused": node.unused,
            "first_seen_session_seq": _seq(built, node.first_pos),
            "last_seen_session_seq": _seq(built, last_pos),
            "latest": _occurrence(built, node.latest_key),
            "preview": info.get("preview"),
            "content_purged": info.get("content_purged", False),
        })
    return rows


def _page(
    db: OrmSession, built: _Built, parent: str | None, sort: str, offset: int, limit: int, *, unused_only: bool = False,
) -> dict:
    ordered = built.tree.ordered_children(parent, sort)
    if unused_only and parent is None:
        ordered = [node for node in ordered if node.unused]
    page = ordered[offset:offset + limit]
    rest = ordered[offset + limit:]
    return {
        "parent": parent,
        "rows": _rows(db, built, page),
        "total_rows": len(ordered),
        "has_more": bool(rest),
        "remaining": {
            "count": len(rest),
            "total_tokens": sum(n.total_tokens for n in rest),
            "occurrences": sum(n.occurrences for n in rest),
        },
    }


def _scope_hint(db: OrmSession, session_id: str, request_id: str) -> dict:
    anchored = scope_for_session(db, session_id, "conversation", anchor_request_id=request_id, with_conversations=True)
    selected = next((c["key"] for c in anchored.conversations if c["selected"]), None)
    if anchored.scope == "conversation" and selected is not None:
        return {"scope": "conversation", "conversation": selected}
    return {"scope": "session", "conversation": None}


def _focus_key(db: OrmSession, block: BlockRecord) -> str | None:
    """The tree key a block belongs to (by tool and content hash); None for blocks that are not tool blocks."""
    tool = block.tool_name or UNKNOWN_TOOL
    hash_ = block.content_hash or UNKNOWN_HASH
    if block.block_type == "tool_definition":
        return definition_key(tool, hash_)
    if block.block_type == "tool_call":
        return invocation_key(tool, hash_)
    if block.block_type != "tool_result":
        return None
    call = None
    if block.tool_call_id:
        call = db.execute(
            select(BlockRecord.tool_name, BlockRecord.content_hash).where(
                BlockRecord.request_id == block.request_id, BlockRecord.tool_call_id == block.tool_call_id,
                BlockRecord.block_type == "tool_call", BlockRecord.direction == "input",
            ).limit(1)
        ).first()
    if call is None:
        return unlinked_result_key(tool, hash_)
    return result_key(call.tool_name or tool, call.content_hash or UNKNOWN_HASH, hash_)


def _focus_path(db: OrmSession, built: _Built, key: str, sort: str, limit: int) -> dict:
    tree = built.tree
    while tree.nodes[key].hidden and tree.nodes[key].parent is not None:
        key = tree.nodes[key].parent  # a source level that is not shown: focus the tool it belongs to
    path = tree.path_to(key)
    chain = []
    for index, parent in enumerate([None] + path[:-1]):
        child = path[index]
        position = next(i for i, n in enumerate(tree.ordered_children(parent, sort)) if n.key == child)
        # a prefix long enough to contain the focused child: the branch is never cut off by the page size
        chain.append(_page(db, built, parent, sort, 0, max(limit, position + 1)))
    return {"found": True, "node": key, "path": path, "chain": chain}


def _focus_block(db: OrmSession, session_id: str, built: _Built, block_id: int, sort: str, limit: int) -> dict:
    block = db.get(BlockRecord, block_id)
    request = db.get(Request, block.request_id) if block is not None else None
    if block is None or request is None or request.session_id != session_id:
        return {"found": False, "reason": "block_not_found"}
    key = _focus_key(db, block)
    if key is None:
        return {"found": False, "reason": "not_a_tool_block"}
    if key not in built.tree.nodes:
        # Identity is by hash, so an output block is found through its later input occurrences; a block whose
        # request is outside the scope may live in another conversation of the session.
        if block.request_id not in built.positions and built.resolved.scope != "session":
            return {"found": False, "reason": "outside_scope", "scope_hint": _scope_hint(db, session_id, block.request_id)}
        return {"found": False, "reason": "not_in_tree"}
    return _focus_path(db, built, key, sort, limit)


def get_tool_tree(
    db: OrmSession, session_id: str, *, scope: str = "auto", conversation: str | None = None,
    sort: str = "occurrences", limit: int = DEFAULT_LIMIT, focus_block: int | None = None,
    focus_node: str | None = None, unused_only: bool = False, sources: bool = False,
) -> dict | None:
    """The tools of a scope with their totals (and the deep-link focus); None when the session does not exist.

    ``sources`` shows the source level (off by default: invocations then sit directly under their tool).
    ``focus_block`` (a block id, from Request detail) or ``focus_node`` (a node key, from a reload) adds the path to
    expand; a focus overrides ``unused_only``, because the focused tool must be in the first level."""
    if db.get(Session, session_id) is None:
        return None
    if sort not in SORTS:
        raise ValueError(f"unknown sort: {sort}")
    built = _built(db, session_id, scope, conversation, sources)
    focus = None
    if focus_block is not None:
        focus = _focus_block(db, session_id, built, focus_block, sort, limit)
    elif focus_node is not None:
        focus = (_focus_path(db, built, focus_node, sort, limit) if focus_node in built.tree.nodes
                 else {"found": False, "reason": "not_in_tree"})
    chain = focus["chain"] if focus and focus["found"] else None
    top = chain[0] if chain else _page(db, built, None, sort, 0, limit, unused_only=unused_only)
    if focus and focus["found"]:
        focus = {**focus, "chain": chain[1:]}  # the first level is ``rows`` itself
    resolved = built.resolved
    tree = built.tree
    return {
        "scope": resolved.scope,
        "requested_scope": scope,
        "scope_note": resolved.note,
        "sort": sort,
        "conversations": resolved.conversations,
        "summary": {
            "scope_request_count": len(resolved.requests),
            "visible_tokens_total": built.visible_tokens,
            "tool_tokens_total": sum(tree.nodes[k].total_tokens for k in tree.roots),
            "tool_count": len(tree.roots),
            "fidelity_counts": built.fidelity,
            "unused": tree.unused_summary(),
        },
        "rows": top["rows"],
        "total_rows": top["total_rows"],
        "has_more": top["has_more"],
        "remaining": top["remaining"],
        "focus": focus,
    }


def get_tool_tree_children(
    db: OrmSession, session_id: str, node: str, *, scope: str = "auto", conversation: str | None = None,
    sort: str = "occurrences", offset: int = 0, limit: int = DEFAULT_LIMIT, sources: bool = False,
) -> dict | None:
    """One page of a node's children; None when the session or the node does not exist."""
    if db.get(Session, session_id) is None:
        return None
    if sort not in SORTS:
        raise ValueError(f"unknown sort: {sort}")
    built = _built(db, session_id, scope, conversation, sources)
    if node not in built.tree.nodes:
        return None
    return _page(db, built, node, sort, offset, limit)
