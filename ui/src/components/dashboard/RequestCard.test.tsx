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
import { describe, expect, it, vi } from 'vitest'
import type { DashboardRequestFlowItem } from '../../api/client'
import { RequestCard } from './RequestCard'

const item: DashboardRequestFlowItem = {
  id: 'r1', session_seq: 1, timestamp: '2026-09-18T08:42:08',
  model: 'test', duration_ms: 500, status_code: 503,
  invocation_outcome: 'failed', tokens_total_input: 100, tokens_total_output: 10,
}

describe('RequestCard as a standalone display primitive', () => {
  it('exposes selection, failure and activation without needing a page or router', () => {
    const onActivate = vi.fn()
    render(<RequestCard item={item} selected selectable compact onActivate={onActivate} />)
    const card = screen.getByRole('button', { name: /Request #1/ })
    expect(card.getAttribute('aria-pressed')).toBe('true')
    expect(card.getAttribute('aria-label')).toContain('Failed (503)')
    expect(card.querySelector('[class*="danger"]')).toBeTruthy()
    fireEvent.click(card)
    expect(onActivate).toHaveBeenCalledOnce()
  })

  it('explains lineage on keyboard focus in detailed and compact mode', () => {
    const linked = { ...item, lineage_relation: 'inferred' as const }
    const { unmount } = render(<RequestCard item={linked} onActivate={() => {}} />)
    fireEvent.focus(screen.getByRole('button'))
    expect(screen.getByRole('tooltip').textContent).toContain('inferred a direct predecessor')
    unmount()
    render(<RequestCard item={linked} compact onActivate={() => {}} />)
    fireEvent.focus(screen.getByRole('button'))
    expect(screen.getByRole('tooltip').textContent).toContain('inferred a direct predecessor')
  })

  it('shows the lineage tooltip on hovering the icon in compact mode', () => {
    render(<RequestCard item={{ ...item, lineage_relation: 'exact' as const }} compact onActivate={() => {}} />)
    expect(screen.queryByRole('tooltip')).toBeNull()
    fireEvent.mouseEnter(screen.getByRole('button').querySelector('span[aria-hidden="true"]:not([class*="rounded-full"])')!)
    expect(screen.getByRole('tooltip').textContent).toContain('Exact predecessor')
  })
})
