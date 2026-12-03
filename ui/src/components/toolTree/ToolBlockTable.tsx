import { useMemo } from 'react'
import type { KeyboardEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import type { BlockHotspotRow, HotspotParams, HotspotSort, ToolTreeRow, ToolTreeSort } from '../../api/client'
import { useSessionHotspots } from '../../api/hooks'
import { barPercent } from '../hotspots/labelFit'
import { ToolTreeContents } from './ToolTreeContents'
import { ToolTreeInfo } from './ToolTreeInfo'
import { SORTS, ScopeSelect, SortSelect, WHOLE_SESSION, scopePatch, useUrlUpdate } from './ToolsControls'
import { useContentsScroll } from './useContentsScroll'

export type ToolBlockType = 'tool_definition' | 'tool_call' | 'tool_result'

const NOUNS: Record<ToolBlockType, { plural: string; kind: ToolTreeRow['kind'] }> = {
  tool_definition: { plural: 'tool definitions', kind: 'definition' },
  tool_call: { plural: 'tool calls', kind: 'invocation' },
  tool_result: { plural: 'tool results', kind: 'result' },
}
const HOTSPOT_SORT: Record<ToolTreeSort, HotspotSort> = { occurrences: 'occurrences', size: 'size', total: 'total_tokens' }

function fmt(value: number): string {
  return value.toLocaleString()
}

/** A block ranking row as the node the shared details and contents panels understand. */
function asNode(row: BlockHotspotRow, kind: ToolTreeRow['kind']): ToolTreeRow {
  return {
    key: row.key, kind, label: row.label ?? row.block_type ?? 'Block', tool_name: row.tool_name ?? 'unknown tool', source_key: row.source_key,
    size_tokens: row.tokens_per_occurrence, occurrence_count: row.occurrence_count, request_count: row.request_count,
    total_tokens: row.total_tokens, share_pct: row.share_pct, child_count: 0, unused: false,
    first_seen_session_seq: row.first_seen_session_seq, last_seen_session_seq: row.last_seen_session_seq,
    latest: row.latest, preview: row.preview, content_purged: row.content_purged,
  }
}

function moveFocus(event: KeyboardEvent<HTMLTableRowElement>, onSelect: () => void) {
  if (event.target !== event.currentTarget) return
  const row = event.currentTarget
  if (event.key === 'Enter' || event.key === ' ') onSelect()
  else if (event.key === 'ArrowDown') (row.nextElementSibling as HTMLElement | null)?.focus()
  else if (event.key === 'ArrowUp') (row.previousElementSibling as HTMLElement | null)?.focus()
  else return
  event.preventDefault()
}

/**
 * One tab of the Tools view: the distinct tool definitions, calls or results of a scope as a table of size,
 * occurrences and total (the Hot spots block ranking filtered by block type), with the same details and contents
 * panels as the tool tree and a jump to the tree.
 */
export function ToolBlockTable({ sessionId, blockType }: { sessionId: string; blockType: ToolBlockType }) {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const update = useUrlUpdate()
  const noun = NOUNS[blockType]
  const sort: ToolTreeSort = SORTS.includes(searchParams.get('sort') as ToolTreeSort) ? (searchParams.get('sort') as ToolTreeSort) : 'occurrences'
  const conversation = searchParams.get('conversation')
  const scopeParam = searchParams.get('scope')
  const repeatedOnly = searchParams.get('repeated') !== '0'
  const selectedKey = searchParams.get('node')

  const params = useMemo<Omit<HotspotParams, 'limit' | 'offset'>>(() => ({
    group: 'block', block_type: blockType, sort: HOTSPOT_SORT[sort], min_occurrences: repeatedOnly ? 2 : 0,
    scope: conversation || scopeParam === 'conversation' ? 'conversation' : scopeParam === 'session' ? 'session' : 'auto',
    conversation,
  }), [blockType, sort, repeatedOnly, conversation, scopeParam])
  const query = useSessionHotspots(sessionId, params)

  const first = query.data?.pages[0]
  const last = query.data?.pages[query.data.pages.length - 1]
  const rows = useMemo(() => (query.data?.pages ?? []).flatMap((page) => page.rows as BlockHotspotRow[]), [query.data])
  const selected = rows.find((row) => row.key === selectedKey) ?? null
  const selectedNode = selected ? asNode(selected, noun.kind) : null
  const selectedConversation = first?.conversations.find((c) => c.selected)?.key ?? ''
  const scopeValue = first?.scope === 'session' ? WHOLE_SESSION : selectedConversation
  const scopeLabel = first?.scope === 'session' ? 'the whole session' : `conversation ${first?.conversations.find((c) => c.selected)?.code ?? ''}`.trim()
  const largest = Math.max(0, ...rows.map((row) => row.total_tokens))
  const { contentsRef, listRef, viewContents, backToList } = useContentsScroll(selectedKey, 'data-row-key')
  const showInTree = () => {
    if (!selected?.latest.request_id) return
    update({ tab: 'tree', block: String(selected.latest.block_id), request: selected.latest.request_id, node: null, repeated: null })
  }

  const header = (label: string, own: ToolTreeSort, width: string) => (
    <th scope="col" className={`${width} pl-2 text-right font-medium`}>{sort === own ? `${label} ▾` : label}</th>
  )

  return (
    <section aria-label={`Tool ${noun.plural}`} className="min-w-0 space-y-4">
      <div className="panel space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <ScopeSelect conversations={first?.conversations ?? []} value={scopeValue} onChange={(value) => update(scopePatch(value))} />
          <SortSelect value={sort} onChange={(value) => update({ sort: value === 'occurrences' ? null : value })} />
          <button type="button" aria-pressed={repeatedOnly} className={`app-button min-h-8 py-1 text-xs ${repeatedOnly ? 'border-[var(--accent)] bg-[var(--accent-soft)]' : ''}`}
            title="Only blocks that occur in at least two requests"
            onClick={() => update({ repeated: repeatedOnly ? '0' : null, node: null })}>Repeated only</button>
        </div>
        {last && first && (
          <p className="text-xs text-[var(--text-muted)]">
            {fmt(first.total_rows)} distinct {noun.plural}{repeatedOnly ? ' carried more than once' : ''} ·{' '}
            <span title="Sum of the visible tokens of every block in every request of the scope; not the provider's billed total">
              {fmt(last.summary.returned_tokens)} of {fmt(last.summary.visible_tokens_total)} visible tokens
            </span>
            {' · '}{fmt(last.summary.scope_request_count)} request{last.summary.scope_request_count === 1 ? '' : 's'}
          </p>
        )}
      </div>

      {query.isLoading && <p className="py-8 text-center text-sm text-[var(--text-muted)]">Analysing the tools…</p>}
      {query.isError && !first && <p role="alert" className="py-8 text-center text-sm text-[var(--danger)]">The {noun.plural} could not be loaded.</p>}

      {first && (
        <div className={`grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_22rem] ${query.isFetching && !query.isFetchingNextPage ? 'opacity-70' : ''}`}>
          <div ref={listRef} className="surface min-w-0 overflow-hidden rounded-lg border border-[var(--border)]">
            {rows.length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-[var(--text-muted)]">
                {repeatedOnly ? `No ${noun.plural} carried more than once in this scope. Switch off “Repeated only” to see them all.` : `No ${noun.plural} in this scope.`}
              </p>
            ) : (
              <table role="grid" aria-label={`Distinct ${noun.plural}`} className="w-full table-fixed text-sm">
                <thead className="border-b border-[var(--border)] bg-[var(--surface-muted)] text-[11px] uppercase tracking-wide text-[var(--text-muted)]">
                  <tr className="h-7">
                    <th scope="col" className="pl-3 text-left font-medium">{blockType === 'tool_definition' ? 'Tool' : blockType === 'tool_call' ? 'Call' : 'Result'}</th>
                    {header('Size', 'size', 'w-20')}
                    {header('Occ', 'occurrences', 'w-16')}
                    {header('Total', 'total', 'w-28')}
                    <th scope="col" aria-hidden className="hidden w-20 sm:table-cell" />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row, index) => {
                    const isSelected = row.key === selectedKey
                    const pick = () => update({ node: row.key })
                    const name = blockType === 'tool_definition' ? (row.tool_name ?? row.label ?? '—') : (row.preview ?? row.label ?? '—')
                    return (
                      <tr key={row.key} data-row-key={row.key} aria-selected={isSelected} tabIndex={isSelected || (!selectedKey && index === 0) ? 0 : -1}
                        onClick={pick} onKeyDown={(event) => moveFocus(event, pick)}
                        className={`cursor-default border-b border-[var(--border)] outline-none last:border-b-0 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent)] ${isSelected ? 'bg-[var(--surface-selected)]' : 'hover:bg-[var(--surface-hover)]'}`}>
                        <td className="min-w-0 py-1 pl-3 pr-2">
                          <span className="flex min-w-0 items-center gap-2">
                            <span className={`truncate ${blockType === 'tool_definition' ? '' : 'font-mono text-xs'}`} title={row.preview ? `${row.label}\n${row.preview}` : (row.label ?? undefined)}>{name}</span>
                            {blockType !== 'tool_definition' && row.tool_name && <span className="app-badge shrink-0">{row.tool_name}</span>}
                            {row.content_purged && <span title="The text is no longer stored" className="app-badge shrink-0">purged</span>}
                          </span>
                        </td>
                        <td className="pl-2 text-right text-sm tabular-nums text-[var(--text-muted)]" title={row.tokens_per_occurrence == null ? 'The occurrences differ in size' : `${fmt(row.tokens_per_occurrence)} tokens each`}>
                          {row.tokens_per_occurrence == null ? 'varies' : fmt(row.tokens_per_occurrence)}
                        </td>
                        <td className="pl-2 text-right text-sm tabular-nums text-[var(--text-muted)]" title={`${fmt(row.occurrence_count)} occurrences in ${fmt(row.request_count)} requests`}>{fmt(row.occurrence_count)}</td>
                        <td className="pl-2 text-right text-sm font-semibold tabular-nums" title={`${fmt(row.total_tokens)} tokens in total`}>{fmt(row.total_tokens)}</td>
                        <td aria-hidden className="hidden pl-2 pr-2 sm:table-cell" title={`${row.share_pct}% of the visible tokens of the scope`}>
                          <span className="block h-1.5 w-full rounded-sm bg-[var(--surface-muted)]">
                            <span className="block h-full rounded-sm bg-[var(--accent)]" style={{ width: `${barPercent(row.total_tokens, largest)}%`, minWidth: row.total_tokens > 0 ? 2 : 0 }} />
                          </span>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            )}
            {query.hasNextPage && (
              <div className="flex justify-center border-t border-[var(--border)] p-2">
                <button type="button" className="app-button min-h-8 py-1 text-xs" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
                  {query.isFetchingNextPage ? 'Loading…' : 'Show more'}
                </button>
              </div>
            )}
          </div>
          <ToolTreeInfo row={selectedNode} scopeLabel={scopeLabel} onViewContents={selectedNode?.latest?.request_id ? viewContents : undefined}
            onShowInTree={selectedNode?.latest?.request_id ? showInTree : undefined}
            onOpenRequest={(at) => navigate(`/requests/${at.request_id}?block=${at.block_id}`)} />
        </div>
      )}

      {selectedNode?.latest?.request_id && (
        <div ref={contentsRef} className="scroll-mt-4">
          <ToolTreeContents key={selectedNode.key} row={selectedNode} onBackToTree={backToList} backLabel={`Back to ${noun.plural}`} />
        </div>
      )}
    </section>
  )
}
