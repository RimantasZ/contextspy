# Plan 10: Tool tree (tool → source → invocation → result, with cumulative cost)

Status: **IMPLEMENTED** (approved by the user 2026-12-02). The tree shipped in 0.7.1 (PR #108); the tab tables, the Block type query fix and the first-load work (GitHub #109, items 11 and later of the status list) are on branch `109_tool_tables_support`, not yet merged into `main` (2026-12-15). See "Implementation status" at the end for what exists and every difference from this plan. Tracks GitHub issue #81 ("show all calls of the given tool definition"). Part of [ANALYSIS_ROADMAP.md](../ANALYSIS_ROADMAP.md).
Related drafts: [context-tree](../unconfirmed_drafts/context-tree.md) (request tree; this plan replaces its "By tool/category" mode and shares its `<Tree>` component and info-panel approach) and [hot-spots-groupings](../unconfirmed_drafts/hot-spots-groupings.md) (this plan implements its "Invocations, call + result as one unit" idea, **Option 1: read-time linking, no schema change**).
Provider neutrality: no justification here relies on the contents of any particular local database.

## Goal

A session view that shows **how tools are used and what they cost**, as an expandable tree:

```
▾ Bash                                   Σ 212k   31%
    ▸ Definition                         1.2k × 120 requests = 144k
    ▾ bash:git                           Σ 48k
        ▾ git diff --stat   (×7 calls)   call 40 × 90 = 3.6k · results Σ 27k
            ├ result #a1f…               2.9k × 31 requests = 90k
            └ result #b27…               3.4k × 12 requests = 41k
    ▸ bash:sed
▸ Read
▸ mcp:github/create_issue
▾ NotebookEdit                           Σ 36k   ⚠ never called
    ▸ Definition                         0.9k × 40 requests = 36k
    ⊘ No calls in this scope             36k carried for nothing
```

Every node shows two values (user decision, 2026-12-02): its **size** (tokens of one distinct block) and its **total** (accumulated tokens over every request that carries it). Occurrences mean **carried-over cost**: a block resent in N requests costs tokens × N, the same meaning as on the Hot spots page. Both values are shown on the row; the info panel repeats them with the occurrence count.

A tool that is **never called** in the scope is shown explicitly as such (see "Unused tools"): all tokens spent carrying its definition are spent for nothing.

## Decisions taken with the user (2026-12-02)

1. **Hierarchy has a tool-source level:** Tool → Source → Invocation → Result (Definition is a child of the Tool, beside the sources).
2. **Link calls to results at read time (Option 1 of hot-spots-groupings), no schema change.** Performance is dealt with if it becomes a problem; the plan includes a measurement step (below). If Option 1 is too slow, Option 2 (`blocks.call_hash`) is the fallback, and then a migration entry is needed (`db/migrations.py`, see the schema-migration memory).
3. **Tools never called are flagged explicitly** with a "No calls" node on the same level as Definition, instead of an empty or missing call list (see "Unused tools").
4. **Tree is built bottom-up** (see "Bottom-up build").
5. **Deep link from Request detail** to the tree node of the selected block, with the tree expanded and the node selected.
6. **Scope switch conversation / session**, same control as the Hot spots page; default is the whole session when it has a single conversation.
7. **One info panel** on the side, like the selected-block panel of Request detail; tree rows stay minimal.
8. **Stays a separate page/view** (`?view=tools` in the session page), permanently separate from the context tree (user, 2026-12-02). Entry points: Request detail (this plan); a link from the tool summary on the session overview can be added later.
9. **Sorting:** by **occurrences** by default; switchable to **size** (one block) and **total** (accumulated).

## Where does the tool source first appear?

Verified in `analysis/sources.py` (`resolve_sources`, `baseline_source`):

| Block | `source_key` |
|---|---|
| **Tool definition** | baseline only: `tool:<name>` or `mcp:<server>/<tool>`. Never refined. |
| **Tool call** | **first place the refined key appears:** a registered parser reads the call (e.g. `bash:git`, `exec:rg`, `bash:multi`, `exec:js`); no parser or purged text → baseline. |
| **Tool result** | **inherits** the call's key (and `file_path`) via `tool_call_id`; no matching call in the request → baseline. |

Consequences for the tree:
- The **Tool** level is keyed by `tool_name` (definitions, calls and results all carry it). Never by `source_key`, otherwise the definition (`tool:Bash`) and its calls (`bash:git`) would land in different roots.
- The **Source** level is built from **calls** (and results through the inherited key). Definitions hang directly under the Tool node as a "Definition" group, not under a source.
- **Single-baseline tools** (every call has source `tool:<name>` or `mcp:…`, e.g. `Read`): the source level would repeat the tool name. Rule: **hide the source level when a tool has exactly one source and it equals the baseline key**; invocations then sit directly under the tool. Node paths and URLs still use the same keys either way (the hidden level is just not rendered).
- Results whose call is missing from the scope (partial/opaque fidelity, call purged from the window) go to an **"Unlinked results"** group under the tool, not dropped. Ollama emits no tool blocks, so the view shows an explicit empty state.

## Unused tools

A tool whose definition is present in the scope's requests but that has **no call block** in the scope.

There is **no separate "Unused tools" block** in the UI (decided 2026-12-02); unused tools are ordinary tool rows, visible in three places:
1. **In the tree (main place):** the Tool node gets a **"No calls in this scope" child** at the same level as Definition (where the Source/Invocation children would otherwise be), plus an "unused" badge on the row, visible while collapsed. Its total equals the Definition total, i.e. the tokens carried for a tool that was never used.
2. **Header summary line** above the tree, next to the scope switch and sort: "N tools never called · M tokens carried for nothing" (Σ of their totals); clicking it applies the "Unused only" filter.
3. **Toolbar toggle "Unused only"** that filters the tree to unused tools.

Unused tools **keep their normal sort position** (not pinned): by occurrences they sink to the bottom (0 calls), by total they rise when their definitions are large.

Details:
- **Scope-dependent:** a tool unused in one conversation can be used in another; the badge follows the selected scope, and the info panel says which scope.
- Detection is from the same leaf data: tool has definition leaves and zero call leaves (calls with a purged text still count as calls; they have hashes and tokens). Results without a call do not make a tool "used" (they land in Unlinked results).
- Caveat in the info panel: tools can be used outside the captured window (calls dropped by compaction, or a request with partial/opaque fidelity); "never called" means never called **in the visible blocks of this scope**.

## Data model and roll-up rules

Input blocks only (output blocks reappear as input in the next request; counting both double counts), block types `tool_definition`, `tool_call`, `tool_result`, scope from `db/block_occurrence_service.py: scope_for_session` (session, or conversation with `conversation_key`). Tokens are visible-block tokens, never provider totals (D11 fidelity note applies).

| Node | Key | Size (one block) | Total (accumulated) |
|---|---|---|---|
| Definition (one per distinct hash) | `def:<tool>\|<hash>` | tokens | tokens × requests carrying it |
| Call (inside an invocation) | `inv:<call_hash>` | tokens | tokens × occurrences of that call hash |
| Result | `res:<call_hash>\|<result_hash>` | tokens | tokens × occurrences |
| Invocation | `inv:<call_hash>` | call tokens | call cumulative + Σ its results' cumulative |
| Source | `src:<tool>\|<source_key>` | n/a | Σ invocations |
| Tool | `tool:<tool>` | n/a | Σ definitions + Σ sources + unlinked results |
| No-calls marker (unused tool only) | `nocalls:<tool>` | n/a | = the tool's definition total |
| Scope total | n/a | n/a | Σ tools; share % = tool total / scope visible tokens |

**Occurrences of aggregate nodes** (needed for the default sort): invocation = occurrences of its call; source and tool = number of call occurrences below them; definition = requests carrying it; result = its own occurrences. A tool with no calls has 0, so unused tools sort to the bottom by occurrences and to the top by total when their definitions are large.

Notes:
- **Invocation identity = call content hash.** The same call text issued twice merges into one invocation with a call count; its results stay separate children when their hashes differ (a file read twice with different contents; the "merge runs whose output differed" idea of hot-spots-groupings). A call with different arguments is a different invocation, deliberately (a cost tree must not merge `git diff` with `git diff --stat`); grouping by program is what the Source level is for.
- **Occurrence counting follows Hot spots** (one block row in one scope request = one occurrence), so the two pages agree on numbers for the same block. Verify that a hash appearing twice in one request counts twice in both.
- A tool whose definition changed mid-session has several Definition leaves; the group node sums them.

## Bottom-up build

1. **One pass** over the scope's tool blocks, scope table as the outer loop (`FROM scope s CROSS JOIN blocks b ON b.request_id = s.id`, the same required query shape as `hotspots_service.py`; a plan test asserts it). Materialise into a TEMP table: `(pos, request_id, block_id, block_type, tool_name, tool_call_id, source_key, content_hash, token_count)`.
2. **Link (Option 1):** self-join results to calls on `(request_id, tool_call_id)` so each result row gets its `call_hash`; unmatched results keep `call_hash = NULL`.
3. **Aggregate leaves in SQL:** `GROUP BY` definition `(tool_name, hash)`, call `(tool_name, source_key, hash)`, result `(call_hash, hash)`: tokens, occurrence count, request count, latest occurrence (packed position/block-id trick from `block_hotspots.py`), first occurrence.
4. **Roll up in Python** (`analysis/tool_tree.py`, pure, no DB): leaves → invocations → sources → tools → total, each parent summing its children. Pure function over leaf rows, so it is unit-testable without a database.
5. **Parent pointers** are kept on every node, so `leaf → ancestors` is O(depth). That is what makes the deep link cheap (path to expand = walk up).
6. **Cache** the built tree like the Hot spots aggregate (TTL + invalidation when the session's request count changes; sort/paging/capping run on the cached tree). Nothing is persisted, so no migration and archived sessions work (hashes, tokens, sources survive archive; text does not).

## API (sketch)

`GET /api/sessions/{id}/tool-tree?scope=session|conversation&conversation=<key>&sort=occurrences|size|total&focus_block=<block_id>`  (`occurrences` is the default; `size` = one block's tokens, `total` = accumulated)

- Returns the **root level** (tools with their totals) plus, for each tool, the source level; invocations and results load lazily per node: `GET …/tool-tree/children?node=<key>&offset=&limit=` (cap, e.g. 50 per page + an "other (k more)" row with its summed tokens, so totals always add up).
- Row payload: `key, kind, label, size_tokens, occurrences, requests, total_tokens, share_pct, child_count, unused (tools only), latest {request_id, block_id}`; the response header carries the unused-tools summary (count, tokens).
- Labels from stored structure only (`block_hotspots.block_label` style), so they work after archive; a call's text preview only while text is retained.
- **`focus_block`:** the server looks the block up (its row, `tool_name`, type, `content_hash`, `tool_call_id` → `call_hash`), returns `focus: {found, path: [keys...], scope_hint}` and **forces that branch into the response even if it is outside the cap**. If the block's request is not in the selected scope, `found=false` with `scope_hint` (the block's conversation, or `session`), and the page switches scope and retries once.

## Deep link: Request detail → tree

- **Entry point:** a "Show in tool tree" action in the Request detail block panel (`components/request/BlockInspector.tsx`), shown only for tool definition / call / result blocks.
- **URL:** `/sessions/:sessionId?view=tools&scope=…&conversation=…&request=<requestId>&block=<blockId>`, then replaced by `node=<key>` once the focus is resolved, so reload and sharing keep working. Parameter names for scope/conversation must match what the Hot spots view uses (verify in `SessionDetail.tsx`).
- **Target node by block type:** definition → its Definition leaf; call → its invocation; result → its result leaf (unlinked → the Unlinked group).
- **On arrival:** expand ancestors, select the node (info panel fills), scroll into view with a short highlight.
- **Back link:** the info panel offers "Open in request" (`/requests/{latest.request_id}?block={latest.block_id}`, the existing deep link), so navigation goes both ways.
- Default scope on arrival: the conversation of the request when it has one, with the switch to the whole session.

## UI

- Visual rules from [context-tree](../unconfirmed_drafts/context-tree.md) (D9): same `.page-shell` / `.panel` / `--border` / `--text-muted` tokens as Request detail, minimal row (chevron · icon · name · occurrences · size · total, muted and right-aligned), thin share bar on the total, "unused" badge, smooth expand/collapse, keyboard navigation, ARIA tree roles. The author's Hot spots styling remarks are still pending (roadmap D23): wait for them before finalising the look.
- Build the generic `<Tree>` first (shared with the context tree); the tool tree is its first user. Lazy children for invocations/results.
- Toolbar: scope switch (conversation / session) and sort (Occurrences · Size · Total), same controls as Hot spots (`SegmentedControl`); optional "Unused only" toggle.
- **Info panel** (one panel for every node): aggregate nodes (tool, source, definition group) show totals, calls, requests carried, share of scope; the "No calls" node explains the waste and the visible-blocks caveat; leaf nodes (definition, call, result) reuse `BlockInspector` on the node's latest occurrence plus `BlockOccurrences`, and invocation nodes show call and result totals with the call text. "Content" shows an honest "removed by archive" state when text is gone.

## Work items

1. **Backend aggregate:** `analysis/tool_tree.py` (pure roll-up) and `db/tool_tree_service.py` (temp table, link, leaf aggregation, cache); router + schemas. Tests below.
2. **Generic `<Tree>` component** (coordinate with the context-tree draft; do not build twice).
3. **Tool tree view** in `SessionDetail` (`?view=tools`), lazy children, info panel.
4. **Deep link:** `focus_block` on the API, "Show in tool tree" action, URL handling, scope retry.
5. **Measurement (user decision: "let's do tests"):** time the Option 1 build on a **copy** of a large real database (never the live one), at session and conversation scope, cold and warm, and compare with the Hot spots block grouping. Record the result in this plan. If it is unacceptable, switch to Option 2.
6. Docs: README/screenshots only when the page is real; update the roadmap table when the plan is approved.

## Tests

Backend (pytest):
- Roll-up arithmetic on a hand-built fixture: definition × requests, call × occurrences, results × occurrences, invocation = call + results, source/tool/total sums; shares add up; "other (k more)" row keeps totals exact.
- Same call text twice with different results → one invocation, two result leaves; different arguments → two invocations.
- Result without call → Unlinked group; Ollama-style request without tool blocks → empty tree; definition changed mid-session → two Definition leaves.
- Tool with definitions and no calls → "No calls" node, `unused` flag, total = definition total, counted in the header summary; a tool with only unlinked results is still unused; flag follows scope (used in conversation A, unused in conversation B).
- Sorting: default by occurrences; `size` and `total` order correctly; unused tools sort as specified.
- Single-baseline tool hides the source level; multi-source tool (`bash:git`, `bash:sed`, `bash:multi`) shows it; definition never sits under a source.
- Conversation scope vs session scope numbers (interleaved conversations do not leak in).
- Archived session: tree and totals identical, content absent.
- Constant statement count (no N+1) and a query-plan assertion that the scope table is the outer loop.
- `focus_block` for each block type: correct path; focused branch forced past the cap; block outside scope → `found=false` with `scope_hint`.
- Numbers agree with the Hot spots service for the same block (same scope).

Frontend (vitest):
- "No calls" node and unused badge render; header summary and "Unused only" toggle work.
- Tree renders levels, expands lazily, keyboard navigation, ARIA roles.
- `?view=tools&block=…` expands ancestors, selects the node, shows the info panel; reload keeps `node=`.
- Request detail shows "Show in tool tree" only for tool blocks and builds the right URL.
- Scope switch refetches; "Open in request" builds the existing `?block=` link.

## Resolved questions (user, 2026-12-02)

1. Hide the source level for single-baseline tools: yes.
2. Ordering: by occurrences by default; also sortable by size and by total.
3. Show both values per block (size of one block, total accumulated): yes.
4. Whole session as default scope when the session has one conversation: yes.
5. Separate page, not merged into the context tree; navigation from Request detail now, from the session overview's tool summary later.
6. Unused tools: normal sort position, badge on the row, header summary and "Unused only" toggle; no pinning and no separate block.
7. Cap of 50 children per node plus an "other (k more)" row: accepted as the starting value (adjust after the measurement step if needed).

## Implementation status (2026-12-02)

Built on 2026-12-02 and merged as PR #108 (0.7.1); later changes (tabs, performance, merge of #103) were made 2026-12-03 to 2026-12-11 on `109_tool_tables_support`. The test counts below are from 2026-12-02; on 2026-12-15 `tests/test_tool_tree.py` has 40 test cases and the whole backend suite 965, the UI suite 287 tests. Re-check `git log` for what is committed.

**What exists**
- Backend: `analysis/tool_tree.py` (pure roll-up, parent pointers, sorting), `db/tool_tree_service.py` (TEMP tables `tt_scope`/`tt_blocks`, read-time call/result self-join, leaf aggregation in SQL, 60 s cache, `focus_block`/`focus_node`, scope hint), endpoints `GET /api/sessions/{id}/tool-tree` and `/tool-tree/children` in `api/routers/sessions.py`. No schema change, no migration. `tests/test_tool_tree.py`: 37 tests (roll-up arithmetic, hidden source level, definition versions, merged calls, unused tools, unlinked results, sorting, paging and the "other (k more)" totals, scope switch and scope-dependent unused flag, auto scope, focus for every block type, focus past the page cap, scope hint, reload by node key, `unused_only`, agreement with Hot spots, no dependence on stored content, query plan, constant statement count, temp-table cleanup, cache reuse/invalidation, endpoint validation).
- Frontend: generic `components/ui/Tree.tsx` (ARIA tree, roving tabindex, arrow/Home/End/Enter keys, controlled expansion and selection, reveal), `components/toolTree/ToolTree.tsx` and `ToolTreeInfo.tsx` (the **Tools** view, `?view=tools`), `api/client.ts` types and calls, `useToolTree`, the **Tools** segment in `SessionDetail`, and **Show in tool tree** in the Request detail block inspector (`BlockInspector` -> `RequestWorkbench` -> `RequestDetail`). Tests: `Tree.test.tsx`, `ToolTree.test.tsx` (lazy levels, No-calls node, selection in URL, sort, unused-only, show more, deep link incl. scope retry, reload, failure messages), additions to `BlockInspector`, `RequestDetail` and `SessionDetail` tests.
- Docs updated in the same change: `SPEC.md` (endpoints, file tree), `docs/hot-spots.md` ("The Tools page"), `docs/development.md` ("Tool tree queries"), `docs/changelog.md` (Unreleased), `AGENTS.md`, roadmap row 10.
- Checks run: `python -m pytest` all green; in `ui/`: `npm run typecheck`, `npm run lint` (one pre-existing warning in `SessionLineage.tsx`), `npm run check:unused`, `npm test` (47 files, 263 tests) all green.

**Differences from the plan**
1. A tool with **one** definition version shows a single **Definition** node (the leaf itself); the "Definition (N versions)" group exists only when there are several.
2. **Node keys:** invocations are `inv:<tool>|<call hash>`, results `res:<tool>|<call hash>|<hash>`, unlinked results `ures:<tool>|<hash>`; the "Unlinked results" group is `unlinked:<tool>`. Content without a hash (hidden/empty) is one bucket per tool with hash `?`.
3. **API additions:** `scope=auto` (default: the whole session when it has one conversation, else the latest conversation), `focus_node` (reload and shared links), `unused_only` (applied on the server so unused tools beyond the first page are found). `focus` overrides `unused_only`. Paging of the tool level is "Show more" = a larger `limit` (the root has no `children` call). The focus chain returns each level as a prefix long enough to contain the focused child.
4. **Info panel** is its own component, not `BlockInspector`: it shows the node facts, `BlockOccurrences` and **Open in request**, plus **View contents** for block nodes. `BlockInspector` is not reusable as is (it carries the Request-detail selection chrome and jump buttons). **Changed 2026-12-03 (user):** the text of the node's latest occurrence is no longer in the side panel; it is in a **Block contents** panel *below the tree*, using the content viewer extracted from `RequestWorkbench` into `components/request/BlockContent.tsx` (shared with Request detail, so both show the same viewer). **View contents** scrolls to that panel, **Back to tree** (in the panel) scrolls to and focuses the selected node.
5. **Tree look:** chevron rotation only; no height animation and no virtualisation (lists are capped at 50 per level). The thin bar is relative to the parent's total (largest tool at the top level); the share of the scope is in its tooltip and the panel. Styling remarks on the Hot spots page are still pending (D23), so the look is not final.
6. A scope or sort change remounts the tree (expansion resets; the selected node is re-expanded from `?node=`).
7. An invocation's `request_count` sums the requests of its calls per source: only when one call text ran under two sources can it exceed the distinct count (not examined on real data).
8. The Block contents panel fetches the blocks of the selected node's latest request (the query Request detail already uses); on very large requests that is the heaviest part of selecting a block node.
9. The Tools view's sort control is a dropdown (not the segmented control), and the Size column comes before Occurrences (user, 2026-12-03).
10. **Show sources toggle (user, 2026-12-03), supersedes the plan's "hide the source level only for a single baseline source":** the source level is **off by default** (`sources=true` / `?sources=1` turns it on); off, every tool lists its invocations directly beside its definition and an invocation whose source is a program shows it as a badge. Keys, totals and sorting are unchanged; a focus on a source key resolves to its tool; `sources` is part of the cache key and of the view's remount key. The single-baseline rule still applies when the toggle is on.
11. **Tabs (user, 2026-12-03, final layout revision):** the Tools view has four tabs: *Tool definitions*, *Tool calls*, *Tool results* (tables of size, occurrences, total with a **Repeated only** toggle, on by default) and *Call tree* (the tree described above; default when no `?tab=`). Tables are the Hot spots **block** ranking filtered by `block_type`; for this the hotspots endpoint gained `min_occurrences`, `sort=size` and `scope=auto` (`block_occurrence_service.resolve_scope`, shared with the tool tree). Scope and sort are shared across tabs through the URL; every tab has the same details panel (plus **Show in tool tree →** on the table tabs) and the contents panel below. Selection in a table is `?node=<block hash>`; switching tabs clears `node`, `block` and `request`. The Request detail link now carries `tab=tree`. Code: `ToolsView.tsx` (tabs), `ToolBlockTable.tsx`, `ToolsControls.tsx` (scope/sort controls, URL helper), `useContentsScroll.ts`. Tests: `ToolsView.test.tsx`, additions to `test_hotspots.py`.

**Measurements (work item 5).** Option 1 (read-time link) was timed on a **read-only open of the 2026-11-25 backup snapshot** of the author's database (the live database was not touched). Two sessions, session scope, SQLite page cache warm unless stated; Hot spots block grouping measured in the same state:

| Session | Tool tree, first call after the file was cold | Tool tree, build | Hot spots, block grouping | Tool tree, cached |
|---|---|---|---|---|
| 4,032 requests | 36 s (OS file cache cold; includes building the conversation membership) | 1.8 s | 1.0-1.1 s | < 10 ms |
| 673 requests | 8.5 s (same) | 0.64 s | 0.65 s | < 10 ms |

Conversation scope: 2.1-2.2 s (4,032) and 0.22 s (673) with the membership already built. The build is therefore within about 1.7x of the Hot spots block grouping and equal on the smaller session; **Option 1 is acceptable and Option 2 (`blocks.call_hash`) is not needed now**. The first-call figure is dominated by reading the file and by the conversation membership, the same cost Hot spots and Conversations pay.

**Table tabs performance (found by the user, fixed 2026-12-03).** The tabs (Hot spots block ranking with `block_type`) took minutes on a long session: SQLite chose `idx_blocks_type` for the inner loop. The defect was already in the Hot spots **Block type** filter; the tabs exposed it, and they were shipped without being timed on real data. Fix: `+b.block_type = :block_type` in `aggregate_select` (no schema change). On the read-only 2026-11-25 backup snapshot, 4,032 requests: tool definitions 105-110 s -> 0.24 s, tool calls 842 s -> 0.38 s, tool results (original not timed) -> 0.39 s; 673 requests: about 0.3 s each; cached sort changes 1-2 ms. Not included: the first load of a session still builds the conversation analysis (about 16 s on the 4,032-request session with a warm file, 23-34 s cold; issue #68 area). It is kept until the session's evidence changes or the server restarts (the 60 s membership cache rebuilds from it in 0.05 s; an earlier note in the conversation that the cost returned every 60 s was wrong).

**First-load improvements (user: A-C, 2026-12-03).** A: the evidence fingerprint and the graph build are single-flight (`session_lineage_service._single_flight`). B: `SessionDetail` requests the trend only on Summary. C: `CACHE_BYTES_LIMIT` 12 MB -> 48 MB. Measured on the snapshot (4,032 requests, warm file): 2 and 3 parallel callers took 30-36 s and up to 75 s before, now 16.3-16.6 s with one build; opening the largest session again after two others: no rebuild (13.6 MB serialized retained, which the old limit would have evicted); the largest graph is 10.4 MB serialized, about 33 MB of Python objects (shallow-size sum). Option D (Tools view opens on the whole session without waiting for the conversation list) was explained and **not** decided.

**Merged with main (2026-12-11):** PR #103 (incremental lineage revision) and the memo lock (#114) are on `main` and merged into this branch; A was re-applied on top of #103's `_current`/`graph_for_session` (single-flight around both), B and C unchanged. Backend 965 tests pass. Re-measured on the snapshot: 3 parallel callers share one build (15.7 s / 3.8 s wall); 12.1 MB serialized retained for the two largest sessions; peak RSS 1.09 GB; `CACHE_BYTES_LIMIT` kept at 48 MB. Not re-measured: after-capture timing with A (the one-line effect of A is on parallel callers only).

**Not done / not verified**
- **No screenshot or scripted browser check** of the layout or the light/dark themes; automated checks are jsdom tests only. The user has used the tree and the tabs in a browser (their feedback drove the later layout changes), but no systematic pass was recorded.
- No screenshot in the docs or README. The link from the session overview's tool summary is planned: see [unconfirmed_drafts/tool-summary-link.md](../unconfirmed_drafts/tool-summary-link.md). Opening the Tools view on the whole session without waiting for the conversation list is drafted in [unconfirmed_drafts/tools-view-whole-session-first.md](../unconfirmed_drafts/tools-view-whole-session-first.md) (not decided).
- The deep link was tested at service, endpoint and jsdom level against fixtures, not against the author's database.
- Ollama (no tool blocks) is covered by a service test of a session without tool blocks and the generic empty-state text; there is no Ollama-specific fixture.
- The look of the page waits for the user's Hot spots styling remarks (D23).
