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

import json
from datetime import datetime, timezone
from typing import Optional

from sqlalchemy import (
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    func,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship

from contextspy.analysis.accounting import cached_share_pct
from contextspy.analysis.activity import activity_for
from contextspy.analysis.tokenizer import TOKENIZER_ID


class Base(DeclarativeBase):
    pass


class Session(Base):
    __tablename__ = "sessions"

    id: Mapped[str] = mapped_column(String, primary_key=True)
    name: Mapped[str] = mapped_column(String, nullable=False)
    started_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    ended_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    is_active: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    next_request_seq: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default="1"
    )
    # Set once by the explicit, one-way archive action (raw bodies and block
    # contents dropped). NULL for every session that has not been archived.
    archived_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)

    requests: Mapped[list["Request"]] = relationship(
        "Request", back_populates="session", passive_deletes=True
    )

    @property
    def status(self) -> str:
        """Lifecycle state: ``archived`` once archived, else ``active`` or ``ended``."""
        return "archived" if self.archived_at else ("active" if self.is_active else "ended")

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "name": self.name,
            "started_at": self.started_at.isoformat(),
            "ended_at": self.ended_at.isoformat() if self.ended_at else None,
            "is_active": bool(self.is_active),
            "archived_at": self.archived_at.isoformat() if self.archived_at else None,
            "status": self.status,
        }


