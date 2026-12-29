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
import { useMemo, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { ResponsiveContainer, Tooltip, Treemap } from 'recharts'
import { Link } from 'react-router-dom'
import type { ToolStat } from '../api/client'
import { formatPercent } from '../lib/format'
import type { ToolsViewLinks } from '../lib/toolsViewLink'

interface ToolTreemapLeaf {
  name: 'Definitions' | 'Results'
  toolName: string
  category: 'definition' | 'result'
  value: number
  total: number
  fill: string
  /** True on the leaves of the grouped "Other" cell (so a real tool named "Other" is not mistaken for it). */
  grouped?: true
}

interface ToolTreemapNode {
  name: string
  value: number
  total: number
  fill: string
  groupedCount?: number
  children: ToolTreemapLeaf[]
}

function hashString(value: string): number {
  let hash = 2166136261
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

type ColorVariant = 'base' | 'definition' | 'result'

/** The neutral colours of the grouped "Other" cell, apart from the hash colours every tool gets. */
function groupedColor(variant: ColorVariant): string {
  return variant === 'result' ? 'var(--tool-other-result)' : 'var(--tool-other-definition)'
}

export function toolColor(toolName: string, variant: ColorVariant = 'base'): string {
  const hue = hashString(toolName) % 360
  return `hsl(${hue} var(--tool-color-saturation) var(--tool-fill-${variant}))`
}

export function buildToolTreemapData(tools: ToolStat[], threshold = 0.01): ToolTreemapNode[] {
  const positive = tools
    .map((tool) => ({ ...tool, total: Math.max(0, tool.definition_tokens) + Math.max(0, tool.result_tokens) }))
    .filter((tool) => tool.total > 0)
  const grandTotal = positive.reduce((sum, tool) => sum + tool.total, 0)
  const shown = positive.filter((tool) => tool.total / grandTotal >= threshold)
  const grouped = positive.filter((tool) => tool.total / grandTotal < threshold)

  const nodes = shown.map<ToolTreemapNode>((tool) => ({
    name: tool.tool_name,
    value: tool.total,
    total: tool.total,
    fill: toolColor(tool.tool_name),
    children: [
      ...(tool.definition_tokens > 0 ? [{ name: 'Definitions' as const, toolName: tool.tool_name, category: 'definition' as const, value: tool.definition_tokens, total: tool.total, fill: toolColor(tool.tool_name, 'definition') }] : []),
      ...(tool.result_tokens > 0 ? [{ name: 'Results' as const, toolName: tool.tool_name, category: 'result' as const, value: tool.result_tokens, total: tool.total, fill: toolColor(tool.tool_name, 'result') }] : []),
    ],
  }))

  if (grouped.length > 0) {
    const definition = grouped.reduce((sum, tool) => sum + tool.definition_tokens, 0)
    const result = grouped.reduce((sum, tool) => sum + tool.result_tokens, 0)
    const total = definition + result
    nodes.push({
      name: 'Other', value: total, total, fill: groupedColor('base'), groupedCount: grouped.length,
      children: [
        ...(definition > 0 ? [{ name: 'Definitions' as const, toolName: 'Other', category: 'definition' as const, value: definition, total, fill: groupedColor('definition'), grouped: true as const }] : []),
        ...(result > 0 ? [{ name: 'Results' as const, toolName: 'Other', category: 'result' as const, value: result, total, fill: groupedColor('result'), grouped: true as const }] : []),
      ],
    })
  }
  return nodes.sort((a, b) => b.total - a.total || a.name.localeCompare(b.name))
}

interface ContentProps {
  x?: number
  y?: number
  width?: number
  height?: number
  depth?: number
  name?: string
  value?: number
  fill?: string
  toolName?: string
  category?: string
  grouped?: boolean
  selectedKey?: string | null
  onSelect?: (selection: ToolTreemapSelection) => void
}

interface ToolTreemapSelection {
  key: string
  label: string
  value: number
  /** The tool of the cell (the label 'Other' for the grouped cell). */
  toolName: string
  /** The cell stands for several small tools, not for one tool. */
  grouped: boolean
}

interface TreemapTooltipProps {
  active?: boolean
  payload?: ReadonlyArray<{
    payload?: {
      name?: string
      toolName?: string
    }
  }>
}

function toolTreemapItemLabel(toolName: string | undefined, name: string): string {
  return toolName ? `${toolName} ${name.toLowerCase()}` : name
}

function ToolTreemapTooltip({ active, payload }: TreemapTooltipProps) {
  const item = payload?.[0]?.payload
  if (!active || !item?.name) return null

  return (
    <div className="rounded-md border border-[var(--border)] bg-[var(--chart-tooltip)] px-2.5 py-1.5 text-xs font-medium text-[var(--chart-tooltip-text)] shadow-sm">
      {toolTreemapItemLabel(item.toolName, item.name)}
    </div>
  )
}

function TreemapContent({
  x = 0,
  y = 0,
  width = 0,
  height = 0,
  depth = 0,
  name = '',
  value = 0,
  fill = 'var(--block-other)',
  toolName,
  category,
  grouped = false,
  selectedKey,
  onSelect,
}: ContentProps) {
  if (depth === 0) return <g />
  if (depth === 1) return <g />

  const label = toolName
  const resolvedToolName = toolName ?? name
  const resolvedCategory = category === 'definition' ? 'definition' : 'result'
  const key = `${grouped ? 'grouped' : 'tool'}:${resolvedToolName}:${resolvedCategory}`
  const detailLabel = toolTreemapItemLabel(resolvedToolName, name)
  const selection: ToolTreemapSelection = {
    key,
    label: detailLabel,
    value,
    toolName: resolvedToolName,
    grouped,
  }
  const separatorPath = [
    x > 0 ? `M ${x} ${y} V ${y + height}` : '',
    y > 0 ? `M ${x} ${y} H ${x + width}` : '',
  ].filter(Boolean).join(' ')

  function onKeyDown(event: KeyboardEvent<SVGGElement>) {
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    onSelect?.(selection)
  }

  return (
    <g
      role="button"
      tabIndex={0}
      aria-label={`${detailLabel}, ${value.toLocaleString()} tokens`}
      aria-pressed={selectedKey === key}
      onClick={() => onSelect?.(selection)}
      onKeyDown={onKeyDown}
      className="cursor-pointer outline-none"
    >
      <rect
        x={x}
        y={y}
        width={Math.max(0, width)}
        height={Math.max(0, height)}
        fill={fill}
        shapeRendering="crispEdges"
      />
      {separatorPath && (
        <path
          d={separatorPath}
          fill="none"
          stroke="var(--graphical-border)"
          strokeWidth={1}
          shapeRendering="crispEdges"
          vectorEffect="non-scaling-stroke"
          pointerEvents="none"
        />
      )}
      {selectedKey === key && width > 2 && height > 2 && (
        <rect
          data-treemap-selection-outline
          x={x + 1}
          y={y + 1}
          width={width - 2}
          height={height - 2}
          fill="none"
          stroke="var(--focus)"
          strokeWidth={2}
          shapeRendering="crispEdges"
          vectorEffect="non-scaling-stroke"
          pointerEvents="none"
        />
      )}
      {width > 74 && height > 31 && (
        <>
          <text x={x + 6} y={y + 15} fontSize={11} fontWeight={600} fill="var(--block-ink)">{String(label).slice(0, Math.floor(width / 7))}</text>
          {height > 46 && <text x={x + 6} y={y + 29} fontSize={9} fill="var(--block-ink)" opacity={0.72}>{name}</text>}
        </>
      )}
    </g>
  )
}

function ToolTreemapSelectionDetails({
  selected,
  totalToolTokens,
  totalInputTokens,
  links,
}: {
  selected: ToolTreemapSelection | null
  totalToolTokens?: number
  totalInputTokens?: number
  links?: ToolsViewLinks
}) {
  if (!selected) return null
  const toolPercent = formatPercent(selected.value, totalToolTokens)
  const contextPercent = formatPercent(selected.value, totalInputTokens)
  const toolShare = toolPercent ? `${toolPercent} of tool footprint` : null
  const contextShare = contextPercent ? `${contextPercent} of context window` : null
  // the grouped cell has no single tool: its link opens the tree without a selection
  const href = links && (selected.grouped ? links.all : links.tool(selected.toolName))

  return (
    <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-md border border-[var(--border)] bg-[var(--surface-muted)] px-3 py-2 text-xs" role="status">
      <strong className="min-w-0 break-all text-[var(--text)]">{selected.label}</strong>
      <span className="flex flex-wrap items-center gap-x-2 tabular-nums text-[var(--text-muted)]">
        <span>{selected.value.toLocaleString()} tokens</span>
        {toolShare && <><span aria-hidden="true">·</span><span>{toolShare}</span></>}
        {contextShare && <><span aria-hidden="true">·</span><span>{contextShare}</span></>}
        {href && <><span aria-hidden="true">·</span><Link to={href} className="text-[var(--accent)] hover:text-[var(--accent-hover)]">Open in Tools view</Link></>}
      </span>
    </div>
  )
}

export function ToolTreemap({ tools, totalInputTokens, links }: { tools: ToolStat[]; totalInputTokens?: number; links?: ToolsViewLinks }) {
  const data = useMemo(() => buildToolTreemapData(tools), [tools])
  const total = data.reduce((sum, node) => sum + node.total, 0)
  const [selected, setSelected] = useState<ToolTreemapSelection | null>(null)
  if (total === 0) return <div className="flex h-52 items-center justify-center text-sm italic text-[var(--text-muted)]">No tool usage recorded yet.</div>

  return (
    <div role="group" aria-label={`Tool token composition. ${data.map((node) => `${node.name}: ${node.total.toLocaleString()} tokens`).join('; ')}`}>
      <div
        data-tool-treemap-frame
        className="overflow-hidden"
        style={{ border: '1px solid var(--graphical-border)' }}
      >
        <ResponsiveContainer width="100%" height={260}>
          <Treemap
            data={data}
            dataKey="value"
            nameKey="name"
            type="flat"
            isAnimationActive={false}
            content={<TreemapContent selectedKey={selected?.key} onSelect={setSelected} />}
          >
            <Tooltip content={<ToolTreemapTooltip />} />
          </Treemap>
        </ResponsiveContainer>
      </div>
      <ToolTreemapSelectionDetails selected={selected} totalToolTokens={total} totalInputTokens={totalInputTokens} links={links} />
      <p className="mt-1 text-[10px] text-[var(--text-muted)]">Tools below 1% of tool tokens are grouped as Other. Rectangle area is token-linear; shades distinguish definitions and results.</p>
    </div>
  )
}
