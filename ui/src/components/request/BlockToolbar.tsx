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
import type { BlockVisual } from '../../lib/blockVisuals'
import { BLOCK_VISUALS } from '../../lib/blockVisuals'
import type { ArrangementPreset } from '../../lib/blockArrangement'

const FILTERS: BlockVisual[] = ['system', 'user', 'assistant', 'thinking', 'tool_call', 'tool_result', 'tool_definition', 'prefill', 'other']
const COMPACT_TOKENS = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 })

export type ShowMode = 'all' | 'new' | 'highlight'

export function BlockToolbar({
  available,
  active,
  tokenTotals,
  search,
  arrangement,
  arrangementDisabled = false,
  hideZero,
  density,
  showMode = 'all',
  showDisabledReason = null,
  showNote = null,
  onToggleType,
  onSearch,
  onArrangement,
  onHideZero,
  onDensity,
  onShowMode,
  onLargest,
}: {
  available: Set<BlockVisual>
  active: Set<BlockVisual>
  tokenTotals: Partial<Record<BlockVisual, number>>
  search: string
  arrangement: ArrangementPreset
  arrangementDisabled?: boolean
  hideZero: boolean
  density: number
  showMode?: ShowMode
  /** When set, the Show control is disabled and this is its tooltip. */
  showDisabledReason?: string | null
  /** Tooltip while enabled, e.g. to say the baseline is only the previous request in the conversation. */
  showNote?: string | null
  onToggleType: (visual: BlockVisual) => void
  onSearch: (value: string) => void
  onArrangement: (value: ArrangementPreset) => void
  onHideZero: (value: boolean) => void
  onDensity: (value: number) => void
  onShowMode?: (value: ShowMode) => void
  onLargest: () => void
}) {
  return (
    <div className="space-y-2.5 border-b border-[var(--border)] p-3">
      <div className="flex flex-wrap items-center gap-2">
        <label className="min-w-[180px] flex-1 sm:max-w-xs">
          <span className="sr-only">Search request blocks</span>
          <input
            type="search"
            value={search}
            onChange={(event) => onSearch(event.target.value)}
            placeholder="Search content or tool…"
            aria-label="Search request blocks"
            className="app-field w-full py-1.5"
          />
        </label>
        <label className="flex items-center gap-1.5 text-xs text-[var(--text-muted)]">
          Arrange
          <select
            value={arrangement}
            disabled={arrangementDisabled}
            title={arrangementDisabled ? 'Arrangement options are available for request blocks only' : undefined}
            onChange={(event) => onArrangement(event.target.value as ArrangementPreset)}
            className="app-field py-1.5"
          >
            <option value="sequence">Sequence</option>
            <option value="turn">Turn</option>
            <option value="toolPair">Tool pair</option>
            <option value="largestFirst">Size (largest first)</option>
          </select>
        </label>
        <label className="flex items-center gap-1.5 text-xs text-[var(--text-muted)]">
          Size
          <select value={density} onChange={(event) => onDensity(Number(event.target.value))} className="app-field py-1.5">
            <option value={22}>Smaller</option>
            <option value={26}>Default</option>
            <option value={30}>Larger</option>
          </select>
        </label>
        <label className="flex items-center gap-1.5 text-xs text-[var(--text-muted)]">
          Show
          <select
            value={showDisabledReason ? 'all' : showMode}
            disabled={showDisabledReason != null}
            title={showDisabledReason ?? showNote ?? undefined}
            onChange={(event) => onShowMode?.(event.target.value as ShowMode)}
            className="app-field py-1.5"
          >
            <option value="all">All</option>
            <option value="new">New only</option>
            <option value="highlight">Highlight new</option>
          </select>
        </label>
        <label className="flex min-h-8 items-center gap-1.5 text-xs text-[var(--text-muted)]">
          <input type="checkbox" checked={hideZero} onChange={(event) => onHideZero(event.target.checked)} />
          Hide zero-token
        </label>
        <button type="button" onClick={onLargest} className="app-button min-h-8 py-1 text-xs">Jump to largest</button>
      </div>
      <div className="flex flex-wrap gap-1.5" aria-label="Filter block types">
        {FILTERS.filter((visual) => available.has(visual)).map((visual) => {
          const item = BLOCK_VISUALS[visual]
          const enabled = active.has(visual)
          return (
            <button
              key={visual}
              type="button"
              aria-pressed={enabled}
              title={`${item.label}: ${(tokenTotals[visual] ?? 0).toLocaleString()} tokens`}
              onClick={() => onToggleType(visual)}
              className={`inline-flex min-h-7 items-center gap-1 rounded-full border px-2.5 text-[11px] font-medium ${enabled ? 'border-[var(--graphical-border)] text-[var(--block-ink)]' : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)] opacity-60'}`}
              style={enabled ? { background: item.color, borderColor: item.border } : undefined}
            >
              <span className="font-bold" aria-hidden="true">{item.short}</span>
              <span>{item.label}</span>
              <span className="ml-0.5 tabular-nums opacity-70">{COMPACT_TOKENS.format(tokenTotals[visual] ?? 0)}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
