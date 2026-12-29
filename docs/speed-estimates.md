# Generation and prompt processing speed

ContextSpy shows how fast a model **generated** tokens (decode) and **processed your prompt** (prefill), for every
request and for a whole session. Most providers do not report either number, so most values are **estimates** worked
out from timings ContextSpy sees. Where a server reports its own timings, those are used and labelled
*reported by server*.

Where to find it:

- **Session page, Summary**: two cards (generation speed, prompt processing speed) with the token-weighted average, the
  median and how many requests qualified, for example "3 of 5 requests". The trend chart has the same two metrics
  as lines per request.
- **Request lists** (the Requests page and a session's request table): one *Decode / prefill* column in tokens per second,
  for example `134 / 12k`. Hover the header for what the values mean. A dash marks a value that is not reliable; hover
  a cell for the source or the reason. The column cannot be sorted.
- **Request page**: *Generation speed* and *Prompt processing speed* in the details table, with the source or the
  reason a value is missing.

## Where the numbers come from

| Source | Used when | How |
|---|---|---|
| **Reported by server** | the response carries timings: llama.cpp `timings`, Ollama `prompt_eval_duration` / `eval_duration` | the server's own token counts and times |
| **Estimated** | everything else that streamed | see below |
| **Unknown** | no TTFT/duration or no token counts | no value |

Estimated values:

- **Generation** = output tokens ÷ (response time − time to first token).
- **Prompt processing** = uncached input tokens ÷ time to first token. Cached tokens are left out because reading them
  from a cache costs almost nothing.

The stored values are the measured tokens and milliseconds, not rates. Averages over a session are
`sum(tokens) / sum(time)`, so a long request counts for more than a short one.

## When a value is shown

A request only gets a number when it passes these rules, so the summary is not dragged around by noise. Otherwise the
request page says why.

| Value | Shown only if |
|---|---|
| Generation, estimated | at least 50 output tokens, a generation window of at least 200 ms, and not above 400 tok/s (a burst: the whole reply arrived in one or two chunks) |
| Generation, reported | at least 50 output tokens |
| Prompt processing, estimated | at least 5,000 uncached tokens, HTTP transport, and the provider reports cache reads |
| Prompt processing, reported | at least 500 prompt tokens processed |
| Prompt processing over WebSocket (Codex) | never: the first event is not a first token |

The thresholds are constants in `contextspy/analysis/timing.py`.

## Limits of the estimates

- **Time to first token is not only prefill.** It also contains network time, queueing, proxy overhead and any wait on
  the server. For small prompts that fixed cost dominates, which is why prompt processing is shown only for large
  uncached inputs.
- **The first streamed chunk is not always the first token.** TTFT is the time to the first chunk of the response. A
  provider may send a start event before any text.
- **Prompt processing can be off in either direction.** If a server reuses work from its own cache without reporting it
  (llama.cpp prompt reuse, or a large provider cache write that was already computed), the uncached count is too
  high and the rate looks too fast. Queueing or a model load makes it look too slow. Reported timings avoid this.
- **Output tokens may include thinking tokens**, as the provider counts them.
- **Requests that were not streamed** have no TTFT, so there is no split into prompt processing and generation.
- **Estimated generation and server-reported generation can differ** when a server queues the request or the stream
  stalls after the first chunk; in a comparison against llama.cpp's own numbers the estimate matched at the median but
  was far off for a minority of requests.

Existing requests are filled in by `contextspy db-upgrade` (schema v13): server timings are read from the stored
response where it still exists, everything else is estimated from the stored TTFT, duration and token counts.
