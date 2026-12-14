# Draft 11: Tools view opens on the whole session without waiting for the conversation analysis ("option D")

Status: **DRAFT, not approved.** Written 2026-12-15 from the discussion of 2026-12-04. Part of [../ANALYSIS_ROADMAP.md](../ANALYSIS_ROADMAP.md); follow-up of [../archive/tool-tree.md](../archive/tool-tree.md) (GitHub #109). Not part of branch `109_tool_tables_support`: judge it after that branch is merged.

## Problem
Every request of the Tools view (tabs and call tree) resolves its scope through `block_occurrence_service.resolve_scope(..., "auto")`, which builds the **conversation analysis** (lineage graph and membership) even when the answer is "the whole session". Measured 2026-12-03/11 on the read-only snapshot, 4,032-request session (one machine, warm file cache):

| Step | Time |
|---|---|
| First conversation analysis after a server start | about 16 s (23-34 s with a cold file) |
| Same, after a capture in that session | about 10 s with PR #103 (full rebuild before it) |
| Scope for the whole session without the conversation list | 0.04 s |
| Table tabs, build after the block-type fix | 0.24-0.39 s |
| Call tree build, session scope | about 1.8 s |

The two lower rows are the work the Tools view needs for the whole session; it waits for the first rows only because of the analysis. A live session that is still capturing pays the rebuild after each capture.

## Goal
Show the Tools view for the whole session at once, and build the conversation list only when the user asks for it.

## What changes for the user (the part that needs a decision)
Only the **Tools view** (all four tabs, and the landing after "Show in tool tree"). Hot spots, Conversations, Summary and the dashboard are unchanged.

| | Today | With this draft |
|---|---|---|
| One conversation | whole session | whole session (same) |
| Several conversations | the conversation of the latest request | **whole session** |
| Scope dropdown | complete on first render | "Whole session" first; the conversations load when the dropdown is first opened |
| Occurrences, totals | one conversation | whole session: larger |
| "Unused" tools | unused in the latest conversation | unused in the whole session: fewer |
| Choosing a conversation | immediate once the analysis is done | waits for the analysis if it has not run |
| "Show in tool tree" from a request | latest conversation, switching to the block's conversation once if needed | whole session: always contains the block, no switch |
| Link with `?conversation=<key>` | that conversation | same, but it waits for the analysis |

## Design
1. **Default scope** of the Tools view without `?scope=`/`?conversation=` is `session` (the API default stays `auto`, so other callers are unchanged).
2. **Skip the conversation list on request.** `GET /sessions/{id}/tool-tree` and `GET /sessions/{id}/hotspots` get `conversations=true|false` (default `true`: the Hot spots page does not change). With `false` and `scope=session` the scope comes from `scope_for_session(db, id, "session")` without membership; the response carries `conversations: []` and `conversations_loaded: false`. A conversation scope always needs the membership.
3. **Load the list on demand.** A light endpoint (or the same call with `limit=1&conversations=true`) fetches `conversations` when the Scope dropdown is first focused or opened; the dropdown shows "Loading conversations…" meanwhile and keeps "Whole session" selectable. **No automatic prefetch:** the analysis is CPU-bound Python and would slow the tables the user is waiting for; measure before considering an idle prefetch.
4. **The details panel must not start the analysis either.** `BlockOccurrences` (the "Present in" section of the info panel) defaults to the `conversation` scope, which builds the membership as soon as a block node is selected. In the Tools view it needs a `defaultScope="session"` prop (the toggle stays).
5. Cache keys: add `conversations` to the keys of the tool tree and hot spots caches (`session` scope with and without the list are different responses).
6. Request detail deep link: nothing to resolve (`scope_hint` retry only applies when the URL names a conversation).

## Open questions
1. Is "whole session" acceptable as the Tools default for multi-conversation sessions (the table above)? This is the one product decision.
2. Should the dropdown start loading on hover/focus or only on opening it?
3. After the conversations are loaded once, should the view remember the user's last scope per session (local storage), or always open on the whole session?

## Tests
- Service: `scope=session, conversations=false` builds no membership (assert no lineage graph build, via the existing build-count fixtures); response has `conversations_loaded: false`; a conversation scope still builds it; Hot spots default response unchanged.
- API: parameter validation; default values.
- UI (vitest): Tools opens without a `scope` parameter on the session scope and requests `conversations=false`; the dropdown triggers one request on first open and lists the conversations; selecting a block node does not request the conversation scope of "Present in"; `?conversation=` links still work.
- Measurement on the read-only snapshot (never the live database): first Tools request after a cleared analysis cache, tables and tree; compare with the table above. Also while the dropdown loads, to see how much it slows the tables.

## Not in this draft
Making the analysis itself faster (issue #68 area, follow-up of PR #103) would help every page; it is a separate, larger task.
