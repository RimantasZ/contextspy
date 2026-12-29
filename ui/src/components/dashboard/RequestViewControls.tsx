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
import { SegmentedControl } from '../ui/SegmentedControl'

export function RequestDensityToggle({ compact, onChange, label = 'Request card detail' }: {
  compact: boolean; onChange: (value: boolean) => void; label?: string
}) {
  return <SegmentedControl
    label={label}
    value={compact ? 'compact' : 'detailed'}
    options={[{ value: 'compact', label: 'Compact' }, { value: 'detailed', label: 'Detailed' }]}
    onChange={(value) => onChange(value === 'compact')}
    size="short"
  />
}

export function RequestViewControls({ compact, onCompactChange, layout, onLayoutChange, groupCount }: {
  compact?: boolean
  onCompactChange?: (value: boolean) => void
  layout: 'sequence' | 'conversations'
  onLayoutChange: (value: 'sequence' | 'conversations') => void
  groupCount: number
}) {
  return <div className="flex flex-wrap items-center justify-end gap-2">
    {compact !== undefined && onCompactChange && <RequestDensityToggle compact={compact} onChange={onCompactChange} />}
    {(layout === 'conversations' || groupCount > 1) && <button type="button" className="app-button h-[34px] py-0" onClick={() => onLayoutChange(layout === 'sequence' ? 'conversations' : 'sequence')}>
      {layout === 'sequence' ? `${groupCount} conversations` : 'Show sequence'}
    </button>}
  </div>
}
