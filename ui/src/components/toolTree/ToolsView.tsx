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
import { useSearchParams } from 'react-router-dom'
import { SegmentedControl } from '../ui/SegmentedControl'
import { ToolBlockTable } from './ToolBlockTable'
import type { ToolBlockType } from './ToolBlockTable'
import { ToolTree } from './ToolTree'
import { readParam, useUrlUpdate } from './ToolsControls'

export { TOOL_TREE_URL_PARAMS } from './ToolsControls'

type Tab = 'definitions' | 'calls' | 'results' | 'tree'
const TABS: { value: Tab; label: string }[] = [
  { value: 'definitions', label: 'Tool definitions' },
  { value: 'calls', label: 'Tool calls' },
  { value: 'results', label: 'Tool results' },
  { value: 'tree', label: 'Call tree' },
]
const TABLE_TYPES: Record<Exclude<Tab, 'tree'>, ToolBlockType> = {
  definitions: 'tool_definition', calls: 'tool_call', results: 'tool_result',
}

/**
 * The Tools view of a session: three tables of the distinct tool definitions, calls and results (size, occurrences,
 * total) and the call tree (tool → source → invocation → result). Every tab has the same details and contents panels;
 * scope and sort are shared through the URL. Without `?tab=` the call tree opens, so older links keep working.
 */
export function ToolsView({ sessionId }: { sessionId: string }) {
  const [searchParams] = useSearchParams()
  const update = useUrlUpdate()
  const requested = readParam(searchParams, 'tab')
  const tab: Tab = TABS.some((entry) => entry.value === requested) ? (requested as Tab) : 'tree'

  return (
    <div className="min-w-0 space-y-4">
      <div className="flex justify-end">
        <SegmentedControl label="Tools view" value={tab} options={TABS}
          onChange={(next) => { if (next !== tab) update({ tab: next, node: null, block: null, request: null }) }} />
      </div>
      {tab === 'tree'
        ? <ToolTree sessionId={sessionId} />
        : <ToolBlockTable key={tab} sessionId={sessionId} blockType={TABLE_TYPES[tab]} />}
    </div>
  )
}
