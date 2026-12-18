# Draft 12: Link the session overview's tool summary to the Tools view

Status: **in progress** (started 2026-12-18, branch `109_tool_summary_link`, uncommitted). Drafted 2026-12-15, revised after review. Agreed as a later addition on 2026-12-02 ([../archive/tool-tree.md](archive/tool-tree.md), decision 8). Part of [../ANALYSIS_ROADMAP.md](ANALYSIS_ROADMAP.md). Follow-up of GitHub #109; the branch `109_tool_tables_support` is merged and does not contain it.

## Goal
From the tool summary on the session page's Summary view (the treemap "Tool composition" and the "Exact tool values" table in `components/ToolBreakdown.tsx`, `ToolTreemap.tsx`), open the Tools view on that tool.

## What exists
- The summary is built from `useToolStats(sessionId)` rows (`ToolStat`: `tool_name`, `definition_tokens`, `result_tokens`) and is whole-session.
- `ToolBreakdownSection` is shared by three pages: `SessionDetail`, `RequestDetail` and `Dashboard`.
- A treemap cell is already a button: click, Enter and Space select it and fill the selection details bar below the treemap.
- The call tree selects a node by `?node=<key>`; a tool's key is `tool:<tool_name>` (also for MCP tools), and `?node=` is resolved through the server's `focus_node` (the path is expanded, the node selected and scrolled into view). Scope comes from `?scope=session`.
- The Tools view lives at `/sessions/:id?view=tools&tab=tree`.

## How the summary's numbers differ from the tree's
Both sum tokens over every request, so a block resent in N requests counts N times in both. Measured 2026-12-18 on a scratch copy of the database, whole-session scope, the 8 most recent sessions with tool stats (`get_tool_stats` against `get_tool_tree` against raw `blocks` sums):

- **Definitions** match for every tool in all 8 sessions.
- **Results** match for every tool in 6 of the 8 sessions. In the other two (a 157-request and a 47-request session) a tool named `invalid` has calls and results but no definition. The tree lists it as its own row. The summary has no row for it and spreads its result tokens evenly over 11 other tools (net +20,845 and +18,663 tokens). Example: `write` shows 2,135 result tokens in the summary and 243 in the tree.
- **Tool calls** are in the tree but not in the summary. They are 5% to 46% of the tree total in these sessions (e.g. Bash: 5.9M result tokens in both, 10.3M in the tree). Tree total = definitions + calls + results of the raw blocks, exactly.
- **Percentage denominators** differ (the summary uses `tokens_total_input`, the tree visible input block tokens) but stay within about 0.5% of each other in all 8 sessions.

Not seen in these sessions, only suspected from `per_tool_tokens` (`analysis/classifier.py`): a request with no tool definitions yields no rows, so its results are dropped from the summary. Also unchecked: a missing tool name (`unknown` in the summary, `(unknown)` in the tree).

## Design
The links appear only on the session page: `ToolBreakdownSection` takes an optional `sessionId`, and without it (Dashboard, Request detail) it renders as today. Use react-router `<Link>`.

1. **Table:** the tool name in each "Exact tool values" row becomes a link to `/sessions/:id?view=tools&tab=tree&scope=session&node=tool:<name>`. Rows keep their colours and sorting; the link is the name only (the header buttons keep sorting). A row the tree does not list (a name that does not match) has no link; at least the `unknown` row.
2. **Treemap:** cell click and keyboard behaviour stay unchanged. The selection details bar gets an "Open in Tools view →" link to the same URL as the table row. For the "Other" cell it opens the tree without a node. No link for a row the tree does not list.
3. **Section header:** an "Open Tools view →" link next to the "Tool composition" title, to `?view=tools&tab=tree&scope=session`.
4. **Note on the numbers:** a footnote by the table, e.g. "The Tools view totals also include tool call tokens."
5. `scope=session` is explicit because the summary is whole-session. It stays correct whether or not [tools-view-whole-session-first.md](unconfirmed_drafts/tools-view-whole-session-first.md) is built.
6. A tool the tree does not know yields `found: false, reason: not_in_tree`: for a `?node=` link the view shows no message (that is only set for `?block=` links), drops `node` from the URL and stays on the unselected tree. No special handling needed.

The link opens the call tree, not a table tab, since it shows the definition, calls and results together.

## Out of scope
The even split of unattributed results and the dropped results in `per_tool_tokens` look like bugs. Fixing them changes stored `tool_stats` rows and would need a migration, so it belongs in its own change.

## To verify before building
- Names matched for every summary row in the 8 sessions measured. Still unchecked: the `unknown` / `(unknown)` spelling. Decide how a link is suppressed (compare against the names the tree returns, or skip `unknown`).
- Ollama sessions have no tool blocks (no tool tree): confirm the summary has no rows there, so no link leads to an empty view.

## Tests
- vitest: table row link `href`; the details bar link after click and after Enter on a cell (`ToolTreemap.interaction.test.tsx` has the pattern); "Other" and header links; no link for `unknown` or a name the tree lacks; no links without `sessionId`; names with `:`/`/`/spaces are URL-encoded and decode back to the same `node` (`mcp__server__tool` names).
- One end-to-end style test in `ToolsView.test.tsx`: opening `?view=tools&tab=tree&scope=session&node=tool:Bash` selects the tool (the `focus_node` path exists already).
- Docs: one sentence in the "The Tools page" section of `docs/hot-spots.md`; changelog line.

## Implementation status
Written 2026-12-18, not committed, not released, not checked in a browser.

Done:
- `lib/toolsViewLink.ts`: builds the URLs (`toolsViewHref`, `toolsViewLinks`); `unknown` has no link.
- `ToolBreakdownSection` takes an optional `sessionId` (passed by `SessionDetail` only): tool names in the table are links, the section title has "Open Tools view →", a footnote says the Tools view totals include call tokens.
- `ToolTreemap` takes optional `links`; the selection bar shows "Open in Tools view →" (the grouped "Other" cell opens the tree without a node). Cell click and keyboard behaviour are unchanged.
- Tests: `lib/toolsViewLink.test.ts`, `components/ToolBreakdown.test.tsx`, two cases in `toolTree/ToolTree.test.tsx` (`?scope=session&node=tool:Bash` selects the tool; an unlisted tool leaves the tree unselected). The full vitest suite, `tsc` and eslint on the changed files pass.
- `docs/hot-spots.md` (Tools page) and `docs/changelog.md` (0.7.2 section).

Differences from the plan:
- The end-to-end style test is in `ToolTree.test.tsx`, not `ToolsView.test.tsx`: the `focus_node` mocks live there.
- The plan said the view shows its message for an unlisted tool; it does not for `?node=` links (design item 6 corrected).

Not done or not verified:
- No browser check of the links and the layout (the title row and the selection bar wrap on narrow widths: unchecked).
- The "request with no definitions" and `(unknown)` spelling cases are still unconfirmed against data.
