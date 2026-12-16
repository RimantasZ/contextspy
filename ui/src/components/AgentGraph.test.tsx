import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { sessionsApi } from '../api/client'
import { AgentGraph } from './AgentGraph'

const draw = vi.hoisted(() => vi.fn(async () => ({
  svg: '<svg><g class="node agentNode1"></g><g class="node agentNode0"></g></svg>',
})))
vi.mock('mermaid', () => ({ default: { initialize: vi.fn(), render: draw } }))
afterEach(() => vi.restoreAllMocks())

function mount(url = '/?view=graph') {
  render(<QueryClientProvider client={new QueryClient()}>
    <MemoryRouter initialEntries={[url]}><AgentGraph sessionId="s" /></MemoryRouter>
  </QueryClientProvider>)
}

it('opens exact call and result blocks for a selected node without evaluating captured syntax', async () => {
  const user = userEvent.setup()
  vi.spyOn(sessionsApi, 'agentGraph').mockResolvedValue({
    calls: [], sequence: [], total: 1, page_size: 30, edges: [
      { source: 0, target: 1, dotted: true, shared_tokens: 19610 },
      { source: 1, target: 0, dotted: true, returned_tokens: 188 },
    ],
    nodes: [
      { label: 'Main thread', kind: 'thread', seq: 1, request_id: 'a', block_id: 1 },
      { label: 'Wait ")]\nclick n0 · 2', kind: 'event', seq: 2, request_id: 'b', block_id: 5,
        result: { seq: 3, request_id: 'c', block_id: 9 } },
    ],
  })
  mount('/?view=graph&layout=flow')
  const wait = await screen.findByRole('button', { name: /Wait/ })
  expect(screen.getByRole('region', { name: 'Graph legend' }).textContent).toContain('session request #3')
  expect(wait.getAttribute('aria-label')).toContain('· #2')
  expect(draw.mock.calls[0].join('')).toContain('· #2')
  expect(draw.mock.calls[0].join('')).not.toContain('\nclick')
  expect(draw.mock.calls[0].join('')).toContain('19,610 shared tokens')
  expect(draw.mock.calls[0].join('')).toContain('188 tokens back')
  await user.click(wait)
  expect(screen.getByText(/Open request #2/).getAttribute('href')).toBe('/requests/b?block=5')
  expect(screen.getByText(/Result #3/).getAttribute('href')).toBe('/requests/c?block=9')
  screen.getByRole('button', { name: 'Main thread' }).focus()
  await user.keyboard('{Enter}')
  expect(screen.getByText(/Open request #1/).getAttribute('href')).toBe('/requests/a?block=1')
})

it('defaults to Sequence and Orchestration even for an empty capture', async () => {
  const api = vi.spyOn(sessionsApi, 'agentGraph').mockResolvedValue({ nodes: [], edges: [], calls: [], sequence: [], total: 0, page_size: 30 })
  mount()
  await screen.findByText('No agent activity detected')
  expect(api).toHaveBeenCalledWith('s', 0, 'orchestration')
  expect(screen.getByRole('button', { name: 'Sequence', pressed: true })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Orchestration', pressed: true })).toBeTruthy()
})

it('switches layouts, maps reversed actor headings and links the return arrow to the parent request', async () => {
  const user = userEvent.setup()
  vi.spyOn(sessionsApi, 'agentGraph').mockResolvedValue({
    total: 1, page_size: 30,
    nodes: [
      { kind: 'thread', label: 'Main thread', seq: 3, request_id: 'a', block_id: 1 },
      { kind: 'event', label: 'Spawn · 3', seq: 3, request_id: 'a', block_id: 1 },
      { kind: 'agent', label: 'Agent 1', seq: 7, request_id: 'b', block_id: 2, input_tokens: 500 },
      { kind: 'event', label: 'Reply · 9', seq: 9, request_id: 'c', block_id: 3 },
    ],
    edges: [],
    calls: [
      { model: 'test', request_id: 'b', block_id: 2, seq: 7, action: 'Timeout → Wait again', timed_out: true,
        input_tokens: 21941, cached_tokens: 21760, uncached_tokens: 181, output_tokens: 21 },
      { model: 'test', request_id: 'c', block_id: 3, seq: 9, action: 'Receive reply', timed_out: false,
        input_tokens: 100, cached_tokens: null, uncached_tokens: null, output_tokens: 0 },
    ],
    sequence: [
      { source: 0, target: 2, event: 1, shared_tokens: 400 },
      { source: 2, target: 0, event: 3, returned_tokens: 12 },
    ],
  })
  const flow = { svg: '<svg>' + [0, 1, 2, 3].map(i => `<g class="node agentNode${i}"></g>`).join('') + '</svg>' }
  draw.mockResolvedValueOnce(flow).mockResolvedValueOnce({
    svg: '<svg><text x="400" class="actor">Child</text><text x="75" class="actor">Parent</text>' +
      '<text class="messageText">Send</text><text class="messageText">Return</text></svg>',
  }).mockResolvedValueOnce(flow)
  mount('/?view=graph&layout=flow')
  await screen.findByRole('button', { name: 'Spawn · #3' })
  await user.click(screen.getByRole('button', { name: 'Sequence' }))
  const child = await screen.findByText('Child')
  expect(screen.getByRole('table', { name: 'Call register' }).textContent).toContain('Timeout → Wait again')
  expect(screen.getByRole('link', { name: '#7' }).getAttribute('href')).toBe('/requests/b?block=2')
  expect(screen.getByText('21,941')).toBeTruthy()
  expect(screen.getByText('181')).toBeTruthy()
  expect(screen.getAllByText('—')).toHaveLength(2)
  expect(screen.getByText('0')).toBeTruthy()
  expect(draw.mock.lastCall?.join('')).toContain('n0->>n2: Spawn · #35;3 · 400 shared tokens')
  expect(draw.mock.lastCall?.join('')).toContain('n2-->>n0: Reply · #35;9 · 12 tokens back')
  await user.click(child)
  expect(screen.getByText('Open request #7 ↗').getAttribute('href')).toBe('/requests/b?block=2')
  await user.click(screen.getByText('Return'))
  await user.click(screen.getByRole('button', { name: 'Flow' }))
  await screen.findByRole('button', { name: 'Reply · #9' })
  expect(screen.getByText('Open request #9 ↗').getAttribute('href')).toBe('/requests/c?block=3')
})

it('shows requests even when the session has no agent calls or blocks', async () => {
  vi.spyOn(sessionsApi, 'agentGraph').mockResolvedValue({
    nodes: [], edges: [], sequence: [], total: 0, page_size: 30,
    calls: [{ request_id: 'plain', block_id: null, seq: 1, model: 'demo', action: 'Model request',
      timed_out: false, input_tokens: 80, cached_tokens: null, uncached_tokens: null, output_tokens: 10 }],
  })
  mount()
  expect((await screen.findByRole('link', { name: '#1' })).getAttribute('href')).toBe('/requests/plain')
  expect(screen.getByText('demo')).toBeTruthy()
})

it('toggles all requests and orchestration independently of layout and links calls without blocks', async () => {
  const user = userEvent.setup()
  const api = vi.spyOn(sessionsApi, 'agentGraph').mockImplementation(async (_, __, scope) => ({
    total: scope === 'all' ? 1 : 0, page_size: 30, calls: [], edges: [],
    sequence: [{ source: 0, target: 0, event: 1 }],
    nodes: scope === 'all' ? [
      { kind: 'thread', label: 'Main thread', seq: 1, request_id: 'a', block_id: null },
      { kind: 'event', label: 'Model request · 1', seq: 1, request_id: 'a', block_id: null,
        usage: { input: 12345, output: 0 } },
    ] : [],
  }))
  mount('/?view=graph&layout=flow&calls=all')
  await screen.findByRole('button', { name: /Model request · #1 · 12,345 in · 0 out/ })
  expect(api).toHaveBeenCalledWith('s', 0, 'all')
  draw.mockResolvedValueOnce({ svg: '<svg><text class="actor">Main thread</text><text class="messageText">Send</text><text class="messageText">12,345 in · 0 out</text></svg>' })
  await user.click(screen.getByRole('button', { name: 'Sequence' }))
  await user.click(await screen.findByText('12,345 in · 0 out'))
  expect(screen.getByText('Open request #1 ↗').getAttribute('href')).toBe('/requests/a')
  await user.click(screen.getByRole('button', { name: 'Orchestration' }))
  await screen.findByText('No agent activity detected')
  expect(api).toHaveBeenCalledWith('s', 0, 'orchestration')
  expect(screen.getByRole('button', { name: 'Sequence' }).getAttribute('aria-pressed')).toBe('true')
  expect(screen.getByRole('button', { name: 'All' })).toBeTruthy()
})
