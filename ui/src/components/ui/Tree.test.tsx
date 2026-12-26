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
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { Tree } from './Tree'
import type { TreeItem } from './Tree'

interface Item extends TreeItem { name: string }

const ALL: Item[] = [
  { key: 'a', parentKey: null, level: 0, expandable: true, expanded: false, name: 'A' },
  { key: 'a1', parentKey: 'a', level: 1, expandable: false, expanded: false, name: 'A1' },
  { key: 'b', parentKey: null, level: 0, expandable: false, expanded: false, name: 'B' },
]

function Harness({ onSelect = () => {} }: { onSelect?: (item: Item) => void }) {
  const [open, setOpen] = useState(false)
  const [selected, setSelected] = useState<string | null>(null)
  const items = ALL.filter((item) => item.key !== 'a1' || open).map((item) => (item.key === 'a' ? { ...item, expanded: open } : item))
  return (
    <Tree<Item> items={items} label="Demo" selectedKey={selected}
      onSelect={(item) => { setSelected(item.key); onSelect(item) }} onToggle={() => setOpen((value) => !value)}
      renderItem={(item) => <span>{item.name}</span>} />
  )
}

describe('Tree', () => {
  it('has tree roles, levels and expansion state', async () => {
    render(<Harness />)
    expect(screen.getByRole('tree', { name: 'Demo' })).toBeTruthy()
    const a = screen.getByRole('treeitem', { name: /^(Expand |Collapse )?A$/ })
    expect(a.getAttribute('aria-expanded')).toBe('false')
    expect(a.getAttribute('aria-level')).toBe('1')
    expect(screen.getByRole('treeitem', { name: 'B' }).getAttribute('aria-expanded')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Expand' }))
    expect(screen.getByRole('treeitem', { name: 'A1' }).getAttribute('aria-level')).toBe('2')
  })

  it('expands and collapses a node on a double click and leaves leaves alone', async () => {
    const onSelect = vi.fn()
    render(<Harness onSelect={onSelect} />)
    const a = screen.getByRole('treeitem', { name: /^(Expand |Collapse )?A$/ })
    await userEvent.dblClick(a)
    expect(screen.getByRole('treeitem', { name: 'A1' })).toBeTruthy()
    expect(a.getAttribute('aria-selected')).toBe('true')                   // the first click still selects
    await userEvent.dblClick(screen.getByRole('treeitem', { name: /^(Expand |Collapse )?A$/ }))
    expect(screen.queryByRole('treeitem', { name: 'A1' })).toBeNull()
    await userEvent.dblClick(screen.getByRole('treeitem', { name: 'B' }))  // a leaf: nothing to toggle
    expect(screen.queryByRole('treeitem', { name: 'A1' })).toBeNull()
    expect(screen.getByRole('treeitem', { name: 'B' }).getAttribute('aria-selected')).toBe('true')
  })

  it('selects on click and keeps one tab stop', async () => {
    const onSelect = vi.fn()
    render(<Harness onSelect={onSelect} />)
    await userEvent.click(screen.getByRole('treeitem', { name: 'B' }))
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ key: 'b' }))
    expect(screen.getByRole('treeitem', { name: 'B' }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getAllByRole('treeitem').filter((item) => item.tabIndex === 0)).toHaveLength(1)
  })

  it('navigates with the arrow keys', async () => {
    render(<Harness />)
    screen.getByRole('treeitem', { name: /^(Expand |Collapse )?A$/ }).focus()
    await userEvent.keyboard('{ArrowRight}')                       // expands
    expect(screen.getByRole('treeitem', { name: 'A1' })).toBeTruthy()
    await userEvent.keyboard('{ArrowRight}')                       // enters the first child
    expect(document.activeElement).toBe(screen.getByRole('treeitem', { name: 'A1' }))
    await userEvent.keyboard('{ArrowLeft}')                        // back to the parent
    expect(document.activeElement).toBe(screen.getByRole('treeitem', { name: /^(Expand |Collapse )?A$/ }))
    await userEvent.keyboard('{ArrowDown}{ArrowDown}')
    expect(document.activeElement).toBe(screen.getByRole('treeitem', { name: 'B' }))
    await userEvent.keyboard('{Home}')
    expect(document.activeElement).toBe(screen.getByRole('treeitem', { name: /^(Expand |Collapse )?A$/ }))
    await userEvent.keyboard('{ArrowLeft}')                        // collapses
    expect(screen.queryByRole('treeitem', { name: 'A1' })).toBeNull()
    await userEvent.keyboard('{End}{Enter}')
    expect(screen.getByRole('treeitem', { name: 'B' }).getAttribute('aria-selected')).toBe('true')
  })
})
