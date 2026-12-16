import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useSearchParams } from 'react-router-dom'
import { sessionsApi, type AgentGraphData } from '../api/client'
import { SegmentedControl } from './ui/SegmentedControl'
import './AgentGraph.css'

type Scope = 'all' | 'orchestration'
type Layout = 'flow' | 'sequence'

let serial = 0

function displayLabel({ kind, label }: AgentGraphData['nodes'][number]) {
  return kind === 'event' ? label.replace(/ · (\d+)$/, ' · #$1') : label
}

function nodeText(node: AgentGraphData['nodes'][number], separator = ' · ') {
  // Captured strings must never introduce Mermaid directives, HTML or links.
  const safe = displayLabel(node).replace(/[^\p{L}\p{N} #.·→_-]/gu, ' ')
  if (node.usage) {
    const format = (count: number | null) => count?.toLocaleString('en-US') ?? '—'
    return `${safe}${separator}${format(node.usage.input)} in · ${format(node.usage.output)} out`
  }
  return node.input_tokens == null ? safe : `${safe} · ${node.input_tokens.toLocaleString('en-US')} input`
}

function transferText({ shared_tokens, returned_tokens }: AgentGraphData['edges'][number] | AgentGraphData['sequence'][number]) {
  if (shared_tokens != null) return `${shared_tokens.toLocaleString('en-US')} shared tokens`
  if (returned_tokens != null) return `${returned_tokens.toLocaleString('en-US')} tokens back`
  return ''
}

function flowchart({ nodes, edges }: AgentGraphData) {
  const lines = nodes.map((node, i) =>
    `n${i}("${nodeText(node, '<br/>')}"):::${node.kind}\nclass n${i} agentNode${i}`)
  for (const edge of edges) {
    const label = transferText(edge)
    lines.push(`n${edge.source} ${edge.dotted ? '-.->' : '-->'}${label ? `|${label}|` : ''} n${edge.target}`)
  }
  return ['flowchart TD', ...lines].join('\n')
}

function sequenceLabel(nodes: AgentGraphData['nodes'], step: AgentGraphData['sequence'][number]) {
  const node = nodes[step.event]
  if (step.transfer_only) return transferText(step) || displayLabel(node).match(/#\d+$/)?.[0] || 'Transfer'
  const separator = node.usage ? '<br/>' : ' · '
  return [nodeText(node, separator), transferText(step)].filter(Boolean).join(separator)
}

function sequenceDiagram({ nodes, sequence }: AgentGraphData) {
  const lines = ['sequenceDiagram']
  nodes.forEach((node, i) => {
    if (node.kind !== 'event') lines.push(`participant n${i} as ${nodeText(node)}`)
  })
  for (const step of sequence) {
    const arrow = step.returned_tokens == null ? '->>' : '-->>'
    const label = sequenceLabel(nodes, step)
    lines.push(`n${step.source}${arrow}n${step.target}: ${label}`)
  }
  // A literal hash starts a comment in Mermaid sequence messages.
  return lines.join('\n').replace(/#/g, '#35;')
}

function Diagram({ data, layout }: { data: AgentGraphData; layout: Layout }) {
  const host = useRef<HTMLDivElement>(null)
  const [selected, select] = useState(0)
  const [zoom, setZoom] = useState(100)
  const [failed, setFailed] = useState(false)
  const active = data.nodes[selected] ?? data.nodes[0]

  useEffect(() => {
    const container = host.current!
    let cancelled = false
    const viewport = container.parentElement!
    let unpin: (() => void) | undefined
    async function draw() {
      const { default: mermaid } = await import('mermaid')
      if (cancelled) return
      mermaid.initialize({
        startOnLoad: false, securityLevel: 'strict', htmlLabels: false,
        sequence: { useMaxWidth: false, mirrorActors: false, actorMargin: data.nodes.some(node => node.usage) ? 38 : 180, messageMargin: 30, messageFontSize: 14 },
        flowchart: { useMaxWidth: false, rankSpacing: 32, padding: 12 },
      })
      const source = layout === 'sequence' ? sequenceDiagram(data) : flowchart(data)
      const { svg } = await mermaid.render(`agents${++serial}`, source)
      if (cancelled) return
      container.innerHTML = svg
      function bind(group: SVGElement, index: number) {
        group.setAttribute('role', 'button')
        group.setAttribute('tabindex', '0')
        group.setAttribute('aria-label', nodeText(data.nodes[index]))
        group.dataset.index = String(index)
        group.onclick = () => select(index)
        group.onkeydown = event => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            select(index)
          }
        }
      }
      if (layout === 'sequence') {
        const actors = data.nodes.flatMap((node, i) => node.kind === 'event' ? [] : [i])
        // Mermaid can emit participant headings in reverse DOM order.
        const headings = Array.from(container.querySelectorAll<SVGElement>('text.actor'))
          .sort((a, b) => Number(a.getAttribute('x')) - Number(b.getAttribute('x')))
        const messages = container.querySelectorAll<SVGElement>('text.messageText')
        // Each explicit line break produces another SVG text element.
        const lines = data.sequence.flatMap(step =>
          sequenceLabel(data.nodes, step).split('<br/>').map((_, line) => ({ event: step.event, line })))
        if (headings.length !== actors.length || messages.length !== lines.length) {
          throw new Error('Missing sequence labels')
        }
        headings.forEach((heading, i) => bind(heading, actors[i]))
        // Keep thread names visible while scrolling through long sequences.
        const diagram = container.querySelector('svg')
        if (diagram && headings.length) {
          const header = document.createElementNS('http://www.w3.org/2000/svg', 'g')
          header.append(...diagram.querySelectorAll('rect.actor-top'), ...headings)
          diagram.append(header)
          const pin = () => {
            const scale = diagram.getBoundingClientRect().height / diagram.viewBox.baseVal.height
            const top = viewport.getBoundingClientRect().top - diagram.getBoundingClientRect().top
            if (scale > 0) header.setAttribute('transform', `translate(0 ${Math.max(0, top / scale + diagram.viewBox.baseVal.y)})`)
          }
          viewport.addEventListener('scroll', pin)
          unpin = () => viewport.removeEventListener('scroll', pin)
        }
        messages.forEach((message, i) => {
          const { event, line } = lines[i]
          if (!line) bind(message, event)
          else {
            message.dataset.index = String(event)
            message.classList.add('token-label')
            message.onclick = () => select(event)
          }
        })
      } else {
        const groups = container.querySelectorAll<SVGGElement>('g.node')
        if (groups.length !== data.nodes.length) throw new Error('Missing graph nodes')
        groups.forEach(group => bind(group, Number(group.getAttribute('class')?.match(/\bagentNode(\d+)\b/)?.[1])))
      }
      viewport.scrollTo?.(0, 0)
      setFailed(false)
    }
    draw().catch(() => { if (!cancelled) setFailed(true) })
    return () => { cancelled = true; unpin?.() }
  }, [data, layout])

  return <>
    <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border)] pb-3 text-sm">
      <strong className="break-all">{displayLabel(active)}</strong>
      {[active, active.result].map((location, i) => location && (
        <Link key={i} className="app-button" to={`/requests/${location.request_id}${location.block_id == null ? '' : `?block=${location.block_id}`}`}>
          {i ? 'Result' : 'Open request'} #{location.seq ?? '?'} ↗
        </Link>
      ))}
      {!failed && <div className="ml-auto flex items-center gap-1">
        <button className="app-button" aria-label="Zoom out" disabled={zoom <= 40} onClick={() => setZoom(zoom - 20)}>−</button>
        <button className="app-button tabular-nums" aria-label="Reset zoom" onClick={() => setZoom(100)}>{zoom}%</button>
        <button className="app-button" aria-label="Zoom in" disabled={zoom >= 200} onClick={() => setZoom(zoom + 20)}>+</button>
      </div>}
    </div>
    {failed && <div className="space-y-2">
      <p className="muted text-sm">Couldn’t render the diagram. Select a captured event below.</p>
      {data.nodes.map((node, i) => <button key={i} className="app-button" onClick={() => select(i)}>{nodeText(node)}</button>)}
    </div>}
    <div className="max-h-[65vh] overflow-auto" hidden={failed}>
      <div className="agent-graph" ref={host} style={{ zoom: zoom / 100 }} />
      <style>{`.agent-graph g.node[data-index="${selected}"] rect { stroke: var(--accent) !important; stroke-width: 3px !important }
        .agent-graph text[data-index="${selected}"] { text-decoration: underline; font-weight: bold !important }`}</style>
    </div>
  </>
}

