"""Speed estimates: formulas, read-time rules, reported-timing parsers, v13 backfill, summary."""
import json
from datetime import datetime

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import Session as OrmSession

from contextspy.analysis.timing import (
    INFERRED, REPORTED, UNKNOWN, Timing, compute_timing, decode_speed, inferred_timing,
    prefill_speed, reported_timing, reported_timing_from_text, request_speeds, summarize,
)
from contextspy.db import crud, migrations
from contextspy.db.models import Base, Request, Session

T0 = datetime(2026, 12, 20, 9, 0, 0)


def _inferred(**kw):
    base = dict(input_tokens=20_000, cache_read_tokens=10_000, output_tokens=500,
                ttft_ms=1_000, duration_ms=6_000)
    return inferred_timing(**{**base, **kw})


# --- inference ---------------------------------------------------------------------------------

def test_inference_formulas():
    t = _inferred()
    assert (t.prefill_tokens, t.prefill_ms) == (10_000, 1_000)  # input includes cached tokens
    assert (t.decode_tokens, t.decode_ms) == (500, 5_000)
    assert t.source == INFERRED


@pytest.mark.parametrize("kw", [
    dict(ttft_ms=None, duration_ms=None),
    dict(ttft_ms=None),
    dict(input_tokens=None, output_tokens=None),
])
def test_inference_without_inputs_is_unknown(kw):
    t = _inferred(**kw)
    assert t.source == UNKNOWN
    assert t.to_db_fields()["timing_source"] == "unknown"
    assert t.prefill_tokens is None and t.decode_ms is None


def test_inference_partial_keeps_the_part_that_exists():
    t = _inferred(output_tokens=None)
    assert t.source == INFERRED and t.prefill_tokens == 10_000 and t.decode_tokens is None


@pytest.mark.parametrize("ttft,duration", [(1_000, 1_000), (1_000, 900)])
def test_zero_or_negative_window_gives_no_pair(ttft, duration):
    t = _inferred(ttft_ms=ttft, duration_ms=duration)
    assert t.decode_tokens is None and t.decode_ms is None


def test_cache_read_larger_than_input_does_not_go_negative():
    assert _inferred(input_tokens=100, cache_read_tokens=500).prefill_tokens == 0


# --- reported timings --------------------------------------------------------------------------

LLAMA = {"timings": {"prompt_n": 37, "prompt_ms": 272.0, "predicted_n": 325, "predicted_ms": 7347.0,
                     "cache_n": 78051}, "usage": {}}
OLLAMA = {"prompt_eval_count": 1200, "prompt_eval_duration": 600_000_000,
          "eval_count": 300, "eval_duration": 3_000_000_000, "done": True}


def test_llama_cpp_timings():
    t = reported_timing(LLAMA)
    assert t == Timing(37, 272.0, 325, 7347.0, REPORTED)


def test_ollama_durations_are_nanoseconds():
    t = reported_timing(OLLAMA)
    assert t == Timing(1200, 600.0, 300, 3000.0, REPORTED)


@pytest.mark.parametrize("payload", [
    None, [], {}, {"usage": {"input_tokens": 3}}, {"timings": "nope"}, {"timings": {}},
    {"timings": {"prompt_n": "x", "prompt_ms": None}},
    {"prompt_eval_count": 5},  # no durations: not a timing
    {"timings": {"prompt_n": 5, "prompt_ms": 0, "predicted_n": 5, "predicted_ms": -3}},
])
def test_no_or_malformed_timings(payload):
    assert reported_timing(payload) is None


def test_reported_timing_from_text_skips_parsing_when_it_cannot_match():
    assert reported_timing_from_text(None) is None
    assert reported_timing_from_text("not json but has \"timings\"") is None
    assert reported_timing_from_text(json.dumps({"content": "plain"})) is None
    assert reported_timing_from_text(json.dumps(LLAMA)).source == REPORTED


