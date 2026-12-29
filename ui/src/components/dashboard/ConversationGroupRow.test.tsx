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
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { ConversationGroupRow } from './ConversationGroupRow'

describe('ConversationGroupRow outside Dashboard and Session Detail', () => {
  it('renders evidence and caller-owned slots without assuming a query or page', () => {
    const onCompactChange = vi.fn()
    render(<MemoryRouter><ConversationGroupRow
      group={{ key: 'group-9', label: 'Conversation 9', evidence: 'sustained_chain', fork_parent_request_id: null }}
      items={[{
        id: 'r9', session_seq: 9, timestamp: '2026-09-18T08:42:08',
        model: 'test', duration_ms: 500, status_code: 200,
        invocation_outcome: 'completed', tokens_total_input: 100, tokens_total_output: 10,
      }]} compact onCompactChange={onCompactChange}
      selectedId={null} onSelect={() => {}}
      meta={<span>Third-host metadata</span>}
      beforeFlow={<p>Before sequence</p>}
      trailingAction={<button type="button">More cards</button>}
    /></MemoryRouter>)
    expect(screen.getByRole('region', { name: 'Conversation 9' })).toBeTruthy()
    expect(screen.getByText(/Sustained chain/)).toBeTruthy()
    expect(screen.getByText('Third-host metadata')).toBeTruthy()
    expect(screen.getByText('Before sequence')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'More cards' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Detailed' }))
    expect(onCompactChange).toHaveBeenCalledWith(false)
  })
})
