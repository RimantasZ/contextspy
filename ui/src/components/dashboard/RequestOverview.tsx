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
import type { ReactNode } from 'react'
import type { DashboardActivityPoint, DashboardContextChange } from '../../api/client'
import { ContextChangePanel } from './ContextChangePanel'
import { RequestActivityChart } from './RequestActivityChart'

/** Presentation-only overview; screens own selection, fetching, and request actions. */
export function RequestOverview({ activity, change, pending, failed, onOpenRequest, actions }: {
  activity: DashboardActivityPoint[]
  change: DashboardContextChange | null
  pending?: boolean
  failed?: boolean
  onOpenRequest?: (id: string) => void
  actions?: ReactNode
}) {
  return <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(320px,.6fr)]">
    <RequestActivityChart activity={activity} />
    <ContextChangePanel change={change} pending={pending} failed={failed}
      onOpenRequest={onOpenRequest} actions={actions} />
  </div>
}
