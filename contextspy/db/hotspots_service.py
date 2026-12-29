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
"""Hot spots: which blocks, sources or files add up to the most visible tokens in a scope.

One pass over the scope's input blocks fills a TEMP table of per-group aggregates (``aggregate_select``);
rows, totals, summary, the in-context filter, sorting and paging are all derived from that table, and only
the returned rows (at most ``MAX_LIMIT``) cost a second, bounded lookup for their descriptive columns.

**Query shape is a requirement, not a style choice.** The scope table is always the outer loop
(``FROM hs_scope s CROSS JOIN blocks b ON b.request_id = s.id``): left to itself SQLite scans
``idx_blocks_content_hash`` for a ``GROUP BY content_hash`` and is 15-100x slower. A test asserts the plan.
Block identity is the content hash; input blocks only (output blocks reappear as input in the next request,
so counting both would double count). See plans/archive/hot-spots.md.

The result of that pass (``_Aggregate``: the resolved scope, the aggregate rows, the totals) does not depend on
sort, paging or the in-context filter, so it is cached for ``HOTSPOTS_CACHE_TTL_SECONDS`` and invalidated
immediately when the session's request count changes; sorting, filtering and paging then run in Python on the
cached rows (``_page``). In-place edits that keep the request count are invisible to that key: archiving and
deleting a session invalidate it explicitly (``ttl_cache.invalidate_session_caches``); re-analysis (``db-upgrade``
runs in its own process) and lineage changes can lag by the TTL. See plans/hot-spots-cache.md.
"""
from __future__ import annotations

import json
from typing import Any, NamedTuple

from sqlalchemy import func, select, text
from sqlalchemy.orm import Session as OrmSession

from contextspy.analysis.activity import activity_for
from contextspy.analysis.block_hotspots import (
    POSITION_SHIFT, block_label, count_runs, preview_text, share_pct, unpack_latest,
)
from contextspy.db.block_occurrence_service import SessionScope, resolve_scope, scope_for_session
from contextspy.db.models import Request, Session
from contextspy.db.ttl_cache import TtlCache

GROUPS = ("block", "source", "file")
SORTS = ("total_tokens", "occurrences", "size")  # "size": the largest single block first (block grouping; else as total_tokens)
IN_CONTEXT = ("all", "current", "dropped")
MAX_LIMIT = 100
MAX_OFFSET = 1000
HOTSPOTS_CACHE_TTL_SECONDS = 60
_CACHE_LIMIT = 8

_GROUP_KEY = {
    "block": "b.content_hash",
    "source": "COALESCE(b.source_key, 'unknown')",
    "file": "b.file_path",
}
_GROUP_EXTRAS = {
    "block": (
        "MIN(b.token_count) AS tmin, MAX(b.token_count) AS tmax, GROUP_CONCAT(DISTINCT b.block_type) AS types, "
        # Scope positions of every occurrence, for the run count: cheaper than a second lookup by hash,
        # which has to walk the hash index across all sessions.
        "GROUP_CONCAT(s.pos) AS poss"
    ),
    "source": (
        f"COUNT(DISTINCT b.content_hash) AS versions, MAX(b.token_count * {POSITION_SHIFT} + b.id) AS largest_key"
    ),
    "file": (
        "COUNT(DISTINCT b.content_hash) AS versions, "
        "SUM(CASE WHEN b.block_type = 'tool_result' THEN b.token_count ELSE 0 END) AS result_tokens, "
        "SUM(CASE WHEN b.block_type = 'tool_call' THEN b.token_count ELSE 0 END) AS call_tokens"
    ),
}


def aggregate_select(group: str, *, category: str | None = None, block_type: str | None = None,
                     source: str | None = None) -> tuple[str, dict[str, Any]]:
    """The single grouping statement (SQL, parameters). It does not depend on sort, paging or in-context."""
    conditions = ["b.direction = 'input'"]
    params: dict[str, Any] = {}
    if category:
        conditions.append("b.category = :category")
        params["category"] = category
    if block_type:
        # The unary + keeps SQLite off idx_blocks_type: it would walk every block of the type once per request.
        conditions.append("+b.block_type = :block_type")
        params["block_type"] = block_type
    if source:
        conditions.append("COALESCE(b.source_key, 'unknown') = :source")
        params["source"] = source
    sql = (
        f"SELECT {_GROUP_KEY[group]} AS k, COUNT(*) AS occ, COUNT(DISTINCT b.request_id) AS reqs, "
        f"SUM(b.token_count) AS total, MIN(s.pos) AS first_pos, "
        f"MAX(s.pos * {POSITION_SHIFT} + b.id) AS latest_key, {_GROUP_EXTRAS[group]} "
        "FROM hs_scope s CROSS JOIN blocks b ON b.request_id = s.id "
        f"WHERE {' AND '.join(conditions)} GROUP BY 1"
    )
    return sql, params


