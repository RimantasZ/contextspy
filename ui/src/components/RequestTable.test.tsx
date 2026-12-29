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
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { makeRequest } from '../test/fixtures'
import { RequestTable } from './RequestTable'

describe('RequestTable', () => {
  it('publishes sorting semantics and row navigation', async () => {
    const navigate = vi.fn()
    render(<RequestTable requests={[makeRequest()]} onRowClick={navigate} />)
    const inputHeader = screen.getByRole('columnheader', { name: /Input/i })
    expect(inputHeader.getAttribute('aria-sort')).toBe('none')
    await userEvent.click(screen.getByRole('button', { name: 'Input' }))
    expect(inputHeader.getAttribute('aria-sort')).toBe('ascending')
    await userEvent.click(screen.getAllByText('gpt-test')[0])
    expect(navigate).toHaveBeenCalledWith('request-1')
  })

  it('provides responsive detail disclosure with secondary fields', async () => {
    render(<RequestTable requests={[makeRequest({ tokens_output_thinking: 4 })]} onRowClick={() => {}} />)
    await userEvent.click(screen.getAllByRole('button', { name: /Show request details/i })[0])
    expect(screen.getAllByText('Output text').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Thinking').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Agent').length).toBeGreaterThan(0)
  })

  it('shows decode / prefill speed in one column, with a dash for a missing half', async () => {
    const none = { tps: null, tokens: null, ms: null, reason: 'Fewer than 50 output tokens' }
    render(<RequestTable requests={[
      makeRequest({ id: 'a', speed: { source: 'inferred', decode: { tps: 134.4, tokens: 500, ms: 3720, reason: null }, prefill: { tps: 12_345, tokens: 20_000, ms: 1620, reason: null } } }),
      makeRequest({ id: 'b', speed: { source: 'inferred', decode: none, prefill: { tps: 3200, tokens: 6000, ms: 1875, reason: null } } }),
      makeRequest({ id: 'c' }),
    ]} onRowClick={() => {}} />)
    expect(screen.getAllByText('134 / 12k').length).toBeGreaterThan(0)
    expect(screen.getAllByText('— / —').length).toBeGreaterThan(0)

    await userEvent.hover(screen.getAllByText('— / 3.2k')[0])
    const cellTip = screen.getByRole('tooltip')
    expect(cellTip.textContent).toContain('Decode (generation): — (Fewer than 50 output tokens)')
    expect(cellTip.textContent).toContain('Prefill (prompt processing): 3.2k tok/s (estimated)')
    await userEvent.unhover(screen.getAllByText('— / 3.2k')[0])
    expect(screen.queryByRole('tooltip')).toBeNull()

    const header = screen.getByRole('columnheader', { name: 'Decode / prefill' })
    expect(header.getAttribute('title')).toBeNull()
    expect(header.querySelector('.border-b')).toBeNull() // no underline decoration
    await userEvent.hover(screen.getByText('Decode / prefill'))
    const headerTip = screen.getByRole('tooltip')
    expect(headerTip.textContent).toContain('are estimates')
    expect(headerTip.textContent).toContain('A dash (—) means there is no reliable value')
  })
})
