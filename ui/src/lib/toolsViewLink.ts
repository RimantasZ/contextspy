// Copyright 2026 Rimantas Zukaitis

/** Links from the session summary to the Tools view (plans/tool-summary-link.md). */
export interface ToolsViewLinks {
  /** The Tools view call tree, whole session, nothing selected. */
  all: string
  /** The same view with one tool selected; null for a name the tree does not list. */
  tool: (toolName: string) => string | null
}

// The summary names a tool without a name `unknown`; the tree calls the same group `(unknown)`.
const NOT_IN_TREE = new Set(['unknown'])

export function toolsViewHref(sessionId: string, toolName?: string): string {
  const params = new URLSearchParams({ view: 'tools', tab: 'tree', scope: 'session' })
  if (toolName !== undefined) params.set('node', `tool:${toolName}`)
  return `/sessions/${encodeURIComponent(sessionId)}?${params.toString()}`
}

export function toolsViewLinks(sessionId: string): ToolsViewLinks {
  return {
    all: toolsViewHref(sessionId),
    tool: (toolName) => (NOT_IN_TREE.has(toolName) ? null : toolsViewHref(sessionId, toolName)),
  }
}
