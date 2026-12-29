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
import type { ToolTreePage, ToolTreeResponse, ToolTreeRow } from '../../api/client'
import { makeBlock } from '../../test/fixtures'
import { ToolTree } from './ToolTree'

type ToolTreeFocus = NonNullable<ToolTreeResponse['focus']>

function row(overrides: Partial<ToolTreeRow> = {}): ToolTreeRow {
  return {
    key: 'tool:Bash', kind: 'tool', label: 'Bash', tool_name: 'Bash', source_key: 'tool:Bash', size_tokens: null,
    occurrence_count: 5, request_count: null, total_tokens: 1153, share_pct: 44, child_count: 4, unused: false,
    first_seen_session_seq: 1, last_seen_session_seq: 4, latest: { request_id: 'r4', block_id: 90, session_seq: 4 },
    preview: null, content_purged: false, ...overrides,
  }
}

const BASH = row()
const NOTEBOOK = row({ key: 'tool:Notebook', label: 'Notebook', tool_name: 'Notebook', occurrence_count: 0, total_tokens: 120, share_pct: 4.6, child_count: 2, unused: true })
const GIT = row({ key: 'src:Bash|bash:git', kind: 'source', label: 'bash:git', source_key: 'bash:git', total_tokens: 630, occurrence_count: 3, child_count: 1 })
const DEF = row({ key: 'def:Bash|dB', kind: 'definition', label: 'Definition', size_tokens: 100, occurrence_count: 4, request_count: 4, total_tokens: 400, child_count: 0 })
const INV = row({ key: 'inv:Bash|c1', kind: 'invocation', label: 'call · c1', source_key: 'bash:git', size_tokens: 10, occurrence_count: 3, request_count: 3, total_tokens: 630, child_count: 1, preview: '{"command": "git diff --stat"}' })
const RES = row({ key: 'res:Bash|c1|x1', kind: 'result', label: 'result · x1', size_tokens: 200, occurrence_count: 3, request_count: 3, total_tokens: 600, child_count: 0, preview: '3 files changed' })
const NOCALLS = row({ key: 'nocalls:Notebook', kind: 'nocalls', label: 'No calls in this scope', size_tokens: null, occurrence_count: 0, total_tokens: 120, child_count: 0, latest: null })
const NB_DEF = row({ key: 'def:Notebook|dN', kind: 'definition', label: 'Definition', tool_name: 'Notebook', size_tokens: 30, occurrence_count: 4, total_tokens: 120, child_count: 0 })

const REMAINING = { count: 0, total_tokens: 0, occurrences: 0 }

function page(parent: string | null, rows: ToolTreeRow[], extra: Partial<ToolTreePage> = {}): ToolTreePage {
  return { parent, rows, total_rows: rows.length, has_more: false, remaining: REMAINING, ...extra }
}

const CHILDREN: Record<string, ToolTreePage> = {
  'tool:Bash': page('tool:Bash', [DEF, GIT]),
  'src:Bash|bash:git': page('src:Bash|bash:git', [INV]),
  'inv:Bash|c1': page('inv:Bash|c1', [RES]),
  'tool:Notebook': page('tool:Notebook', [NB_DEF, NOCALLS]),
}

function tree(overrides: Partial<ToolTreeResponse> = {}): ToolTreeResponse {
  return {
    scope: 'session', requested_scope: 'auto', scope_note: null, sort: 'occurrences',
    conversations: [{ key: 'c-one', code: 'C1', request_count: 4, selected: true }],
    summary: {
      scope_request_count: 4, visible_tokens_total: 2616, tool_tokens_total: 1273, tool_count: 2, fidelity_counts: { complete: 4 },
      unused: { tools: 1, tokens: 120 },
    },
    rows: [BASH, NOTEBOOK], total_rows: 2, has_more: false, remaining: REMAINING, focus: null, ...overrides,
  }
}

function Location() {
  const location = useLocation()
  return <output data-testid="location">{location.pathname + location.search}</output>
}

function renderView(initial = '/sessions/s1?view=tools') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initial]}>
        <Routes>
          <Route path="/sessions/:id" element={<><Location /><ToolTree sessionId="s1" /></>} />
          <Route path="/requests/:id" element={<Location />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

type Handler = (url: URL) => ToolTreeResponse | ToolTreePage | null

function mockApi(handler: Handler, blocks: ReturnType<typeof makeBlock>[] = []) {
  const urls: URL[] = []
  const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = new URL(String(input), 'http://localhost')
    urls.push(url)
    const body = url.pathname.endsWith('/tool-tree') || url.pathname.endsWith('/tool-tree/children') ? handler(url)
      : url.pathname.endsWith('/blocks') ? { blocks, token_totals: {} } : null
    return body ? new Response(JSON.stringify(body), { status: 200 }) : new Response('{}', { status: 404 })
  })
  return { spy, urls, calls: (suffix: string) => urls.filter((u) => u.pathname.endsWith(suffix)) }
}