class Request(Base):
    __tablename__ = "requests"

    id: Mapped[str] = mapped_column(String, primary_key=True)
    session_id: Mapped[Optional[str]] = mapped_column(
        String, ForeignKey("sessions.id", ondelete="SET NULL"), nullable=True
    )
    timestamp: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    # Observed invocation start. Historical rows remain NULL; ``timestamp``
    # keeps its compatibility meaning as completion/persistence time.
    started_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    provider: Mapped[str] = mapped_column(String, nullable=False)
    model: Mapped[Optional[str]] = mapped_column(String, nullable=True)
    agent: Mapped[Optional[str]] = mapped_column(String, nullable=True)
    endpoint: Mapped[str] = mapped_column(String, nullable=False)
    duration_ms: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    ttft_ms: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    # Speed estimate ingredients (analysis/timing.py): measured tokens and milliseconds, never
    # rates. ``timing_source`` is "reported" (server timings), "inferred" or "unknown".
    prefill_tokens: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    prefill_ms: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    decode_tokens: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    decode_ms: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    timing_source: Mapped[str] = mapped_column(
        String, nullable=False, default="unknown", server_default="unknown"
    )
    status_code: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    transport: Mapped[str] = mapped_column(
        String, nullable=False, default="http", server_default="http"
    )
    response_transport: Mapped[str] = mapped_column(
        String, nullable=False, default="legacy", server_default="legacy"
    )
    response_reconstructed: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    response_complete: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    capture_error: Mapped[Optional[str]] = mapped_column(Text, nullable=True)  # JSON
    provider_response_id: Mapped[Optional[str]] = mapped_column(String, nullable=True)
    predecessor_response_id: Mapped[Optional[str]] = mapped_column(String, nullable=True)
    invocation_outcome: Mapped[str] = mapped_column(
        String, nullable=False, default="unknown", server_default="unknown"
    )
    context_fidelity: Mapped[str] = mapped_column(
        String, nullable=False, default="complete", server_default="complete"
    )
    context_notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)  # JSON array
    # Source-labelled, one-way digest of an application stream-affinity hint.
    # This is not a provider conversation ID or a raw cache key.
    stream_hint_source: Mapped[Optional[str]] = mapped_column(String, nullable=True)
    stream_hint_digest: Mapped[Optional[str]] = mapped_column(String, nullable=True)

    # Token counts by category
    tokens_system_prompt: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    tokens_tool_definitions: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    tokens_tool_results: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    tokens_file_contents: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    tokens_conversation_history: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    tokens_current_user_message: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    tokens_assistant_prefill: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    tokens_uncategorized: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    tokens_total_input: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    tokens_total_output: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    # Output split: generated text vs. reasoning/thinking (both roll up into tokens_total_output)
    tokens_output_text: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    tokens_output_thinking: Mapped[int] = mapped_column(Integer, nullable=False, default=0)

    # Provider-reported usage
    provider_input_tokens: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    provider_output_tokens: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    provider_reasoning_tokens: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    # Anthropic prompt-cache breakdown (None for non-Anthropic providers)
    cache_read_tokens: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    cache_creation_tokens: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    # Any other provider usage fields not otherwise modelled (JSON)
    usage_extra: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    # Ordinal of this request within its session (1, 2, 3, ...); NULL when session_id is NULL
    session_seq: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)

    # Inferred main purpose of the request (analysis/purpose.py): a coarse, stable enum
    # (user_turn, tool_continuation, compaction, housekeeping, unknown), request-local
    # refinements in ``purpose_detail`` (JSON object) and the derivation version.
    # NULL = not classified (unparsed request, or a database not yet upgraded to v9).
    purpose: Mapped[Optional[str]] = mapped_column(String, nullable=True)
    purpose_detail: Mapped[Optional[str]] = mapped_column(Text, nullable=True)  # JSON
    classifier_version: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)

    # Which encoder produced this row's counts. Rows captured before 0.3.4 read
    # "tiktoken/cl100k_base"; see analysis/tokenizer.py for why it changed.
    tokenizer: Mapped[str] = mapped_column(
        String, nullable=False, default=TOKENIZER_ID
    )

    # Raw content (Nulled after a retention period, if configured)
    raw_request_body: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    # Exact provider-shaped JSON documents used by the analysis adapters.
    canonical_request_body: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    canonical_response_body: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    # Canonical provider response JSON for JSON/SSE/WS captures. The historical
    # name remains for API compatibility; streamed rows are reconstructed before
    # this value is analyzed and persisted.
    raw_response_body: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    # Complete normalized application-level SSE records / WebSocket events.
    response_events: Mapped[Optional[str]] = mapped_column(Text, nullable=True)  # JSON

    session: Mapped[Optional[Session]] = relationship("Session", back_populates="requests")

    def speed_dict(self) -> dict:
        """Prefill/decode speed estimate with its source and, when absent, the reason why."""
        from contextspy.analysis.timing import request_speeds

        prefill, decode = request_speeds(self)
        return {
            "source": self.timing_source,
            "prefill": {"tps": prefill.tps, "tokens": self.prefill_tokens,
                        "ms": self.prefill_ms, "reason": prefill.reason},
            "decode": {"tps": decode.tps, "tokens": self.decode_tokens,
                       "ms": self.decode_ms, "reason": decode.reason},
        }

    def to_dict(self, include_raw: bool = True) -> dict:
        d = {
            "id": self.id,
            "session_id": self.session_id,
            "timestamp": self.timestamp.isoformat(),
            "started_at": self.started_at.isoformat() if self.started_at else None,
            "completed_at": self.timestamp.isoformat(),
            "started_at_source": "observed" if self.started_at else (
                "estimated" if self.duration_ms is not None else "completion_fallback"
            ),
            "provider": self.provider,
            "model": self.model,
            "agent": self.agent,
            "endpoint": self.endpoint,
            "duration_ms": self.duration_ms,
            "ttft_ms": self.ttft_ms,
            "speed": self.speed_dict(),
            "status_code": self.status_code,
            "transport": self.transport,
            "response_transport": self.response_transport,
            "response_reconstructed": bool(self.response_reconstructed),
            "response_complete": bool(self.response_complete),
            "capture_error": json.loads(self.capture_error) if self.capture_error else None,
            "provider_response_id": self.provider_response_id,
            "predecessor_response_id": self.predecessor_response_id,
            "invocation_outcome": self.invocation_outcome,
            "context_fidelity": self.context_fidelity,
            "context_notes": json.loads(self.context_notes) if self.context_notes else [],
            "tokens_system_prompt": self.tokens_system_prompt,
            "tokens_tool_definitions": self.tokens_tool_definitions,
            "tokens_tool_results": self.tokens_tool_results,
            "tokens_file_contents": self.tokens_file_contents,
            "tokens_conversation_history": self.tokens_conversation_history,
            "tokens_current_user_message": self.tokens_current_user_message,
            "tokens_assistant_prefill": self.tokens_assistant_prefill,
            "tokens_uncategorized": self.tokens_uncategorized,
            "tokens_total_input": self.tokens_total_input,
            "tokens_total_output": self.tokens_total_output,
            "tokens_output_text": self.tokens_output_text,
            "tokens_output_thinking": self.tokens_output_thinking,
            "provider_input_tokens": self.provider_input_tokens,
            "provider_output_tokens": self.provider_output_tokens,
            "provider_reasoning_tokens": self.provider_reasoning_tokens,
            "cache_read_tokens": self.cache_read_tokens,
            "cache_creation_tokens": self.cache_creation_tokens,
            "usage_extra": json.loads(self.usage_extra) if self.usage_extra else None,
            "session_seq": self.session_seq,
            "tokenizer": self.tokenizer,
            "purpose": self.purpose,
            "purpose_detail": json.loads(self.purpose_detail) if self.purpose_detail else None,
            "classifier_version": self.classifier_version,
        }
        provider_input = self.provider_input_tokens
        visible_input = self.tokens_total_input
        difference = provider_input - visible_input if provider_input is not None else None
        coverage = (
            visible_input / provider_input * 100
            if provider_input is not None and provider_input > 0
            else None
        )
        cached_share = cached_share_pct(self.cache_read_tokens, provider_input)
        d["context_accounting"] = {
            "visible_input_tokens": visible_input,
            "provider_input_tokens": provider_input,
            "cached_input_tokens": self.cache_read_tokens,
            "cache_write_tokens": self.cache_creation_tokens,
            "unattributed_difference": difference,
            "visible_coverage_pct": coverage,
            "cached_share_pct": cached_share,
        }
        if include_raw:
            d["raw_request_body"] = self.raw_request_body
            d["raw_response_body"] = self.raw_response_body
            d["canonical_request_body"] = self.canonical_request_body
            d["canonical_response_body"] = self.canonical_response_body
            d["request_body"] = self.canonical_request_body or self.raw_request_body
            d["response_body"] = self.canonical_response_body or self.raw_response_body
            d["response_events"] = json.loads(self.response_events) if self.response_events else None
            # Why content may be missing: still stored, removed by an explicit archive, or simply not stored
            # (everything the old time-based purge removed lands here). Not part of list rows (needs the session).
            bodies = (
                self.raw_request_body, self.raw_response_body, self.canonical_request_body,
                self.canonical_response_body, self.response_events,
            )
            if any(body is not None for body in bodies):
                d["content_state"] = "retained"
            elif self.session is not None and self.session.archived_at is not None:
                d["content_state"] = "archived"
            else:
                d["content_state"] = "not_retained"
            d["session_archived_at"] = (
                self.session.archived_at.isoformat()
                if self.session is not None and self.session.archived_at else None
            )
        return d