def _load_scope(db: OrmSession, scope: SessionScope) -> None:
    db.execute(text("DROP TABLE IF EXISTS temp.hs_scope"))
    db.execute(text("DROP TABLE IF EXISTS temp.hs_agg"))
    db.execute(text("CREATE TEMP TABLE hs_scope (id TEXT PRIMARY KEY, pos INTEGER NOT NULL) WITHOUT ROWID"))
    rows = [{"id": request.request_id, "pos": position} for position, request in enumerate(scope.requests)]
    for start in range(0, len(rows), 500):
        db.execute(text("INSERT INTO hs_scope (id, pos) VALUES (:id, :pos)"), rows[start:start + 500])


def _drop_temp(db: OrmSession) -> None:
    db.execute(text("DROP TABLE IF EXISTS temp.hs_agg"))
    db.execute(text("DROP TABLE IF EXISTS temp.hs_scope"))


def _in_clause(prefix: str, values: list) -> tuple[str, dict[str, Any]]:
    names = [f":{prefix}{index}" for index in range(len(values))]
    return ", ".join(names), {f"{prefix}{index}": value for index, value in enumerate(values)}


def describe_blocks(db: OrmSession, block_ids: list[int]) -> dict[int, dict]:
    """Descriptive columns (and a content preview when the text is still stored) for specific block rows."""
    if not block_ids:
        return {}
    names, params = _in_clause("i", block_ids)
    rows = db.execute(text(
        "SELECT b.id, b.request_id, b.content_hash, b.block_type, b.category, b.tool_name, b.source_key, "
        "b.file_path, b.attrs, b.token_count, substr(c.content, 1, 400) AS preview, c.hash IS NOT NULL AS has_content "
        f"FROM blocks b LEFT JOIN block_contents c ON c.hash = b.content_hash WHERE b.id IN ({names})"
    ), params).mappings().all()
    described: dict[int, dict] = {}
    for row in rows:
        try:
            attrs = json.loads(row["attrs"]) if row["attrs"] else {}
        except json.JSONDecodeError:
            attrs = {}
        item_type = attrs.get("provider_item_type")
        described[row["id"]] = {
            "request_id": row["request_id"],
            "block_type": row["block_type"],
            "category": row["category"],
            "tool_name": row["tool_name"],
            "source_key": row["source_key"],
            "activity": activity_for(row["source_key"]),
            "file_path": row["file_path"],
            "label": block_label(
                row["block_type"], tool_name=row["tool_name"], source_key=row["source_key"],
                file_path=row["file_path"], provider_item_type=item_type if isinstance(item_type, str) else None,
            ),
            "preview": preview_text(row["preview"]) if row["has_content"] else None,
            "content_purged": bool(row["content_hash"]) and not row["has_content"],
            "token_count": row["token_count"],
        }
    return described


def _seq(scope: SessionScope, position: int) -> int | None:
    return scope.requests[position].session_seq if 0 <= position < len(scope.requests) else None


def _occurrence(scope: SessionScope, described: dict[int, dict], position: int, block_id: int) -> dict:
    return {
        "request_id": scope.requests[position].request_id if 0 <= position < len(scope.requests) else None,
        "block_id": block_id,
        "session_seq": _seq(scope, position),
    }


def _input_totals(db: OrmSession, scope: SessionScope) -> dict:
    """Request count, summed input tokens and the last request's input tokens of a scope (independent of the filters)."""
    ids = [request.request_id for request in scope.requests]
    tokens: dict[str, int] = {}
    for start in range(0, len(ids), 500):
        chunk = ids[start:start + 500]
        for row in db.execute(select(Request.id, Request.tokens_total_input).where(Request.id.in_(chunk))):
            tokens[row.id] = row.tokens_total_input or 0
    return {
        "request_count": len(ids),
        "input_tokens_total": sum(tokens.values()),
        "latest_input_tokens": tokens.get(ids[-1], 0) if ids else 0,
    }


