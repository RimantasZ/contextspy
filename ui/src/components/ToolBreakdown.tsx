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
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import type { ToolStat } from '../api/client'
import { formatPercent } from '../lib/format'
import { toolsViewLinks } from '../lib/toolsViewLink'
import type { ToolsViewLinks } from '../lib/toolsViewLink'
import { ToolTreemap, toolColor } from './ToolTreemap'

type SortCol = 'tool' | 'def' | 'result' | 'total' | 'pct'
type SortDir = 'asc' | 'desc'

function SortHeader({ label, col, sortCol, sortDir, onSort, className = '' }: {
  label: string
  col: SortCol
  sortCol: SortCol
  sortDir: SortDir
  onSort: (col: SortCol) => void
  className?: string
}) {
  const active = sortCol === col
  return (
    <th aria-sort={active ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'} className={`border-b border-[var(--border)] p-2 font-medium ${className}`}>
      <button type="button" onClick={() => onSort(col)} className="inline-flex items-center gap-1 whitespace-nowrap hover:text-[var(--text)]">
        {label}{active && <span aria-hidden="true">{sortDir === 'asc' ? '↑' : '↓'}</span>}
      </button>
    </th>
  )
}

const LINK_CLASS = 'text-[var(--accent)] hover:text-[var(--accent-hover)]'

function ToolBreakdownCharts({ tools, totalInputTokens, links }: { tools: ToolStat[]; totalInputTokens?: number; links?: ToolsViewLinks }) {
  return (
    <div className="panel">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h3 className="section-title">Tool composition</h3>
        {links && <Link to={links.all} className={`text-xs ${LINK_CLASS}`}>Open Tools view</Link>}
      </div>
      <ToolTreemap tools={tools} totalInputTokens={totalInputTokens} links={links} />
    </div>
  )
}

function ToolName({ name, links }: { name: string; links?: ToolsViewLinks }) {
  const href = links?.tool(name)
  return href ? <Link to={href} className="break-all">{name}</Link> : <span className="break-all">{name}</span>
}

function ToolBreakdownTable({ tools, totalInputTokens, links }: { tools: ToolStat[]; totalInputTokens?: number; links?: ToolsViewLinks }) {
  const [sortCol, setSortCol] = useState<SortCol>('total')
  const [sortDir, setSortDir] = useState<SortDir>('desc')
  const [showAll, setShowAll] = useState(false)
  const total = tools.reduce((sum, tool) => sum + tool.definition_tokens + tool.result_tokens, 0)

  const rows = useMemo(() => [...tools].map((tool) => ({ tool, total: tool.definition_tokens + tool.result_tokens })).sort((a, b) => {
    let comparison: number
    if (sortCol === 'tool') comparison = a.tool.tool_name.localeCompare(b.tool.tool_name)
    else if (sortCol === 'def') comparison = a.tool.definition_tokens - b.tool.definition_tokens
    else if (sortCol === 'result') comparison = a.tool.result_tokens - b.tool.result_tokens
    else comparison = a.total - b.total
    return sortDir === 'asc' ? comparison : -comparison
  }), [tools, sortCol, sortDir])

  function sort(col: SortCol) {
    if (sortCol === col) setSortDir((current) => current === 'asc' ? 'desc' : 'asc')
    else { setSortCol(col); setSortDir(col === 'tool' ? 'asc' : 'desc') }
  }

  if (total === 0) return <div className="panel flex min-h-52 items-center justify-center text-sm italic text-[var(--text-muted)]">No tool usage recorded yet.</div>
  const visible = showAll ? rows : rows.slice(0, 8)

  return (
    <div className="panel">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h3 className="section-title">Exact tool values</h3>
        {rows.length > 8 && <button type="button" onClick={() => setShowAll((current) => !current)} className="app-button min-h-8 py-1 text-xs">{showAll ? 'Show top 8' : `Show all ${rows.length}`}</button>}
      </div>
      <div className="max-h-[310px] overflow-auto">
        <table className="w-full min-w-[460px] text-xs">
          <thead className="sticky top-0 z-10 bg-[var(--surface)] text-[var(--text-muted)]">
            <tr>
              <SortHeader label="Tool" col="tool" sortCol={sortCol} sortDir={sortDir} onSort={sort} className="text-left" />
              <SortHeader label="Definitions" col="def" sortCol={sortCol} sortDir={sortDir} onSort={sort} className="text-right" />
              <SortHeader label="Results" col="result" sortCol={sortCol} sortDir={sortDir} onSort={sort} className="text-right" />
              <SortHeader label="Total" col="total" sortCol={sortCol} sortDir={sortDir} onSort={sort} className="text-right" />
              <SortHeader label="Context" col="pct" sortCol={sortCol} sortDir={sortDir} onSort={sort} className="text-right" />
            </tr>
          </thead>
          <tbody>
            {visible.map(({ tool, total: combined }) => (
              <tr key={tool.tool_name} className="border-b border-[var(--border)] last:border-0">
                <td className="p-2"><span className="mr-1.5 inline-block h-2.5 w-2.5 rounded-sm border border-[var(--graphical-border)]" style={{ background: toolColor(tool.tool_name) }} /><ToolName name={tool.tool_name} links={links} /></td>
                <td className="p-2 text-right tabular-nums">{tool.definition_tokens.toLocaleString()}</td>
                <td className="p-2 text-right tabular-nums">{tool.result_tokens.toLocaleString()}</td>
                <td className="p-2 text-right font-medium tabular-nums">{combined.toLocaleString()}</td>
                <td className="p-2 text-right tabular-nums text-[var(--text-muted)]">{formatPercent(combined, totalInputTokens) ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {links && <p className="mt-2 text-[10px] text-[var(--text-muted)]">The Tools view totals also include tool call tokens, so they are higher than Total here.</p>}
    </div>
  )
}

export function ToolBreakdownSection({ tools, totalInputTokens, className = '', sessionId }: {
  tools: ToolStat[]
  totalInputTokens?: number
  className?: string
  /** Set on the session page: the tools then link to that session's Tools view. */
  sessionId?: string
}) {
  const links = useMemo(() => (sessionId ? toolsViewLinks(sessionId) : undefined), [sessionId])
  const total = tools.reduce((sum, tool) => sum + Math.max(0, tool.definition_tokens) + Math.max(0, tool.result_tokens), 0)
  if (total === 0) {
    return <div className={`panel flex min-h-52 items-center justify-center text-sm italic text-[var(--text-muted)] ${className}`}>No tool usage recorded yet.</div>
  }
  return (
    <section className={`grid min-w-0 grid-cols-1 gap-6 lg:grid-cols-2 ${className}`} aria-label="Tool breakdown">
      <ToolBreakdownCharts tools={tools} totalInputTokens={totalInputTokens} links={links} />
      <ToolBreakdownTable tools={tools} totalInputTokens={totalInputTokens} links={links} />
    </section>
  )
}
