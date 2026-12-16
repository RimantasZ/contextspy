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
"""Compare captured workloads against an explicit baseline, using metadata only."""

from sqlalchemy import func, select
from sqlalchemy.orm import Session as OrmSession

from contextspy.analysis.accounting import cached_share_pct
from contextspy.db import crud
from contextspy.db.models import Request, Session


def _sessions(db, baseline_id, session_ids):
    if len(set(session_ids)) != len(session_ids):
        raise ValueError("Duplicate session IDs")
    ids = [baseline_id, *(sid for sid in session_ids if sid != baseline_id)]
    if len(ids) < 2:
        raise ValueError("Include at least one session other than the baseline")
    sessions = {s.id: s for s in db.scalars(select(Session).where(Session.id.in_(ids)))}
    missing = [sid for sid in ids if sid not in sessions]
    if missing:
        raise ValueError(f"Unknown session IDs: {', '.join(missing)}")
    return [sessions[sid] for sid in ids]


def _ratio(value, denominator):
    return value / denominator if denominator else None


def _rounded(value):
    return round(value, 2) if value is not None else None


def _comparison(metrics, baseline=None):
    """Subtract before rounding. Differences of percentages are percentage points."""
    result = {"metrics": {k: _rounded(v) for k, v in metrics.items()}}
    if baseline is not None:
        delta = {
            k: v - baseline[k] if v is not None and baseline[k] is not None else None
            for k, v in metrics.items()
        }
        result["delta"] = {k: _rounded(v) for k, v in delta.items()}
        result["change_pct"] = {
            k: _rounded(100 * diff / baseline[k]) if baseline[k] and diff is not None else None
            for k, diff in delta.items() if not k.endswith("_pct")
        }
    return result


def _session_metrics(rows, stats):
    n = len(rows)
    total = stats["tokens_total_input"]
    # Only use requests with explicit read counts. Cache writes aren't hits.
    reported = [r for r in rows if r.cache_read_tokens is not None and (r.provider_input_tokens or 0) > 0]
    durations = [r.duration_ms for r in rows if r.duration_ms is not None]
    metrics = {
        "request_count": n,
        "tokens_total_input": total,
        "tokens_total_output": stats["tokens_total_output"],
        "input_per_request": _ratio(total, n),
        "output_per_request": _ratio(stats["tokens_total_output"], n),
        "peak_input_tokens": max((r.tokens_total_input for r in rows), default=None),
        "cache_read_pct": cached_share_pct(
            sum(r.cache_read_tokens for r in reported), sum(r.provider_input_tokens for r in reported),
        ),
        "cache_reporting_requests": len(reported),
        "latency_reporting_requests": len(durations),
        "summed_request_ms": sum(durations) if durations else None,
        "latency_p50_ms": stats["latency"]["p50_ms"],
        "latency_p95_ms": stats["latency"]["p95_ms"],
        "error_count": stats["error_count"],
        "unknown_status_count": stats["unknown_status_count"],
        "error_pct": _ratio(100 * stats["error_count"], n - stats["unknown_status_count"]),
    }
    for category, values in stats["by_category"].items():
        metrics[f"{category}_tokens"] = values["tokens"]
        metrics[f"{category}_pct"] = _ratio(100 * values["tokens"], total)
    return metrics


def compare_sessions(db: OrmSession, baseline_id: str, session_ids: list[str]) -> dict:
    sessions = _sessions(db, baseline_id, session_ids)
    baseline = None
    comparisons = []
    for session in sessions:
        rows = list(db.scalars(crud.request_metadata_query().where(Request.session_id == session.id)))
        stats = crud.stats_for_requests(rows)
        metrics = _session_metrics(rows, stats)
        entry = {
            "session": session.to_dict(),
            "by_model": stats["by_model"], "by_agent": stats["by_agent"],
            "by_provider": stats["by_provider"],
            **_comparison(metrics, baseline),
        }
        if session.id == baseline_id:
            baseline = metrics
            reference = entry
        else:
            comparisons.append(entry)
    return {"baseline": reference, "comparisons": comparisons}


def _tool_metrics(row, count):
    definition = row["definition_tokens"] if row else 0
    result = row["result_tokens"] if row else 0
    return {
        "definition_tokens": definition, "result_tokens": result,
        "total_tokens": definition + result,
        "definition_tokens_per_request": _ratio(definition, count),
        "result_tokens_per_request": _ratio(result, count),
        "tokens_per_request": _ratio(definition + result, count),
    }


def compare_tools(
    db: OrmSession, baseline_id: str, session_ids: list[str], limit: int, offset: int,
) -> dict:
    sessions = _sessions(db, baseline_id, session_ids)
    ids = [s.id for s in sessions]
    counts = dict(db.execute(
        select(Request.session_id, func.count()).where(Request.session_id.in_(ids))
        .group_by(Request.session_id)
    ).all())
    tools = {
        sid: {r["tool_name"]: r for r in crud.get_tool_stats(db, session_id=sid)}
        for sid in ids
    }
    names = set().union(*(t.keys() for t in tools.values()))

    def rank(name):
        # A definition increase can mask equally large savings in result tokens.
        base = tools[baseline_id].get(name, {})
        impact = max(
            sum(abs(tools[sid].get(name, {}).get(k, 0) - base.get(k, 0))
                for k in ("definition_tokens", "result_tokens"))
            for sid in ids[1:]
        )
        return -impact, name

    rows = []
    for name in sorted(names, key=rank)[offset:offset + limit]:
        base = tools[baseline_id].get(name)
        baseline = _tool_metrics(base, counts.get(baseline_id, 0))
        comparisons = []
        for sid in ids[1:]:
            row = tools[sid].get(name)
            comparisons.append({
                "session_id": sid, "present": row is not None,
                **_comparison(_tool_metrics(row, counts.get(sid, 0)), baseline),
            })
        rows.append({
            "tool_name": name, "baseline": {"present": base is not None, **_comparison(baseline)},
            "comparisons": comparisons,
        })
    return {
        "baseline_id": baseline_id,
        "sessions": [{"id": s.id, "name": s.name, "status": s.status,
                      "request_count": counts.get(s.id, 0)} for s in sessions],
        "tools": rows, "total_tools": len(names),
        "next_offset": offset + limit if offset + limit < len(names) else None,
    }