function CallRegister({ rows }: { rows: AgentGraphData['calls'] }) {
  if (!rows.length) return null
  return <section className="space-y-2 border-t border-[var(--border)] pt-4">
    <h3 className="flex items-center gap-2 font-semibold">Call register <span className="app-badge">{rows.length.toLocaleString()} {rows.length === 1 ? 'request' : 'requests'}</span></h3>
    <p className="muted text-sm">Every model request in session order. Select a request number to inspect it.</p>
    <div className="max-h-[65vh] overflow-auto rounded-md border border-[var(--border)]">
      <table aria-label="Call register" className="w-full whitespace-nowrap text-right text-sm tabular-nums">
        <thead className="muted sticky top-0 bg-[var(--surface-muted)] text-xs">
          <tr>{['Request', 'Action', 'Model', 'Input', 'Cached', 'Uncached', 'Output'].map(title =>
            <th key={title} scope="col" className="px-3 py-2 font-medium [&:nth-child(-n+3)]:text-left">{title}</th>
          )}</tr>
        </thead>
        <tbody>
          {rows.map(row => (
            <tr key={row.request_id} className="border-t border-[var(--border)] hover:bg-[var(--surface-hover)]">
              <th scope="row" className="px-3 py-2 text-left font-medium">
                <Link className="text-[var(--accent-soft-text)] underline underline-offset-2" to={`/requests/${row.request_id}${row.block_id == null ? '' : `?block=${row.block_id}`}`}>#{row.seq ?? '?'}</Link>
              </th>
              <td className="min-w-40 max-w-xs whitespace-normal break-words px-3 py-2 text-left">
                <span className={row.timed_out ? 'status-warning rounded px-2 py-1 font-medium' : ''}>{row.action}</span>
              </td>
              <td className="muted px-3 py-2 text-left">{row.model ?? '—'}</td>
              {(['input_tokens', 'cached_tokens', 'uncached_tokens', 'output_tokens'] as const).map(field =>
                <td key={field} className="px-3 py-2">{row[field]?.toLocaleString('en-US') ?? '—'}</td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    <p className="muted text-xs">Input and output come from provider usage. Uncached input excludes cache reads. A dash means the count is unavailable.</p>
  </section>
}

export function AgentGraph({ sessionId }: { sessionId: string }) {
  const [params, setParams] = useSearchParams()
  const layout: Layout = params.get('layout') === 'flow' ? 'flow' : 'sequence'
  const scope: Scope = params.get('calls') === 'all' ? 'all' : 'orchestration'
  const [page, setPage] = useState(0)
  const { data, isError } = useQuery({
    queryKey: ['agent-graph', sessionId, page, scope],
    queryFn: () => sessionsApi.agentGraph(sessionId, page, scope),
  })
  if (isError) return <p role="alert">Couldn’t load the agent graph.</p>
  if (!data) return <p className="muted">Loading agent activity…</p>
  return <section className="panel space-y-3">
    <div className="flex flex-wrap items-center gap-2">
      <h2 className="font-semibold">Agent activity</h2>
      <span className="app-badge">{data.total} {scope === 'all' ? 'requests' : 'agent calls'}</span>
      <div className="ml-auto flex flex-wrap gap-2">
        <SegmentedControl<Scope> label="Calls shown" value={scope}
          options={[{ value: 'all', label: 'All' }, { value: 'orchestration', label: 'Orchestration' }]}
          onChange={value => {
            if (value === scope) return
            const next = new URLSearchParams(params)
            if (value === 'all') next.set('calls', value)
            else next.delete('calls')
            setPage(0)
            setParams(next, { replace: true })
          }} />
        <SegmentedControl<Layout> label="Diagram layout" value={layout}
          options={[{ value: 'flow', label: 'Flow' }, { value: 'sequence', label: 'Sequence' }]}
          onChange={value => {
            const next = new URLSearchParams(params)
            if (value === 'flow') next.set('layout', value)
            else next.delete('layout')
            setParams(next, { replace: true })
          }} />
      </div>
      {data.total > data.page_size && <div className="ml-auto flex items-center gap-2 text-sm">
        <button className="app-button" disabled={!page} onClick={() => setPage(page - 1)}>Previous</button>
        Page {page + 1}
        <button className="app-button" disabled={(page + 1) * data.page_size >= data.total} onClick={() => setPage(page + 1)}>Next</button>
      </div>}
    </div>
    {!data.total ? <div>
      <h3 className="font-semibold">No agent activity detected</h3>
      <p className="muted text-sm">{data.calls.length ? 'Select All to see model requests in this session.' : 'This session has no captured requests.'}</p>
    </div> : <section aria-label="Graph legend" className="rounded-md bg-[var(--surface-muted)] px-3 py-2 text-sm">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h3 className="font-semibold">Legend</h3>
        <span className="muted">Select a label to inspect its request.</span>
      </div>
      <dl className="mt-2 grid gap-x-5 gap-y-1 text-xs sm:grid-cols-2 lg:grid-cols-3">
        <div><dt className="inline font-semibold">Spawn · #3</dt> <dd className="muted inline">Agent launched in session request #3.</dd></div>
        <div><dt className="inline font-semibold text-[var(--success)]">Agent 1</dt> <dd className="muted inline">First subagent in spawn order.</dd></div>
        <div><dt className="inline font-semibold">Reply</dt> <dd className="muted inline">The parent received a subagent message.</dd></div>
        <div><dt className="inline font-semibold">Shared tokens</dt> <dd className="muted inline">Parent blocks in the child’s initial input.</dd></div>
        {scope === 'all'
          ? <div><dt className="inline font-semibold">In / out</dt> <dd className="muted inline">Provider input and output tokens per request. A dash means unavailable.</dd></div>
          : <div><dt className="inline font-semibold">Input</dt> <dd className="muted inline">Full initial context, including shared tokens.</dd></div>}
        <div><dt className="inline font-semibold">Tokens back</dt> <dd className="muted inline">Reply including its message header.</dd></div>
      </dl>
      <div className="muted mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {layout === 'sequence'
          ? <span>Read top to bottom. Loops show activity within a thread. Dashed arrows carry replies back to the parent.</span>
          : <span>Solid arrows show capture order. Dotted arrows connect agents.</span>}
        <span>Shared and returned token counts are estimates.</span>
        <span>{scope === 'all' ? 'Unassigned groups requests without a reliable thread match.' : 'Calls with unknown owners appear on the main thread.'}</span>
      </div>
    </section>}
    {data.nodes.length > 0 && <Diagram key={`${scope}-${page}`} data={data} layout={layout} />}
    <CallRegister rows={data.calls} />
  </section>
}
