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
import type { ToolTreePage, ToolTreeRow } from '../../api/client'
import type { TreeItem } from '../ui/Tree'
import { barPercent } from '../hotspots/labelFit'

export interface RowItem extends TreeItem { type: 'row'; row: ToolTreeRow; barPct: number }
export interface MoreItem extends TreeItem { type: 'more'; parent: string | null; remaining: ToolTreePage['remaining']; loading: boolean }
interface StatusItem extends TreeItem { type: 'status'; text: string; retryFor: string | null }
export type Item = RowItem | MoreItem | StatusItem

/** The first level: the page the tree query returns. */
export type RootPage = Pick<ToolTreePage, 'rows' | 'has_more' | 'remaining'>

/** What `flatten` needs to know about the lazily loaded levels below the first one. */
export interface LazyLevels {
  loaded: Readonly<Record<string, ToolTreePage>>
  expanded: ReadonlySet<string>
  loading: ReadonlySet<string>
  failed: ReadonlySet<string>
}

/** Visible rows in order: expanded nodes are followed by their loaded children, then a "show more" row. */
export function flatten(rootPage: RootPage, { loaded, expanded, loading, failed }: LazyLevels): Item[] {
  const out: Item[] = []
  const walk = (rows: ToolTreeRow[], parent: ToolTreeRow | null, level: number) => {
    const largest = Math.max(0, ...rows.map((row) => row.total_tokens))
    for (const row of rows) {
      const expandable = row.child_count > 0
      const isExpanded = expandable && expanded.has(row.key)
      const barPct = barPercent(row.total_tokens, parent ? parent.total_tokens : largest)
      out.push({ type: 'row', key: row.key, parentKey: parent?.key ?? null, level, expandable, expanded: isExpanded, row, barPct })
      if (!isExpanded) continue
      const page = loaded[row.key]
      if (failed.has(row.key)) {
        out.push({ type: 'status', key: `error:${row.key}`, parentKey: row.key, level: level + 1, expandable: false, expanded: false, text: 'Could not load. Select to retry.', retryFor: row.key })
      } else if (!page) {
        out.push({ type: 'status', key: `loading:${row.key}`, parentKey: row.key, level: level + 1, expandable: false, expanded: false, selectable: false, text: 'Loading…', retryFor: null })
      } else {
        walk(page.rows, row, level + 1)
        if (page.has_more) {
          out.push({ type: 'more', key: `more:${row.key}`, parentKey: row.key, level: level + 1, expandable: false, expanded: false, parent: row.key, remaining: page.remaining, loading: loading.has(row.key) })
        }
      }
    }
  }
  walk(rootPage.rows, null, 0)
  if (rootPage.has_more) {
    out.push({ type: 'more', key: 'more:', parentKey: null, level: 0, expandable: false, expanded: false, parent: null, remaining: rootPage.remaining, loading: false })
  }
  return out
}
