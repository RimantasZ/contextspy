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
import type { OccurrenceEntry, RequestBlock } from '../../api/client'
import { BlockOccurrences } from './BlockOccurrences'
import { BLOCK_VISUALS, blockBackground, blockLabel, visualOf } from '../../lib/blockVisuals'
import { formatJsonPath } from '../../lib/jsonPath'
import { mediaDescription, mediaEstimateLabel, mediaItems } from '../../lib/media'

const TOOL_VISUAL_ORDER = { tool_definition: 0, tool_call: 1, tool_result: 2 } as const

function isToolBlock(block: RequestBlock): boolean {
  return block.block_type === 'tool_definition' || block.block_type === 'tool_call' || block.block_type === 'tool_result'
}

function BlockCue({ block, selected, onJump }: {
  block: RequestBlock
  selected: boolean
  onJump: (targetId: number) => void
}) {
  const visual = visualOf(block)
  const style = BLOCK_VISUALS[visual]
  const content = (
    <>
      <span className="shrink-0">{style.short}</span>
      <span className="min-w-0 flex-1 truncate text-left">{block.tool_name ?? style.label}</span>
      <span className="shrink-0 tabular-nums opacity-70">{block.token_count.toLocaleString()}</span>
    </>
  )
  const shared = "composition-block flex h-[26px] w-full min-w-0 items-center gap-1.5 overflow-hidden px-2"
  const cueStyle = { backgroundColor: blockBackground(block), borderColor: style.border }

  return selected ? (
    <div className={shared} style={cueStyle} aria-label={`Selected ${blockLabel(block)}`}>{content}</div>
  ) : (
    <button type="button" className={shared} style={cueStyle} onClick={() => onJump(block.id)} aria-label={`Jump to ${blockLabel(block)}`}>
      {content}
    </button>
  )
}

