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
import { useCallback, useState } from 'react'
import type { ReactNode } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useRequest, useRequestToolStats, useSession, useSessionLineage } from '../api/hooks'
import { TokenDonut } from '../components/TokenDonut'
import { ToolBreakdownSection } from '../components/ToolBreakdown'
import { CaptureNotice } from '../components/request/CaptureNotice'
import { ContentStateNotice } from '../components/request/ContentStateNotice'
import { RequestSummaryHeader } from '../components/request/RequestSummaryHeader'
import { RequestWorkbench } from '../components/request/RequestWorkbench'
import type { ShowMode, WorkbenchDirection } from '../components/request/RequestWorkbench'
import { conversationRequestLabel } from '../components/dashboard/dashboardFormat'
import { formatDateTime, normalizeServerTimestamp, speedLabel } from '../lib/format'

function categoryData(request: {
  tokens_system_prompt: number; tokens_tool_definitions: number; tokens_tool_results: number
  tokens_file_contents: number; tokens_conversation_history: number; tokens_current_user_message: number
  tokens_assistant_prefill: number; tokens_uncategorized: number
}): Record<string, number> {
  return {
    system_prompt: request.tokens_system_prompt,
    tool_definitions: request.tokens_tool_definitions,
    tool_results: request.tokens_tool_results,
    file_contents: request.tokens_file_contents,
    conversation_history: request.tokens_conversation_history,
    current_user_message: request.tokens_current_user_message,
    assistant_prefill: request.tokens_assistant_prefill,
    uncategorized: request.tokens_uncategorized,
  }
}

function Disclosure({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="surface overflow-hidden rounded-lg border border-[var(--border)]">
      <summary className="cursor-pointer select-none px-4 py-3 text-sm font-semibold hover:bg-[var(--surface-muted)]">{title}</summary>
      <div className="border-t border-[var(--border)] p-4">{children}</div>
    </details>
  )
}

/** Previous/Next-in-conversation button. `warning` marks a stand-in for a missing direct parent/child. */
function NeighbourButton({ label, direction, warning, onOpen }: {
  label: string; direction: 'previous' | 'next'; warning: boolean; onOpen: () => void
}) {
  const noun = direction === 'previous' ? 'parent' : 'child'
  const explanation = warning
    ? `No direct ${noun} was established. This is the ${direction} request in the same conversation. It may not be the request this one actually ${direction === 'previous' ? 'continued' : 'led to'}, for example when subagent or side requests are interleaved.`
    : `The ${direction} request in the same conversation.`
  const text = `${direction === 'previous' ? 'Previous' : 'Next'} in conversation ${label}`
  const tooltipId = `neighbour-tip-${direction}`
  return (
    <span className="group relative inline-flex">
      <button type="button" className="app-button min-h-8 py-1" aria-describedby={tooltipId} onClick={onOpen}>
        {direction === 'previous' && '← '}
        {warning && <span aria-hidden="true" className="mr-1 text-[var(--warning)]">⚠</span>}
        {text}{direction === 'next' && ' →'}
      </button>
      <span id={tooltipId} role="tooltip" className="pointer-events-none absolute left-0 top-full z-50 mt-1 hidden w-64 max-w-[calc(100vw-2rem)] rounded-md border border-[var(--border)] bg-[var(--chart-tooltip)] p-2.5 text-xs leading-relaxed text-[var(--chart-tooltip-text)] shadow-lg group-focus-within:block group-hover:block">
        {explanation}
      </span>
    </span>
  )
}

