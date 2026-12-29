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
import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'

/** One visible row of a tree, already flattened by the caller (the caller owns expansion and loading). */
export interface TreeItem {
  key: string
  parentKey: string | null
  /** Depth, starting at 0. */
  level: number
  expandable: boolean
  expanded: boolean
  /** Rows that are not nodes (a "show more" or "loading" row) are focusable but never selected or toggled. */
  selectable?: boolean
}

/**
 * A generic, accessible tree over a flat list of visible items (ARIA `tree`, roving tabindex).
 *
 * Keys: Up/Down move, Home/End jump, Right expands (or enters the first child), Left collapses (or goes to the
 * parent), Enter/Space select; a double click on a row expands or collapses it. Selection, expansion and loading are controlled by the caller, so the same
 * component serves lazily loaded trees.
 */
export function Tree<T extends TreeItem>({ items, label, selectedKey, revealKey, onSelect, onToggle, renderItem }: {
  items: T[]
  label: string
  selectedKey: string | null
  /** Scrolled into view when it appears among the items (a deep link). */
  revealKey?: string | null
  onSelect: (item: T) => void
  onToggle: (item: T) => void
  renderItem: (item: T, state: { selected: boolean }) => ReactNode
}) {
  const refs = useRef(new Map<string, HTMLDivElement>())
  const [focusKey, setFocusKey] = useState<string | null>(null)
  const tabKey = [focusKey, selectedKey].find((key) => key != null && items.some((item) => item.key === key)) ?? items[0]?.key

  const revealPresent = revealKey != null && items.some((item) => item.key === revealKey)
  useEffect(() => {
    if (revealKey && revealPresent) refs.current.get(revealKey)?.scrollIntoView({ block: 'center' })
  }, [revealKey, revealPresent])

  function moveTo(key: string | undefined) {
    if (!key) return
    setFocusKey(key)
    refs.current.get(key)?.focus()
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>, item: T, index: number) {
    if (event.target !== event.currentTarget) return  // keys inside a row's own button keep their meaning
    switch (event.key) {
      case 'ArrowDown': moveTo(items[index + 1]?.key); break
      case 'ArrowUp': moveTo(items[index - 1]?.key); break
      case 'Home': moveTo(items[0]?.key); break
      case 'End': moveTo(items[items.length - 1]?.key); break
      case 'ArrowRight':
        if (item.expandable && !item.expanded) onToggle(item)
        else if (item.expandable && items[index + 1]?.parentKey === item.key) moveTo(items[index + 1].key)
        break
      case 'ArrowLeft':
        if (item.expandable && item.expanded) onToggle(item)
        else moveTo(item.parentKey ?? undefined)
        break
      case 'Enter': case ' ':
        if (item.selectable !== false) onSelect(item)
        break
      default: return
    }
    event.preventDefault()
  }

  return (
    <div role="tree" aria-label={label}>
      {items.map((item, index) => {
        const selected = item.key === selectedKey
        return (
          <div
            key={item.key}
            ref={(element) => { if (element) refs.current.set(item.key, element); else refs.current.delete(item.key) }}
            role="treeitem"
            aria-level={item.level + 1}
            aria-expanded={item.expandable ? item.expanded : undefined}
            aria-selected={item.selectable === false ? undefined : selected}
            tabIndex={item.key === tabKey ? 0 : -1}
            data-tree-key={item.key}
            onFocus={(event) => { if (event.target === event.currentTarget) setFocusKey(item.key) }}
            onKeyDown={(event) => onKeyDown(event, item, index)}
            onClick={() => { if (item.selectable !== false) onSelect(item) }}
            onDoubleClick={() => { if (item.expandable) onToggle(item) }}
            onMouseDown={(event) => { if (event.detail > 1) event.preventDefault() }}  // no word selection on a double click
            className={`flex cursor-default items-center gap-1 border-b border-[var(--border)] py-0.5 pr-2 outline-none last:border-b-0 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent)] ${
              selected ? 'bg-[var(--surface-selected)]' : 'hover:bg-[var(--surface-hover)]'
            }`}
            style={{ paddingLeft: `${0.25 + item.level * 1.25}rem` }}
          >
            {item.expandable ? (
              <button type="button" tabIndex={-1} aria-label={item.expanded ? 'Collapse' : 'Expand'}
                onClick={(event) => { event.stopPropagation(); onToggle(item) }}
                onDoubleClick={(event) => event.stopPropagation()}
                className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-[10px] text-[var(--text-muted)] hover:bg-[var(--surface-muted)]">
                <span aria-hidden className="inline-block transition-transform duration-150" style={{ transform: item.expanded ? 'rotate(90deg)' : 'none' }}>▸</span>
              </button>
            ) : <span aria-hidden className="inline-block h-5 w-5 shrink-0" />}
            <div className="min-w-0 flex-1">{renderItem(item, { selected })}</div>
          </div>
        )
      })}
    </div>
  )
}
