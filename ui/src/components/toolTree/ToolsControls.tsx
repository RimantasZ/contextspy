import { useCallback } from 'react'
import { useSearchParams } from 'react-router-dom'
import type { ToolTreeSort } from '../../api/client'

export const WHOLE_SESSION = '__session'
export const SORTS: ToolTreeSort[] = ['occurrences', 'size', 'total']

export interface ScopeOption { key: string; code: string | null; request_count: number }

/** URL parameter changes (`null` removes one), replacing the history entry so tab and scope changes do not pile up. */
export function useUrlUpdate() {
  const [, setSearchParams] = useSearchParams()
  return useCallback((patch: Record<string, string | null>) => {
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
export function scopePatch(value: string): Record<string, string | null> {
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

export function SortSelect({ value, onChange }: { value: ToolTreeSort; onChange: (value: ToolTreeSort) => void }) {
  return (
    <label className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
      Sort by
      <select aria-label="Sort by" className="app-field min-h-8 py-1 text-xs" value={value} onChange={(event) => onChange(event.target.value as ToolTreeSort)}>
        <option value="occurrences">Occurrences</option>
        <option value="size">Size</option>
        <option value="total">Total</option>
      </select>
    </label>
  )
}
