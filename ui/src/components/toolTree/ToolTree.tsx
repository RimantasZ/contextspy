import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { MutableRefObject } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { sessionsApi } from '../../api/client'
import type { ToolTreePage, ToolTreeParams, ToolTreeRow, ToolTreeScope, ToolTreeSort } from '../../api/client'
import { useToolTree } from '../../api/hooks'
import { BLOCK_VISUALS, visualForType } from '../../lib/blockVisuals'
import { Tree } from '../ui/Tree'
import type { TreeItem } from '../ui/Tree'
import { barPercent } from '../hotspots/labelFit'
import { KIND_LABELS, ToolTreeInfo } from './ToolTreeInfo'
import { ToolTreeContents } from './ToolTreeContents'

/** URL parameters this view owns (the session view parameters stay untouched). */
export const TOOL_TREE_URL_PARAMS = ['scope', 'conversation', 'sort', 'node', 'block', 'request', 'unused', 'sources'] as const

const SORTS: ToolTreeSort[] = ['occurrences', 'size', 'total']
const WHOLE_SESSION = '__session'
const PAGE_SIZE = 50
const SCOPE_NOTES: Record<string, string> = {
  auxiliary_request: 'The latest request is auxiliary: showing the whole session.',
  conversation_unavailable: 'That conversation is not available: showing the whole session.',
}
const FOCUS_MESSAGES: Record<string, string> = {
  block_not_found: 'That block no longer exists.',
  not_a_tool_block: 'Only tool definitions, calls and results are part of the tool tree.',
  not_in_tree: 'That block is not in the tool tree of this scope.',
  outside_scope: 'That block is outside the selected scope.',
}

interface RowItem extends TreeItem { type: 'row'; row: ToolTreeRow; barPct: number }
interface MoreItem extends TreeItem { type: 'more'; parent: string | null; remaining: ToolTreePage['remaining']; loading: boolean }
interface StatusItem extends TreeItem { type: 'status'; text: string; retryFor: string | null }
type Item = RowItem | MoreItem | StatusItem

type Focus = { block: number } | { node: string } | null

function pick<T extends string>(value: string | null, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback
}

function fmt(value: number): string {
  return value.toLocaleString()
}

/** Visible rows in order: expanded nodes are followed by their loaded children, then a "show more" row. */
function flatten(
  rootPage: { rows: ToolTreeRow[]; has_more: boolean; remaining: ToolTreePage['remaining'] },
  loaded: Record<string, ToolTreePage>, expanded: ReadonlySet<string>, loading: ReadonlySet<string>, failed: ReadonlySet<string>,
): Item[] {
  const out: Item[] = []
  const walk = (rows: ToolTreeRow[], parent: ToolTreeRow | null, level: number) => {
    const largest = Math.max(0, ...rows.map((row) => row.total_tokens))
    for (const row of rows) {
      const expandable = row.child_count > 0
      const isExpanded = expandable && expanded.has(row.key)
      const barPct = barPercent(row.total_tokens, parent ? parent.total_tokens : largest)
      out.push({ type: 'row', key: row.key, parentKey: parent?.key ?? null, level, expandable, expanded: isExpanded, row, barPct })
      if (!isExpanded) continue
      const page = loaded[row.key]
      if (failed.has(row.key)) {
        out.push({ type: 'status', key: `error:${row.key}`, parentKey: row.key, level: level + 1, expandable: false, expanded: false, text: 'Could not load. Select to retry.', retryFor: row.key })
      } else if (!page) {
        out.push({ type: 'status', key: `loading:${row.key}`, parentKey: row.key, level: level + 1, expandable: false, expanded: false, selectable: false, text: 'Loading…', retryFor: null })
      } else {
        walk(page.rows, row, level + 1)
        if (page.has_more) {
          out.push({ type: 'more', key: `more:${row.key}`, parentKey: row.key, level: level + 1, expandable: false, expanded: false, parent: row.key, remaining: page.remaining, loading: loading.has(row.key) })
        }
      }
    }
  }
  walk(rootPage.rows, null, 0)
  if (rootPage.has_more) {
    out.push({ type: 'more', key: 'more:', parentKey: null, level: 0, expandable: false, expanded: false, parent: null, remaining: rootPage.remaining, loading: false })
  }
  return out
}