def test_compute_prefers_reported_then_falls_back():
    kw = dict(input_tokens=20_000, cache_read_tokens=0, output_tokens=500, ttft_ms=1_000,
              duration_ms=6_000)
    assert compute_timing(reported_timing(LLAMA), **kw).prefill_tokens == 37
    assert compute_timing(None, **kw).source == INFERRED


# --- read-time rules (boundaries) --------------------------------------------------------------

@pytest.mark.parametrize("tokens,ms,ok", [
    (49, 5_000, False), (50, 5_000, True), (50, 199, False), (50, 200, True),
])
def test_decode_boundaries_inferred(tokens, ms, ok):
    speed = decode_speed(tokens, ms, INFERRED)
    assert (speed.tps is not None) is ok
    assert ok or speed.reason


def test_decode_burst_is_dropped_when_inferred_but_not_when_reported():
    assert decode_speed(500, 1_000, INFERRED).tps is None  # 500 t/s
    assert "burst" in decode_speed(500, 1_000, INFERRED).reason
    assert decode_speed(400, 1_000, INFERRED).tps == 400  # exactly the limit is kept
    assert decode_speed(500, 1_000, REPORTED).tps == 500  # the server measured it


def test_reported_decode_skips_the_window_rule_but_not_the_token_rule():
    assert decode_speed(60, 100, REPORTED).tps == pytest.approx(600)
    assert decode_speed(49, 100, REPORTED).tps is None


@pytest.mark.parametrize("tokens,ok", [(4_999, False), (5_000, True)])
def test_inferred_prefill_threshold(tokens, ok):
    speed = prefill_speed(tokens, 1_000, INFERRED, transport="http", cache_read_known=True)
    assert (speed.tps is not None) is ok


def test_inferred_prefill_never_over_websocket_or_without_cache_info():
    assert "WebSocket" in prefill_speed(
        50_000, 1_000, INFERRED, transport="websocket", cache_read_known=True).reason
    assert prefill_speed(50_000, 1_000, INFERRED, transport="http", cache_read_known=False).tps is None


@pytest.mark.parametrize("tokens,ok", [(499, False), (500, True)])
def test_reported_prefill_threshold_and_transport_independent(tokens, ok):
    speed = prefill_speed(tokens, 1_000, REPORTED, transport="websocket", cache_read_known=False)
    assert (speed.tps is not None) is ok


def test_unknown_source_has_no_speeds():
    assert decode_speed(500, 1_000, UNKNOWN).reason == "No timing data"
    assert prefill_speed(50_000, 1_000, UNKNOWN, transport="http", cache_read_known=True).tps is None


# --- DB: request speeds, backfill, summary -----------------------------------------------------

@pytest.fixture
def db():
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    with OrmSession(engine) as session:
        yield session


def _req(db, rid, seq, *, transport="http", body=None, **cols):
    cols = {"provider_input_tokens": 30_000, "cache_read_tokens": 10_000,
            "provider_output_tokens": 1_000, "ttft_ms": 2_000, "duration_ms": 12_000, **cols}
    r = Request(id=rid, session_id="s1", session_seq=seq, timestamp=T0, provider="p",
                endpoint="/v1/x", transport=transport, raw_response_body=body, **cols)
    db.add(r)
    db.flush()
    return r


def test_new_row_defaults_to_unknown(db):
    db.add(Session(id="s1", name="s", started_at=T0, is_active=1))
    r = _req(db, "r1", 1)
    assert r.timing_source == UNKNOWN and r.prefill_tokens is None
    prefill, decode = request_speeds(r)
    assert prefill.tps is None and decode.tps is None


