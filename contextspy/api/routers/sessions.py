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
from __future__ import annotations

import asyncio

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel

from contextspy.api.websocket import ConnectionManager
from contextspy.db import crud, hotspots_service, session_archive, tool_tree_service
from contextspy.db.database import get_db
from contextspy.db.ttl_cache import invalidate_session_caches

router = APIRouter(tags=["sessions"])


def _one_of(values) -> str:
    """A ``Query`` pattern accepting exactly ``values``: the services own the vocabularies, the routes do not retype them."""
    return "^(" + "|".join(values) + ")$"


_ANALYSIS_SCOPE = _one_of(tool_tree_service.SCOPES)  # Hot spots and the tool tree resolve scopes the same way
_HOTSPOT_SORT = _one_of(hotspots_service.SORTS)
_TREE_SORT = _one_of(tool_tree_service.SORTS)


class CreateSessionRequest(BaseModel):
    name: str


class RenameSessionRequest(BaseModel):
    name: str


class SwitchSessionRequest(BaseModel):
    from_session_id: str


def _get_ws() -> ConnectionManager:
    from contextspy.api.main import get_ws_manager
    return get_ws_manager()


@router.post("/sessions")
def create_session(body: CreateSessionRequest):
    warning = None
    with get_db() as db:
        crud.lock_sessions(db)
        active = crud.get_active_session(db)
        if active:
            crud.end_session(db, active.id)
            warning = f"Previous session '{active.name}' was automatically ended."
        session = crud.create_session(db, body.name)
        result = session.to_dict()

    ws = _get_ws()
    if ws.loop:
        asyncio.run_coroutine_threadsafe(
            ws.broadcast({"event": "session_started", "data": result}),
            ws.loop,
        )
    return {"session": result, "warning": warning}


@router.get("/sessions")
def list_sessions():
    with get_db() as db:
        sessions = crud.list_sessions(db)
        return {"sessions": [s.to_dict() for s in sessions]}


@router.get("/sessions/{session_id}")
def get_session(session_id: str):
    with get_db() as db:
        session = crud.get_session(db, session_id)
        if not session:
            raise HTTPException(status_code=404, detail="Session not found")
        stats = crud.get_stats(db, session_id)
        return {"session": session.to_dict(), "stats": stats}


@router.get("/sessions/{session_id}/lineage")
def get_session_lineage(session_id: str):
    """Return the complete, backend-derived invocation graph for one session."""
    with get_db() as db:
        session = crud.get_session(db, session_id)
        if not session:
            raise HTTPException(status_code=404, detail="Session not found")
        with db.begin_nested():
            graph = crud.get_session_lineage_graph(db, session_id)
        return {
            "capture": session.to_dict(),
            "session": session.to_dict(),
            **graph,
            "nodes": crud.annotated_lineage_nodes(graph),
        }


@router.get("/sessions/{session_id}/trend")
def get_session_trend(session_id: str):
    """Per-request metric values (context size, cache hit, TTFT, latency) per conversation."""
    with get_db() as db:
        if not crud.get_session(db, session_id):
            raise HTTPException(status_code=404, detail="Session not found")
        with db.begin_nested():
            return crud.get_session_trend(db, session_id)


@router.get("/sessions/{session_id}/lineage/revision")
def get_session_lineage_revision(session_id: str):
    """Small polling response so diagnostics reloads only when evidence changes."""
    with get_db() as db:
        if not crud.get_session(db, session_id):
            raise HTTPException(status_code=404, detail="Session not found")
        with db.begin_nested():
            return {"revision": crud.get_session_lineage_revision(db, session_id)}


@router.get("/sessions/{session_id}/conversations")
def get_session_conversations(
    session_id: str, group_offset: int = Query(0, ge=0),
    group_limit: int = Query(4, ge=1, le=20), revision: str | None = None,
    group_key: str | None = None,
):
    try:
        with get_db() as db:
            return crud.get_session_conversations(
                db, session_id, group_offset=group_offset,
                group_limit=group_limit, revision=revision, group_key=group_key,
            )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.get("/sessions/{session_id}/conversations/requests")