# Indexes (defined after model for clarity)
Index("idx_requests_session", Request.session_id)
Index("idx_requests_timestamp", Request.timestamp)
Index("idx_requests_provider", Request.provider)
Index("idx_requests_provider_response", Request.provider, Request.provider_response_id)
Index("idx_requests_predecessor_response", Request.predecessor_response_id)
Index("idx_requests_session_purpose", Request.session_id, Request.purpose)
class ToolStat(Base):
    """Per-tool token breakdown — one row per tool name per request."""

    __tablename__ = "tool_stats"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    request_id: Mapped[str] = mapped_column(
        String, ForeignKey("requests.id", ondelete="CASCADE"), nullable=False
    )
    tool_name: Mapped[str] = mapped_column(String, nullable=False)
    definition_tokens: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    result_tokens: Mapped[int] = mapped_column(Integer, nullable=False, default=0)

    def to_dict(self) -> dict:
        return {
            "tool_name": self.tool_name,
            "definition_tokens": self.definition_tokens,
            "result_tokens": self.result_tokens,
        }


Index("idx_tool_stats_request", ToolStat.request_id)
Index("idx_tool_stats_name", ToolStat.tool_name)


class BlockContent(Base):
    """Content-addressed store for block text — one row per unique content string.

    Deduplicates across requests within a session (system prompts, tool
    definitions, and growing conversation history repeat almost verbatim
    turn over turn) and is the basis for future request-diffing.
    """

    __tablename__ = "block_contents"

    hash: Mapped[str] = mapped_column(String, primary_key=True)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime, nullable=False, default=lambda: datetime.now(timezone.utc)
    )


