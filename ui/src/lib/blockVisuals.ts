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
import { mediaSummary } from './media'

export type BlockVisual =
  | 'system'
  | 'tool_definition'
  | 'user'
  | 'assistant'
  | 'tool_call'
  | 'tool_result'
  | 'thinking'
  | 'prefill'
  | 'other'

export const BLOCK_VISUALS: Record<BlockVisual, { label: string; short: string; color: string; border: string }> = {
  system: { label: 'System', short: 'S', color: 'var(--block-system)', border: 'var(--block-system-border)' },
  tool_definition: { label: 'Tool definition', short: 'D', color: 'var(--block-tool-definition)', border: 'var(--block-tool-definition-border)' },
  user: { label: 'User', short: 'U', color: 'var(--block-user)', border: 'var(--block-user-border)' },
  assistant: { label: 'Assistant', short: 'A', color: 'var(--block-assistant)', border: 'var(--block-assistant-border)' },
  tool_call: { label: 'Tool call', short: 'C', color: 'var(--block-tool-call)', border: 'var(--block-tool-call-border)' },
  tool_result: { label: 'Tool result', short: 'R', color: 'var(--block-tool-result)', border: 'var(--block-tool-result-border)' },
  thinking: { label: 'Thinking', short: 'T', color: 'var(--block-thinking)', border: 'var(--block-thinking-border)' },
  prefill: { label: 'Assistant prefill', short: 'P', color: 'var(--block-prefill)', border: 'var(--block-prefill-border)' },
  other: { label: 'Other', short: 'O', color: 'var(--block-other)', border: 'var(--block-other-border)' },
}

const TYPE_TO_VISUAL: Record<string, BlockVisual> = {
  system_prompt: 'system',
  tool_definition: 'tool_definition',
  user_message: 'user',
  assistant_message: 'assistant',
  tool_call: 'tool_call',
  tool_result: 'tool_result',
  thinking: 'thinking',
  assistant_prefill: 'prefill',
}

export function visualForType(blockType: string | null | undefined): BlockVisual {
  return (blockType && TYPE_TO_VISUAL[blockType]) || 'other'
}

export function visualOf(block: RequestBlock): BlockVisual {
  return visualForType(block.block_type)
}

/** Block types a hot-spots filter can offer, in display order. */
export const FILTERABLE_BLOCK_TYPES = Object.keys(TYPE_TO_VISUAL)

/** Preserve a block's category hue while muting zero-token structural blocks. */
export function blockBackground(block: RequestBlock): string {
  const categoryColor = BLOCK_VISUALS[visualOf(block)].color
  return block.token_count <= 0
    ? `color-mix(in srgb, ${categoryColor} var(--zero-token-category-share), var(--zero-token-neutral))`
    : categoryColor
}

export function blockLabel(block: RequestBlock): string {
  const base = BLOCK_VISUALS[visualOf(block)].label
  if (block.tool_name && (block.block_type === 'tool_call' || block.block_type === 'tool_result' || block.block_type === 'tool_definition')) {
    return `${base}: ${block.tool_name}`
  }
  if (block.message_index != null && block.block_type !== 'system_prompt' && block.block_type !== 'tool_definition') {
    return `${base} · message ${block.message_index}`
  }
  return base
}

export function blockAccessibleName(block: RequestBlock): string {
  const media = mediaSummary(block)
  const states = [
    `${block.token_count.toLocaleString()} tokens`,
    media ? `contains ${media}` : '',
    block.position != null ? `position ${block.position + 1}` : '',
    block.content_purged ? 'content purged' : '',
  ].filter(Boolean)
  return `${blockLabel(block)}, ${states.join(', ')}`
}

export function sortedBlocks(blocks: RequestBlock[]): RequestBlock[] {
  return [...blocks].sort((a, b) => a.position - b.position || a.id - b.id)
}
