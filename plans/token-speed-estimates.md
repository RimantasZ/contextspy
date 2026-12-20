# Prefill and generation speed estimates (issue #79)

Status: **plan, nothing implemented**. Written 2026-12-20. Review it before building.

## Goal

Show, for each request and for a whole session (token-weighted average, median, trend), an estimate
of:

- **generation (decode) speed**, tokens per second;
- **prompt processing (prefill) speed**, tokens per second.

Neither is a field of the request/response data of most providers, so the plan combines two sources:
timings that the server reports (llama.cpp `timings`, Ollama durations) and an inference from data we
already store (`ttft_ms`, `duration_ms`, token counts). Every value says which one it is.

## What exists today

- `requests.ttft_ms`, `requests.duration_ms` (`proxy/addon.py`), token columns (`provider_input_tokens`,
  `cache_read_tokens`, `cache_creation_tokens`, `provider_output_tokens`, `provider_reasoning_tokens`).
- `db/trend_service.py` has a `METRICS` registry (TTFT, latency are in it); the session screen already
  draws it.
- `provider_input_tokens` is the **total** input (it includes cache reads and writes), so
  `uncached = provider_input_tokens - cache_read_tokens`.

## Measurements behind the rules

Taken 2026-12-20 on a scratch copy of the author's DB (backup API, live DB untouched). The DB is one
sample: 9,504 requests, 7,792 with a TTFT, mostly Codex. The numbers justify the *rules*, not a
provider-specific design. Fixtures for tests must be anonymised and synthetic.

### Decode

`out / ((duration_ms - ttft_ms) / 1000)`.

| Group (streamed) | Decode p5 / p50 / p95 | Bursts (>400 t/s) |
|---|---|---|
| Anthropic Sonnet | 64 / 134 / 206 | 33 of 1,984 |
| Anthropic Haiku | 182 / 235 / 276 | 0 |
| Local llama.cpp (9B) | 2 / 47 / 61 | 0 |
| Codex WebSocket (several models) | 12-15 / 35-42 / 52-77 | 1 and 19 |

Medians are plausible. The failures are **bursts**: the whole response arrives in one or two chunks, the
window `duration - ttft` is about 0 and the rate is absurd (observed 23,000 and 453,000 t/s; 144 of 2,203
Sonnet requests have a window under 50 ms). Filtering on output >= 50 tokens and window >= 200 ms
removes most, not all. Codex has many requests with 0 output tokens (warm-ups or incomplete captures).

### Prefill

`uncached / (ttft_ms / 1000)`.

- Anthropic, large uncached input: plausible (cold 418k-token request: 11.9 s, 35k t/s; Haiku
  15-30k uncached: 20-50k t/s).
- Anthropic, small uncached input: fixed overhead of 0.5-1 s dominates, values of 100-500 t/s. Needs a
  threshold (about 5k uncached tokens).
- Codex WebSocket: `first_event_ts` is the first event of any kind, so TTFT is 150-600 ms whatever
  the prompt size. Observed prefill up to 1.77M t/s. Not usable.
- Local servers: the server reuses its prompt cache without reporting it in `cache_read_tokens`
  (observed 85k-163k t/s on a 9B model). Not usable when inferred.
- Not verified: whether Anthropic's `message_start` is sent after prefill. The cold-request TTFT
  suggests it is. Check by stamping the first `content_block_delta` on a few real requests.

### Reported timings versus inference (llama.cpp)

71 of 78 local requests carry `timings` (`prompt_n`, `prompt_ms`, `prompt_per_second`, `predicted_n`,
`predicted_ms`, `predicted_per_second`, `cache_n`). Inferred/reported ratio:

| | p10 | p50 | p90 |
|---|---|---|---|
| decode (n=71) | 0.2 | 1.00 | 1.01 |
| prefill, `prompt_n` >= 500 (n=43) | 0.92 | 1.00 | 3.85 |

So inference is right at the median and wrong in a tail: queueing, model swap or a shared slot add time
between the first chunk and the end that is not generation (example: reported 13 t/s, inferred 0.6 t/s).
Where the server reports timings, use them.

## Design

### 1. Columns on `requests` (one schema for every provider)

All nullable, additive.