function NodeIcon({ row }: { row: ToolTreeRow }) {
  const type = row.kind === 'definition' ? 'tool_definition' : row.kind === 'invocation' ? 'tool_call' : row.kind === 'result' ? 'tool_result' : null
  if (type) {
    const visual = BLOCK_VISUALS[visualForType(type)]
    return (
      <span aria-hidden title={visual.label} style={{ background: visual.color, borderColor: visual.border }}
        className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded border text-[10px] font-semibold text-white">{visual.short}</span>
    )
  }
  const glyph = row.kind === 'tool' ? 'T' : row.kind === 'source' ? 'S' : row.kind === 'nocalls' ? '⊘' : row.kind === 'unlinked' ? '?' : 'D'
  return (
    <span aria-hidden title={KIND_LABELS[row.kind]}
      className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded border border-[var(--border)] bg-[var(--surface-muted)] text-[10px] font-semibold text-[var(--text-muted)]">{glyph}</span>
  )
}

function RowContent({ item, selected }: { item: RowItem; selected: boolean }) {
  const { row } = item
  const name = row.kind === 'invocation' && row.preview ? row.preview : row.label
  return (
    <div data-selected={selected || undefined} className="flex items-center gap-2 text-sm">
      <NodeIcon row={row} />
      <span className="flex min-w-0 flex-1 items-center gap-2">
        <span className={`truncate ${row.kind === 'invocation' && row.preview ? 'font-mono text-xs' : ''} ${row.kind === 'nocalls' ? 'italic text-[var(--text-muted)]' : ''}`}
          title={row.preview ? `${row.label}\n${row.preview}` : row.label}>{name}</span>
        {row.kind === 'invocation' && item.parentKey?.startsWith('tool:') && row.source_key && !/^(tool|mcp):/.test(row.source_key) && (
          <span title="The program this call ran" className="app-badge font-mono">{row.source_key}</span>
        )}
        {row.unused && <span title="Never called in this scope: its definition is carried for nothing" className="app-badge status-warning">unused</span>}
        {row.kind === 'result' && row.content_purged && <span title="The text is no longer stored" className="app-badge">purged</span>}
        {row.kind === 'result' && row.preview && <span className="hidden min-w-0 truncate font-mono text-xs text-[var(--text-muted)] xl:inline">{row.preview}</span>}
      </span>
      <span className="w-20 shrink-0 pl-2 text-right text-sm tabular-nums text-[var(--text-muted)]" title={row.size_tokens == null ? undefined : `${fmt(row.size_tokens)} tokens each`}>
        {row.size_tokens == null ? '' : fmt(row.size_tokens)}
      </span>
      <span className="w-16 shrink-0 pl-2 text-right text-sm tabular-nums text-[var(--text-muted)]" title={`${fmt(row.occurrence_count)} occurrences`}>
        {row.kind === 'nocalls' ? '' : fmt(row.occurrence_count)}
      </span>
      {/* The "No calls" marker only states a fact: its tokens are the definition's, already counted above it. */}
      <span className="w-28 shrink-0 pl-2 text-right tabular-nums font-semibold" title={row.kind === 'nocalls' ? undefined : `${fmt(row.total_tokens)} tokens in total`}>
        {row.kind === 'nocalls' ? '' : fmt(row.total_tokens)}
      </span>
      {row.kind === 'nocalls' ? <span aria-hidden className="hidden h-1.5 w-16 shrink-0 sm:block" /> : (
        <span aria-hidden className="hidden h-1.5 w-16 shrink-0 rounded-sm bg-[var(--surface-muted)] sm:block" title={`${row.share_pct}% of the visible tokens of the scope`}>
          <span className="block h-full rounded-sm bg-[var(--accent)]" style={{ width: `${item.barPct}%`, minWidth: item.barPct > 0 ? 2 : 0 }} />
        </span>
      )}
    </div>
  )
}

function MoreContent({ item, onMore }: { item: MoreItem; onMore: () => void }) {
  return (
    <div className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
      <span className="flex-1">other ({fmt(item.remaining.count)} more) · {fmt(item.remaining.total_tokens)} tokens</span>
      <button type="button" className="app-button-ghost min-h-7 px-2 py-0 text-xs" disabled={item.loading} onClick={(event) => { event.stopPropagation(); onMore() }}>
        {item.loading ? 'Loading…' : 'Show more'}
      </button>
    </div>
  )
}

interface BodyProps {
  sessionId: string
  scope: ToolTreeScope
  conversation: string | null
  sort: ToolTreeSort
  unusedOnly: boolean
  showSources: boolean
  /** Survives the remount a scope change causes: a deep link retries the scope hint only once. */
  retried: MutableRefObject<boolean>
}

