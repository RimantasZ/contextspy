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
import { act, renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { ToolTreePage, ToolTreeRow } from '../../api/client'
import { flatten } from './toolTreeItems'
import { useLazyTree } from './useLazyTree'

function row(key: string, childCount = 0, total = 10): ToolTreeRow {
  return {
    key, kind: childCount ? 'tool' : 'invocation', label: key, tool_name: 'Bash', source_key: null, size_tokens: null, occurrence_count: 1,
    request_count: 1, total_tokens: total, share_pct: 1, child_count: childCount, unused: false,
    first_seen_session_seq: 1, last_seen_session_seq: 1, latest: null, preview: null, content_purged: false,
  }
}

function page(parent: string | null, rows: ToolTreeRow[], hasMore = false): ToolTreePage {
  return { parent, rows, total_rows: rows.length, has_more: hasMore, remaining: { count: hasMore ? 1 : 0, total_tokens: 0, occurrences: 0 } }
}

const root = page(null, [row('tool:Bash', 2, 100), row('tool:Read', 1, 40)])
const keys = (items: { key: string }[]) => items.map((item) => item.key)

describe('flatten', () => {
  const none = { loaded: {}, expanded: new Set<string>(), loading: new Set<string>(), failed: new Set<string>() }

  it('lists the first level, then a show-more row when the page is not the last', () => {
    expect(keys(flatten(root, none))).toEqual(['tool:Bash', 'tool:Read'])
    expect(keys(flatten({ ...root, has_more: true }, none))).toEqual(['tool:Bash', 'tool:Read', 'more:'])
  })

  it('puts loaded children under their open parent, with the bar relative to the parent', () => {
    const items = flatten(root, { ...none, expanded: new Set(['tool:Bash']), loaded: { 'tool:Bash': page('tool:Bash', [row('inv:a', 0, 50), row('inv:b', 0, 25)], true) } })
    expect(keys(items)).toEqual(['tool:Bash', 'inv:a', 'inv:b', 'more:tool:Bash', 'tool:Read'])
    expect(items.map((item) => item.level)).toEqual([0, 1, 1, 1, 0])
    expect(items[1]).toMatchObject({ barPct: 50 })
  })

  it('shows loading and failed children as status rows, and ignores a node that cannot expand', () => {
    const open = { ...none, expanded: new Set(['tool:Bash', 'inv:x']) }
    expect(flatten(root, open)[1]).toMatchObject({ type: 'status', key: 'loading:tool:Bash', selectable: false })
    expect(flatten(root, { ...open, failed: new Set(['tool:Bash']) })[1]).toMatchObject({ type: 'status', retryFor: 'tool:Bash' })
    expect(keys(flatten(page(null, [row('leaf')]), { ...none, expanded: new Set(['leaf']) }))).toEqual(['leaf'])
  })
})

describe('useLazyTree', () => {
  it('loads a node the first time it opens and not again when it reopens', async () => {
    const fetchChildren = vi.fn(async (parent: string) => page(parent, [row('inv:a')]))
    const { result } = renderHook(() => useLazyTree(root, fetchChildren))
    act(() => result.current.toggle('tool:Bash'))
    await waitFor(() => expect(keys(result.current.items)).toContain('inv:a'))
    act(() => result.current.toggle('tool:Bash'))
    expect(keys(result.current.items)).toEqual(['tool:Bash', 'tool:Read'])
    act(() => result.current.toggle('tool:Bash'))
    expect(keys(result.current.items)).toContain('inv:a')
    expect(fetchChildren).toHaveBeenCalledTimes(1)
  })

  it('appends the next page after the rows already loaded', async () => {
    const fetchChildren = vi.fn(async (parent: string, offset: number) =>
      (offset === 0 ? page(parent, [row('inv:a')], true) : page(parent, [row('inv:b')])))
    const { result } = renderHook(() => useLazyTree(root, fetchChildren))
    act(() => result.current.toggle('tool:Bash'))
    await waitFor(() => expect(keys(result.current.items)).toContain('more:tool:Bash'))
    await act(() => result.current.loadMore('tool:Bash'))
    expect(fetchChildren).toHaveBeenLastCalledWith('tool:Bash', 1)
    expect(keys(result.current.items)).toEqual(['tool:Bash', 'inv:a', 'inv:b', 'tool:Read'])
  })

  it('reports a failed load as a retryable row and recovers on retry', async () => {
    const fetchChildren = vi.fn()
      .mockRejectedValueOnce(new Error('down'))
      .mockResolvedValueOnce(page('tool:Bash', [row('inv:a')]))
    const { result } = renderHook(() => useLazyTree(root, fetchChildren))
    act(() => result.current.toggle('tool:Bash'))
    await waitFor(() => expect(keys(result.current.items)).toContain('error:tool:Bash'))
    await act(() => result.current.load('tool:Bash'))
    expect(keys(result.current.items)).toEqual(['tool:Bash', 'inv:a', 'tool:Read'])
  })

  it('opens a deep-link path from the levels the server sent, without fetching', () => {
    const fetchChildren = vi.fn()
    const { result } = renderHook(() => useLazyTree(root, fetchChildren))
    act(() => result.current.reveal([page('tool:Bash', [row('inv:a')])], ['tool:Bash', 'inv:a']))
    expect(keys(result.current.items)).toEqual(['tool:Bash', 'inv:a', 'tool:Read'])
    expect(fetchChildren).not.toHaveBeenCalled()
  })

  it('has no items before the first level arrives', () => {
    expect(renderHook(() => useLazyTree(undefined, vi.fn())).result.current.items).toEqual([])
  })
})
