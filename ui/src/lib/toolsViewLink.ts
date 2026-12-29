// Copyright 2026 Rimantas Zukaitis
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.
// Copyright 2026 Rimantas Zukaitis

/** Links from the session summary to the Tools view (plans/tool-summary-link.md). */
export interface ToolsViewLinks {
  /** The Tools view call tree, whole session, nothing selected. */
  all: string
  /** The same view with one tool selected; null for a name the tree does not list. */
  tool: (toolName: string) => string | null
}

/**
 * What the tool summary calls a tool definition without a name (`per_tool_tokens` in analysis/classifier.py;
 * tests/test_tool_tree.py pins the spelling). The tree files the same blocks under `(unknown)` together with unnamed
 * calls and results, so the summary row has no tree node of its own to open.
 */
const UNNAMED_TOOL = 'unknown'

export function toolsViewHref(sessionId: string, toolName?: string): string {
  const params = new URLSearchParams({ view: 'tools', tab: 'tree', scope: 'session' })
  if (toolName !== undefined) params.set('node', `tool:${toolName}`)
  return `/sessions/${encodeURIComponent(sessionId)}?${params.toString()}`
}

export function toolsViewLinks(sessionId: string): ToolsViewLinks {
  return {
    all: toolsViewHref(sessionId),
    tool: (toolName) => (toolName === UNNAMED_TOOL ? null : toolsViewHref(sessionId, toolName)),
  }
}
