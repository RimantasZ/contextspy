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
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BlockHotspotRow, SessionHotspots } from '../../api/client'
import { makeBlock } from '../../test/fixtures'
import { ToolsView } from './ToolsView'

function blockRow(overrides: Partial<BlockHotspotRow> = {}): BlockHotspotRow {
  return {
    key: 'hash-bash', occurrence_count: 54, request_count: 54, total_tokens: 648000, share_pct: 12.1, block_type: 'tool_definition',
    category: 'tool_definitions', tool_name: 'Bash', source_key: 'tool:Bash', activity: 'command', file_path: null,
    label: 'tool:Bash definition', preview: '{"name":"Bash"}', content_purged: false, tokens_per_occurrence: 12000,
    first_seen_session_seq: 1, last_seen_session_seq: 54, in_latest_request: true, run_count: 1,
    latest: { request_id: 'r54', block_id: 900, session_seq: 54 }, ...overrides,
  }
}

function hotspots(rows: BlockHotspotRow[], overrides: Record<string, unknown> = {}): SessionHotspots {
  return {
    scope: 'session', requested_scope: 'auto', scope_note: null, group: 'block', sort: 'occurrences',
    conversations: [{ key: 'c-one', code: 'C1', request_count: 54, selected: true }],
    input_totals: { session: { request_count: 54, input_tokens_total: 1, latest_input_tokens: 1 }, conversation: null },
    summary: {
      scope_request_count: 54, visible_tokens_total: 5390318, occurrences_total: 1000, fidelity_counts: { complete: 54 },
      unidentifiable: null, returned_tokens: rows.reduce((sum, row) => sum + row.total_tokens, 0), returned_share_pct: 12.1,
    },
    rows, total_rows: rows.length, has_more: false, ...overrides,
  } as SessionHotspots
}

function Location() {
  const location = useLocation()
  return <output data-testid="location">{location.pathname + location.search}</output>
}

function renderView(initial: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initial]}>
        <Routes>
          <Route path="/sessions/:id" element={<><Location /><ToolsView sessionId="s1" /></>} />
          <Route path="/requests/:id" element={<Location />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

function mockApi(handler: (url: URL) => SessionHotspots, blocks: ReturnType<typeof makeBlock>[] = []) {
  const urls: URL[] = []
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = new URL(String(input), 'http://localhost')
    urls.push(url)
    if (url.pathname.endsWith('/hotspots')) return new Response(JSON.stringify(handler(url)), { status: 200 })
    if (url.pathname.endsWith('/blocks')) return new Response(JSON.stringify({ blocks, token_totals: {} }), { status: 200 })
    if (url.pathname.endsWith('/tool-tree')) {
      return new Response(JSON.stringify({
        scope: 'session', requested_scope: 'auto', scope_note: null, sort: 'occurrences', conversations: [],
        summary: { scope_request_count: 1, visible_tokens_total: 1, tool_tokens_total: 0, tool_count: 0, fidelity_counts: {}, unused: { tools: 0, tokens: 0 } },
        rows: [], total_rows: 0, has_more: false, remaining: { count: 0, total_tokens: 0, occurrences: 0 }, focus: null,
      }), { status: 200 })
    }
    return new Response('{}', { status: 404 })
  })
  return { urls, calls: (suffix: string) => urls.filter((u) => u.pathname.endsWith(suffix)) }
}

afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('ToolsView tabs', () => {
  it('opens the call tree without a tab parameter and offers the four tabs', async () => {
    const api = mockApi(() => hotspots([]))
    renderView('/sessions/s1?view=tools')
    await waitFor(() => expect(api.calls('/tool-tree')).toHaveLength(1))
    const tabs = screen.getByRole('group', { name: 'Tools view' })
    expect(within(tabs).getAllByRole('button').map((b) => b.textContent)).toEqual(['Tool definitions', 'Tool calls', 'Tool results', 'Call tree'])
    expect(within(tabs).getByRole('button', { name: 'Call tree' }).getAttribute('aria-pressed')).toBe('true')
    expect(api.calls('/hotspots')).toHaveLength(0)
  })

  it('switches tabs through the URL, drops the selection and keeps scope and sort', async () => {
    mockApi(() => hotspots([blockRow()]))
    renderView('/sessions/s1?view=tools&tab=definitions&scope=session&sort=size&node=hash-bash')
    await screen.findByRole('grid', { name: 'Distinct tool definitions' })
    await userEvent.click(screen.getByRole('button', { name: 'Tool results' }))
    const location = screen.getByTestId('location').textContent ?? ''
    expect(location).toContain('tab=results')
    expect(location).toContain('scope=session')
    expect(location).toContain('sort=size')
    expect(location).not.toContain('node=')
    await screen.findByRole('grid', { name: 'Distinct tool results' })
  })
})