const defaultHandler: Handler = (url) => (url.pathname.endsWith('/children') ? CHILDREN[url.searchParams.get('node') ?? ''] ?? null : tree())

afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('ToolTree', () => {
  it('lists the tools with size and total, the unused flag and the summary', async () => {
    mockApi(defaultHandler)
    renderView()
    await screen.findByText('Bash')
    expect(screen.getByText('1,153')).toBeTruthy()
    expect(screen.getByText(/2 tools carry/).textContent).toContain('1,273')
    expect(screen.getByText(/2,616 visible tokens/)).toBeTruthy()
    expect(screen.getByText('unused')).toBeTruthy()
    expect(screen.getByRole('button', { name: /1 tool never called · 120 tokens carried for nothing/ })).toBeTruthy()
    expect(screen.getByRole('option', { name: 'Whole session' })).toBeTruthy()
    expect((screen.getByRole('combobox', { name: 'Scope' }) as HTMLSelectElement).value).toBe('__session')
  })

  it('loads children lazily, level by level, with the session scope the server picked', async () => {
    const api = mockApi(defaultHandler)
    renderView('/sessions/s1?view=tools&sources=1')
    await screen.findByText('Bash')
    expect(api.calls('/children')).toHaveLength(0)
    await userEvent.click(screen.getAllByRole('button', { name: 'Expand' })[0])
    await screen.findByText('bash:git')
    expect(screen.getByText('Definition')).toBeTruthy()
    const request = api.calls('/children')[0]
    expect(request.searchParams.get('node')).toBe('tool:Bash')
    expect(request.searchParams.get('scope')).toBe('session')
    await userEvent.click(within(screen.getByRole('treeitem', { name: /bash:git/ })).getByRole('button', { name: 'Expand' }))
    await screen.findByText('{"command": "git diff --stat"}')
    await userEvent.click(within(screen.getByRole('treeitem', { name: /git diff/ })).getByRole('button', { name: 'Expand' }))
    await screen.findByText('result · x1')
    expect(screen.getByRole('treeitem', { name: /result · x1/ }).getAttribute('aria-level')).toBe('4')
  })

  it('expands and collapses a node on a double click', async () => {
    const api = mockApi(defaultHandler)
    renderView('/sessions/s1?view=tools&sources=1')
    const bash = await screen.findByRole('treeitem', { name: /Bash/ })
    await userEvent.dblClick(bash)
    await screen.findByText('bash:git')
    expect(api.calls('/children')).toHaveLength(1)
    await userEvent.dblClick(screen.getAllByRole('treeitem', { name: /Bash/ })[0])
    await waitFor(() => expect(screen.queryByText('bash:git')).toBeNull())
    await userEvent.dblClick(screen.getAllByRole('treeitem', { name: /Bash/ })[0])
    await screen.findByText('bash:git')
    expect(api.calls('/children')).toHaveLength(1)  // the loaded level is reused
  })

  it('hides the source level by default and shows it from the "Show sources" toggle', async () => {
    const INV2 = row({ ...INV, key: 'inv:Bash|c2', label: 'call · c2', source_key: 'bash:sed', total_tokens: 116, preview: 'sed -n 1,5p a.py', child_count: 0 })
    const api = mockApi((url) => {
      if (!url.pathname.endsWith('/children')) return tree()
      return url.searchParams.get('sources') === 'true'
        ? CHILDREN['tool:Bash'] : page('tool:Bash', [DEF, { ...INV, child_count: 0 }, INV2])
    })
    renderView()
    const toggle = await screen.findByRole('button', { name: 'Show sources' })
    expect(toggle.getAttribute('aria-pressed')).toBe('false')
    await userEvent.click((await screen.findAllByRole('button', { name: 'Expand' }))[0])
    await screen.findByText('sed -n 1,5p a.py')                          // invocations directly under the tool
    expect(screen.queryByText('bash:git', { selector: '.truncate' })).toBeNull()
    expect(screen.getByText('bash:sed', { selector: '.app-badge' })).toBeTruthy()   // the program stays visible as a badge
    expect(api.calls('/tool-tree')[0].searchParams.get('sources')).toBeNull()
    expect(api.calls('/children')[0].searchParams.get('sources')).toBeNull()

    await userEvent.click(toggle)
    expect(screen.getByTestId('location').textContent).toContain('sources=1')
    expect(screen.getByRole('button', { name: 'Show sources' }).getAttribute('aria-pressed')).toBe('true')
    await waitFor(() => expect(api.calls('/tool-tree').some((u) => u.searchParams.get('sources') === 'true')).toBe(true))
    await userEvent.click((await screen.findAllByRole('button', { name: 'Expand' }))[0])
    await screen.findByText('bash:git', { selector: '.truncate' })        // the source node is back
    expect(api.calls('/children').slice(-1)[0]?.searchParams.get('sources')).toBe('true')
  })

  it('shows an explicit No calls node for an unused tool', async () => {
    mockApi(defaultHandler)
    renderView()
    await screen.findByText('Notebook')
    await userEvent.click(within(screen.getByRole('treeitem', { name: /Notebook/ })).getByRole('button', { name: 'Expand' }))
    await screen.findByText('No calls in this scope')
    const marker = screen.getByRole('treeitem', { name: /No calls in this scope/ })
    expect(marker.textContent).toBe('⊘No calls in this scope')       // no token count on the row
    expect(marker.querySelector('.bg-\\[var\\(--accent\\)\\]')).toBeNull()  // and no proportion bar
    await userEvent.click(screen.getByRole('treeitem', { name: /No calls in this scope/ }))
    expect(screen.getByText(/never called in the whole session/).textContent).toContain('120 tokens')
  })

  it('selecting a node fills the info panel and mirrors it in the URL', async () => {
    mockApi(defaultHandler)
    renderView()
    await userEvent.click(await screen.findByRole('treeitem', { name: /Bash/ }))
    expect(screen.getByTestId('location').textContent).toContain('node=tool%3ABash')
    const panel = screen.getByRole('complementary', { name: 'Tool tree details' })
    expect(within(panel).getByText('Tool', { selector: 'div' })).toBeTruthy()
    expect(within(panel).getByText('1,153')).toBeTruthy()
    await userEvent.click(within(panel).getByRole('button', { name: /Open the latest request carrying Bash/ }))
    expect(screen.getByTestId('location').textContent).toBe('/requests/r4?block=90')
  })

  it('sorts by size or total and asks the server', async () => {
    const api = mockApi(defaultHandler)
    renderView()
    await screen.findByText('Bash')
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Sort by' }), 'total')
    await waitFor(() => expect(api.calls('/tool-tree').some((u) => u.searchParams.get('sort') === 'total')).toBe(true))
    expect(screen.getByTestId('location').textContent).toContain('sort=total')
  })

  it('filters to unused tools from the toggle and from the summary badge', async () => {
    const api = mockApi((url) => (url.searchParams.get('unused_only') === 'true'
      ? tree({ rows: [NOTEBOOK], total_rows: 1 }) : defaultHandler(url)))
    renderView()
    await userEvent.click(await screen.findByRole('button', { name: /1 tool never called/ }))
    await waitFor(() => expect(api.calls('/tool-tree').some((u) => u.searchParams.get('unused_only') === 'true')).toBe(true))
    await waitFor(() => expect(screen.queryByText('Bash')).toBeNull())
    expect(screen.getByRole('button', { name: 'Unused only' }).getAttribute('aria-pressed')).toBe('true')
  })

  it('shows "other (k more)" and loads the next page of children', async () => {
    const first = page('tool:Bash', [DEF, GIT], { total_rows: 4, has_more: true, remaining: { count: 2, total_tokens: 55, occurrences: 3 } })
    const second = page('tool:Bash', [row({ key: 'src:Bash|bash:sed', kind: 'source', label: 'bash:sed', child_count: 1, total_tokens: 40 })], { total_rows: 4 })
    const api = mockApi((url) => {
      if (!url.pathname.endsWith('/children')) return tree()
      return url.searchParams.get('offset') === '2' ? second : first
    })
    renderView('/sessions/s1?view=tools&sources=1')
    await userEvent.click((await screen.findAllByRole('button', { name: 'Expand' }))[0])
    await screen.findByText('other (2 more) · 55 tokens')
    await userEvent.click(screen.getByRole('button', { name: 'Show more' }))
    await screen.findByText('bash:sed')
    expect(api.calls('/children').map((u) => u.searchParams.get('offset'))).toEqual(['0', '2'])
    expect(screen.getByText('bash:git')).toBeTruthy()  // the first page stays
  })

  it('explains an empty scope', async () => {
    mockApi(() => tree({ rows: [], total_rows: 0, summary: { ...tree().summary, tool_count: 0, tool_tokens_total: 0, unused: { tools: 0, tokens: 0 } } }))
    renderView()
    await screen.findByText(/No tool definitions, calls or results in this scope/)
  })

  it('shows an error when the tree cannot be loaded', async () => {
    mockApi(() => null)
    renderView()
    await screen.findByRole('alert')
  })
})

