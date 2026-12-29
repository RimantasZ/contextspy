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
import type { BlockHotspotRow, HotspotSort, ToolTreeRow, ToolTreeSort } from '../../api/client'

/**
 * The only place where the Tools tables depend on the Hot spots API (`GET /sessions/:id/hotspots?group=block&block_type=…`).
 * A table row is a Hot spots block row; the details and contents panels speak `ToolTreeRow`, so rows are converted here,
 * and the table's sort names are translated to the ones Hot spots accepts.
 */

/** The Tools view's sort names (shared with the tree) as Hot spots calls them. */
export const HOTSPOT_SORT: Record<ToolTreeSort, HotspotSort> = { occurrences: 'occurrences', size: 'size', total: 'total_tokens' }

/** Hot spots only lists blocks that repeat when asked to: `min_occurrences` below 2 means every block. */
export const REPEATED_MIN_OCCURRENCES = 2

/** A block ranking row as the node the shared details and contents panels understand. */
export function blockRowToNode(row: BlockHotspotRow, kind: ToolTreeRow['kind']): ToolTreeRow {
  return {
    key: row.key, kind, label: row.label ?? row.block_type ?? 'Block', tool_name: row.tool_name ?? 'unknown tool', source_key: row.source_key,
    size_tokens: row.tokens_per_occurrence, occurrence_count: row.occurrence_count, request_count: row.request_count,
    total_tokens: row.total_tokens, share_pct: row.share_pct, child_count: 0, unused: false,
    first_seen_session_seq: row.first_seen_session_seq, last_seen_session_seq: row.last_seen_session_seq,
    latest: row.latest, preview: row.preview, content_purged: row.content_purged,
  }
}