| Column | Reported | Inferred |
|---|---|---|
| `prefill_tokens` | `prompt_n` | `provider_input_tokens - cache_read_tokens` |
| `prefill_ms` | `prompt_ms` | `ttft_ms` |
| `decode_tokens` | `predicted_n` | `provider_output_tokens` |
| `decode_ms` | `predicted_ms` | `duration_ms - ttft_ms` |
| `timing_source` | `reported` | `inferred` (NULL when no input is available) |

The columns hold the measured ingredients, not rates. Rates and session aggregates are derived
(`SUM(tokens) / SUM(ms)`), which gives the token-weighted session average and needs no rewrite when a
rule changes. Inferred values duplicate existing columns; this is accepted so every query and the
backfill use one path.

### 2. Quality rules (applied at read time, not stored)

| Value | Shown only if |
|---|---|
| decode | `decode_tokens >= 50` and `decode_ms >= 200`; rows above about 400 t/s are flagged as bursts and left out of aggregates |
| prefill, inferred | `prefill_tokens >= 5000`, HTTP transport, provider reports cache reads |
| prefill, reported | `prefill_tokens >= 500` (the server measured it) |
| any, WebSocket transport (Codex) | decode only, never prefill |

Thresholds are constants in one module so they can be tuned. Values that fail a rule show as "n/a" with a
tooltip naming the rule, not as a number.

### 3. Capture

- `proxy/` stores the five columns when the request row is written (HTTP and WebSocket paths).
- Reported-timing parsers are small registered plug-ins, one per provider shape: llama.cpp `timings`
  first, Ollama (`prompt_eval_count`, `prompt_eval_duration`, `eval_count`, `eval_duration`) second.
  Anything not parsed falls back to `inferred`. Each parser needs fixtures; do not add a parser for a
  provider without a captured sample.
- Optional, same release: stamp TTFT at the first content delta (`content_block_delta`,
  `response.output_text.delta`) instead of the first chunk. It changes the meaning of `ttft_ms` for new rows
  only, so the changelog must say where the trend line breaks.

### 4. Migration

- `db/models.py` and `db/migrations.py`: five additive columns, `SCHEMA_VERSION` 12 -> 13 (also check
  `db/database.py` `_migrate` for the additive list).
- Backfill: inferred values for all rows from the existing columns (deterministic). Reported values for
  rows whose `raw_response_body` is still stored. Rows with a purged body stay `inferred`.
- Test migration only on a scratch copy.

### 5. API and UI

- `trend_service.py`: add `decode_tps` and `prefill_tps` metrics to `METRICS`, computed from the columns
  with the rules above.
- Session screen: summary (token-weighted average, median, count of requests that qualified out of total)
  and the trend series; the request detail shows both values with the source label (`reported` /
  `inferred`) and the reason when n/a.
- A scatter of prefill time against uncached tokens (slope = speed, intercept = fixed overhead) is a
  possible later addition, not part of this change.

### 6. Documentation

`docs/` page on speed estimates: formulas, rules table, the caveats (TTFT includes network, queueing and
proxy overhead so inferred prefill is a lower bound; first chunk is not always the first token; output
tokens include thinking; non-streaming requests have no split; Codex WebSocket has no prefill), and the
sample findings above as a labelled sample. Update `SPEC.md`, `docs/changelog.md` and this plan's
status.

## Tests

- Unit: inference formulas, each rule boundary (49/50 tokens, 199/200 ms, 4,999/5,000 uncached), burst
  flag, WebSocket never gets prefill, zero or negative window, missing TTFT.
- Parser fixtures: llama.cpp response with `timings`; one without; Ollama response; malformed `timings`.
- Migration: v12 -> v13 on a scratch DB, backfill of inferred and reported values, idempotent re-run.
- Trend service: token-weighted aggregate versus mean of rates on a mixed short/long set.
- UI (vitest): n/a rendering with reason, source label, summary counts.

## Open questions

1. Same-release TTFT fix (section 3) or separate? Recommended: same release, with a changelog note.
2. Show filtered values greyed out or hide them? Recommended: hide, with the "n of m requests" count.
3. Whether thresholds should be user-settable. Recommended: no, constants first.

## Implementation status

Not started.
