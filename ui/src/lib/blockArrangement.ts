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
import type { RequestBlock } from '../api/client'
import type { BlockVisual } from './blockVisuals'
import { sortedBlocks, visualOf } from './blockVisuals'

export type BlockGrouping = 'sequence' | 'turn' | 'toolPair'
type BlockSorting = 'requestOrder' | 'largestFirst'
export type ArrangementPreset = 'sequence' | 'turn' | 'toolPair' | 'largestFirst'

export interface BlockArrangement {
  grouping: BlockGrouping
  sorting: BlockSorting
}

export const ARRANGEMENT_PRESETS: Record<ArrangementPreset, BlockArrangement> = {
  sequence: { grouping: 'sequence', sorting: 'requestOrder' },
  turn: { grouping: 'turn', sorting: 'requestOrder' },
  toolPair: { grouping: 'toolPair', sorting: 'requestOrder' },
  largestFirst: { grouping: 'sequence', sorting: 'largestFirst' },
}

export function arrangeBlocks(blocks: RequestBlock[], arrangement: BlockArrangement): RequestBlock[] {
  const ordered = sortedBlocks(blocks)
  if (arrangement.sorting === 'requestOrder') return ordered
  return ordered.sort((left, right) => right.token_count - left.token_count || left.position - right.position || left.id - right.id)
}

export function blockGroupKey(block: RequestBlock, grouping: BlockGrouping): string {
  if (grouping === 'turn') return block.message_index == null ? 'structural' : `message-${block.message_index}`
  if (grouping === 'toolPair') return block.tool_call_id ?? block.tool_name ?? `block-${block.id}`
  return 'sequence'
}

export interface WorkbenchBlockModel {
  allBlocks: RequestBlock[]
  directionBlocks: RequestBlock[]
  visibleBlocks: RequestBlock[]
  available: Set<BlockVisual>
}

export function buildWorkbenchBlockModel(blocks: RequestBlock[], options: {
  direction: 'input' | 'output'
  activeTypes: ReadonlySet<BlockVisual>
  hideZero: boolean
  query: string
  arrangement: BlockArrangement
  /** When set, only blocks whose id is in this backend-provided set are kept. */
  onlyIds?: ReadonlySet<number> | null
}): WorkbenchBlockModel {
  const allBlocks = sortedBlocks(blocks)
  const directionBlocks = allBlocks.filter((block) => block.direction === options.direction)
  const available = new Set(directionBlocks.map(visualOf))
  const needle = options.query.trim().toLocaleLowerCase()
  const filtered = directionBlocks.filter((block) => {
    if (options.hideZero && block.token_count <= 0) return false
    if (options.onlyIds && !options.onlyIds.has(block.id)) return false
    if (!options.activeTypes.has(visualOf(block))) return false
    if (!needle) return true
    return [block.content, block.tool_name, block.block_type, block.category, block.tool_call_id]
      .some((value) => String(value ?? '').toLocaleLowerCase().includes(needle))
  })
  return { allBlocks, directionBlocks, visibleBlocks: arrangeBlocks(filtered, options.arrangement), available }
}
