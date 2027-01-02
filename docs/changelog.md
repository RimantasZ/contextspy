# What's New

## 0.7.3

- **Security:** the local API and live updates now reject requests whose `Host` is not local or whose `Origin` is a
  different site, so a web page you visit can no longer read captured data or change settings (DNS rebinding and
  cross-site requests). The UI also encodes IDs in API paths and updates dev dependencies to fix audit findings.
- **Record extra LLM hosts** ([#94](https://github.com/RimantasZ/contextspy/issues/94)): `extra_hosts` in `config.toml` now takes
  `{ host = "llm.internal", provider = "openai" }`, and requests to that host and its subdomains are captured. A plain host
  name is still decrypted only.

## 0.7.2

- **Run `contextspy db-upgrade` once before starting** (schema v11 to v13). It backs the database up first. It repairs
  an index on the wrong column that slowed down looking up requests by provider response ID on some older databases;
  request data is unchanged ([#85](https://github.com/RimantasZ/contextspy/issues/85)). It also fills in the speed
  estimates below for existing requests (it reads every stored response, so it can take a while on a large database).
- **Generation and prompt processing speed** ([#79](https://github.com/RimantasZ/contextspy/issues/79)): per request
  and for the whole session (token-weighted average, median, trend). Server-reported timings (llama.cpp, Ollama) are
  used when present, everything else is estimated from time to first token, response time and token counts. Shown on the
  session Summary, in the trend chart, on the request page and as a *Decode / prefill* column
  in the request lists. Values that
  would be noise (short outputs, bursts, small prompts, WebSocket) are left out. See the
  [guide](speed-estimates.md).
- **Tools view tabs** ([#109](https://github.com/RimantasZ/contextspy/issues/109)): tables of the distinct tool
  definitions, calls and results with size, occurrences and total, next to the call tree. See the
  [guide](hot-spots.md#the-tools-page).
- **Summary links to the Tools view** ([#109](https://github.com/RimantasZ/contextspy/issues/109)): the tool names in
  the session Summary, and the treemap's selection bar, open the Tools view on that tool.
- **Faster long sessions:**
  - The conversation analysis of a live session updates incrementally as requests arrive and uses less memory
    ([#101](https://github.com/RimantasZ/contextspy/issues/101)).
  - Requests that need it at the same time share one run, the session page loads the trend chart only on **Summary**,
    and larger analyses stay cached (up to 48 MB, was 12 MB; the server may use more memory).
  - The Hot spots **Block type** filter took minutes on a 4,000-request session; it now takes under a second.
- **Fixed:** a rare failed request on a live session when two conversation analyses overlapped, and cached prompt
  tokens that were not recorded for OpenAI Chat Completions requests (newly captured requests only).
- The sidebar shows a larger logo.

## 0.7.1

- **Tools view** on the session page ([#81](https://github.com/RimantasZ/contextspy/issues/81)): a tree of every tool
  with its calls and their results, showing the size of each block and the tokens it adds up to over all the requests
  that carry it. Tools that were never called are flagged, with the tokens their definitions cost for nothing.
  **Show in tool tree** on a tool block of a request opens the tree on that block. **Show sources** groups the calls
  of each tool by the program they ran (off by default). See the [guide](hot-spots.md#the-tools-page).

## 0.7.0

- **Only LLM API traffic is decrypted** in cloud mode. Other connections (MCP servers, telemetry,
  downloads) pass through unchanged, and their streamed responses are no longer held back
  ([#90](https://github.com/RimantasZ/contextspy/issues/90)).
- **If you exported `SSL_CERT_FILE` or `REQUESTS_CA_BUNDLE` yourself** (for example in a shell
  profile), change it to `~/.contextspy/ca-bundle.pem`; with the mitmproxy certificate alone,
  other HTTPS sites now fail to verify. `contextspy run` does this for you
  ([#107](https://github.com/RimantasZ/contextspy/issues/107)).

## 0.6.5

- **Reopen and switch sessions** ([#54](https://github.com/RimantasZ/contextspy/issues/54)). Any ended session that is
  not archived can be continued: **Reopen session** when none is active, **Switch to session** (or
  `contextspy session switch <id>`) to end the active one first.
- **Changed since 0.6.4:** `session reopen` takes an optional id and no longer ends an active session. The API field
  `reopenable_session_id` is removed.
- Ending an already ended session no longer changes its end time.

## 0.6.4

- **Run `contextspy db-upgrade` once before starting** (schema v10 to v11). It backs the database up first; a 6 GB
  database took under 3 minutes.
- **Reopen the last closed session** ([#106](https://github.com/RimantasZ/contextspy/issues/106)) with **Reopen
  session** or `contextspy session reopen`. An active session is ended first.
- **Images are counted** ([#104](https://github.com/RimantasZ/contextspy/issues/104)), estimated from dimensions and
  model (roughly where no rule is published), and marked in the block map and inspector.
- Text documents are now counted, and encoded binary data is no longer counted as text. PDFs, other files, audio and
  video are identified but not estimated.
- Only requests with stored bodies are recalculated.

## 0.6.3

- Hot spots results are cached, so sorting, paging and filtering are faster
  ([#67](https://github.com/RimantasZ/contextspy/issues/67)). In-place changes such as archiving can take up to a
  minute to show.
- The *dropped* badge in Hot spots now shows only in the expanded row.
- The dashboard activity chart shows the newest request on the left
  ([#99](https://github.com/RimantasZ/contextspy/issues/99)).
- Updated UI dependencies to fix vulnerabilities.
- Docs: `brew trust` step for Homebrew installs and upgrades, and a demo video.

## 0.6.2

No `db-upgrade` needed.

- New `contextspy db-switch NAME` swaps the active database with a shelved one (`--new` starts a clean one). See
  *Switching databases* in the CLI guide.
- **New session trend chart:** per-request context size, cache hit %, output tokens, blocks, TTFT or latency, plus
  context and output composition. One line per conversation; pan through history and click a point to open the request.
- Sessions and conversations show total tokens.
- Very long sessions: cold-start conversation analysis is about 3.5 times faster, and refreshes take milliseconds
  until the data changes.
- Better parent detection after a rewind or fork; some requests with no parent now show as ambiguous.
- Fixed the *End session* button not refreshing, and the ordering of restore vs. migration backups.

## 0.6.0

### Upgrading from 0.5.4

- **Run `contextspy db-upgrade` once before starting** (schema v8 to v10). It backs the database up first; about 7,000
  requests took 2-3 minutes. Already purged text cannot be recovered, so older requests keep generic source labels
  and have no file paths.
- Payloads are **no longer deleted after 7 days**, and new databases use incremental auto-vacuum.

### New

- **Hot spots** session view: ranks the blocks, sources or files that add the most visible tokens across a
  conversation or session, with filters and a link to the latest request carrying each.
- Each request gets an inferred **purpose** (user turn, tool continuation, compaction); `GET /api/requests` accepts
  `?purpose=`.
- Each block records its **source**, **activity** and position in the JSON. Read/edit tool calls and their results
  also record **file paths**, the only command argument kept (not for Ollama).
- The block inspector's **Present in** section shows which requests contain a block and what it costs.
- Request detail: **Show** all, new only or highlighted new blocks; conversation ID in the title; **Previous / Next in
  conversation** buttons when there is no known parent or child.

### Retention and archive

- **Archive** a session (button or `contextspy session archive <id>`) to remove its payloads and block text. This
  **cannot be undone**; counts, structure, labels and conversation analysis stay. Don't archive a session you may
  continue later, or the continuation is recorded with partial context.
- Configs that set `[retention]` explicitly keep purging; set both values to `0` to stop.
- New `contextspy db-compact` (with ContextSpy stopped) shrinks the database file; `--backup` writes a snapshot first.
  `contextspy db-stats` shows file size, free space and auto-vacuum mode.

### Fixes

- Claude Code's `x-anthropic-billing-header` line no longer makes the system prompt look new on every request.
- Fixed `contextspy status` / restore picking the wrong newest backup, and the lineage icon tooltip on compact cards.

## v0.5.3

### Capture

- Added support for Claude's `thread:continue` mode: short Anthropic `thread` requests now
  reconstruct the full retained history into canonical request JSON and blocks instead of showing
  a misleadingly tiny context. Missing or provider-managed history is labelled partial/opaque.
  Run `contextspy db-upgrade` to apply this to existing rows.
- Added **Pause capture** / **Resume capture** (sidebar button, `contextspy pause` / `resume`).

## v0.5.2

### Conversations

- Added a compact conversation view alongside the detailed one, with 24h time formatting and
  tooltips, and fixed block change detection to account for encrypted content.

## v0.5.1

### Conversations

- Reworked parent-request detection: exact provider links now always win, a known agent change
  raises the bar for an inferred edge, and a later exact successor can retrospectively re-score
  an earlier close call within a small bounded look-ahead.
- Unclassified or one-off requests now land in a new **Auxiliary requests** block instead of a
  catch-all conversation row, and are only promoted into a confirmed conversation once a coherent
  chain plus independent evidence (a different agent, a corroborated stream hint, or a long
  sustained chain) supports it.

## v0.5.0

### Conversations

- Added a Conversations view on Session Detail that reconstructs roots, continuations, forks, and
  overlapping invocations, with occurrence-aware parent/child context diffs linking back to the
  underlying requests.
- Session request numbers are now allocated atomically, and new HTTP/WebSocket invocations retain
  their observed start time and originating session even when completion order differs.
- The UI now calls the recording window a session and each linked path a conversation; existing
  database, API, route, and CLI names are unchanged.

## v0.4.1

### Fixes & improvements

- Dependency lockfile update only; no functional or UI changes.

## v0.4.0

### UI redesign

- Reworked the application shell around semantic light/dark themes, responsive navigation, and a
  new Request/Response workbench (Compact, Proportional, and Raw views) with block-type filters,
  content search, and a persistent inspector showing token/position/message metadata and jumpable
  relationships.
- Replaced tool-definition/result donuts with a stable-colour treemap, simplified request lists
  into responsive tables/cards, and refreshed Overview, Sessions, Session Detail, and Settings
  onto the same visual system.
- Added Vitest/React Testing Library coverage across the redesigned components.

## v0.3.5

### Fixes & improvements
- Removed the "opaque context" warning block from the request detail page.
- The Session Detail page's requests table no longer repeats a redundant Session column.
- **Complete normalized stream capture** — SSE, Ollama NDJSON, and registered WebSocket responses
  are reconstructed into canonical provider JSON before analysis. The request detail now exposes
  both that JSON and the ordered normalized event/frame log, retaining unknown fields, errors,
  and non-JSON application data instead of storing a response synthesized from parsed text.
- Reconstruction, persistence, and block analysis now have separate failure boundaries. Failed or
  incomplete upstream calls remain inspectable, with capture status metadata, and stream event
  logs are purged alongside request/response bodies by the existing retention policy.
- **Database backups before migration** (`#33`) — `contextspy db-upgrade` now backs up the
  database before applying a data migration, and `contextspy status` lists previous backups.
- **Nested tool call parsing fixed** — Anthropic requests with tool calls nested inside other
  content no longer lose or miscount those blocks.
- **GPT tool classification fixed** — namespaced tool names in OpenAI Responses API requests are
  now unwrapped before classification, so those tools are no longer miscategorized.
- Fixed a session reporting mismatch on the Requests and Session Detail pages (`#35`).
- Fixed a mitmproxy race condition when multiple local reverse proxies start at once (`#29`).
- Fixed `start-local` provider detection.
- Blocks now track when their content first appeared in a session (dedup-aware "first seen"),
  surfaced in the request detail view.
- Moved remaining request-parsing logic from the UI into the Python backend, per the
  [analysis-in-Python policy](../CLAUDE.md).

## v0.3.4

### Fixes & improvements
- **Token counts now use the `o200k_base` encoder** — `cl100k_base` is native only to GPT-4 and
  GPT-3.5-turbo, while every OpenAI model since GPT-4o (the GPT-5.x line, GPT-4.1, the o-series)
  uses `o200k_base`. The two encoders agree to within ~0.0% on agent traffic, so your numbers do
  not shift; what changes is that the OpenAI counts are now exact by construction rather than by
  coincidence. Existing rows are not recounted, and each `Request` records which encoder produced
  it in the `tokenizer` column. See
  [encoder choice](development.md#encoder-choice-and-the-034-switch).
- **Documented the Anthropic tokenizer drift** — Claude's tokenizer has diverged from tiktoken's,
  and ContextSpy's estimates now run ~15–30% low against Anthropic's reported `usage` (measured
  13–39%). The error bands in the FAQ and developer docs have been corrected, along with the note
  that it lands entirely on the thinking figure when a reasoning count has to be derived.
- **Session PDF export splits generated tokens** — the Requests table now shows *Output*,
  *Thinking* and *Total out* as separate columns when a session contains reasoning, adds a totals
  row, and states when the 500-row cap has truncated the list relative to the Summary section.

## v0.3.3

### New features
- **Thinking / reasoning token tracking** (`#18`) — reasoning tokens are now captured across
  every supported provider and reported as their own slice of generated output. The request
  detail page gains a **Thinking** tab showing the reasoning text when the provider returns it,
  and the token count when it does not. Generated-token totals now break down as
  *output · thinking* on the request detail, session detail and overview pages, and in the
  session PDF export.
- **Reasoning text from OpenAI-compatible backends** — `reasoning_content` / `reasoning` fields
  (DeepSeek, vLLM, llama-server) and Ollama's `thinking` field are now recorded as thinking
  blocks instead of being dropped.

### Fixes & improvements
- **Anthropic thinking tokens no longer read as zero** — current Claude models default to
  `thinking.display: "omitted"`, which returns a thinking block with no text, and the Messages
  API never breaks reasoning out of `output_tokens`. ContextSpy now derives the count from the
  part of `output_tokens` the visible response does not account for, so reasoning stops
  appearing free. Add `"showThinkingSummaries": true` to `~/.claude/settings.json` to capture
  the reasoning text as well — see the
  [FAQ](faq.md#a-thinking-block-shows-a-token-count-but-no-reasoning-text).
- **OpenAI Responses API** — a reasoning item with an empty summary no longer swallows the
  reported `reasoning_tokens`, which previously made hidden reasoning read as zero.
- Thinking-token reconciliation is now shared by all four wire-format adapters
  (`analysis/adapters/base.py`) rather than reimplemented in each, and every thinking block
  records how its count was obtained — reported by the provider, estimated from the returned
  text, or derived — surfaced in the Thinking tab and documented under
  [token estimation accuracy](development.md#token-estimation-accuracy).
- `contextspy setup-claude` now prints the `showThinkingSummaries` opt-in.

> Counts are computed at capture time, so requests recorded before this version keep the
> thinking totals they were stored with; the breakdown applies to traffic captured from v0.3.3
> onward. No database migration is required.

---

## v0.3.2

### New features
- **Native WebSocket capture** (`#17`) — Codex CLI's ChatGPT-plan auth uses a WebSocket transport
  for its private `chatgpt.com/backend-api/codex/responses` endpoint; ContextSpy now inspects it
  directly instead of requiring the `chatgpt_http` config.toml workaround (see
  `contextspy setup-codex`). WS turns are recorded with a new `transport` column and show a
  **WS** badge in the dashboard. Adding a new WS-speaking provider is a one-module addition
  (`proxy/ws_protocols/`), mirroring how wire-format adapters work for HTTP.
- Codex agent detection now also covers the WebSocket transport (via the `originator` header),
  alongside the existing User-Agent-based detection over HTTP.

---

## v0.3.1

### Fixes & improvements
- **Agent detection fixed** (`#20`) — Claude Code and Codex CLI are now correctly reported as
  their own agents instead of falling through to `unknown`.
- **Logging improvements** (`#21`) — more debug-level visibility into request routing and
  response handling to make provider/agent detection issues easier to diagnose.

## v0.3.0

### New features
- **Block linking** — tool calls link to their definitions, tool results link to their calls and
  definitions, and user/assistant messages link to the previous conversational turn (skipping
  tool-only turns). Shown as jump links in the request breakdown view.
- **Context analysis moved to the backend** — requests/responses are decomposed into structured
  blocks (system prompt, tool definitions, tool calls/results, text, thinking) in Python and
  persisted, replacing client-side JSON parsing for the breakdown views.
- **New provider adapter layer** (`analysis/adapters/`) replaces `analysis/providers.py` —
  Anthropic, OpenAI Chat Completions, OpenAI Responses, Ollama.


### Fixes & improvements
- `contextspy start`/`start-local` now refuse to start if a DB schema upgrade needs a data
  backfill (run `contextspy db-upgrade` or `contextspy reset-db` first).
- Breakdown view shows tokens before labels.
- Font fix in the breakdown view.
- Expanded [Troubleshooting](install.md#troubleshooting) section.
- README fixes.

---

## v0.2.1

### New features
- **`contextspy setup-python` / `contextspy inject-cert`** — new commands for routing Python
  scripts (OpenAI SDK, httpx) through the proxy, including a one-shot fix for the case where
  httpx/the OpenAI SDK ignores `SSL_CERT_FILE`/`REQUESTS_CA_BUNDLE` because it verifies against
  certifi's bundled CA store directly.
- **Time to first token (TTFT)** — requests now record and display TTFT for streaming responses
  when the provider makes it measurable, alongside total duration.
- **Session duration tracking** — sessions now track active duration, surfaced in the session
  detail view and included in the PDF report.
- **Sortable tool breakdown table** — the per-tool token breakdown table can now be sorted by
  column.

---

## v0.2.0

### Documentation
- Expanded README and FAQ with clearer setup and usage guidance.
- Added a cloud-mode setup walkthrough (`docs/cloud-mode.md`) and expanded the install guide.
- Layout/formatting fixes to the README.

No functional or code changes in this release — documentation only.

---

## v0.1.11

### Fixes & improvements
- **Certificate handling — no more silent failures** — `contextspy start` now validates the CA
  key on every launch and exits with a clear error if it is missing or corrupted, rather than
  starting the proxy and silently dropping TLS connections.
- **`contextspy run` aborts early** — if the CA cert file is missing when launching a tool,
  the command now exits with an actionable error instead of a yellow warning.
- **Auto-fix sudo ownership** — when `contextspy install-cert` is run with `sudo`, the cert
  files in `~/.mitmproxy/` are automatically chowned back to the real user so that subsequent
  non-root runs can read them.
- **Install guide rewritten** — clearer step-by-step flow and a new
  [Troubleshooting](install.md#troubleshooting) section covering the most common cert and proxy
  startup errors.

---

## v0.1.10

### Fixes
- **Certificate key validation** — `generate_cert()` now reads and parses the existing private
  key on startup; a corrupted or unreadable key triggers automatic regeneration instead of being
  silently ignored.
- **Root-owned file detection** — if cert files are owned by root (from a previous `sudo` run),
  the error message now includes the exact `chown` command to fix ownership.

---

## v0.1.9

### Fixes
- **mitmproxy error logging** — internal mitmproxy log messages are now forwarded to
  ContextSpy's own logger, making TLS and connection errors visible in the terminal output
  instead of disappearing silently.

---

## v0.1.8

### Fixes
- **Silent TLS drop fixed** — `cert_exists()` now checks for both the CA certificate *and* its
  private key. Previously, if the key was missing while the cert file was present, the proxy
  would start but silently fail all HTTPS interceptions.
- **Windows Defender notice** — install guide now documents that Windows Defender or antivirus
  software may flag the release binary (because it bundles mitmproxy), with a link to the PyPI
  install as an alternative.

---

## v0.1.7

### New features
- **`contextspy run <tool>`** — wraps any command with the proxy env vars pre-set so you don't
  have to set `HTTPS_PROXY` / cert variables manually before each session.  Known tools
  (`claude`, `code`, `cursor`, `opencode`) get the right cert variable injected automatically.
  On Windows, Electron-based tools (`code`, `cursor`) are routed via a PAC file so the Node.js
  extension host picks up the proxy correctly.
  ```
  contextspy run claude .
  contextspy run code /path/to/project
  contextspy run opencode
  ```
- **`contextspy --version`** — prints the installed package version and exits.

### Fixes & improvements
- Agent setup page updated with PowerShell variants for all cloud agents, lowercase `no_proxy`
  for bash, and the opencode `config.json` proxy option.

---

## v0.1.6

### Fixes
- **opencode cloud API** — fixed request parsing for the opencode free/cloud API endpoint, which
  uses a different host than the standard Anthropic API.
- **Timestamp timezone** — request timestamps are now stored and displayed in the correct local
  timezone.

---

## v0.1.5

### UI improvements
- **Request detail panel** — added a toggle to collapse/expand the raw request panel, giving
  more room to the token breakdown view.
- **Request page layout** — improved spacing and visual hierarchy across the request list and
  detail pages.
- **Reload fix** — resolved a bug where navigating back to the requests list after viewing a
  detail could cause a stale render.

### Fixes
- Fixed an issue where `contextspy start-local` could fail silently if the reverse proxy port
  was already bound.
- Simplified the CA certificate installation flow — fewer manual steps on macOS and Linux.

---

## v0.1.4

### New features
- **Inline context composition bar** — the request list table now shows a miniature token
  category bar for each request so you can spot context patterns at a glance without opening
  the detail view.
- **Sorting improvements** — request list columns sort more reliably; default sort is newest
  first.
- **Updated token category labels** — category names in the UI are now clearer and consistent
  with the documentation.

### Fixes
- Fixed web app static-file path resolution on Linux (`#3`).
- Fixed CA certificate installation on systems that required `sudo`.
- Added initial project documentation under `docs/`.

---

## v0.1.3

### Fixes
- **Linux `.deb` packages** — added Debian package builds to the release workflow.
- Fixed broken release artifacts from v0.1.2.

---

## v0.1.2

### Fixes
- **OpenAI token counting** — corrected an off-by-one error in the token count for OpenAI
  chat completion requests.
- Release binary workflow fixes for cross-platform builds.

---

## v0.1.1

### New features
- **Homebrew tap** — ContextSpy can now be installed via `brew install`.

### Fixes
- **GitHub Copilot provider** — fixed request parsing for Copilot's API endpoint, including
  provider detection and token breakdown.  Test suite added for provider parsing.
- **tiktoken initialisation** — fixed a crash on first run when `HTTPS_PROXY` was already set
  in the environment, causing tiktoken's model download to fail.

---

## v0.1.0

Initial release.