class BlockRecord(Base):
    """One content-part block (system prompt, tool def, message part, tool
    result, tool call, thinking segment, ...) belonging to a request.

    ``content_hash`` points at ``block_contents.hash`` but is not FK-enforced:
    content rows are garbage-collected independently by retention (see
    ``db/database.py: startup_vacuum``), while the block row — hash, type,
    category, token_count — is kept forever.
    """

    __tablename__ = "blocks"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    request_id: Mapped[str] = mapped_column(
        String, ForeignKey("requests.id", ondelete="CASCADE"), nullable=False
    )
    direction: Mapped[str] = mapped_column(String, nullable=False)
    position: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    message_index: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    block_type: Mapped[str] = mapped_column(String, nullable=False)
    category: Mapped[Optional[str]] = mapped_column(String, nullable=True)
    content_hash: Mapped[Optional[str]] = mapped_column(String, nullable=True)
    token_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    tool_name: Mapped[Optional[str]] = mapped_column(String, nullable=True)
    tool_call_id: Mapped[Optional[str]] = mapped_column(String, nullable=True)
    attrs: Mapped[Optional[str]] = mapped_column(Text, nullable=True)  # JSON
    # What produced the block, e.g. "tool:Read", "mcp:github/create_issue", "bash:git"
    # (analysis/sources.py). Persisted because tool-call arguments are purged by archive.
    source_key: Mapped[Optional[str]] = mapped_column(String, nullable=True)
    # Typed path into the canonical request/response JSON the block derives from, as a
    # compact JSON array (e.g. ["messages",3,"content",1]); NULL when unknown.
    json_path: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    # The file a read/edit tool call (and its result) targets; written only via analysis/paths.py.
    # Kept after archive. See plans/archive/file-paths.md.
    file_path: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    def to_dict(
        self,
        content: str | None,
        content_purged: bool,
        linked_call_id: int | None = None,
        linked_definition_id: int | None = None,
        linked_previous_message_id: int | None = None,
        first_seen_session_seq: int | None = None,
    ) -> dict:
        return {
            "id": self.id,
            "direction": self.direction,
            "position": self.position,
            "message_index": self.message_index,
            "block_type": self.block_type,
            "category": self.category,
            "content": content,
            "content_purged": content_purged,
            "token_count": self.token_count,
            "tool_name": self.tool_name,
            "tool_call_id": self.tool_call_id,
            "attrs": json.loads(self.attrs) if self.attrs else {},
            "source_key": self.source_key,
            "activity": activity_for(self.source_key),
            "json_path": json.loads(self.json_path) if self.json_path else None,
            "file_path": self.file_path,
            "linked_call_id": linked_call_id,
            "linked_definition_id": linked_definition_id,
            "linked_previous_message_id": linked_previous_message_id,
            # Earliest session_seq (within the same session) this content_hash
            # was first seen at — null when the request has no session, or the
            # block has no content_hash (e.g. purely structural blocks).
            "first_seen_session_seq": first_seen_session_seq,
        }


Index("idx_blocks_request", BlockRecord.request_id)
Index("idx_blocks_content_hash", BlockRecord.content_hash)
Index("idx_blocks_type", BlockRecord.block_type)
Index("idx_blocks_source_key", BlockRecord.source_key)
Index("idx_blocks_file_path", BlockRecord.file_path)


class SchemaMeta(Base):
    """Key/value store for schema version + pending-data-migration tracking."""

    __tablename__ = "schema_meta"

    key: Mapped[str] = mapped_column(String, primary_key=True)
    value: Mapped[str] = mapped_column(String, nullable=False)
