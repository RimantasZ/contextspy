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
