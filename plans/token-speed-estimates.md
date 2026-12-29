# Prefill and generation speed estimates (issue #79)

Status: **implemented 2026-12-21, uncommitted, not released**. See *Implementation status* at the end.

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

Additive. The four token/ms columns are nullable; `timing_source` is `TEXT NOT NULL DEFAULT 'unknown'`
(values `reported`, `inferred`, `unknown`), so existing rows read as `unknown` until the backfill runs.

| Column | Reported | Inferred |
|---|---|---|
| `prefill_tokens` | `prompt_n` | `provider_input_tokens - cache_read_tokens` |
| `prefill_ms` | `prompt_ms` | `ttft_ms` |
| `decode_tokens` | `predicted_n` | `provider_output_tokens` |
| `decode_ms` | `predicted_ms` | `duration_ms - ttft_ms` |
| `timing_source` | `reported` | `inferred`; `unknown` when nothing is usable (no TTFT, no duration or no token counts) |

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

Written 2026-12-21, not committed, not released, not checked in a browser.

Done:
- `analysis/timing.py`: formulas, reported-timing parsers (llama.cpp `timings`, Ollama durations), the read-time
  rules as constants, per-request `request_speeds` and session `summarize` (token-weighted average, median, counts).
- `requests` columns `prefill_tokens`, `prefill_ms` (REAL), `decode_tokens`, `decode_ms` (REAL), `timing_source`
  (`NOT NULL DEFAULT 'unknown'`) in `db/models.py` and the additive list in `db/database.py`; capture fills them in
  `_save_request` for every path (HTTP, SSE, NDJSON, WebSocket).
- Schema v13: `_migrate_to_v13` backfills in batches of 500 (reported from the stored body where it still has
  `timings` / `eval_duration`, otherwise inferred); idempotent (only touches rows still `unknown`).
- API: `speed` on the request detail; `decode_tps` and `prefill_tps` trend metrics (unit `tps`); `speed` session
  summary in the trend response.
- UI: `SpeedSummary` cards on the session Summary, the two trend metrics, two rows in the request details table
  with the source or the reason a value is missing.
- UI (added 2026-12-28): one *Decode / prefill* column in `RequestTable` (request lists on the Requests
  page and the session page; desktop table and mobile card), header tooltip (values are estimates, what a dash means) and cell tooltip with source or reason, both through the new `HoverTip` component (portal, fixed position: the native `title` showed nothing in the author's browser and an inline popover would be clipped by the table's scroll wrapper); not sortable (rates are
  derived at read time, there is no SQL sort key).
- Docs: `docs/speed-estimates.md`, FAQ entry, changelog (0.7.2), `SPEC.md`.
- Tests: `tests/test_timing.py` (formulas, every rule boundary, parsers, backfill, batches, idempotence, summary
  weighting, trend and request payloads); v12 migration tests updated for v13; vitest for formatting, the summary
  component and a `tps` metric.

Differences from the plan:
- The rules also apply to `reported` rows where it makes sense: reported decode needs only 50 tokens (no window or
  burst rule, the server measured it); reported prefill needs 500 tokens and ignores transport.
- The trend response `speed` summary covers every request of the session, not only the plotted series.
- Open question 1 (TTFT at the first content delta) was **not** done: `ttft_ms` still means the first chunk. Open
  questions 2 and 3 were taken as recommended (values that fail a rule are hidden with a reason and an "n of m"
  count; thresholds are constants).

Checked on a scratch copy of the author's DB (backup API, 6.6 GB, 9,504 requests): the v13 migration ran in 39 s
and produced 71 reported, 7,634 inferred and 1,799 unknown rows. The 71 reported rows are all of the llama.cpp
requests that carry `timings`. With the rules applied, estimated decode stays between 6 and 379 tok/s for Anthropic and
0 to 378 for Codex (no values above the 400 limit), reported local decode 2-64 tok/s. Estimated prefill remains
implausible for part of Anthropic's large cache *writes* (13 of 355 qualifying rows above 100k tok/s, max 227k):
a server-side cache the provider bills as a write. No cap was added (a limit tuned on one DB would be a guess); the
docs name this limit.

Not done or not verified:
- Speed in the session PDF export, the dashboard and the conversations/lineage views.
- No browser check of the new cards, chart metrics or request rows.
- Anthropic `message_start` timing relative to prefill is still unverified.
- The migration reads every stored response body, so it is slow on a big database (39 s here); not optimised.
- Ollama parsing is covered by a synthetic fixture only; no real Ollama capture was available.
