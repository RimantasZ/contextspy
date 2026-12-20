import { describe, expect, it } from 'vitest'
import { TOOL_TREE_SORTS } from '../../api/client'
import type { BlockHotspotRow } from '../../api/client'
import { HOTSPOT_SORT, blockRowToNode } from './hotspotsAdapter'

const row = {
  key: 'h1', label: 'Bash · c1', block_type: 'tool_call', tool_name: 'Bash', source_key: 'bash:git', tokens_per_occurrence: 12,
  occurrence_count: 3, request_count: 2, total_tokens: 36, share_pct: 1.5, first_seen_session_seq: 1, last_seen_session_seq: 4,
  latest: { request_id: 'r4', block_id: 9, session_seq: 4 }, preview: 'git diff', content_purged: false,
} as unknown as BlockHotspotRow

describe('hotspotsAdapter', () => {
  it('translates every Tools sort', () => {
    expect(Object.keys(HOTSPOT_SORT).sort()).toEqual([...TOOL_TREE_SORTS].sort())
    expect(HOTSPOT_SORT.total).toBe('total_tokens')
  })

  it('converts a block row to a node of the given kind', () => {
    expect(blockRowToNode(row, 'invocation')).toMatchObject({
      key: 'h1', kind: 'invocation', label: 'Bash · c1', tool_name: 'Bash', size_tokens: 12, occurrence_count: 3,
      request_count: 2, total_tokens: 36, child_count: 0, unused: false, preview: 'git diff',
    })
  })

  it('names what a row lacks', () => {
    const bare = { ...row, label: null, block_type: null, tool_name: null, tokens_per_occurrence: null } as unknown as BlockHotspotRow
    expect(blockRowToNode(bare, 'result')).toMatchObject({ label: 'Block', tool_name: 'unknown tool', size_tokens: null })
  })
})
