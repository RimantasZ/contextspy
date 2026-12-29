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
import { render as rtlRender, screen } from '@testing-library/react'
import type { ReactElement } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { makeRequest } from '../../test/fixtures'
import { RequestSummaryHeader } from './RequestSummaryHeader'

const noop = () => {}
const render = (ui: ReactElement) => rtlRender(<MemoryRouter>{ui}</MemoryRouter>)

describe('RequestSummaryHeader purpose', () => {
  it('shows the inferred purpose and a one-line summary', () => {
    const request = makeRequest({
      purpose: 'tool_continuation',
      purpose_detail: { trailing_tool_results: ['Read'], response: { kind: 'tool_calls', tool_calls: ['Edit'] } },
    })
    render(<RequestSummaryHeader request={request} onBack={noop} onDirection={noop} />)
    expect(screen.getByText('Tool continuation')).toBeTruthy()
    expect(screen.getByText('results from Read → calls Edit')).toBeTruthy()
  })

  it('shows nothing for a request that was never classified', () => {
    render(<RequestSummaryHeader request={makeRequest()} onBack={noop} onDirection={noop} />)
    expect(screen.queryByText('Tool continuation')).toBeNull()
    expect(screen.queryByText('User turn')).toBeNull()
    expect(screen.queryByText('Unknown purpose')).toBeNull()
  })

  it('tolerates a reserved purpose without detail', () => {
    render(<RequestSummaryHeader request={makeRequest({ purpose: 'compaction' })} onBack={noop} onDirection={noop} />)
    expect(screen.getByText('Compaction')).toBeTruthy()
  })
})

describe('RequestSummaryHeader session tile', () => {
  it('shows the session name as a link to the session page instead of the model', () => {
    render(<RequestSummaryHeader request={makeRequest({ model: 'model-x' })} session={{ id: 's1', name: 'Refactor day' }} onBack={noop} onDirection={noop} />)
    const link = screen.getByRole('link', { name: 'Refactor day' })
    expect(link.getAttribute('href')).toBe('/sessions/s1')
    expect(screen.getByText('Session')).toBeTruthy()
    expect(screen.queryByText('Model')).toBeNull()                     // the tile is gone; the model stays in the subtitle
    expect(screen.getByText(/model-x/)).toBeTruthy()
  })

  it('still links while the name is loading and shows a dash without a session', () => {
    const { unmount } = render(<RequestSummaryHeader request={makeRequest()} session={{ id: 's1', name: null }} onBack={noop} onDirection={noop} />)
    expect(screen.getByRole('link', { name: 'Open session' }).getAttribute('href')).toBe('/sessions/s1')
    unmount()
    render(<RequestSummaryHeader request={makeRequest()} session={null} onBack={noop} onDirection={noop} />)
    expect(screen.queryByRole('link')).toBeNull()
  })
})
