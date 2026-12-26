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
import type { ReactNode } from 'react'
import type { OccurrenceEntry, ToolTreeRow } from '../../api/client'
import { BlockOccurrences } from '../request/BlockOccurrences'

export const KIND_LABELS: Record<ToolTreeRow['kind'], string> = {
  tool: 'Tool',
  source: 'Source',
  definitions: 'Definition versions',
  definition: 'Tool definition',
  nocalls: 'No calls',
  unlinked: 'Unlinked results',
  invocation: 'Invocation (call)',
  result: 'Tool result',
}

function Fact({ name, hint, children }: { name: string; hint?: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt title={hint} className="text-[var(--text-muted)]">{name}</dt>
      <dd className="break-words font-medium tabular-nums">{children}</dd>
    </div>
  )
}

function seen(first: number | null, last: number | null): string {
  if (first == null && last == null) return '—'
  const f = first == null ? '—' : `#${first}`
  const l = last == null ? '—' : `#${last}`
  return f === l ? f : `${f}–${l}`
}

/** The side panel of the tool tree: facts about the selected node, its content, and where it is carried. */
export function ToolTreeInfo({ row, scopeLabel, onOpenRequest, onViewContents, onShowInTree }: {
  row: ToolTreeRow | null
  scopeLabel: string
  onOpenRequest: (at: { request_id: string; block_id: number }) => void
  /** Scrolls to the contents panel below the tree; offered for nodes that are blocks. */
  onViewContents?: () => void
  /** Opens the call tree on this block; given on the tabs that list blocks, not in the tree itself. */
  onShowInTree?: () => void
}) {
  if (!row) {
    return (
      <aside className="panel-elevated flex min-h-48 items-center justify-center text-center text-sm text-[var(--text-muted)]" aria-label="Tool tree details">
        Select a node to see its size, the tokens it adds up to, and where it is carried.
      </aside>
    )
  }
  const latest = row.latest?.request_id ? { request_id: row.latest.request_id, block_id: row.latest.block_id } : null
  const isBlock = row.kind === 'definition' || row.kind === 'invocation' || row.kind === 'result'
  const open = (entry: OccurrenceEntry) => onOpenRequest({ request_id: entry.request_id, block_id: entry.block_id })

  return (
    <aside className="panel-elevated min-w-0 space-y-3 self-start overflow-hidden lg:sticky lg:top-4" aria-label="Tool tree details">
      <div className="min-w-0">
        <div className="text-[10px] uppercase tracking-wide text-[var(--text-muted)]">{KIND_LABELS[row.kind]}</div>
        <h3 className="break-words text-sm font-semibold">{row.kind === 'result' || row.kind === 'invocation' ? `${row.tool_name} · ${row.label}` : row.label}</h3>
      </div>

      {row.kind === 'nocalls' && (
        <p className="text-xs text-[var(--text-muted)]">
          This tool was never called in {scopeLabel}, yet its definition was sent with every request:
          <strong className="text-[var(--text)]"> {row.total_tokens.toLocaleString()} tokens</strong> carried for nothing.
          “Never called” means no call in the visible blocks of this scope; calls dropped by compaction, or hidden by a partial or opaque request, are not counted.
        </p>
      )}
      {row.kind === 'tool' && row.unused && (
        <p className="text-xs text-[var(--text-muted)]">
          Never called in {scopeLabel}: the whole total is its definition, carried in every request.
        </p>
      )}

      <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
        {row.size_tokens != null && <Fact name="Size" hint="Tokens of one distinct block">{row.size_tokens.toLocaleString()}</Fact>}
        <Fact name="Total" hint="Tokens accumulated over every request that carries it">{row.total_tokens.toLocaleString()}</Fact>
        <Fact name="Share" hint="Share of the visible tokens of the scope">{row.share_pct}%</Fact>
        {row.kind !== 'nocalls' && (
          <Fact name={row.kind === 'tool' || row.kind === 'source' ? 'Calls' : 'Occurrences'}
            hint="Times the block appears across the requests of the scope">{row.occurrence_count.toLocaleString()}</Fact>
        )}
        {row.request_count != null && <Fact name="Requests">{row.request_count.toLocaleString()}</Fact>}
        {row.kind !== 'nocalls' && <Fact name="Seen in">{seen(row.first_seen_session_seq, row.last_seen_session_seq)}</Fact>}
        {row.child_count > 0 && <Fact name="Children">{row.child_count.toLocaleString()}</Fact>}
        {row.kind !== 'nocalls' && row.source_key && <Fact name="Source"><span className="font-mono text-[11px]">{row.source_key}</span></Fact>}
        <Fact name="Scope">{scopeLabel}</Fact>
      </dl>

      {latest && row.kind !== 'nocalls' && (
        <div className="flex flex-wrap gap-2">
          {isBlock && onViewContents && (
            <button type="button" className="app-button-primary min-h-8 flex-1 rounded-md px-3 py-1 text-xs font-medium" onClick={onViewContents}>
              View contents
            </button>
          )}
          <button type="button" className="app-button min-h-8 flex-1 py-1 text-xs" onClick={() => onOpenRequest(latest)}
            aria-label={`Open the latest request carrying ${row.label}`}>
            Open in request #{row.latest?.session_seq ?? '—'}
          </button>
          {onShowInTree && (
            <button type="button" className="app-button min-h-8 w-full py-1 text-xs" onClick={onShowInTree}>Show in tool tree →</button>
          )}
        </div>
      )}

      {isBlock && latest && (
        <BlockOccurrences key={row.key} requestId={latest.request_id} blockId={latest.block_id} onOpen={open} />
      )}
    </aside>
  )
}