describe('ToolBlockTable', () => {
  const CALL = blockRow({
    key: 'hash-call', block_type: 'tool_call', label: 'bash:git call', tool_name: 'Bash', source_key: 'bash:git',
    preview: '{"command": "git diff --stat"}', occurrence_count: 3, request_count: 3, total_tokens: 30, tokens_per_occurrence: null,
    latest: { request_id: 'r4', block_id: 90, session_seq: 4 },
  })

  it('lists the distinct definitions with size, occurrences and total, repeated ones only, from the Hot spots ranking', async () => {
    const api = mockApi(() => hotspots([blockRow(), blockRow({ key: 'hash-read', tool_name: 'Read', occurrence_count: 7, total_tokens: 700, tokens_per_occurrence: 100, share_pct: 0.1 })]))
    renderView('/sessions/s1?view=tools&tab=definitions')
    const table = await screen.findByRole('grid', { name: 'Distinct tool definitions' })
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Tool', 'Size', 'Count ▾', 'Total'])
    const bash = within(table).getByText('Bash').closest('tr') as HTMLElement
    expect(within(bash).getByText('12,000')).toBeTruthy()
    expect(within(bash).getByText('54')).toBeTruthy()
    expect(within(bash).getByText('648,000')).toBeTruthy()
    const request = api.calls('/hotspots')[0].searchParams
    expect([request.get('group'), request.get('block_type'), request.get('min_occurrences'), request.get('scope'), request.get('sort')])
      .toEqual(['block', 'tool_definition', '2', 'auto', 'occurrences'])
    expect(screen.getByText(/2 distinct tool definitions carried more than once/)).toBeTruthy()
  })

  it('shows calls by their text with the tool as a badge, and "varies" when the sizes differ', async () => {
    mockApi(() => hotspots([CALL]))
    renderView('/sessions/s1?view=tools&tab=calls')
    const row = (await screen.findByText('{"command": "git diff --stat"}')).closest('tr') as HTMLElement
    expect(within(row).getByText('Bash')).toBeTruthy()
    expect(within(row).getByText('varies')).toBeTruthy()
  })

  it('"Repeated only" and the sort select change the request and the URL', async () => {
    const api = mockApi(() => hotspots([blockRow()]))
    renderView('/sessions/s1?view=tools&tab=results')
    const toggle = await screen.findByRole('button', { name: 'Repeated only' })
    expect(toggle.getAttribute('aria-pressed')).toBe('true')
    await userEvent.click(toggle)
    expect(screen.getByTestId('location').textContent).toContain('repeated=0')
    await waitFor(() => expect(api.calls('/hotspots').some((u) => u.searchParams.get('min_occurrences') === '0')).toBe(true))
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Sort by' }), 'total')
    await waitFor(() => expect(api.calls('/hotspots').some((u) => u.searchParams.get('sort') === 'total_tokens')).toBe(true))
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Sort by' }), 'size')
    await waitFor(() => expect(api.calls('/hotspots').some((u) => u.searchParams.get('sort') === 'size')).toBe(true))
  })

  it('explains an empty list and how to see the single-occurrence blocks', async () => {
    mockApi(() => hotspots([]))
    renderView('/sessions/s1?view=tools&tab=definitions')
    await screen.findByText(/No tool definitions carried more than once in this scope/)
  })

  it('selecting a row fills the side panel and the contents panel below, one viewer only', async () => {
    mockApi(() => hotspots([CALL]), [makeBlock({ id: 90, block_type: 'tool_call', tool_name: 'Bash', content: 'ALPHA-BRAVO call' })])
    renderView('/sessions/s1?view=tools&tab=calls')
    await userEvent.click((await screen.findByText('{"command": "git diff --stat"}')).closest('tr') as HTMLElement)
    expect(screen.getByTestId('location').textContent).toContain('node=hash-call')
    const side = screen.getByRole('complementary', { name: 'Tool tree details' })
    expect(within(side).getByText('Invocation (call)')).toBeTruthy()
    const contents = await screen.findByRole('region', { name: 'Block contents' })
    await within(contents).findByText(/ALPHA-BRAVO call/)
    expect(screen.getAllByText(/ALPHA-BRAVO call/)).toHaveLength(1)
    expect(within(contents).getByRole('button', { name: 'Back to tool calls' })).toBeTruthy()
  })

  it('View contents and Back scroll to the panel and to the selected row', async () => {
    mockApi(() => hotspots([CALL]), [makeBlock({ id: 90, block_type: 'tool_call', tool_name: 'Bash', content: 'x' })])
    renderView('/sessions/s1?view=tools&tab=calls&node=hash-call')
    const contents = await screen.findByRole('region', { name: 'Block contents' })
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView')
    await userEvent.click(screen.getByRole('button', { name: 'View contents' }))
    expect((scroll.mock.contexts[scroll.mock.contexts.length - 1] as HTMLElement).contains(contents)).toBe(true)
    await userEvent.click(within(contents).getByRole('button', { name: 'Back to tool calls' }))
    const row = scroll.mock.contexts[scroll.mock.contexts.length - 1] as HTMLElement
    expect(row.dataset.rowKey).toBe('hash-call')
    expect(document.activeElement).toBe(row)
  })

  it('"Show in tool tree" opens the tree on that block', async () => {
    mockApi(() => hotspots([CALL]))
    renderView('/sessions/s1?view=tools&tab=calls&node=hash-call&scope=session')
    await userEvent.click(await screen.findByRole('button', { name: 'Show in tool tree →' }))
    const location = screen.getByTestId('location').textContent ?? ''
    expect(location).toContain('tab=tree')
    expect(location).toContain('block=90')
    expect(location).toContain('request=r4')
    expect(location).toContain('scope=session')
    expect(location).not.toContain('node=')
  })

  it('shows more rows through the next page', async () => {
    const api = mockApi((url) => (url.searchParams.get('offset') === '1'
      ? hotspots([blockRow({ key: 'hash-b', tool_name: 'Beta' })], { has_more: false, total_rows: 2 })
      : hotspots([blockRow({ key: 'hash-a', tool_name: 'Alpha' })], { has_more: true, total_rows: 2 })))
    renderView('/sessions/s1?view=tools&tab=definitions')
    await userEvent.click(await screen.findByRole('button', { name: 'Show more' }))
    await screen.findByText('Beta')
    expect(screen.getByText('Alpha')).toBeTruthy()
    expect(api.calls('/hotspots').map((u) => u.searchParams.get('offset'))).toEqual(['0', '1'])
  })

  it('moves between rows with the arrow keys and selects with Enter', async () => {
    mockApi(() => hotspots([blockRow({ key: 'a', tool_name: 'Alpha' }), blockRow({ key: 'b', tool_name: 'Beta' })]))
    renderView('/sessions/s1?view=tools&tab=definitions')
    const first = (await screen.findByText('Alpha')).closest('tr') as HTMLElement
    first.focus()
    await userEvent.keyboard('{ArrowDown}')
    expect(document.activeElement).toBe((screen.getByText('Beta')).closest('tr'))
    await userEvent.keyboard('{Enter}')
    expect(screen.getByTestId('location').textContent).toContain('node=b')
  })
})