function ToolTreeBody({ sessionId, scope, conversation, sort, unusedOnly, showSources, retried }: BodyProps) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [searchParams, setSearchParams] = useSearchParams()
  const nodeParam = searchParams.get('node')
  const blockParam = searchParams.get('block')

  // Where this mount starts: a deep link from Request detail (?block=) or a reload / shared link (?node=).
  const [focus] = useState<Focus>(() => (blockParam && /^\d+$/.test(blockParam) ? { block: Number(blockParam) } : nodeParam && !unusedOnly ? { node: nodeParam } : null))
  const applied = useRef(false)
  const [rootLimit, setRootLimit] = useState(PAGE_SIZE)
  const [loaded, setLoaded] = useState<Record<string, ToolTreePage>>({})
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set())
  const [loading, setLoading] = useState<ReadonlySet<string>>(new Set())
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set())
  const [revealKey, setRevealKey] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  const params = useMemo<ToolTreeParams>(() => ({
    scope, conversation: scope === 'conversation' ? conversation : null, sort, limit: rootLimit, unused_only: unusedOnly, sources: showSources,
    focus_block: focus && 'block' in focus ? focus.block : null, focus_node: focus && 'node' in focus ? focus.node : null,
  }), [scope, conversation, sort, rootLimit, unusedOnly, showSources, focus])
  const query = useToolTree(sessionId, params)
  const data = query.data

  const update = useCallback((patch: Record<string, string | null>) => {
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous)
      for (const [name, value] of Object.entries(patch)) {
        if (value == null || value === '') next.delete(name)
        else next.set(name, value)
      }
      return next
    }, { replace: true })
  }, [setSearchParams])

  // Apply the deep link once its response arrives: seed the loaded levels, expand the path, select and reveal the node.
  useEffect(() => {
    const result = data?.focus
    if (!focus || applied.current || !data || query.isPlaceholderData || !result) return
    if (result.found) {
      applied.current = true
      retried.current = false
      setLoaded((previous) => ({ ...previous, ...Object.fromEntries(result.chain.map((page) => [page.parent as string, page])) }))
      setExpanded((previous) => new Set([...previous, ...result.path.slice(0, -1)]))
      setRevealKey(result.node)
      update({ node: result.node, block: null, request: null })
    } else if (result.reason === 'outside_scope' && result.scope_hint && !retried.current) {
      retried.current = true  // the block lives in another conversation: switch to it and ask again
      update(result.scope_hint.scope === 'session'
        ? { scope: 'session', conversation: null }
        : { scope: null, conversation: result.scope_hint.conversation })
    } else {
      applied.current = true
      retried.current = false
      if ('block' in focus) setMessage(FOCUS_MESSAGES[result.reason] ?? 'That block is not in the tool tree.')
      update({ block: null, request: null, ...('node' in focus ? { node: null } : {}) })
    }
  }, [data, focus, query.isPlaceholderData, retried, update])

  const selectedConversation = data?.conversations.find((c) => c.selected)?.key ?? null
  const effective = useMemo(() => (data?.scope === 'session'
    ? { scope: 'session' as const, conversation: null }
    : { scope: 'conversation' as const, conversation: selectedConversation }), [data?.scope, selectedConversation])

  const fetchPage = useCallback((parent: string, offset: number) => queryClient.fetchQuery({
    queryKey: ['session', sessionId, 'tool-tree-children', parent, effective, sort, showSources, offset],
    queryFn: () => sessionsApi.toolTreeChildren(sessionId, parent, { ...effective, sort, offset, limit: PAGE_SIZE, sources: showSources }),
    staleTime: 30_000,
  }), [queryClient, sessionId, effective, sort, showSources])

  const load = useCallback(async (key: string, offset = 0) => {
    setLoading((current) => new Set(current).add(key))
    setFailed((current) => { const next = new Set(current); next.delete(key); return next })
    try {
      const page = await fetchPage(key, offset)
      setLoaded((previous) => ({ ...previous, [key]: offset > 0 && previous[key] ? { ...page, rows: [...previous[key].rows, ...page.rows] } : page }))
    } catch {
      setFailed((current) => new Set(current).add(key))
    } finally {
      setLoading((current) => { const next = new Set(current); next.delete(key); return next })
    }
  }, [fetchPage])

  const toggle = useCallback((key: string) => {
    const open = expanded.has(key)
    setExpanded((current) => { const next = new Set(current); if (open) next.delete(key); else next.add(key); return next })
    if (!open && !loaded[key]) void load(key)
  }, [expanded, loaded, load])

  const items = useMemo(() => (data ? flatten(data, loaded, expanded, loading, failed) : []), [data, loaded, expanded, loading, failed])
  const selectedRow = useMemo(() => {
    const found = items.find((item): item is RowItem => item.type === 'row' && item.key === nodeParam)
    return found?.row ?? null
  }, [items, nodeParam])

  const scopeValue = data?.scope === 'session' ? WHOLE_SESSION : selectedConversation ?? ''
  const scopeLabel = data?.scope === 'session' ? 'the whole session' : `conversation ${data?.conversations.find((c) => c.selected)?.code ?? ''}`.trim()
  const summary = data?.summary

  // The contents panel sits below the tree: "View contents" scrolls down to it, "Back to tree" up to the selected node.
  const contentsRef = useRef<HTMLDivElement>(null)
  const treeRef = useRef<HTMLDivElement>(null)
  const hasContents = selectedRow != null && selectedRow.latest?.request_id != null
    && (selectedRow.kind === 'definition' || selectedRow.kind === 'invocation' || selectedRow.kind === 'result')
  const viewContents = useCallback(() => contentsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), [])
  const backToTree = useCallback(() => {
    const element = [...(treeRef.current?.querySelectorAll<HTMLElement>('[data-tree-key]') ?? [])].find((e) => e.dataset.treeKey === nodeParam)
    element?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    element?.focus({ preventScroll: true })
  }, [nodeParam])

  return (
    <section aria-label="Tool tree" className="min-w-0 space-y-4">
      <div className="panel space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
            Scope
            <select aria-label="Scope" className="app-field min-h-8 py-1 text-xs" value={scopeValue}
              onChange={(event) => event.target.value === WHOLE_SESSION
                ? update({ scope: 'session', conversation: null, block: null })
                : update({ scope: null, conversation: event.target.value, block: null })}>
              {(data?.conversations ?? []).map((c) => (
                <option key={c.key} value={c.key}>{`${c.code ?? 'Conversation'} · ${fmt(c.request_count)} requests`}</option>
              ))}
              <option value={WHOLE_SESSION}>Whole session</option>
            </select>
          </label>
          <label className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
            Sort by
            <select aria-label="Sort by" className="app-field min-h-8 py-1 text-xs" value={sort}
              onChange={(event) => update({ sort: event.target.value === 'occurrences' ? null : event.target.value })}>
              <option value="occurrences">Occurrences</option>
              <option value="size">Size</option>
              <option value="total">Total</option>
            </select>
          </label>
          <button type="button" aria-pressed={unusedOnly} className={`app-button min-h-8 py-1 text-xs ${unusedOnly ? 'border-[var(--accent)] bg-[var(--accent-soft)]' : ''}`}
            onClick={() => update({ unused: unusedOnly ? null : '1' })}>Unused only</button>
          <button type="button" aria-pressed={showSources} className={`app-button min-h-8 py-1 text-xs ${showSources ? 'border-[var(--accent)] bg-[var(--accent-soft)]' : ''}`}
            title="Group the calls of each tool by the program they ran (bash:git, exec:rg, ...)"
            onClick={() => update({ sources: showSources ? null : '1' })}>Show sources</button>
        </div>
        {summary && (
          <div className="space-y-1 text-xs text-[var(--text-muted)]">
            <p>
              {fmt(summary.tool_count)} tool{summary.tool_count === 1 ? '' : 's'} carry{summary.tool_count === 1 ? 'ies' : ''}{' '}
              <strong className="text-[var(--text)]">{fmt(summary.tool_tokens_total)}</strong> of{' '}
              <span title="Sum of the visible tokens of every block in every request of the scope; not the provider's billed total">{fmt(summary.visible_tokens_total)} visible tokens</span>
              {summary.visible_tokens_total > 0 && <> ({Math.round((1000 * summary.tool_tokens_total) / summary.visible_tokens_total) / 10}%)</>}
              {' · '}{fmt(summary.scope_request_count)} request{summary.scope_request_count === 1 ? '' : 's'}
            </p>
            {summary.unused.tools > 0 && (
              <p>
                <button type="button" className="app-badge status-warning cursor-pointer" onClick={() => update({ unused: '1' })}
                  title="Show only the tools that were never called in this scope">
                  {fmt(summary.unused.tools)} tool{summary.unused.tools === 1 ? '' : 's'} never called · {fmt(summary.unused.tokens)} tokens carried for nothing
                </button>
              </p>
            )}
          </div>
        )}
        {data?.scope_note && <p className="text-xs text-[var(--text-muted)]">{SCOPE_NOTES[data.scope_note] ?? data.scope_note}</p>}
        {message && <p role="status" className="text-xs text-[var(--text-muted)]">{message}</p>}
      </div>

      {query.isLoading && <p className="py-8 text-center text-sm text-[var(--text-muted)]">Analysing the tools…</p>}
      {query.isError && !data && <p role="alert" className="py-8 text-center text-sm text-[var(--danger)]">The tool tree could not be loaded.</p>}

      {data && (
        <div className={`grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_22rem] ${query.isFetching ? 'opacity-70' : ''}`}>
          <div ref={treeRef} className="surface min-w-0 overflow-hidden rounded-lg border border-[var(--border)]">
            {data.rows.length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-[var(--text-muted)]">
                {unusedOnly ? 'Every tool was called in this scope.' : 'No tool definitions, calls or results in this scope. Some providers (for example Ollama) do not report tool blocks.'}
              </p>
            ) : (
              <>
                <div className="flex items-center gap-2 border-b border-[var(--border)] bg-[var(--surface-muted)] py-1 pl-8 pr-2 text-[11px] font-medium uppercase tracking-wide text-[var(--text-muted)]">
                  <span className="flex-1">Tool · source · invocation · result</span>
                  <span className="w-20 pl-2 text-right">{sort === 'size' ? 'Size ▾' : 'Size'}</span>
                  <span className="w-16 pl-2 text-right">{sort === 'occurrences' ? 'Occ ▾' : 'Occ'}</span>
                  <span className="w-28 pl-2 text-right">{sort === 'total' ? 'Total ▾' : 'Total'}</span>
                  <span aria-hidden className="hidden w-16 sm:block" />
                </div>
                <Tree<Item>
                  items={items} label="Tools" selectedKey={nodeParam} revealKey={revealKey}
                  onSelect={(item) => {
                    if (item.type === 'row') update({ node: item.key })
                    else if (item.type === 'more') { if (item.parent === null) setRootLimit((limit) => limit + PAGE_SIZE); else void load(item.parent, loaded[item.parent]?.rows.length ?? 0) }
                    else if (item.retryFor) void load(item.retryFor)
                  }}
                  onToggle={(item) => { if (item.type === 'row') toggle(item.key) }}
                  renderItem={(item, state) => item.type === 'row'
                    ? <RowContent item={item} selected={state.selected} />
                    : item.type === 'more'
                      ? <MoreContent item={item} onMore={() => { if (item.parent === null) setRootLimit((limit) => limit + PAGE_SIZE); else void load(item.parent, loaded[item.parent]?.rows.length ?? 0) }} />
                      : <span className="text-xs text-[var(--text-muted)]">{item.text}</span>}
                />
              </>
            )}
          </div>
          <ToolTreeInfo row={selectedRow} scopeLabel={scopeLabel} onViewContents={hasContents ? viewContents : undefined}
            onOpenRequest={(at) => navigate(`/requests/${at.request_id}?block=${at.block_id}`)} />
        </div>
      )}

      {data && hasContents && selectedRow && (
        <div ref={contentsRef} className="scroll-mt-4">
          <ToolTreeContents key={selectedRow.key} row={selectedRow} onBackToTree={backToTree} />
        </div>
      )}
    </section>
  )
}

/**
 * The tools of one session scope as a tree: tool → source → invocation → result, each with the size of one block
 * and the tokens it adds up to over every request that carries it (plans/tool-tree.md).
 */
export function ToolTree({ sessionId }: { sessionId: string }) {
  const [searchParams] = useSearchParams()
  const retried = useRef(false)
  const sort = pick(searchParams.get('sort'), SORTS, 'occurrences')
  const conversation = searchParams.get('conversation')
  const scopeParam = searchParams.get('scope')
  const scope: ToolTreeScope = conversation ? 'conversation' : scopeParam === 'session' ? 'session' : scopeParam === 'conversation' ? 'conversation' : 'auto'
  const unusedOnly = searchParams.get('unused') === '1'
  const showSources = searchParams.get('sources') === '1'
  // A new scope or sort order starts from a fresh tree (the selected node is re-expanded from ?node=).
  return (
    <ToolTreeBody key={[scope, conversation ?? '', sort, unusedOnly, showSources].join('|')} sessionId={sessionId} scope={scope}
      conversation={conversation} sort={sort} unusedOnly={unusedOnly} showSources={showSources} retried={retried} />
  )
}
