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
"""DB side of "where does this block occur": scope selection and row loading.

The aggregation itself is ``analysis/block_occurrences.py``. Conversation membership comes from the
existing lineage analysis (``crud.get_session_lineage_graph`` and the helpers behind the ``C<n>`` request
codes); nothing here defines membership itself.

Building or even revalidating the lineage graph costs seconds on long sessions (the revision check
hashes every block row), which is too slow to pay on every block selection. The membership of one session is
therefore kept for ``MEMBERSHIP_TTL_SECONDS`` and invalidated immediately when the session's request count changes,
so a live session is at most a minute behind on in-place lineage edits and never behind on new requests.
"""
from __future__ import annotations

from typing import NamedTuple

from sqlalchemy import select
from sqlalchemy.orm import Session as OrmSession

from contextspy.analysis.activity import activity_for
from contextspy.analysis.block_occurrences import OccurrenceIndex, OccurrenceRow, ScopeRequest
from contextspy.db import crud
from contextspy.db.models import BlockRecord, Request
from contextspy.db.ttl_cache import TtlCache

MEMBERSHIP_TTL_SECONDS = 60
_MEMBERSHIP_CACHE_LIMIT = 8


class _Membership(NamedTuple):
    groups: dict[str, frozenset[str]]       # conversation key -> request ids that belong to it
    filed_under: dict[str, str | None]      # request id -> key of the conversation it is filed under
    codes: dict[str, str]                   # request id -> "C<n>" / "AUX"
    auxiliary: frozenset[str]
    group_codes: dict[str, str]             # conversation key -> "C<n>" (same numbering as ``codes``)


_cache: TtlCache[_Membership] = TtlCache(MEMBERSHIP_TTL_SECONDS, _MEMBERSHIP_CACHE_LIMIT)


def clear_membership_cache() -> None:
    _cache.clear()


def _membership(db: OrmSession, session_id: str, request_count: int) -> _Membership:
    key = (db.get_bind(), session_id, request_count)
    cached = _cache.get(key)
    if cached is not None:
        return cached

    graph = crud.get_session_lineage_graph(db, session_id)
    auxiliary = frozenset((graph.get("auxiliary") or {}).get("request_ids", []))
    code_for = crud._conversation_code_resolver(graph)
    nodes = {node["request_id"]: node for node in graph["nodes"] if not node["external"]}
    membership = _Membership(
        groups={
            group["key"]: frozenset(rid for rid in group["request_ids"] if rid in nodes)
            for group in graph["conversations"]
        },
        filed_under={rid: crud._node_group_key(node, auxiliary) for rid, node in nodes.items()},
        codes={rid: code_for(node) for rid, node in nodes.items()},
        auxiliary=auxiliary,
        group_codes={group["key"]: f"C{index}" for index, group in enumerate(graph["conversations"], 1)},
    )
    _cache.put(key, membership)
    return membership


class SessionScope(NamedTuple):
    requests: list[ScopeRequest]            # the scope's requests in order
    scope: str                              # the scope actually used: "conversation" | "session"
    note: str | None                        # why it differs from the one asked for
    conversations: list[dict]               # key, code, request_count, selected (empty unless asked for)


def scope_for_session(
    db: OrmSession, session_id: str, scope: str, *,
    anchor_request_id: str | None = None, conversation_key: str | None = None,
    with_conversations: bool = False,
) -> SessionScope:
    """The ordered requests of a session or one of its conversations.

    ``conversation_key`` names a conversation explicitly; otherwise the conversation ``anchor_request_id``
    is filed under is used, and with neither, the one the session's latest request is filed under.
    Anything that cannot be resolved (auxiliary anchor, unknown key) falls back to the whole session
    with a note. ``with_conversations`` also builds the membership for the session scope, which is
    slow on a cold cache, so callers that do not need the list leave it off.
    """
    rows = db.execute(
        select(Request.id, Request.session_seq, Request.timestamp, Request.context_fidelity)
        .where(Request.session_id == session_id)
    ).all()
    # Same order as the dashboard's request sequence (session_seq, completion time, id).
    ordered = sorted(rows, key=lambda r: (r.session_seq if r.session_seq is not None else -1, r.timestamp, r.id))

    note: str | None = None
    effective = "session"
    members: frozenset[str] | None = None
    codes: dict[str, str] = {}
    selected_key: str | None = None
    membership = _membership(db, session_id, len(rows)) if (scope == "conversation" or with_conversations) and rows else None
    if scope == "conversation" and membership is not None:
        anchor = anchor_request_id or ordered[-1].id
        key = conversation_key if conversation_key is not None else membership.filed_under.get(anchor)
        if conversation_key is None and anchor in membership.auxiliary:
            note = "auxiliary_request"
        elif key is None or key not in membership.groups:
            note = "conversation_unavailable"
        else:
            effective, members, codes, selected_key = "conversation", membership.groups[key], membership.codes, key
    conversations = [
        {"key": key, "code": membership.group_codes.get(key), "request_count": len(ids), "selected": key == selected_key}
        for key, ids in membership.groups.items()
    ] if membership is not None and with_conversations else []
    return SessionScope(
        [
            ScopeRequest(row.id, row.session_seq, codes.get(row.id), row.context_fidelity)
            for row in ordered if members is None or row.id in members
        ],
        effective, note, conversations,
    )