export function BlockInspector({ block, blocks, onJump, onClear, requestId, onOpenOccurrence, onShowInToolTree }: {
  block: RequestBlock | null
  blocks: RequestBlock[]
  onJump: (targetId: number) => void
  onClear: () => void
  /** The request the block belongs to; enables the "Present in" section for input blocks. */
  requestId?: string
  onOpenOccurrence?: (entry: OccurrenceEntry) => void
  /** Opens the session's tool tree on this block; offered for tool definitions, calls and results only. */
  onShowInToolTree?: (block: RequestBlock) => void
}) {
  if (!block) {
    return (
      <aside className="panel-elevated flex min-h-48 items-center justify-center text-center text-sm text-[var(--text-muted)]" aria-label="Block inspector">
        Select a block to inspect its metadata and relationships.
      </aside>
    )
  }

  const sourceDetail = block.attrs?.source as { calls?: unknown; files?: unknown } | undefined
  const sourceCalls = Array.isArray(sourceDetail?.calls) ? sourceDetail.calls.map(String) : []
  const sourceFiles = Array.isArray(sourceDetail?.files) ? sourceDetail.files.map(String) : []
  const media = mediaItems(block)
  const linkedIds = [block.linked_definition_id, block.linked_call_id].filter((id): id is number => id != null)
  if (block.block_type === 'tool_call') {
    const result = blocks.find((candidate) => candidate.linked_call_id === block.id)
    if (result) linkedIds.push(result.id)
  }
  const toolFlow = [block, ...linkedIds.map((id) => blocks.find((candidate) => candidate.id === id))]
    .filter((candidate): candidate is RequestBlock => candidate != null && isToolBlock(candidate))
    .filter((candidate, index, values) => values.findIndex((other) => other.id === candidate.id) === index)
    .sort((a, b) => TOOL_VISUAL_ORDER[visualOf(a) as keyof typeof TOOL_VISUAL_ORDER] - TOOL_VISUAL_ORDER[visualOf(b) as keyof typeof TOOL_VISUAL_ORDER])

  return (
    <aside className="panel-elevated min-w-0 self-start overflow-hidden lg:sticky lg:top-4" aria-label="Block inspector">
      <div className="mb-3 flex min-w-0 items-center justify-between gap-3">
        <h3 className="text-sm font-semibold">Selected block</h3>
        <button type="button" onClick={onClear} className="app-button h-8 w-8 shrink-0 px-0" aria-label="Close block inspector">×</button>
      </div>

      {!isToolBlock(block) && <BlockCue block={block} selected onJump={onJump} />}

      <dl className={`${isToolBlock(block) ? '' : 'mt-3'} grid grid-cols-2 gap-x-3 gap-y-2 text-xs`}>
        <div><dt className="text-[var(--text-muted)]">Type</dt><dd className="font-medium">{BLOCK_VISUALS[visualOf(block)].label}</dd></div>
        <div><dt className="text-[var(--text-muted)]">Tokens</dt><dd className="font-medium tabular-nums">{block.token_count.toLocaleString()}</dd></div>
        <div><dt className="text-[var(--text-muted)]">Position</dt><dd className="font-medium tabular-nums">{block.position + 1}</dd></div>
        <div><dt className="text-[var(--text-muted)]">Message</dt><dd className="font-medium">{block.message_index ?? 'Structural'}</dd></div>
        <div><dt className="text-[var(--text-muted)]">First seen in session</dt><dd className="font-medium">{block.first_seen_session_seq != null ? `Request #${block.first_seen_session_seq}` : '—'}</dd></div>
        <div><dt className="text-[var(--text-muted)]">Content</dt><dd className="font-medium">{block.content_purged ? 'Purged' : block.content == null ? 'Not captured' : 'Available'}</dd></div>
        {typeof block.attrs?.volatile_header === 'string' && (
          <div className="col-span-2">
            <dt className="text-[var(--text-muted)]" title="Sent with the request but changes every time, so it is kept out of the block's identity and content">Per-request header (not part of block identity)</dt>
            <dd className="break-all font-mono text-[11px]">{block.attrs.volatile_header.trim()}</dd>
          </div>
        )}
        {block.source_key && <div className="col-span-2"><dt className="text-[var(--text-muted)]">Source</dt><dd className="truncate font-mono text-[11px]" title={block.source_key}>{block.source_key}</dd></div>}
        {block.activity && <div><dt className="text-[var(--text-muted)]">Activity</dt><dd className="font-medium capitalize">{block.activity}</dd></div>}
        {block.file_path && <div className="col-span-2"><dt className="text-[var(--text-muted)]" title="The file this tool call reads or edits, as the agent wrote it">File</dt><dd className="break-all font-mono text-[11px]">{block.file_path}</dd></div>}
        {sourceFiles.length > 1 && <div className="col-span-2"><dt className="text-[var(--text-muted)]">Files in call</dt><dd className="break-all font-mono text-[11px]">{sourceFiles.join(', ')}</dd></div>}
        {sourceCalls.length > 0 && <div className="col-span-2"><dt className="text-[var(--text-muted)]">Commands in call</dt><dd className="font-mono text-[11px]">{sourceCalls.join(', ')}</dd></div>}
        {block.json_path && <div className="col-span-2"><dt className="text-[var(--text-muted)]" title="Where in the request or response JSON this block was read from">Raw JSON location</dt><dd className="break-all font-mono text-[11px]">{formatJsonPath(block.json_path)}</dd></div>}
        {block.tool_call_id && <div className="col-span-2"><dt className="text-[var(--text-muted)]">Tool call ID</dt><dd className="truncate font-mono text-[11px]" title={block.tool_call_id}>{block.tool_call_id}</dd></div>}
      </dl>

      {media.length > 0 && (
        <div className="mt-4 border-t border-[var(--border)] pt-3 text-xs">
          <h4 className="font-semibold">Images and files</h4>
          <ul className="mt-1 space-y-1.5">
            {media.map((item, index) => (
              <li key={`${item.digest}-${index}`} className="min-w-0">
                <div className="break-all">{mediaDescription(item)}</div>
                <div className="text-[var(--text-muted)]">{mediaEstimateLabel(item)}</div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {onShowInToolTree && isToolBlock(block) && (
        <div className="mt-4 border-t border-[var(--border)] pt-3">
          <button type="button" onClick={() => onShowInToolTree(block)} className="app-button min-h-8 w-full py-1 text-xs" aria-label="Show in tool tree">
            Show in tool tree →
          </button>
        </div>
      )}

      {requestId && block.direction === 'input' && (
        <BlockOccurrences key={`${requestId}:${block.id}`} requestId={requestId} blockId={block.id} onOpen={onOpenOccurrence} />
      )}

      {toolFlow.length > 0 && (
        <div className="mt-4 space-y-2 border-t border-[var(--border)] pt-3">
          <h4 className="text-xs font-semibold">Tool relationship</h4>
          {toolFlow.map((related, index) => (
            <div key={related.id}>
              {index > 0 && <div className="py-0.5 pl-3 text-xs text-[var(--text-subtle)]" aria-hidden="true">↓</div>}
              <div className="mb-1 text-[10px] text-[var(--text-muted)]">{BLOCK_VISUALS[visualOf(related)].label}</div>
              <BlockCue block={related} selected={related.id === block.id} onJump={onJump} />
            </div>
          ))}
        </div>
      )}

      {block.linked_previous_message_id != null && (
        <div className="mt-4 border-t border-[var(--border)] pt-3">
          <button type="button" onClick={() => onJump(block.linked_previous_message_id!)} className="app-button min-h-8 w-full py-1 text-xs" aria-label="Jump to previous message">
            Previous message →
          </button>
        </div>
      )}
    </aside>
  )
}
