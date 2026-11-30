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
import { useState } from 'react'
import type { Session } from '../api/client'
import { useReopenSession, useSessions } from '../api/hooks'
import { apiErrorDetail } from '../lib/format'
import { SwitchSessionModal } from './SwitchSessionModal'

/** For an ended session: reopens it when no session is active, otherwise offers to switch to it. */
export function ResumeSessionButton({ sessionId, className, compact = false }: {
  sessionId: string
  className: string
  /** One-word label, for table rows. */
  compact?: boolean
}) {
  const { data } = useSessions()
  const reopen = useReopenSession()
  // The pair the dialog was opened for, so a refresh cannot change which session it ends.
  const [switching, setSwitching] = useState<{ from: Session; to: Session } | null>(null)
  const target = data?.sessions.find((s) => s.id === sessionId)
  if (!data || target?.status !== 'ended') return null
  const active = data.sessions.find((s) => s.is_active)

  return (
    <>
      <button
        onClick={() => (active ? setSwitching({ from: active, to: target }) : reopen.mutate(sessionId))}
        disabled={reopen.isPending}
        title={active ? `End '${active.name}' and continue this session` : 'Continue recording into this session'}
        className={className}
      >
        {active ? (compact ? 'Switch' : 'Switch to session') : (compact ? 'Reopen' : 'Reopen session')}
      </button>
      {reopen.isError && <span role="alert" className="text-xs text-[var(--danger)]">{apiErrorDetail(reopen.error)}</span>}
      {switching && <SwitchSessionModal from={switching.from} to={switching.to} onClose={() => setSwitching(null)} />}
    </>
  )
}
