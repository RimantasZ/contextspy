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
import { useCallback } from 'react'
import { useSearchParams } from 'react-router-dom'
import { TOOL_TREE_SORTS } from '../../api/client'
import type { ToolTreeScope, ToolTreeSort } from '../../api/client'
import { pickParam } from '../../lib/urlParams'

/**
 * Every URL parameter the Tools view owns (the session view parameters stay untouched). The list is the one source:
 * the session page clears it when the view changes, `useUrlUpdate` only accepts these names, and `readParam` reads them.
 */
export const TOOL_TREE_URL_PARAMS = ['tab', 'scope', 'conversation', 'sort', 'node', 'block', 'request', 'unused', 'sources', 'repeated'] as const
export type ToolsParam = (typeof TOOL_TREE_URL_PARAMS)[number]

export function readParam(searchParams: URLSearchParams, name: ToolsParam): string | null {
  return searchParams.get(name)
}

export const WHOLE_SESSION = '__session'

export interface ScopeOption { key: string; code: string | null; request_count: number }

/** Scope and sort of the Tools view as the URL names them; every tab reads them the same way. */
export function useToolsScope(): { scope: ToolTreeScope; conversation: string | null; sort: ToolTreeSort } {
  const [searchParams] = useSearchParams()
  const conversation = readParam(searchParams, 'conversation')
  const scopeParam = readParam(searchParams, 'scope')
  // a named conversation wins; without one, only an explicit "session" / "conversation" leaves the automatic choice
  const scope: ToolTreeScope = conversation || scopeParam === 'conversation' ? 'conversation' : scopeParam === 'session' ? 'session' : 'auto'
  return { scope, conversation, sort: pickParam(readParam(searchParams, 'sort'), TOOL_TREE_SORTS, 'occurrences') }
}

type UrlPatch = Partial<Record<ToolsParam, string | null>>

/** URL parameter changes (`null` removes one), replacing the history entry so tab and scope changes do not pile up. */
export function useUrlUpdate() {
  const [, setSearchParams] = useSearchParams()
  return useCallback((patch: UrlPatch) => {
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous)
      for (const [name, value] of Object.entries(patch)) {
        if (value == null || value === '') next.delete(name)
        else next.set(name, value)
      }
      return next
    }, { replace: true })
  }, [setSearchParams])
}

/** The URL change for a scope select value (a conversation key or the whole session). */
export function scopePatch(value: string): UrlPatch {
  return value === WHOLE_SESSION ? { scope: 'session', conversation: null, block: null } : { scope: null, conversation: value, block: null }
}

/** Conversation / whole session, the same control on every tab of the Tools view. */
export function ScopeSelect({ conversations, value, onChange }: {
  conversations: ScopeOption[]
  value: string
  onChange: (value: string) => void
}) {
  return (
    <label className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
      Scope
      <select aria-label="Scope" className="app-field min-h-8 py-1 text-xs" value={value} onChange={(event) => onChange(event.target.value)}>
        {conversations.map((c) => (
          <option key={c.key} value={c.key}>{`${c.code ?? 'Conversation'} · ${c.request_count.toLocaleString()} requests`}</option>
        ))}
        <option value={WHOLE_SESSION}>Whole session</option>
      </select>
    </label>
  )
}

const SORT_LABELS: Record<ToolTreeSort, string> = { occurrences: 'Count', size: 'Size', total: 'Total' }

export function SortSelect({ value, onChange }: { value: ToolTreeSort; onChange: (value: ToolTreeSort) => void }) {
  return (
    <label className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
      Sort by
      <select aria-label="Sort by" className="app-field min-h-8 py-1 text-xs" value={value} onChange={(event) => onChange(event.target.value as ToolTreeSort)}>
        {TOOL_TREE_SORTS.map((sort) => <option key={sort} value={sort}>{SORT_LABELS[sort]}</option>)}
      </select>
    </label>
  )
}
