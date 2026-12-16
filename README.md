<div align="center" id="contextspytop">
<img src="docs/_static/logo_black_label.png" alt="logo" width="400" margin="10px"></img>

[![PyPI](https://img.shields.io/pypi/v/contextspy)](https://pypi.org/project/contextspy)
![PyPI - Downloads](https://static.pepy.tech/badge/contextspy?period=month)
[![license](https://img.shields.io/github/license/RimantasZ/contextspy.svg)](https://github.com/RimantasZ/contextspy/tree/main/LICENSE)
[![issue resolution](https://img.shields.io/github/issues-closed-raw/RimantasZ/contextspy)](https://github.com/RimantasZ/contextspy/issues?q=is%3Aissue%20state%3Aclosed)
[![open issues](https://img.shields.io/github/issues-raw/RimantasZ/contextspy)](https://github.com/RimantasZ/contextspy/issues)

</div>

--------------------------------------------------------------------------------
<p align="center">
<a href="#quick-start"><b>Quick start</b></a> |
<a href="#why-should-i-care"><b>Motivation</b></a> |
<a href="docs/changelog.md"><b>What's new</b></a> |
<a href="docs/install.md"><b>Install guide</b></a> |
<a href="docs/cloud-mode.md"><b>Coding agent setup</b></a> |
<a href="docs/faq.md"><b>FAQ</b></a> |
<a href="docs/confirmed.md"><b>Supported agents</b></a> 
</p>

ContextSpy is a context window profiler for large language models and common agentic AI coding tools.
It is used to intercept requests to an LLM API, analyze and visualize prompt composition, and track context 
changes between multiple requests in the same session. Modern AI coding agents (GitHub Copilot, Claude Code, opencode, etc.) pack a lot into each LLM request: system prompts, tool definitions and results, file contents, conversation history. It's often unclear why a session is slow, expensive, or hitting
the context limit. ContextSpy makes the invisible visible - you see a live breakdown of
every token category for every request, across sessions, over time.

<p align="center"><strong>Watch the demo</strong><br><a href="https://www.youtube.com/watch?v=hyd9jm-v73E"><img src="https://img.youtube.com/vi/hyd9jm-v73E/maxresdefault.jpg" alt="ContextSpy demo video" width="720"></a></p>

Think of your favorite CPU or memory profiler, just applied to the contents of the context of an AI agent. While you can optimize performance just by reviewing code, having a profiler to capture and visualise snapshot data helps a lot. Same with LLM context optimisation.

## Quick start

Quick setup for macOS (Apple Silicon) — see [install guide](docs/install.md) for Linux, Windows, and PyPI options:
```bash
# install latest binary release with Homebrew
brew tap RimantasZ/contextspy
# optional - sometimes Homebrew requires trusting the tap before installing
brew trust RimantasZ/contextspy
brew install contextspy

# Install CA certificate into system trust store (one-time, cloud mode only)
sudo contextspy install-cert

# Start the proxy (keep this terminal open)
contextspy start

# In a new terminal: launch your coding agent through the proxy
# contextspy run sets required environment variables, so LLM requests are routed through the proxy
contextspy run opencode <path to your project>
# contextspy run code <path to your project>
# contextspy run claude # run in the drectory of your project
# contextspy run codex  # run in the directory of your project (Codex CLI, not the desktop app)
```
Open http://127.0.0.1:5173 in your browser for the ContextSpy dashboard.

If something doesn't work, see the [troubleshooting section](docs/install.md#troubleshooting) in the install guide.

Alternatively, refer to [configure your agent](docs/cloud-mode.md) on how to route LLM traffic through the proxy at `http://127.0.0.1:8888`

## Connect a coding agent over MCP

Run `contextspy start` or `contextspy start-local`. Both serve a read-only
Streamable HTTP endpoint at `http://127.0.0.1:5173/mcp` on the dashboard port.
Use your configured web port if you changed it. No separate MCP process is required.

Register it once with Codex, then start a new agent session.

```sh
codex mcp add contextspy --url http://127.0.0.1:5173/mcp
```

Try asking “Which files and tools used the most input tokens in my active
ContextSpy session? Show the three largest requests and explain their breakdown.”

- `list_sessions` finds active, ended and archived captures.
- `get_stats` and `get_tool_stats` report token usage across captures or for one session.
- `get_hotspots` ranks sources, files or repeated blocks in one session.
- `list_requests`, `get_request` and `list_blocks` drill into individual calls.
  For paginated results, pass `next_offset` as `offset` until it is null.

MCP is enabled only for web binds of `127.0.0.1`, `localhost` or `::1`.
Local clients can read metadata across all sessions without authentication.
Results omit raw bodies and block text, but can include file paths, tool names
and session names. A connected agent may forward these to its model provider.

### Compare agent setups

Try “Compare the sessions named minimal-tools and full-tools against default.
Explain where each setup saved tokens, what it spent more on, and whether
latency or errors got worse. Flag differences in workload or model.”

Use IDs from `list_sessions` with both `compare_sessions` and `compare_tools`.
Each accepts up to ten unique IDs in `session_ids`. Including the baseline in
that list is optional. Include at least one other session.

```json
{"baseline_id": "default-id", "session_ids": ["minimal-id", "full-id"]}
```

- `compare_sessions` returns request counts, total and per-request token usage,
  peak input, category totals and shares, cache reads, latency and errors.
  Cache read share uses provider input from requests reporting cache reads.
  Error rate excludes unknown statuses. Summed request durations can overlap.
- `compare_tools` matches recorded tool names across sessions and separates
  definition overhead from result tokens. Per-request figures use all requests
  in each session. Missing tools contribute zero. Presence doesn't imply a call.
  Tools with the largest combined absolute changes in definitions and results
  come first. Use `limit` and `offset` to page through them.
- `delta` is the candidate value minus the baseline, in percentage points for
  rates. `change_pct` gives relative changes for other metrics. Undefined values
  such as relative change from zero are null.

Use comparable tasks and check completion separately. ContextSpy records API
traffic and cannot determine whether the agent completed the task correctly.

## Context profiling? Why should I care?

**Token costs are rising.** With AI agents embracing more and more complex workflows and use cases, token consumption and subsequent 
cloud API bills are growing larger and larger. This is also applicable for AI coding agents and tools,
where providers are gradually switching from subsidized subscription mode and are either reducing token
limits or switching to token usage based billing (e.g. GitHub Copilot).

**Input tokens are major part**. When discussing AI model pricing, most people bring up token generation cost - that's where the numbers look 
most dramatic ($25 per million tokens for Opus 4.8 output vs $0.40 for gpt-5-nano). But in agentic 
workloads, input tokens outnumber output by 20-50x, or even more. So most of your API bill is influenced
by input context, not the output the model generates.

**AI coding agents = lots of input**. The expensive part is the quick accumulation of context - with every turn it fills up with additional tokens - system prompt, skills, tool definitions, tool results, file contents, conversation history.
You start with 5000 - 10000 tokens in a fresh session, but by turn 25 it might be 30 to 50 thousand, spend some more time and it might be hitting the context window limit and compacting. Every API call to the model sends the full context 
as part of the prompt - and here is where the token consumption and costs skyrocket quickly.

## Why large context is bad

We all have been told that the more information we will give to the model, the more capable it will be. And there are models with 1M token (or even bigger) context windows.

There are three ways you pay for extra (and sometimes unnecessary) information in your context:

1. **API Costs** - even with near perfect cache hits, input token costs outweigh output, often by order of magnitude or more.
2. **Compute and latency** - larger contexts take considerably longer to process - especially in locally hosted models
3. **Context rot** - with larger contexts, LLMs start to lose precision rapidly, with [100k being the limit](https://www.trychroma.com/research/context-rot) where rapid degradation starts. So you are paying for more expensive model, but getting performance of cheaper one - or even worse.

ContextSpy makes these costs visible so you can act on them. The responsive light/dark dashboard
includes session and provider summaries, model and latency breakdowns, tool-use treemaps, and a
request workbench with compact, relative-size, and raw payload views. Filters, linked-block
navigation, metadata inspection, and in-content search help trace exactly where the context went.
Session detail also reconstructs conversations: unrelated roots, exact or inferred
continuations, forks, parallel timing, and the blocks/tokens that persisted, were promoted from a
parent response, added, removed, or replaced. Forked conversations can share earlier requests.

## How does it work

ContextSpy starts an HTTPS proxy (or reverse proxy for locally hosted models) that captures
supported LLM invocation endpoints, analyzes them, and stores the results in a local SQLite
database. A local web server serves the dashboard used to explore the captured data.

## Some screenshots

<p align="center"><strong>Example dashboard view</strong><br><img src="docs/_static/dashboard.png" alt="Dashboard view"></p>

<p align="center"><strong>Request view</strong><br><img src="docs/_static/request.png" alt="Request view"></p>

<p align="center"><strong>Hotspots</strong><br><img src="docs/_static/hotspots.png" alt="Context breakdown"></p>

<p align="center"><strong>Session view</strong><br><img src="docs/_static/session.png" alt="Session view"></p>

## Is it safe to use? Does it send my data to the cloud?

No, it does not send any data to the cloud. All data is stored locally on your machine.

But users must be aware, that it will be running proxy, and capturing all traffic from agent to LLM provider - and storing it locally to be displayed and analysed in the UI.
The proxy and dashboard server are bound to localhost, and not exposed to external access, but still could be accessed locally.

The intended use case is to run ContextSpy as a profiler tool on dedicated profiling and optimisation sessions, rather than keeping it permanently as a monitoring tool.

Nothing is deleted automatically. The contents of requests (observed payloads, canonical request/response JSON,
stream event logs, and block contents) are kept until you **archive** a session (the Archive button on the session
screen, or `contextspy session archive`); archiving is one-way and keeps token counts, block structure,
classifications and the conversation analysis. Run `contextspy db-compact` (with ContextSpy stopped) to give the freed
space back to the disk. A time-based purge exists only as an opt-in: set `[retention]` in `~/.contextspy/config.toml` explicitly and it runs
at server startup.

The file paths that read/edit tool calls target are stored locally with the analysis and survive archive; no other tool argument does.

The contents of database can be cleared manually by running `contextspy reset-db`. 
In practice, it is recommended to do it from time to time.

## Upgrades and migration

The new version can be installed with homebrew:

```bash
## optional - sometimes brew "forgets" custom tap, add it again if just update fails
brew tap RimantasZ/contextspy 
## optional - sometimes Homebrew requires trusting the tap before upgrading
brew trust RimantasZ/contextspy
## update homebrew and upgrade contextspy
brew update
brew upgrade contextspy
```

At this stage, the database schema is subject to change. Structural changes (new tables/columns)
are applied automatically on next startup. If a data migration is needed (e.g. backfilling new
derived data for existing requests), `contextspy start` will print a warning — run
`contextspy db-upgrade` to backfill, or `contextspy reset-db` to start fresh. Before an upgrade
makes any database changes, it copies the SQLite file to a backup beside it named
`<db_name>_backup_v<version_from>_to_v<version_to>_<YYYY-MM-DD-HHMM>.back` (UTC).
If that name already exists, `-1`, `-2`, and so on is added before `.back`.

## Tech stack

| Layer | Technology |
|---|---|
| Backend | Python 3.11+, [FastAPI](https://fastapi.tiangolo.com/) + [uvicorn](https://www.uvicorn.org/), WebSocket for live push |
| Frontend | [React](https://react.dev/) + [Vite](https://vitejs.dev/), [TanStack Query](https://tanstack.com/query), [Recharts](https://recharts.org/), [Tailwind CSS](https://tailwindcss.com/) |
| CLI | [Typer](https://typer.tiangolo.com/) |
| Proxy | [mitmproxy](https://mitmproxy.org/) — TLS-terminating forward proxy (cloud) and reverse proxy (local) |
| Storage | SQLite via [SQLAlchemy](https://www.sqlalchemy.org/) — all data local in `~/.contextspy/` |
| Tokenizer | [tiktoken](https://github.com/openai/tiktoken) (`o200k_base`) for token estimation |
| Packaging | [uv](https://github.com/astral-sh/uv), Homebrew tap, `.deb`, standalone binary |

## Features

- **Two proxy modes** — forward proxy for supported cloud APIs (OpenAI, Anthropic, Azure OpenAI,
  Copilot, opencode's gateway, and Codex's ChatGPT backend); reverse proxy for local LLM servers
  (Ollama, llama.cpp, vLLM)
- **Context breakdown** — input tokens split into 8 categories:
  system prompt, tool definitions, tool results, file contents, conversation history,
  current user message, assistant prefill, uncategorised
- **Hotspot analysis** — helps to identify what elements in context use most tokens over
lifespan of whole agentic sessions
  current user message, assistant prefill, uncategorised
- **Live dashboard** — responsive light/dark charts, tool-use treemaps, and a request workbench
  with compact, relative-size, and raw payload views plus block search and inspection
- **Session tracking** — name time windows, keep stable per-session request numbers, and compare
  usage across runs
- **Conversations** — visualize independent and forked request paths without assuming session
  request order is conversation order; inspect exact/inferred evidence and parent-relative context changes
- **SQLite storage** — all data stored locally in `~/.contextspy/`; no data leaves your machine
- **Agent detection** — Copilot, Claude Code/SDK, Codex CLI, opencode, Cursor, OpenAI SDK, and
  generic clients

## Documentation links

- [Installation](docs/install.md) — PyPI, Homebrew, .deb, binary, CA certificate setup
- [Cloud API mode](docs/cloud-mode.md) — intercept OpenAI, Anthropic, Copilot, etc.
- [Local LLM mode](docs/local-mode.md) — intercept Ollama, llama-server, vLLM
- [Usage examples](docs/examples.md) — practical recipes and common workflows
- [Request tracking and conversations](docs/request-tracking-and-conversations.md) — sessions,
  lineage evidence, conversation grouping, and UI icons
- [REST and WebSocket handling](docs/transport-normalization.md) — invocation boundaries,
  canonical JSON, reconstruction, storage, and token accounting
- [Hot spots and block analysis](docs/hot-spots.md) — what a conversation keeps carrying, per block, source and file
- [CLI reference](docs/cli.md) — all commands and options
- [Development](docs/development.md) — architecture, data storage, contributing

## License

Apache 2.0 — see [LICENSE](LICENSE) and [NOTICE](NOTICE).
