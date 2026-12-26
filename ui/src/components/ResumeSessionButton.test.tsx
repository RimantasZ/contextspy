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
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ResumeSessionButton } from './ResumeSessionButton'

const state = vi.hoisted(() => ({
  reopen: vi.fn(),
  switch: vi.fn(),
  reopenError: null as Error | null,
  switchError: null as Error | null,
  sessions: [] as Array<{ id: string; name: string; is_active: boolean; status: string }>,
}))

vi.mock('../api/hooks', () => ({
  useSessions: () => ({ data: { sessions: state.sessions } }),
  useReopenSession: () => ({ mutate: state.reopen, isPending: false, isError: !!state.reopenError, error: state.reopenError }),
  useSwitchSession: () => ({ mutate: state.switch, isPending: false, isError: !!state.switchError, error: state.switchError }),
}))

const ended = { id: 's1', name: 'Old work', is_active: false, status: 'ended' }
const active = { id: 's2', name: 'New work', is_active: true, status: 'active' }
const archived = { id: 's3', name: 'Kept', is_active: false, status: 'archived' }

beforeEach(() => {
  state.reopen.mockClear()
  state.switch.mockClear()
  state.reopenError = null
  state.switchError = null
  state.sessions = [ended, archived]
})

describe('ResumeSessionButton', () => {
  it('reopens at once when no session is active', async () => {
    render(<ResumeSessionButton sessionId="s1" className="" />)
    await userEvent.click(screen.getByRole('button', { name: 'Reopen session' }))
    expect(state.reopen).toHaveBeenCalledWith('s1')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('switches only after a confirmation naming both sessions', async () => {
    state.sessions = [ended, active]
    render(<ResumeSessionButton sessionId="s1" className="" />)
    await userEvent.click(screen.getByRole('button', { name: 'Switch to session' }))
    const dialog = screen.getByRole('dialog')
    expect(dialog.textContent).toContain('New work')
    expect(dialog.textContent).toContain('Old work')
    expect(state.switch).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Switch session' }))
    expect(state.switch).toHaveBeenCalledWith({ id: 's1', fromId: 's2' }, expect.anything())
    expect(state.reopen).not.toHaveBeenCalled()
  })

  it.each(['Cancel button', 'Escape key'])('does nothing when dismissed with the %s', async (how) => {
    state.sessions = [ended, active]
    render(<ResumeSessionButton sessionId="s1" className="" />)
    await userEvent.click(screen.getByRole('button', { name: 'Switch to session' }))
    if (how === 'Escape key') await userEvent.keyboard('{Escape}')
    else await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(state.switch).not.toHaveBeenCalled()
  })

  it('uses one-word labels when compact', () => {
    render(<ResumeSessionButton sessionId="s1" className="" compact />)
    expect(screen.getByRole('button', { name: 'Reopen' })).toBeTruthy()
  })

  it("shows the server's reason for a refusal", () => {
    state.reopenError = new Error('API error 409: {"detail":"This session is being archived"}')
    render(<ResumeSessionButton sessionId="s1" className="" />)
    expect(screen.getByRole('alert').textContent).toBe('This session is being archived')
  })

  it.each(['s2', 's3', 'unknown'])('is hidden for %s (active, archived or unknown)', (id) => {
    state.sessions = [ended, active, archived]
    render(<ResumeSessionButton sessionId={id} className="" />)
    expect(screen.queryByRole('button')).toBeNull()
  })
})