def get_session_conversation_requests(
    session_id: str, group_key: str, revision: str,
    cursor: str | None = None, limit: int = Query(50, ge=1, le=100),
):
    try:
        with get_db() as db:
            return crud.get_session_conversation_requests(
                db, session_id, group_key, revision=revision, cursor=cursor, limit=limit,
            )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.get("/sessions/{session_id}/hotspots")
def get_session_hotspots(
    session_id: str,
    group: str = Query(default="block", pattern="^(block|source|file)$"),
    scope: str = Query(default="conversation", pattern=_ANALYSIS_SCOPE),
    conversation: str | None = Query(default=None, max_length=512),
    sort: str = Query(default="total_tokens", pattern=_HOTSPOT_SORT),
    category: str | None = Query(default=None, max_length=64),
    block_type: str | None = Query(default=None, max_length=64),
    source: str | None = Query(default=None, max_length=256),
    in_context: str = Query(default="all", pattern="^(all|current|dropped)$"),
    limit: int = Query(default=25, ge=1, le=hotspots_service.MAX_LIMIT),
    offset: int = Query(default=0, ge=0, le=hotspots_service.MAX_OFFSET),
    min_occurrences: int = Query(default=0, ge=0, le=1000),
):
    """Blocks, sources or files of a conversation (or the whole session) ranked by visible tokens carried."""
    if in_context != "all" and group != "block":
        raise HTTPException(status_code=422, detail="in_context applies to the block grouping only")
    with get_db() as db:
        result = hotspots_service.get_session_hotspots(
            db, session_id, group=group, scope=scope, conversation=conversation, sort=sort,
            category=category, block_type=block_type, source=source, in_context=in_context,
            limit=limit, offset=offset, min_occurrences=min_occurrences,
        )
    if result is None:
        raise HTTPException(status_code=404, detail="Session not found")
    return result


@router.get("/sessions/{session_id}/tool-tree")
def get_session_tool_tree(
    session_id: str,
    scope: str = Query(default="auto", pattern=_ANALYSIS_SCOPE),
    conversation: str | None = Query(default=None, max_length=512),
    sort: str = Query(default="occurrences", pattern=_TREE_SORT),
    limit: int = Query(default=tool_tree_service.DEFAULT_LIMIT, ge=1, le=tool_tree_service.MAX_LIMIT),
    focus_block: int | None = Query(default=None, ge=1),
    focus_node: str | None = Query(default=None, max_length=1024),
    unused_only: bool = False,
    sources: bool = False,
):
    """The tools of a conversation (or the whole session) with size and carried-over totals; ``focus_block`` adds the deep-link path."""
    with get_db() as db:
        result = tool_tree_service.get_tool_tree(
            db, session_id, scope=scope, conversation=conversation, sort=sort, limit=limit, focus_block=focus_block,
            focus_node=focus_node, unused_only=unused_only, sources=sources,
        )
    if result is None:
        raise HTTPException(status_code=404, detail="Session not found")
    return result


@router.get("/sessions/{session_id}/tool-tree/children")
def get_session_tool_tree_children(
    session_id: str,
    node: str = Query(max_length=1024),
    scope: str = Query(default="auto", pattern=_ANALYSIS_SCOPE),
    conversation: str | None = Query(default=None, max_length=512),
    sort: str = Query(default="occurrences", pattern=_TREE_SORT),
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=tool_tree_service.DEFAULT_LIMIT, ge=1, le=tool_tree_service.MAX_LIMIT),
    sources: bool = False,
):
    """One page of the children of a tool tree node."""
    with get_db() as db:
        result = tool_tree_service.get_tool_tree_children(
            db, session_id, node, scope=scope, conversation=conversation, sort=sort, offset=offset, limit=limit,
            sources=sources,
        )
    if result is None:
        raise HTTPException(status_code=404, detail="Session or node not found")
    return result


@router.get("/sessions/{session_id}/sequence")
def get_session_sequence(
    session_id: str, revision: str | None = None,
    cursor: str | None = None, limit: int = Query(15, ge=1, le=100),
):
    try:
        with get_db() as db:
            return crud.get_session_sequence(db, session_id, revision=revision,
                                             cursor=cursor, limit=limit)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.get("/sessions/{session_id}/sequence/{request_id}/context")