def resolve_scope(db: OrmSession, session_id: str, scope: str, conversation: str | None = None) -> SessionScope:
    """``scope_for_session`` for the analysis pages, with the conversation list, and one extra scope.

    ``auto`` is the whole session when it has a single conversation, otherwise the latest conversation (or the
    one named by ``conversation``). ``conversation`` and ``session`` behave as in ``scope_for_session``.
    """
    if scope == "session":
        return scope_for_session(db, session_id, "session", with_conversations=True)
    resolved = scope_for_session(db, session_id, "conversation", conversation_key=conversation, with_conversations=True)
    if scope == "auto" and conversation is None and len(resolved.conversations) <= 1:
        return scope_for_session(db, session_id, "session", with_conversations=True)
    return resolved


def _scope_requests(db: OrmSession, request: Request, scope: str) -> tuple[list[ScopeRequest], str, str | None]:
    """The ordered requests of the scope, the scope actually used, and a reason when it differs from the one asked for."""
    if request.session_id is None:
        only = ScopeRequest(request.id, request.session_seq, None, request.context_fidelity)
        return [only], "request", "no_session"
    resolved = scope_for_session(db, request.session_id, scope, anchor_request_id=request.id)
    return resolved.requests, resolved.scope, resolved.note


def _index(db: OrmSession, request_id: str, block_id: int, scope: str):
    request = db.get(Request, request_id)
    block = db.get(BlockRecord, block_id)
    if request is None or block is None or block.request_id != request_id:
        return None
    scope_requests, effective, note = _scope_requests(db, request, scope)

    if block.direction != "input" or block.content_hash is None:
        # No cross-request identity (output block, or content that is hidden/empty): just this block.
        rows = [OccurrenceRow(request_id, block.id, block.token_count)]
        kind = "none"
    else:
        query = (
            select(BlockRecord.id, BlockRecord.request_id, BlockRecord.token_count)
            .where(BlockRecord.content_hash == block.content_hash, BlockRecord.direction == "input")
        )
        if request.session_id is None:
            query = query.where(BlockRecord.request_id == request.id)
        else:
            query = query.join(Request, Request.id == BlockRecord.request_id).where(
                Request.session_id == request.session_id
            )
        rows = [OccurrenceRow(r.request_id, r.id, r.token_count) for r in db.execute(query).all()]
        kind = "content_hash"

    index = OccurrenceIndex(scope_requests, rows, current_request_id=request_id, current_block_id=block_id)
    identity = {
        "kind": kind,
        "block_type": block.block_type,
        "tool_name": block.tool_name,
        "source_key": block.source_key,
        "activity": activity_for(block.source_key),
    }
    return index, identity, effective, note


def get_block_occurrences(db: OrmSession, request_id: str, block_id: int, scope: str) -> dict | None:
    """Summary of where the block occurs; None when the request/block pair does not exist."""
    found = _index(db, request_id, block_id, scope)
    if found is None:
        return None
    index, identity, effective, note = found
    return {
        "scope": effective,
        "requested_scope": scope,
        "scope_note": note,
        "identity": identity,
        "ranges": index.runs(),
        "requests_sample": index.sample(),
        "totals": index.totals(),
    }


def list_block_occurrence_requests(
    db: OrmSession, request_id: str, block_id: int, scope: str,
    from_position: int, to_position: int, limit: int,
) -> dict | None:
    found = _index(db, request_id, block_id, scope)
    if found is None:
        return None
    index, _identity, effective, _note = found
    entries, has_more = index.entries(from_position, to_position, limit)
    return {"scope": effective, "requests": entries, "has_more": has_more}


__all__ = [
    "get_block_occurrences", "list_block_occurrence_requests", "clear_membership_cache", "scope_for_session", "resolve_scope",
    "SessionScope",
]
