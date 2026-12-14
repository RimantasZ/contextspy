# Draft 12: Link the session overview's tool summary to the Tools view

Status: **DRAFT, not approved.** Written 2026-12-15. Agreed as a later addition on 2026-12-02 ([../archive/tool-tree.md](../archive/tool-tree.md), decision 8). Part of [../ANALYSIS_ROADMAP.md](../ANALYSIS_ROADMAP.md). Branch `109_tool_tables_support` does not contain it.

## Goal
From the tool summary on the session page's Summary view (the treemap "Tool composition" and the "Exact tool values" table in `components/ToolBreakdown.tsx`, `ToolTreemap.tsx`), open the Tools view on that tool.

## What exists
- The summary is built from `useToolStats(sessionId)` rows (`ToolStat`: `tool_name`, `definition_tokens`, `result_tokens`) and is whole-session.
- The call tree selects a node by `?node=<key>`; a tool's key is `tool:<tool_name>`, and `?node=` is resolved through the server's `focus_node` (the path is expanded, the node selected and scrolled into view). Scope comes from `?scope=session`.
- The Tools view lives at `/sessions/:id?view=tools&tab=tree`.

## Design
1. **Table:** the tool name in each "Exact tool values" row becomes a link to `/sessions/:id?view=tools&tab=tree&scope=session&node=tool:<name>`. Rows keep their colours and sorting; the link is the name only (the header buttons keep sorting).
2. **Treemap:** a click on a tool's cell (and Enter on a focused cell, the treemap already has keyboard handling) navigates to the same URL; the "Other" grouped cell goes to the Tools view without a node (tab `tree`, sorted by total).
3. **Section header:** an "Open Tools view →" link next to the "Tool composition" title, to `?view=tools&tab=tree&scope=session`.
4. `scope=session` is explicit because the summary is whole-session; the Tools view may default to another scope (see [tools-view-whole-session-first.md](tools-view-whole-session-first.md)).
5. A tool the tree does not know (for example only definitions were captured and the tool name differs by spelling) yields `found: false, reason: not_in_tree`: the view shows its existing message and stays on the unselected tree. No special handling needed.

## To verify before building
- Do the `ToolStat` names equal the tree's `tool_name` for every tool (same source column `blocks.tool_name` vs `tool_stats`)? Not checked yet; compare on the snapshot.
- Do the summary's numbers (`definition_tokens`, `result_tokens`, and its "Context" percentage) agree with the tool's total in the tree? They are computed differently (`tool_stats` rows per request vs the occurrence totals of blocks) and may differ; if they do, the link text or a tooltip should say what each number means, otherwise users will think one is wrong. This is the main risk of the draft.
- Ollama sessions have no tool blocks (no tool tree); the summary then has nothing to link to or the tree shows its empty state.

## Tests
- vitest: table row link `href`; treemap click and Enter navigate with the right URL (`ToolTreemap.interaction.test.tsx` has the pattern); "Other" cell and header link; names with `:`/`/`/spaces are URL-encoded and decode back to the same `node` (`mcp__server__tool` names).
- One end-to-end style test in `ToolsView.test.tsx`: opening `?view=tools&tab=tree&scope=session&node=tool:Bash` selects the tool (the `focus_node` path exists already).
- Docs: one sentence in the "Tools page" section of `docs/hot-spots.md`; changelog line.

## Open questions
1. Row link only, or also the treemap cell? (Cells are small; keyboard behaviour must stay unchanged.)
2. Should the link open the tree or the table tab of the tool's block type (definitions)? Proposed: the tree, since it shows the definition, calls and results together.
