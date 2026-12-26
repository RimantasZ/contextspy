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
import type { CSSProperties, KeyboardEvent, ReactNode } from 'react'
import type { RequestBlock } from '../../api/client'
import { BLOCK_VISUALS, blockAccessibleName, blockBackground, visualOf } from '../../lib/blockVisuals'
import { mediaItems } from '../../lib/media'

export function BlockTile({ block, id, selected, dimmed = false, tabIndex, className = '', style, children, onSelect, onKeyDown }: {
  block: RequestBlock
  id: string
  selected: boolean
  /** Already present in the previous request (drawn at 50% opacity unless selected). */
  dimmed?: boolean
  tabIndex: number
  className?: string
  style?: CSSProperties
  children?: ReactNode
  onSelect: () => void
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void
}) {
  const visual = BLOCK_VISUALS[visualOf(block)]
  const label = dimmed ? `${blockAccessibleName(block)} (already in previous request)` : blockAccessibleName(block)
  return (
    <button
      id={id} data-block-map-item data-block-id={block.id} type="button"
      aria-label={label} aria-pressed={selected} tabIndex={tabIndex}
      title={label} onClick={onSelect} onKeyDown={onKeyDown}
      className={`composition-block border-[var(--graphical-border)] ${dimmed && !selected ? 'opacity-50' : ''} ${className}`}
      style={{ backgroundColor: blockBackground(block), borderColor: visual.border, ...style, boxShadow: selected ? '0 0 0 3px var(--focus)' : style?.boxShadow }}
    >
      {children ?? <span aria-hidden="true">{visual.short}</span>}
      {mediaItems(block).length > 0 && (
        <span data-media-badge aria-hidden="true" className="absolute -bottom-0.5 -left-0.5 h-2 w-2 rounded-[2px] border border-[var(--surface)] bg-[var(--text)]" />
      )}
      {block.content_purged && <span className="absolute -right-0.5 -top-0.5 h-1.5 w-1.5 rounded-full border border-[var(--surface)] bg-[var(--danger)]" />}
    </button>
  )
}
