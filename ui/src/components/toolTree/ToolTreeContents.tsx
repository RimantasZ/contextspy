import { useRequestBlocks } from '../../api/hooks'
import type { ToolTreeRow } from '../../api/client'
import { BlockContent } from '../request/BlockContent'
import { KIND_LABELS } from './ToolTreeInfo'

/**
 * The text of the selected node's latest occurrence, below the tree. It is the content viewer Request detail shows
 * for a selected block, fed from the blocks of the request that carries the node (the query Request detail uses).
 */
export function ToolTreeContents({ row, onBackToTree, backLabel = 'Back to tree' }: { row: ToolTreeRow; onBackToTree: () => void; backLabel?: string }) {
  const at = row.latest
  const query = useRequestBlocks(at?.request_id ?? '', !!at?.request_id)
  const block = query.data?.blocks.find((candidate) => candidate.id === at?.block_id)
  return (
    <section aria-label="Block contents" className="panel space-y-3 scroll-mt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[10px] uppercase tracking-wide text-[var(--text-muted)]">{KIND_LABELS[row.kind]} · latest occurrence in request #{at?.session_seq ?? '—'}</div>
          <h3 className="break-words text-sm font-semibold">{row.tool_name} · {row.label}</h3>
        </div>
        <button type="button" className="app-button min-h-8 py-1 text-xs" onClick={onBackToTree}>{backLabel}</button>
      </div>
      {query.isLoading && <p className="text-xs text-[var(--text-muted)]">Loading content…</p>}
      {!query.isLoading && !block && <p className="text-xs text-[var(--text-muted)]">The latest occurrence could not be loaded.</p>}
      {block && <BlockContent key={block.id} block={block} />}
    </section>
  )
}