class _Aggregate(NamedTuple):
    """Everything a response needs that does not depend on sort, paging or the in-context filter."""
    resolved: SessionScope
    fidelity: dict[str, int]
    rows: list[dict]                # aggregate rows with a key (``k IS NOT NULL``); ``poss`` replaced by ``run_count``
    total: int
    occurrences_total: int
    unidentifiable: dict | None
    input_totals: dict              # {"session": ..., "conversation": ... | None}


_cache: TtlCache[_Aggregate] = TtlCache(HOTSPOTS_CACHE_TTL_SECONDS, _CACHE_LIMIT)


def clear_hotspots_cache() -> None:
    _cache.clear()


def _build_aggregate(
    db: OrmSession, session_id: str, group: str, scope: str, conversation: str | None,
    category: str | None, block_type: str | None, source: str | None,
) -> _Aggregate:
    resolved = resolve_scope(db, session_id, scope, conversation)
    fidelity: dict[str, int] = {}
    for request in resolved.requests:
        fidelity[request.context_fidelity] = fidelity.get(request.context_fidelity, 0) + 1

    try:
        _load_scope(db, resolved)
        select_sql, params = aggregate_select(group, category=category, block_type=block_type, source=source)
        db.execute(text(f"CREATE TEMP TABLE hs_agg AS {select_sql}"), params)
        totals = db.execute(text("SELECT COALESCE(SUM(total), 0) AS tokens, COALESCE(SUM(occ), 0) AS occurrences FROM hs_agg")).one()
        unidentifiable = None
        if group == "block":
            row = db.execute(text("SELECT occ, total FROM hs_agg WHERE k IS NULL")).first()
            unidentifiable = {"blocks": row.occ if row else 0, "tokens": row.total if row else 0}
        rows = [dict(r) for r in db.execute(text("SELECT * FROM hs_agg WHERE k IS NOT NULL")).mappings()]
    finally:
        _drop_temp(db)

    if group == "block":
        for row in rows:
            row["run_count"] = count_runs(int(p) for p in row.pop("poss").split(","))

    session_scope = resolved if resolved.scope == "session" else scope_for_session(db, session_id, "session")
    return _Aggregate(
        resolved, fidelity, rows, totals.tokens or 0, totals.occurrences or 0, unidentifiable,
        {
            "session": _input_totals(db, session_scope),
            "conversation": _input_totals(db, resolved) if resolved.scope == "conversation" else None,
        },
    )


def _aggregate(
    db: OrmSession, session_id: str, group: str, scope: str, conversation: str | None,
    category: str | None, block_type: str | None, source: str | None,
) -> _Aggregate:
    request_count = db.execute(
        select(func.count()).select_from(Request).where(Request.session_id == session_id)
    ).scalar() or 0
    key = (db.get_bind(), session_id, request_count, scope, conversation, group, category, block_type, source)
    cached = _cache.get(key)
    if cached is not None:
        return cached
    aggregate = _build_aggregate(db, session_id, group, scope, conversation, category, block_type, source)
    _cache.put(key, aggregate)
    return aggregate