export default function RequestDetail() {
  const { id = '' } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const blockParam = searchParams.get('block')
  const initialBlockId = blockParam && /^\d+$/.test(blockParam) ? Number(blockParam) : null
  // Mirror the selected block in the URL (replacing, not pushing, history entries) so it survives a refresh and can be linked.
  const handleBlockSelect = useCallback((blockId: number | null) => {
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous)
      if (blockId == null) next.delete('block')
      else next.set('block', String(blockId))
      return next
    }, { replace: true })
  }, [setSearchParams])
  const requestQuery = useRequest(id)
  const toolStats = useRequestToolStats(id)
  const lineage = useSessionLineage(requestQuery.data?.request.session_id ?? '')
  const sessionQuery = useSession(requestQuery.data?.request.session_id ?? '')
  const [activeDirection, setActiveDirection] = useState<WorkbenchDirection>('input')
  // Lives here (not in the workbench) so it survives parent/child hops, which unmount the workbench while loading.
  const [showMode, setShowMode] = useState<ShowMode>('all')

  if (requestQuery.isLoading) return <div className="page-shell text-sm text-[var(--text-muted)]">Loading request…</div>
  if (requestQuery.error || !requestQuery.data) return <div className="page-shell text-sm text-[var(--danger)]">Request not found.</div>

  const request = requestQuery.data.request
  const categories = categoryData(request)
  const tools = toolStats.data?.tools ?? []
  const parentEdge = lineage.data?.edges.find((edge) => edge.target_request_id === request.id && edge.relation_type === 'context_continuation')
  const childEdges = lineage.data?.edges.filter((edge) => edge.source_request_id === request.id && edge.relation_type === 'context_continuation') ?? []
  const nodeLabel = (requestId: string, fallbackSeq: number | null = null) => {
    const node = lineage.data?.nodes.find((item) => item.request_id === requestId)
    return conversationRequestLabel(node?.session_seq ?? fallbackSeq, requestId, node?.conversation_code ?? undefined)
  }
  const currentNode = lineage.data?.nodes.find((item) => item.request_id === request.id)
  // Neighbours in the same conversation. They stand in for a missing direct edge (and then carry a warning),
  // and are otherwise shown next to the edge buttons when they are a different request.
  const previousId = currentNode?.conversation_previous_request_id ?? null
  const nextId = currentNode?.conversation_next_request_id ?? null
  const previousFallbackId = !parentEdge ? previousId : null
  const showPrevious = previousId != null && previousId !== parentEdge?.source_request_id
  const showNext = nextId != null && !childEdges.some((edge) => edge.target_request_id === nextId)
  const startedAt = request.started_at
    ? new Date(normalizeServerTimestamp(request.started_at))
    : request.duration_ms != null
      ? new Date(new Date(normalizeServerTimestamp(request.timestamp)).getTime() - request.duration_ms)
      : new Date(normalizeServerTimestamp(request.timestamp))
  const startedAtLocale = startedAt.toLocaleString(undefined, { hour12: false })
  const startedLabel = request.started_at_source === 'observed'
    ? startedAtLocale
    : `${startedAtLocale} (${request.started_at_source === 'estimated' ? 'estimated' : 'completion fallback'})`
  const metadata = [
    ['Provider', request.provider],
    ['Agent', request.agent ?? '—'],
    ['Model', request.model ?? '—'],
    ['Endpoint', request.endpoint],
    ['Started', startedLabel],
    ['Completed', formatDateTime(request.completed_at)],
    ['Status', request.status_code ?? request.invocation_outcome],
    ['Transport', `${request.transport} / ${request.response_transport}`],
    ['Time to first token', request.ttft_ms != null ? `${request.ttft_ms}ms` : '—'],
    ['Generation speed', speedLabel(request.speed.decode, request.speed.source)],
    ['Prompt processing speed', speedLabel(request.speed.prefill, request.speed.source)],
    ['Tokenizer', request.tokenizer],
    ['Session request #', request.session_seq ?? '—'],
    ['Provider request ID', request.provider_response_id ?? '—'],
    ['Previous response ID', request.predecessor_response_id ?? '—'],
    ['API context tokens', request.provider_input_tokens?.toLocaleString() ?? '—'],
    ['API output tokens', request.provider_output_tokens?.toLocaleString() ?? '—'],
    ['API reasoning tokens', request.provider_reasoning_tokens?.toLocaleString() ?? '—'],
    ['Cache read / write', `${(request.cache_read_tokens ?? 0).toLocaleString()} / ${(request.cache_creation_tokens ?? 0).toLocaleString()}`],
    ['Visible coverage', request.context_accounting.visible_coverage_pct != null ? `${request.context_accounting.visible_coverage_pct.toFixed(1)}%` : '—'],
    ['Cached share', request.context_accounting.cached_share_pct != null ? `${request.context_accounting.cached_share_pct.toFixed(1)}%` : '—'],
  ]

  return (
    <div className="page-shell">
      <RequestSummaryHeader request={request} label={nodeLabel(request.id, request.session_seq)}
        session={request.session_id ? { id: request.session_id, name: sessionQuery.data?.session.name ?? null } : null} onBack={() => navigate(-1)} onDirection={setActiveDirection} />
      <CaptureNotice request={request} />
      <ContentStateNotice request={request} />
      {(parentEdge || childEdges.length > 0 || showPrevious || showNext) && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] px-4 py-3 text-xs">
          <span className="font-semibold">Conversations</span>
          {parentEdge && (
            <button type="button" className="app-button min-h-8 py-1" onClick={() => navigate(`/requests/${parentEdge.source_request_id}`)}>
              ← Parent {nodeLabel(parentEdge.source_request_id)} {parentEdge.certainty === 'inferred' ? `(${Math.round((parentEdge.confidence ?? 0) * 100)}% inferred)` : '(exact)'}
            </button>
          )}
          {showPrevious && previousId && (
            <NeighbourButton direction="previous" label={nodeLabel(previousId)} warning={!parentEdge} onOpen={() => navigate(`/requests/${previousId}`)} />
          )}
          {childEdges.map((edge) => (
            <button key={edge.target_request_id} type="button" className="app-button min-h-8 py-1" onClick={() => navigate(`/requests/${edge.target_request_id}`)}>
              Child {nodeLabel(edge.target_request_id)} →
            </button>
          ))}
          {showNext && nextId && (
            <NeighbourButton direction="next" label={nodeLabel(nextId)} warning={childEdges.length === 0} onOpen={() => navigate(`/requests/${nextId}`)} />
          )}
          {request.session_id && <button type="button" className="app-button-ghost ml-auto min-h-8 py-1" onClick={() => navigate(`/sessions/${request.session_id}?view=lineage`)}>Open session conversations</button>}
        </div>
      )}
      <RequestWorkbench
        request={request}
        activeDirection={activeDirection}
        onDirectionChange={setActiveDirection}
        parentRequestId={parentEdge?.source_request_id ?? previousFallbackId}
        baselineIsFallback={!parentEdge && previousFallbackId != null}
        lineageLoading={lineage.isLoading}
        showMode={showMode}
        onShowModeChange={setShowMode}
        initialBlockId={initialBlockId}
        onBlockSelect={handleBlockSelect}
        onOpenOccurrence={(entry) => navigate(`/requests/${entry.request_id}?block=${entry.block_id}`)}
        onShowInToolTree={request.session_id
          ? (block) => navigate(`/sessions/${request.session_id}?view=tools&tab=tree&block=${block.id}&request=${request.id}`)
          : undefined}
      />

      <Disclosure title="Analytics">
        <div className="grid min-w-0 grid-cols-1 gap-4 xl:grid-cols-2">
          <div className="panel">
            <h3 className="section-title mb-3">Category composition</h3>
            <TokenDonut data={categories} />
          </div>
          <ToolBreakdownSection className="xl:col-span-2" tools={tools} totalInputTokens={request.tokens_total_input} />
        </div>
      </Disclosure>

      <Disclosure title="Metadata and diagnostics">
        <dl className="grid grid-cols-1 gap-x-6 gap-y-4 text-sm sm:grid-cols-2 lg:grid-cols-3">
          {metadata.map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="eyebrow mb-0.5">{label}</dt>
              <dd className="break-words font-medium tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
        {request.usage_extra && Object.keys(request.usage_extra).length > 0 && (
          <details className="mt-4 border-t border-[var(--border)] pt-3">
            <summary className="cursor-pointer text-xs font-medium text-[var(--text-muted)]">Additional API usage fields</summary>
            <pre className="mt-2 max-h-60 overflow-auto rounded-md bg-[var(--surface-muted)] p-3 text-xs [overflow-wrap:anywhere] [white-space:pre-wrap]">{JSON.stringify(request.usage_extra, null, 2)}</pre>
          </details>
        )}
      </Disclosure>
    </div>
  )
}
