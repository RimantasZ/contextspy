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
"""Prefill (prompt processing) and decode (generation) speed estimates.

Providers rarely report speeds. Two sources are combined, each stored as the measured ingredients
(tokens and milliseconds), never as a rate, so the quality rules below can change without a rewrite:

* ``reported``: timings the server measured itself (llama.cpp ``timings``, Ollama ``*_duration``).
* ``inferred``: derived from the stored TTFT, duration and token counts.
* ``unknown``: nothing usable.

Inference is a rough estimate. TTFT includes network, queueing and proxy time, so inferred prefill
is a lower bound; the first streamed chunk is not always the first token; output tokens may include
thinking. See ``docs/speed-estimates.md`` and ``plans/token-speed-estimates.md``.
"""
from __future__ import annotations

import json
from dataclasses import dataclass
from typing import Any, Iterable, Mapping

REPORTED = "reported"
INFERRED = "inferred"
UNKNOWN = "unknown"

# --- Quality rules (read time). Constants, not settings. ---
MIN_DECODE_TOKENS = 50
MIN_DECODE_MS = 200
# Inferred decode above this is a burst (the whole response arrived in one or two chunks).
BURST_DECODE_TPS = 400
MIN_INFERRED_PREFILL_TOKENS = 5000
MIN_REPORTED_PREFILL_TOKENS = 500


@dataclass(frozen=True)
class Timing:
    """The stored ingredients of one request's speed estimate."""

    prefill_tokens: int | None = None
    prefill_ms: float | None = None
    decode_tokens: int | None = None
    decode_ms: float | None = None
    source: str = UNKNOWN

    def to_db_fields(self) -> dict[str, Any]:
        return {
            "prefill_tokens": self.prefill_tokens,
            "prefill_ms": self.prefill_ms,
            "decode_tokens": self.decode_tokens,
            "decode_ms": self.decode_ms,
            "timing_source": self.source,
        }


def _number(value: Any) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    return float(value)


def _pair(tokens: Any, ms: float | None) -> tuple[int | None, float | None]:
    n = _number(tokens)
    if n is None or ms is None or n < 0 or ms <= 0:
        return None, None
    return int(n), ms


def reported_timing(payload: Any) -> Timing | None:
    """Timings measured by the server, read from its response payload; ``None`` if absent.

    llama.cpp: ``timings`` with ``prompt_n``/``prompt_ms``/``predicted_n``/``predicted_ms``.
    Ollama: ``prompt_eval_count``/``prompt_eval_duration`` and ``eval_count``/``eval_duration``
    (nanoseconds).
    """
    if not isinstance(payload, Mapping):
        return None
    prefill: tuple[int | None, float | None] = (None, None)
    decode: tuple[int | None, float | None] = (None, None)
    timings = payload.get("timings")
    if isinstance(timings, Mapping):
        prefill = _pair(timings.get("prompt_n"), _number(timings.get("prompt_ms")))
        decode = _pair(timings.get("predicted_n"), _number(timings.get("predicted_ms")))
    else:
        for key in ("prompt_eval_duration", "eval_duration"):
            if key in payload:
                break
        else:
            return None
        pd = _number(payload.get("prompt_eval_duration"))
        ed = _number(payload.get("eval_duration"))
        prefill = _pair(payload.get("prompt_eval_count"), pd / 1e6 if pd is not None else None)
        decode = _pair(payload.get("eval_count"), ed / 1e6 if ed is not None else None)
    if prefill[0] is None and decode[0] is None:
        return None
    return Timing(prefill[0], prefill[1], decode[0], decode[1], REPORTED)


def reported_timing_from_text(text: str | None) -> Timing | None:
    """``reported_timing`` of a response body, parsing it only if it can carry timings."""
    if not text or ('"timings"' not in text and '"eval_duration"' not in text):
        return None
    try:
        return reported_timing(json.loads(text))
    except (ValueError, TypeError):
        return None


def inferred_timing(
    *, input_tokens: int | None, cache_read_tokens: int | None, output_tokens: int | None,
    ttft_ms: int | float | None, duration_ms: int | float | None,
) -> Timing:
    """Estimate from TTFT, duration and token counts. ``input_tokens`` includes cached tokens."""
    prefill: tuple[int | None, float | None] = (None, None)
    if input_tokens is not None and ttft_ms is not None:
        uncached = max(input_tokens - (cache_read_tokens or 0), 0)
        prefill = _pair(uncached, float(ttft_ms))
    decode: tuple[int | None, float | None] = (None, None)
    if output_tokens is not None and ttft_ms is not None and duration_ms is not None:
        decode = _pair(output_tokens, float(duration_ms) - float(ttft_ms))
    if prefill[0] is None and decode[0] is None:
        return Timing()
    return Timing(prefill[0], prefill[1], decode[0], decode[1], INFERRED)


