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
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { makeBlock } from '../../test/fixtures'
import { CompactBlockMap } from './CompactBlockMap'

describe('CompactBlockMap', () => {
  const blocks = [makeBlock({ id: 1, position: 0, block_type: 'system_prompt' }), makeBlock({ id: 2, position: 1, content: 'second' })]

  it('renders one named tile per visible block and selects it', async () => {
    const onSelect = vi.fn()
    render(<CompactBlockMap blocks={blocks} selectedId={null} density={26} grouping="sequence" onSelect={onSelect} />)
    expect(screen.getAllByRole('button')).toHaveLength(2)
    const second = screen.getByRole('button', { name: /User.*position 2/i })
    await userEvent.click(second)
    expect(onSelect).toHaveBeenCalledWith(blocks[1])
  })

  it('supports arrow navigation and Escape', () => {
    const onSelect = vi.fn()
    render(<CompactBlockMap blocks={blocks} selectedId={null} density={26} grouping="turn" onSelect={onSelect} />)
    const first = screen.getByRole('button', { name: /System/i })
    first.focus()
    fireEvent.keyDown(first, { key: 'ArrowRight' })
    expect(onSelect).toHaveBeenLastCalledWith(blocks[1])
    fireEvent.keyDown(screen.getByRole('button', { name: /User/i }), { key: 'Escape' })
    expect(onSelect).toHaveBeenLastCalledWith(null)
  })

  it('mutes zero-token blocks without replacing their category hue', () => {
    const zero = makeBlock({ id: 3, token_count: 0 })
    render(<CompactBlockMap blocks={[zero]} selectedId={null} density={26} grouping="sequence" onSelect={vi.fn()} />)
    const tile = screen.getByRole('button', { name: /0 tokens/i })
    expect(tile.style.backgroundColor).toContain('var(--block-user)')
    expect(tile.style.backgroundColor).toContain('var(--zero-token-neutral)')
  })
})
