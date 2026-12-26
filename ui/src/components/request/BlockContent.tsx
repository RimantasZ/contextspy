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
import type { RequestBlock } from '../../api/client'
import { BLOCK_VISUALS, visualOf } from '../../lib/blockVisuals'
import { mediaItems } from '../../lib/media'
import { SearchableContentViewer } from '../ui/SearchableContentViewer'

/**
 * The text of one block, as Request detail shows it below the block map (search, structured/plain/token views,
 * copy). Callers give it a `key` of the block id so the viewer state resets when the block changes.
 */
export function BlockContent({ block, maxHeight = 420 }: { block: RequestBlock; maxHeight?: number }) {
  return (
    <SearchableContentViewer
      title={`${BLOCK_VISUALS[visualOf(block)].label} content`}
      content={block.content_purged ? null : block.content}
      emptyMessage={block.content_purged
        ? 'Content was purged, but its structure and token count are retained.'
        : 'No content was captured for this structural block.'}
      maxHeight={maxHeight}
      tokenHighlight={block.attrs?.media_only !== true}
      note={mediaItems(block).length === 0 ? undefined
        : block.attrs?.media_only === true
          ? 'The line below stands in for the binary data, which is not stored as block content.'
          : 'Image tokens are estimated and not highlighted; bracketed lines stand in for binary data.'}
    />
  )
}