def get_session_request_context(session_id: str, request_id: str,
                                revision: str | None = None):
    try:
        with get_db() as db:
            return crud.get_session_request_context(db, session_id, request_id,
                                                    revision=revision)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.post("/sessions/{session_id}/end")
def end_session(session_id: str):
    with get_db() as db:
        session = crud.end_session(db, session_id)
        if not session:
            raise HTTPException(status_code=404, detail="Session not found")
        result = session.to_dict()

    ws = _get_ws()
    if ws.loop:
        asyncio.run_coroutine_threadsafe(
            ws.broadcast({"event": "session_ended", "data": result}),
            ws.loop,
        )
    return {"session": result}


def _resume(session_id: str, from_session_id: str | None) -> dict:
    """Reopen (``from_session_id`` is None) or switch to an ended session, then broadcast."""
    warning = None
    ended = None
    try:
        # The database commit must happen before archiving is allowed to start again.
        with session_archive.excluding_archive(session_id):
            with get_db() as db:
                crud.lock_sessions(db)
                session = previous = None
                if from_session_id is None:
                    session = crud.reopen_session(db, session_id)
                else:
                    outcome = crud.switch_session(db, session_id, from_session_id)
                    if outcome:
                        session, previous = outcome
                if session is None:
                    raise HTTPException(status_code=404, detail="Session not found")
                result = session.to_dict()
                if previous:
                    ended = previous.to_dict()
                    warning = f"Previous session '{previous.name}' was ended."
    except session_archive.ArchiveInProgress:
        raise HTTPException(status_code=409, detail="This session is being archived")
    except crud.ResumeRefused as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc

    ws = _get_ws()
    if ws.loop:
        events = [("session_ended", ended)] if ended else []
        for event, data in [*events, ("session_reopened", result)]:
            asyncio.run_coroutine_threadsafe(
                ws.broadcast({"event": event, "data": data}),
                ws.loop,
            )
    return {"session": result, "warning": warning}


@router.post("/sessions/{session_id}/reopen")
def reopen_session(session_id: str):
    """Make an ended session active again; refused while any session is active."""
    return _resume(session_id, None)


@router.post("/sessions/{session_id}/switch")
def switch_session(session_id: str, body: SwitchSessionRequest):
    """End the named active session and make an ended session active again."""
    return _resume(session_id, body.from_session_id)


@router.post("/sessions/{session_id}/archive")
def archive_session(session_id: str):
    """Remove the session's raw payloads and block text (one-way). Ended sessions only; repeatable."""
    from contextspy.db.database import get_engine

    try:
        with get_db() as db:
            outcome = session_archive.archive_session_data(db, session_id)
            session = outcome["session"].to_dict()
    except session_archive.SessionNotFound:
        raise HTTPException(status_code=404, detail="Session not found")
    except session_archive.SessionStillActive:
        raise HTTPException(status_code=409, detail="End the session before archiving it")
    except session_archive.ArchiveInProgress:
        raise HTTPException(status_code=409, detail="This session is already being archived")
    invalidate_session_caches(session_id)  # after the commit: the cached analyses were built from the old blocks

    space = session_archive.reclaim_space(get_engine())
    ws = _get_ws()
    if ws.loop:
        asyncio.run_coroutine_threadsafe(
            ws.broadcast({"event": "session_archived", "data": session}),
            ws.loop,
        )
    return {
        "session": session,
        "freed": outcome["freed"],
        "space": space,
        "already_archived": outcome["already_archived"],
    }


@router.delete("/sessions/{session_id}")
def delete_session(session_id: str, delete_requests: bool = False):
    with get_db() as db:
        if delete_requests:
            ok = crud.delete_session_with_requests(db, session_id)
        else:
            ok = crud.delete_session(db, session_id)
    invalidate_session_caches(session_id)
    if not ok:
        raise HTTPException(status_code=404, detail="Session not found")
    return {"deleted": session_id}


@router.patch("/sessions/{session_id}")
def rename_session(session_id: str, body: RenameSessionRequest):
    name = body.name.strip()
    if not name:
        raise HTTPException(status_code=422, detail="Name must not be empty")
    with get_db() as db:
        session = crud.rename_session(db, session_id, name)
        if not session:
            raise HTTPException(status_code=404, detail="Session not found")
        return {"session": session.to_dict()}