def _page(
    aggregate: _Aggregate, group: str, sort: str, in_context: str, limit: int, offset: int, min_occurrences: int = 0,
) -> tuple[list[dict], int]:
    """The filtered, sorted page of aggregate rows and the number of rows before paging.

    Ordering is the one the SQL used: ``total DESC, occ DESC, k`` (or ``occ DESC, total DESC, k``).
    Python compares strings by code point, which is the byte order SQLite's BINARY collation gives.
    """
    rows = aggregate.rows
    if min_occurrences > 1:
        rows = [r for r in rows if r["occ"] >= min_occurrences]
    if in_context != "all":
        last_position = len(aggregate.resolved.requests) - 1
        if in_context == "current":
            rows = [r for r in rows if r["latest_key"] // POSITION_SHIFT == last_position]
        else:
            rows = [r for r in rows if r["latest_key"] // POSITION_SHIFT < last_position]
    if sort == "size" and group == "block":  # only block rows carry the size of their largest occurrence
        ordered = sorted(rows, key=lambda r: (-r["tmax"], -r["total"], r["k"]))
    elif sort in ("total_tokens", "size"):
        ordered = sorted(rows, key=lambda r: (-r["total"], -r["occ"], r["k"]))
    else:
        ordered = sorted(rows, key=lambda r: (-r["occ"], -r["total"], r["k"]))
    return ordered[offset:offset + limit], len(ordered)


def get_session_hotspots(
    db: OrmSession, session_id: str, *, group: str = "block", scope: str = "conversation",
    conversation: str | None = None, sort: str = "total_tokens", category: str | None = None,
    block_type: str | None = None, source: str | None = None, in_context: str = "all",
    limit: int = 25, offset: int = 0, min_occurrences: int = 0,
) -> dict | None:
    """The ranking described in plans/archive/hot-spots.md; None when the session does not exist."""
    if db.get(Session, session_id) is None:
        return None
    aggregate = _aggregate(db, session_id, group, scope, conversation, category, block_type, source)
    resolved, total = aggregate.resolved, aggregate.total
    last_position = len(resolved.requests) - 1
    page, total_rows = _page(aggregate, group, sort, in_context, limit, offset, min_occurrences)
    pointers = [
        unpack_latest(r["latest_key"])[1] if group != "source" else unpack_latest(r["largest_key"])[1]
        for r in page
    ]
    described = describe_blocks(db, pointers)

    rows: list[dict] = []
    for record, pointer in zip(page, pointers):
        last_pos, block_id = unpack_latest(record["latest_key"])
        latest = _occurrence(resolved, described, last_pos, block_id)
        common = {
            "key": record["k"],
            "occurrence_count": record["occ"],
            "request_count": record["reqs"],
            "total_tokens": record["total"],
            "share_pct": share_pct(record["total"], total),
        }
        info = described.get(pointer, {})
        if group == "block":
            block_types = sorted(set((record["types"] or "").split(","))) if record["types"] else []
            rows.append({
                **common,
                "block_type": info.get("block_type"),
                **({"block_types": block_types} if len(block_types) > 1 else {}),
                "category": info.get("category"),
                "tool_name": info.get("tool_name"),
                "source_key": info.get("source_key"),
                "activity": info.get("activity"),
                "file_path": info.get("file_path"),
                "label": info.get("label"),
                "preview": info.get("preview"),
                "content_purged": info.get("content_purged", False),
                "tokens_per_occurrence": record["tmin"] if record["tmin"] == record["tmax"] else None,
                "first_seen_session_seq": _seq(resolved, record["first_pos"]),
                "last_seen_session_seq": _seq(resolved, last_pos),
                "in_latest_request": last_pos == last_position,
                "run_count": record["run_count"],
                "latest": latest,
            })
        elif group == "source":
            largest_tokens, largest_id = unpack_latest(record["largest_key"])
            largest = {
                "request_id": info.get("request_id"), "block_id": largest_id,
                "session_seq": next(
                    (r.session_seq for r in resolved.requests if r.request_id == info.get("request_id")), None,
                ),
                "token_count": largest_tokens, "label": info.get("label"),
            }
            rows.append({
                **common, "source_key": record["k"], "activity": activity_for(record["k"]),
                "distinct_blocks": record["versions"], "largest": largest,
            })
        else:
            rows.append({
                **common, "file_path": record["k"], "distinct_versions": record["versions"],
                "result_tokens": record["result_tokens"], "call_tokens": record["call_tokens"],
                "first_seen_session_seq": _seq(resolved, record["first_pos"]),
                "last_seen_session_seq": _seq(resolved, last_pos),
                "in_latest_request": last_pos == last_position,
                "latest": latest,
            })

    returned_tokens = sum(row["total_tokens"] for row in rows)
    return {
        "scope": resolved.scope,
        "requested_scope": scope,
        "scope_note": resolved.note,
        "group": group,
        "sort": sort,
        "conversations": resolved.conversations,
        "input_totals": aggregate.input_totals,
        "summary": {
            "scope_request_count": len(resolved.requests),
            "visible_tokens_total": total,
            "occurrences_total": aggregate.occurrences_total,
            "fidelity_counts": aggregate.fidelity,
            "unidentifiable": aggregate.unidentifiable,
            "returned_tokens": returned_tokens,
            "returned_share_pct": share_pct(returned_tokens, total),
        },
        "rows": rows,
        "total_rows": total_rows,
        "has_more": offset + len(rows) < total_rows,
    }