describe('ToolTree contents panel', () => {
  const FOUND_RESULT = {
    found: true as const, node: 'res:Bash|c1|x1', path: ['tool:Bash', 'src:Bash|bash:git', 'inv:Bash|c1', 'res:Bash|c1|x1'],
    chain: [CHILDREN['tool:Bash'], CHILDREN['src:Bash|bash:git'], CHILDREN['inv:Bash|c1']],
  }
  const BLOCK = makeBlock({ id: 90, block_type: 'tool_result', tool_name: 'Bash', content: 'ALPHA-BRAVO output' })

  function lastScrolled(spy: { mock: { contexts: unknown[] } }): HTMLElement {
    return spy.mock.contexts[spy.mock.contexts.length - 1] as HTMLElement
  }

  it('shows the text once, in a panel below the tree, and not in the side panel', async () => {
    mockApi((url) => (url.pathname.endsWith('/children') ? null : tree({ focus: FOUND_RESULT })), [BLOCK])
    renderView('/sessions/s1?view=tools&block=90&request=r4')
    const contents = await screen.findByRole('region', { name: 'Block contents' })
    await within(contents).findByText(/ALPHA-BRAVO output/)
    expect(screen.getAllByText(/ALPHA-BRAVO output/)).toHaveLength(1)
    expect(within(contents).getByRole('region', { name: 'Tool result content' })).toBeTruthy()  // Request detail's viewer
    const side = screen.getByRole('complementary', { name: 'Tool tree details' })
    expect(within(side).queryByRole('region', { name: /content/ })).toBeNull()
    // the panel follows the tree in the page
    const tree_ = screen.getByRole('tree', { name: 'Tools' })
    expect(tree_.compareDocumentPosition(contents) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('View contents scrolls to the panel and Back to tree scrolls to the selected node', async () => {
    mockApi((url) => (url.pathname.endsWith('/children') ? null : tree({ focus: FOUND_RESULT })), [BLOCK])
    renderView('/sessions/s1?view=tools&block=90&request=r4')
    const contents = await screen.findByRole('region', { name: 'Block contents' })
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView')
    await userEvent.click(screen.getByRole('button', { name: 'View contents' }))
    expect(lastScrolled(scroll).contains(contents)).toBe(true)
    await userEvent.click(within(contents).getByRole('button', { name: 'Back to tree' }))
    const node = lastScrolled(scroll)
    expect(node.dataset.treeKey).toBe('res:Bash|c1|x1')
    expect(document.activeElement).toBe(node)
  })

  it('offers neither for nodes that are not blocks', async () => {
    mockApi(defaultHandler)
    renderView()
    await userEvent.click(await screen.findByRole('treeitem', { name: /Bash/ }))
    expect(screen.queryByRole('button', { name: 'View contents' })).toBeNull()
    expect(screen.queryByRole('region', { name: 'Block contents' })).toBeNull()
  })
})

describe('ToolTree deep link', () => {
  const FOUND: ToolTreeFocus = {
    found: true, node: 'res:Bash|c1|x1', path: ['tool:Bash', 'src:Bash|bash:git', 'inv:Bash|c1', 'res:Bash|c1|x1'],
    chain: [CHILDREN['tool:Bash'], CHILDREN['src:Bash|bash:git'], CHILDREN['inv:Bash|c1']],
  }

  it('expands the path, selects the node and drops ?block= without extra requests', async () => {
    const api = mockApi((url) => (url.pathname.endsWith('/children') ? null : tree({ focus: FOUND })))
    renderView('/sessions/s1?view=tools&block=77&request=r2')
    const target = await screen.findByRole('treeitem', { name: /result · x1/ })
    await waitFor(() => expect(target.getAttribute('aria-selected')).toBe('true'))
    expect(document.querySelector('[data-tree-key="tool:Bash"]')?.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByRole('treeitem', { name: /bash:git/ }).getAttribute('aria-expanded')).toBe('true')
    await waitFor(() => {
      const location = screen.getByTestId('location').textContent ?? ''
      expect(location).toContain('node=res%3ABash%7Cc1%7Cx1')
      expect(location).not.toContain('block=')
      expect(location).not.toContain('request=')
    })
    expect(api.calls('/tool-tree')[0].searchParams.get('focus_block')).toBe('77')
    expect(api.calls('/children')).toHaveLength(0)  // the focus response carried every level
    expect(api.calls('/tool-tree')).toHaveLength(1)
  })

  it('re-expands the selected node on a reload through ?node=', async () => {
    const api = mockApi((url) => (url.pathname.endsWith('/children') ? null : tree({ focus: FOUND })))
    renderView('/sessions/s1?view=tools&node=res%3ABash%7Cc1%7Cx1')
    const target = await screen.findByRole('treeitem', { name: /result · x1/ })
    await waitFor(() => expect(target.getAttribute('aria-selected')).toBe('true'))
    expect(api.calls('/tool-tree')[0].searchParams.get('focus_node')).toBe('res:Bash|c1|x1')
  })

  it('selects a tool opened from the session summary link (?scope=session&node=tool:Bash)', async () => {
    const api = mockApi((url) => (url.pathname.endsWith('/children') ? null
      : tree({ focus: { found: true, node: 'tool:Bash', path: ['tool:Bash'], chain: [] } })))
    renderView('/sessions/s1?view=tools&tab=tree&scope=session&node=tool%3ABash')
    await waitFor(() => expect(document.querySelector('[data-tree-key="tool:Bash"]')?.getAttribute('aria-selected')).toBe('true'))
    const request = api.calls('/tool-tree')[0].searchParams
    expect(request.get('focus_node')).toBe('tool:Bash')
    expect(request.get('scope')).toBe('session')
  })

  it('keeps the tree unselected and drops ?node= for a summary link to a tool the tree does not list', async () => {
    const api = mockApi((url) => (url.pathname.endsWith('/children') ? null
      : tree({ focus: { found: false, reason: 'not_in_tree' } })))
    renderView('/sessions/s1?view=tools&tab=tree&scope=session&node=tool%3Aunknown')
    await screen.findByRole('treeitem', { name: /Bash/ })
    await waitFor(() => expect(screen.getByTestId('location').textContent).not.toContain('node='))
    expect(api.calls('/tool-tree')[0].searchParams.get('focus_node')).toBe('tool:unknown')
    expect(document.querySelector('[aria-selected="true"]')).toBeNull()
  })

  it('switches to the conversation of a block outside the scope and asks again once', async () => {
    const api = mockApi((url) => {
      if (url.pathname.endsWith('/children')) return null
      return url.searchParams.get('conversation') === 'c-two'
        ? tree({ scope: 'conversation', focus: FOUND, conversations: [{ key: 'c-one', code: 'C1', request_count: 3, selected: false }, { key: 'c-two', code: 'C2', request_count: 2, selected: true }] })
        : tree({ scope: 'conversation', focus: { found: false, reason: 'outside_scope', scope_hint: { scope: 'conversation', conversation: 'c-two' } } })
    })
    renderView('/sessions/s1?view=tools&block=77&request=r2')
    const target = await screen.findByRole('treeitem', { name: /result · x1/ })
    await waitFor(() => expect(target.getAttribute('aria-selected')).toBe('true'))
    const trees = api.calls('/tool-tree')
    expect(trees).toHaveLength(2)
    expect(trees[1].searchParams.get('conversation')).toBe('c-two')
    expect(trees[1].searchParams.get('focus_block')).toBe('77')
  })

  it('says so when the block is not in the tool tree and stops retrying', async () => {
    const api = mockApi((url) => (url.pathname.endsWith('/children') ? null
      : tree({ focus: { found: false, reason: 'not_a_tool_block' } })))
    renderView('/sessions/s1?view=tools&block=5&request=r1')
    await screen.findByText('Only tool definitions, calls and results are part of the tool tree.')
    await waitFor(() => expect(screen.getByTestId('location').textContent).not.toContain('block='))
    expect(api.calls('/tool-tree')).toHaveLength(1)
  })

  it('gives up after one scope retry', async () => {
    const api = mockApi((url) => (url.pathname.endsWith('/children') ? null
      : tree({ scope: 'conversation', focus: { found: false, reason: 'outside_scope', scope_hint: { scope: 'session', conversation: null } } })))
    renderView('/sessions/s1?view=tools&block=5&request=r1')
    await screen.findByText('That block is outside the selected scope.')
    expect(api.calls('/tool-tree')).toHaveLength(2)
  })
})
