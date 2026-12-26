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
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import type { DashboardLiveData, LineageRequestFlowItem } from '../../api/client'
import { LiveSessionSection } from './LiveSessionSection'

let live: DashboardLiveData
vi.mock('../../api/hooks', () => ({
  useDashboardLive: () => ({ data: live, isLoading: false, isError: false }),
  useRequestContext: (_sessionId: string, requestId: string | null) => ({
    data: requestId ? { context_change: context(requestId) } : undefined,
    isLoading: false, isError: false,
  }),
  useEndSession: () => ({ mutate: vi.fn(), isPending: false, isError: false }),
}))

function context(id: string) {
  return { request_id: id, session_seq: Number(id.slice(1)), tokens_total_input: 100,
    parent_request_id: null, parent_session_seq: null, parent_state: 'root' as const,
    parent_confidence: null, external_parent: false, first_conversation: false,
    token_delta: null, comparison_fidelity: 'unavailable' as const, block_changes: [] }
}

function card(seq: number): LineageRequestFlowItem {
  return { id: `r${seq}`, session_seq: seq, timestamp: '2026-09-18T08:00:00', model: 'test',
    duration_ms: 10, status_code: 200, invocation_outcome: 'completed',
    tokens_total_input: 100, tokens_total_output: 5, parent_request_id: null,
    parent_state: 'root', certainty: null, confidence: null, lineage_relation: 'root',
    membership_state: 'unassigned', shared_history: false, fork_status: 'none' }
}

function data(seqs: number[], sessionId = 's1'): DashboardLiveData {
  return { active_session: { id: sessionId, name: 'Work', started_at: '2026-09-18T08:00:00',
    request_count: seqs.length, tokens_total_input: 100 * seqs.length, tokens_total_output: 5 * seqs.length },
    request_flow: seqs.map(card), activity: [], context_change: context(`r${seqs[0]}`),
    conversations: seqs.slice(0, 2).map((seq, index) => ({
      key: `g${index}`, label: `Conversation ${index + 1}`, evidence: 'default',
      fork_parent_request_id: null, latest_request_id: `r${seq}`, latest_session_seq: seq,
      latest_parent_state: 'root', request_count: 1, unlinked_segment_count: 0,
      recent_segments: [{ key: `r${seq}`, gap_reason: 'root', request_flow: [card(seq)] }],
      has_older_requests: false, context_change: context(`r${seq}`),
    })), auxiliary: null, auxiliary_request_count: 0, conversation_count: Math.min(2, seqs.length),
    confirmed_parallel_streams: 1, lineage_fragment_count: 2, has_more_conversations: false,
    most_recent_conversation_key: 'g0' }
}

describe('live request layouts', () => {
  it('defaults to compact chronological sequence, selects requests, and follows a new head', () => {
    localStorage.setItem('contextspy.compact-request-cards', 'false')
    live = data([9, 8])
    const { rerender } = render(<MemoryRouter><LiveSessionSection /></MemoryRouter>)
    const row = screen.getByRole('list', { name: 'Request flow' })
    expect(within(row).getAllByRole('listitem')).toHaveLength(2)
    const header = screen.getByRole('heading', { name: 'Request flow' }).parentElement as HTMLElement
    expect(within(header).getByRole('button', { name: '2 conversations' })).toBeTruthy()
    expect(within(screen.getByRole('group', { name: 'Request card detail' })).getByRole('button', { name: 'Compact' }).getAttribute('aria-pressed')).toBe('true')
    const older = within(row).getByRole('button', { name: /Request #8/ })
    fireEvent.click(older)
    expect(older.getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('heading', { name: 'Context size · #8' })).toBeTruthy()
    live = data([10, 9, 8])
    rerender(<MemoryRouter><LiveSessionSection /></MemoryRouter>)
    expect(within(screen.getByRole('list', { name: 'Request flow' })).getByRole('button', { name: /Request #10/ }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('heading', { name: 'Context size · #10' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '2 conversations' }))
    expect(screen.getAllByRole('region', { name: /Conversation [12]/ })).toHaveLength(2)
    const groupedHeader = screen.getByRole('heading', { name: 'Conversations' }).parentElement as HTMLElement
    expect(within(groupedHeader).getByRole('button', { name: 'Show sequence' })).toBeTruthy()
    const firstGroupToggle = screen.getByRole('group', { name: 'Conversation 1 card detail' })
    fireEvent.click(within(firstGroupToggle).getByRole('button', { name: 'Detailed' }))
    expect(within(firstGroupToggle).getByRole('button', { name: 'Detailed' }).getAttribute('aria-pressed')).toBe('true')
    expect(localStorage.getItem('contextspy.compact-request-cards')).toBe('false')
    fireEvent.click(screen.getByRole('button', { name: 'Show sequence' }))
    fireEvent.click(within(screen.getByRole('group', { name: 'Request card detail' })).getByRole('button', { name: 'Detailed' }))
    live = data([1], 'another-session')
    rerender(<MemoryRouter><LiveSessionSection /></MemoryRouter>)
    expect(within(screen.getByRole('group', { name: 'Request card detail' })).getByRole('button', { name: 'Compact' }).getAttribute('aria-pressed')).toBe('true')
    live = data([11, 10])
    rerender(<MemoryRouter><LiveSessionSection /></MemoryRouter>)
    expect(within(screen.getByRole('group', { name: 'Request card detail' })).getByRole('button', { name: 'Detailed' }).getAttribute('aria-pressed')).toBe('true')
  })
})
