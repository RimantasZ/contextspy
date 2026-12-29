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
import { useCallback, useMemo, useState } from 'react'
import type { ToolTreePage } from '../../api/client'
import { flatten } from './toolTreeItems'
import type { Item, RootPage } from './toolTreeItems'

/**
 * The expansion and lazy loading of a tree whose first level comes from elsewhere (a query) and whose deeper levels are
 * fetched page by page when a node opens. Owns which nodes are open, the pages loaded so far, and which loads are
 * running or failed; `items` is the flattened, visible list for the `Tree` component.
 *
 * `fetchChildren(parent, offset)` must be stable for a given scope and sort: when the scope changes the caller remounts
 * the tree (it is keyed by them), so nothing here needs to reset.
 */
export function useLazyTree(
  root: RootPage | undefined,
  fetchChildren: (parent: string, offset: number) => Promise<ToolTreePage>,
) {
  const [loaded, setLoaded] = useState<Record<string, ToolTreePage>>({})
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set())
  const [loading, setLoading] = useState<ReadonlySet<string>>(new Set())
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set())

  /** Fetch a node's children; with an offset, append the page to the ones already loaded. */
  const load = useCallback(async (key: string, offset = 0) => {
    setLoading((current) => new Set(current).add(key))
    setFailed((current) => { const next = new Set(current); next.delete(key); return next })
    try {
      const page = await fetchChildren(key, offset)
      setLoaded((previous) => ({ ...previous, [key]: offset > 0 && previous[key] ? { ...page, rows: [...previous[key].rows, ...page.rows] } : page }))
    } catch {
      setFailed((current) => new Set(current).add(key))
    } finally {
      setLoading((current) => { const next = new Set(current); next.delete(key); return next })
    }
  }, [fetchChildren])

  const toggle = useCallback((key: string) => {
    const open = expanded.has(key)
    setExpanded((current) => { const next = new Set(current); if (open) next.delete(key); else next.add(key); return next })
    if (!open && !loaded[key]) void load(key)
  }, [expanded, loaded, load])

  /** The next page of a node's children. */
  const loadMore = useCallback((parent: string) => load(parent, loaded[parent]?.rows.length ?? 0), [load, loaded])

  /** Open the path to a node whose levels the server already sent (a deep link): no request needed. */
  const reveal = useCallback((chain: ToolTreePage[], path: string[]) => {
    setLoaded((previous) => ({ ...previous, ...Object.fromEntries(chain.map((page) => [page.parent as string, page])) }))
    setExpanded((previous) => new Set([...previous, ...path.slice(0, -1)]))
  }, [])

  const items = useMemo<Item[]>(
    () => (root ? flatten(root, { loaded, expanded, loading, failed }) : []),
    [root, loaded, expanded, loading, failed],
  )

  return { items, toggle, load, loadMore, reveal }
}