def test_backfill_infers_and_reads_reported_and_is_idempotent(db):
    db.add(Session(id="s1", name="s", started_at=T0, is_active=1))
    _req(db, "inferred", 1)
    _req(db, "reported", 2, body=json.dumps(LLAMA))
    _req(db, "nothing", 3, ttft_ms=None, duration_ms=None, provider_input_tokens=None,
         provider_output_tokens=None)
    migrations._migrate_to_v13(db)
    rows = {r.id: r for r in db.query(Request)}
    assert rows["inferred"].timing_source == INFERRED
    assert (rows["inferred"].prefill_tokens, rows["inferred"].prefill_ms) == (20_000, 2_000)
    assert (rows["inferred"].decode_tokens, rows["inferred"].decode_ms) == (1_000, 10_000)
    assert rows["reported"].timing_source == REPORTED and rows["reported"].prefill_tokens == 37
    assert rows["nothing"].timing_source == UNKNOWN

    snapshot = {k: tuple(getattr(v, c) for c in
                         ("prefill_tokens", "prefill_ms", "decode_tokens", "decode_ms", "timing_source"))
                for k, v in rows.items()}
    migrations._migrate_to_v13(db)
    again = {r.id: tuple(getattr(r, c) for c in
                         ("prefill_tokens", "prefill_ms", "decode_tokens", "decode_ms", "timing_source"))
             for r in db.query(Request)}
    assert again == snapshot


def test_backfill_handles_more_rows_than_one_batch(db):
    db.add(Session(id="s1", name="s", started_at=T0, is_active=1))
    for i in range(1, 1_203):
        db.add(Request(id=f"r{i:05d}", session_id="s1", session_seq=i, timestamp=T0, provider="p",
                       endpoint="/x", provider_input_tokens=10, provider_output_tokens=10,
                       ttft_ms=5, duration_ms=50))
    db.flush()
    migrations._migrate_to_v13(db)
    assert db.query(Request).filter(Request.timing_source == UNKNOWN).count() == 0


def test_summary_is_token_weighted_and_counts_qualified(db):
    db.add(Session(id="s1", name="s", started_at=T0, is_active=1))
    # decode 100 t/s over 10k tokens/100 s, and 200 t/s over 100 tokens/0.5 s
    a = _req(db, "a", 1, provider_output_tokens=10_000, ttft_ms=1_000, duration_ms=101_000)
    b = _req(db, "b", 2, provider_output_tokens=100, ttft_ms=1_000, duration_ms=1_500)
    c = _req(db, "c", 3, provider_output_tokens=10)  # too few tokens
    for r in (a, b, c):
        t = inferred_timing(input_tokens=r.provider_input_tokens, cache_read_tokens=r.cache_read_tokens,
                            output_tokens=r.provider_output_tokens, ttft_ms=r.ttft_ms,
                            duration_ms=r.duration_ms)
        for k, v in t.to_db_fields().items():
            setattr(r, k, v)
    s = summarize([a, b, c], "decode")
    assert (s.qualified, s.total) == (2, 3)
    assert s.weighted_tps == pytest.approx(10_100 / 100.5)  # not the mean of 100 and 200
    assert s.median_tps == pytest.approx(150)
    assert s.reported == 0


def test_summary_without_qualifying_requests():
    s = summarize([], "prefill")
    assert (s.qualified, s.total, s.weighted_tps, s.median_tps) == (0, 0, None, None)


def test_trend_response_carries_speed_summary_and_metrics(db):
    db.add(Session(id="s1", name="s", started_at=T0, is_active=1))
    r = _req(db, "r1", 1, provider_output_tokens=1_000, ttft_ms=1_000, duration_ms=11_000)
    for k, v in inferred_timing(
        input_tokens=r.provider_input_tokens, cache_read_tokens=r.cache_read_tokens,
        output_tokens=1_000, ttft_ms=1_000, duration_ms=11_000,
    ).to_db_fields().items():
        setattr(r, k, v)
    db.flush()
    out = crud.get_session_trend(db, "s1")
    assert out["speed"]["decode"]["qualified"] == 1
    assert out["speed"]["decode"]["weighted_tps"] == pytest.approx(100)
    assert out["speed"]["prefill"]["qualified"] == 1  # 20k uncached in 1 s
    (point,) = [p for s in out["series"] for p in s["points"]]
    assert point["values"]["decode_tps"] == pytest.approx(100)
    assert point["values"]["prefill_tps"] == pytest.approx(20_000)
    assert {m["id"]: m["unit"] for m in out["metrics"]}["decode_tps"] == "tps"


