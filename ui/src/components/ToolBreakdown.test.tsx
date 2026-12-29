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
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'

vi.mock('recharts', async () => {
  const React = await import('react')
  return {
    ResponsiveContainer: ({ children }: { children: React.ReactNode }) => React.createElement(React.Fragment, null, children),
    Treemap: ({ data, content, children }: {
      data: Array<{ children: Array<{ name: string; toolName: string; category: string; value: number; fill: string }> }>
      content: React.ReactElement
      children: React.ReactNode
    }) => React.createElement('svg', null,
      data.flatMap((node) => node.children).map((leaf, index) => React.cloneElement(content, {
        ...leaf, key: `${leaf.toolName}-${leaf.category}`, depth: 2, x: index * 100, y: 0, width: 100, height: 60,
      })),
      children,
    ),
    Tooltip: () => null,
  }
})

import { ToolBreakdownSection } from './ToolBreakdown'

const tools = [
  { tool_name: 'Bash', definition_tokens: 100, result_tokens: 800 },
  { tool_name: 'mcp__srv__do it', definition_tokens: 50, result_tokens: 40 },
  { tool_name: 'tiny', definition_tokens: 1, result_tokens: 1 },
  { tool_name: 'tiny2', definition_tokens: 1, result_tokens: 1 },
  { tool_name: 'unknown', definition_tokens: 50, result_tokens: 50 },
]

function renderSection(sessionId?: string) {
  return render(<MemoryRouter><ToolBreakdownSection tools={tools} totalInputTokens={5000} sessionId={sessionId} /></MemoryRouter>)
}

function hrefOf(link: HTMLElement): URL {
  return new URL(link.getAttribute('href') ?? '', 'http://x')
}

describe('tool breakdown links to the Tools view', () => {
  it('links the table rows, the section title and the footnote only on the session page', () => {
    renderSection('s1')
    const table = screen.getByRole('table')
    const bash = hrefOf(within(table).getByRole('link', { name: 'Bash' }))
    expect(bash.pathname).toBe('/sessions/s1')
    expect(Object.fromEntries(bash.searchParams)).toEqual({ view: 'tools', tab: 'tree', scope: 'session', node: 'tool:Bash' })
    // names with special characters decode back to the same node
    expect(hrefOf(within(table).getByRole('link', { name: 'mcp__srv__do it' })).searchParams.get('node')).toBe('tool:mcp__srv__do it')
    // the unknown row stays plain text
    expect(within(table).queryByRole('link', { name: 'unknown' })).toBeNull()
    expect(within(table).getByText('unknown')).toBeTruthy()
    const all = hrefOf(screen.getByRole('link', { name: 'Open Tools view' }))
    expect(Object.fromEntries(all.searchParams)).toEqual({ view: 'tools', tab: 'tree', scope: 'session' })
    expect(screen.getByText(/also include tool call tokens/)).toBeTruthy()
  })

  it('renders no links without a session id (Dashboard, Request detail)', () => {
    renderSection()
    expect(screen.queryAllByRole('link')).toHaveLength(0)
    expect(screen.queryByText(/also include tool call tokens/)).toBeNull()
  })

  it('shows the details-bar link after a click and after Enter on a cell, and keeps selecting', async () => {
    renderSection('s1')
    expect(screen.queryByRole('link', { name: 'Open in Tools view' })).toBeNull()
    const cell = screen.getByRole('button', { name: 'Bash results, 800 tokens' })
    await userEvent.click(cell)
    const link = screen.getByRole('link', { name: 'Open in Tools view' })
    expect(hrefOf(link).searchParams.get('node')).toBe('tool:Bash')
    expect(cell.getAttribute('aria-pressed')).toBe('true')

    const other = screen.getByRole('button', { name: 'mcp__srv__do it definitions, 50 tokens' })
    other.focus()
    await userEvent.keyboard('{Enter}')
    expect(hrefOf(screen.getByRole('link', { name: 'Open in Tools view' })).searchParams.get('node')).toBe('tool:mcp__srv__do it')
  })

  it('opens the tree without a node from the grouped Other cell', async () => {
    renderSection('s1')
    await userEvent.click(screen.getByRole('button', { name: 'Other definitions, 2 tokens' }))
    const href = hrefOf(screen.getByRole('link', { name: 'Open in Tools view' }))
    expect(href.searchParams.has('node')).toBe(false)
    expect(href.searchParams.get('tab')).toBe('tree')
  })

  it('has no details-bar link for the unknown tool', async () => {
    renderSection('s1')
    await userEvent.click(screen.getByRole('button', { name: 'unknown results, 50 tokens' }))
    expect(screen.getByText('50 tokens')).toBeTruthy()
    expect(screen.queryByRole('link', { name: 'Open in Tools view' })).toBeNull()
  })

  it('tells a real tool named Other from the grouped cell', async () => {
    const withOther = [
      { tool_name: 'Other', definition_tokens: 300, result_tokens: 600 },
      { tool_name: 'tiny', definition_tokens: 1, result_tokens: 1 },
      { tool_name: 'tiny2', definition_tokens: 2, result_tokens: 1 },
    ]
    render(<MemoryRouter><ToolBreakdownSection tools={withOther} totalInputTokens={5000} sessionId="s1" /></MemoryRouter>)
    await userEvent.click(screen.getByRole('button', { name: 'Other results, 600 tokens' }))
    expect(hrefOf(screen.getByRole('link', { name: 'Open in Tools view' })).searchParams.get('node')).toBe('tool:Other')
    await userEvent.click(screen.getByRole('button', { name: 'Other definitions, 3 tokens' }))
    expect(hrefOf(screen.getByRole('link', { name: 'Open in Tools view' })).searchParams.has('node')).toBe(false)
  })
})