def compute_timing(
    reported: Timing | None, *, input_tokens: int | None, cache_read_tokens: int | None,
    output_tokens: int | None, ttft_ms: int | float | None, duration_ms: int | float | None,
) -> Timing:
    """``reported`` (see ``reported_timing_from_text``) when present, otherwise the inference."""
    if reported is not None:
        return reported
    return inferred_timing(
        input_tokens=input_tokens, cache_read_tokens=cache_read_tokens,
        output_tokens=output_tokens, ttft_ms=ttft_ms, duration_ms=duration_ms,
    )


# ---------------------------------------------------------------------------
# Read-time rules
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class Speed:
    """One displayed value: a rate, or the reason there is none."""

    tps: float | None
    reason: str | None = None


def decode_speed(
    tokens: int | None, ms: float | None, source: str,
) -> Speed:
    if source == UNKNOWN or tokens is None or ms is None:
        return Speed(None, "No timing data")
    if tokens < MIN_DECODE_TOKENS:
        return Speed(None, f"Fewer than {MIN_DECODE_TOKENS} output tokens")
    if source == INFERRED and ms < MIN_DECODE_MS:
        return Speed(None, f"Generation window under {MIN_DECODE_MS} ms (response arrived in a burst)")
    tps = tokens / (ms / 1000)
    if source == INFERRED and tps > BURST_DECODE_TPS:
        return Speed(None, "Response arrived in a burst (implausible rate)")
    return Speed(tps)


def prefill_speed(
    tokens: int | None, ms: float | None, source: str, *, transport: str | None,
    cache_read_known: bool,
) -> Speed:
    if source == UNKNOWN or tokens is None or ms is None:
        return Speed(None, "No timing data")
    if source == REPORTED:
        if tokens < MIN_REPORTED_PREFILL_TOKENS:
            return Speed(None, f"Fewer than {MIN_REPORTED_PREFILL_TOKENS} prompt tokens processed")
        return Speed(tokens / (ms / 1000))
    if transport == "websocket":
        return Speed(None, "Not measurable over WebSocket (first event is not a first token)")
    if not cache_read_known:
        return Speed(None, "Provider does not report cache reads, uncached tokens are unknown")
    if tokens < MIN_INFERRED_PREFILL_TOKENS:
        return Speed(None, f"Fewer than {MIN_INFERRED_PREFILL_TOKENS} uncached tokens (fixed overhead dominates)")
    return Speed(tokens / (ms / 1000))


def request_speeds(row: Any) -> tuple[Speed, Speed]:
    """(prefill, decode) of a ``Request`` row (or anything with the same attributes)."""
    source = row.timing_source or UNKNOWN
    prefill = prefill_speed(
        row.prefill_tokens, row.prefill_ms, source, transport=row.transport,
        cache_read_known=row.cache_read_tokens is not None,
    )
    decode = decode_speed(row.decode_tokens, row.decode_ms, source)
    return prefill, decode


@dataclass(frozen=True)
class SpeedSummary:
    """Session aggregate of one speed kind over the requests that qualified."""

    qualified: int
    total: int
    weighted_tps: float | None  # sum(tokens) / sum(time)
    median_tps: float | None
    reported: int  # qualified requests whose timing came from the server


def summarize(
    rows: Iterable[Any], kind: str,
) -> SpeedSummary:
    """``kind`` is ``"prefill"`` or ``"decode"``."""
    total = 0
    tokens = 0.0
    ms = 0.0
    rates: list[float] = []
    reported = 0
    for row in rows:
        total += 1
        prefill, decode = request_speeds(row)
        speed = prefill if kind == "prefill" else decode
        if speed.tps is None:
            continue
        t = row.prefill_tokens if kind == "prefill" else row.decode_tokens
        m = row.prefill_ms if kind == "prefill" else row.decode_ms
        tokens += t
        ms += m
        rates.append(speed.tps)
        reported += row.timing_source == REPORTED
    rates.sort()
    median = None
    if rates:
        mid = len(rates) // 2
        median = rates[mid] if len(rates) % 2 else (rates[mid - 1] + rates[mid]) / 2
    return SpeedSummary(
        qualified=len(rates), total=total,
        weighted_tps=tokens / (ms / 1000) if ms > 0 else None,
        median_tps=median, reported=reported,
    )