def test_request_dict_exposes_speed_and_reasons(db):
    db.add(Session(id="s1", name="s", started_at=T0, is_active=1))
    r = _req(db, "r1", 1, transport="websocket", provider_output_tokens=1_000, ttft_ms=1_000,
             duration_ms=11_000)
    for k, v in inferred_timing(
        input_tokens=30_000, cache_read_tokens=10_000, output_tokens=1_000, ttft_ms=1_000,
        duration_ms=11_000,
    ).to_db_fields().items():
        setattr(r, k, v)
    speed = r.to_dict(include_raw=False)["speed"]
    assert speed["source"] == INFERRED
    assert speed["decode"]["tps"] == pytest.approx(100)
    assert speed["prefill"]["tps"] is None and "WebSocket" in speed["prefill"]["reason"]


def test_capture_stores_reported_and_inferred_timing(tmp_path):
    """The proxy's save path fills the columns: server timings win, otherwise TTFT/duration."""
    from contextspy.db import database
    from contextspy.proxy.addon import ContextSpyAddon

    database.init_db(tmp_path / "capture.db")
    try:
        with database.get_db() as db:
            session_id = crud.create_session(db, "capture").id
        addon = ContextSpyAddon()
        addon._save_request(
            provider="openai", agent="opencode", endpoint="/v1/chat/completions",
            req_body={"model": "local"}, analyzed=None, duration_ms=9_000, ttft_ms=500,
            raw_resp_text=json.dumps(LLAMA), status_code=200, raw_request_body="{}",
            session_id=session_id,
        )
        addon._save_request(
            provider="openai", agent="opencode", endpoint="/v1/chat/completions",
            req_body={"model": "local"}, analyzed=None, duration_ms=9_000, ttft_ms=500,
            raw_resp_text="{}", status_code=200, raw_request_body="{}", session_id=session_id,
        )
        addon._save_request(
            provider="openai", agent="opencode", endpoint="/v1/chat/completions",
            req_body={"model": "local"}, analyzed=None, duration_ms=None,
            raw_resp_text="{}", status_code=200, raw_request_body="{}", session_id=session_id,
        )
        with database.get_db() as db:
            rows = sorted(crud.list_requests(db, session_id=session_id), key=lambda r: r.timestamp)
            got = [(r.timing_source, r.prefill_tokens, r.decode_tokens) for r in rows]
        # no analysis -> no usage tokens, so the inferred rows have no token counts: unknown
        assert got == [(REPORTED, 37, 325), (UNKNOWN, None, None), (UNKNOWN, None, None)]
    finally:
        database.dispose_engine()


def test_capture_infers_timing_from_usage_ttft_and_duration(tmp_path):
    from contextspy.analysis.blocks import AnalyzedRequest, Usage
    from contextspy.db import database
    from contextspy.proxy.addon import ContextSpyAddon

    database.init_db(tmp_path / "infer.db")
    try:
        with database.get_db() as db:
            session_id = crud.create_session(db, "capture").id
        analyzed = AnalyzedRequest(
            model="m", input_blocks=[], output_blocks=[], tool_call_map={},
            usage=Usage(input_tokens=30_000, output_tokens=1_000, cache_read_tokens=10_000),
        )
        ContextSpyAddon()._save_request(
            provider="anthropic", agent="a", endpoint="/v1/messages", req_body={"model": "m"},
            analyzed=analyzed, duration_ms=11_000, ttft_ms=1_000, raw_resp_text="{}",
            status_code=200, raw_request_body="{}", session_id=session_id,
        )
        with database.get_db() as db:
            (r,) = crud.list_requests(db, session_id=session_id)
            got = (r.timing_source, r.prefill_tokens, r.prefill_ms, r.decode_tokens, r.decode_ms)
        assert got == (INFERRED, 20_000, 1_000.0, 1_000, 10_000.0)
    finally:
        database.dispose_engine()
