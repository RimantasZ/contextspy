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
import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import type { Session } from '../api/client'
import { useSwitchSession } from '../api/hooks'
import { apiErrorDetail } from '../lib/format'

interface Props {
  from: Session
  to: Session
  onClose: () => void
}

/** Confirmation for ending the active session and continuing an ended one. */
export function SwitchSessionModal({ from, to, onClose }: Props) {
  const switchSession = useSwitchSession()
  const cancelRef = useRef<HTMLButtonElement>(null)

  useEffect(() => { cancelRef.current?.focus() }, [])
  useEffect(() => {
    function onKey(e: KeyboardEvent) { if (e.key === 'Escape' && !switchSession.isPending) onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, switchSession.isPending])

  // Portal: the button may sit in a table cell, whose alignment the dialog must not inherit.
  return createPortal(
    <div className="modal-backdrop" onClick={(e) => { if (e.target === e.currentTarget && !switchSession.isPending) onClose() }}>
      <div className="modal-dialog mx-4 w-full max-w-md space-y-4" role="dialog" aria-modal="true" aria-labelledby="switch-session-title">
        <h2 id="switch-session-title" className="text-base font-semibold">
          Switch to session &ldquo;{to.name}&rdquo;
        </h2>
        <div className="space-y-3 text-sm">
          <p className="text-[var(--text)]">
            This ends the active session &ldquo;{from.name}&rdquo; and continues &ldquo;{to.name}&rdquo;.
            New requests from every running agent are recorded there.
          </p>
          <p className="text-[var(--text-muted)]">
            A conversation that spans both sessions is analysed separately in each.
          </p>
          {switchSession.isError && <p role="alert" className="text-[var(--danger)]">{apiErrorDetail(switchSession.error)}</p>}
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <button ref={cancelRef} onClick={onClose} disabled={switchSession.isPending} className="app-button">Cancel</button>
          <button
            onClick={() => switchSession.mutate({ id: to.id, fromId: from.id }, { onSuccess: onClose })}
            disabled={switchSession.isPending}
            className="app-button-primary"
          >
            {switchSession.isPending ? 'Switching…' : 'Switch session'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
