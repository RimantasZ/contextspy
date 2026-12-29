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
import { useEffect, useState } from 'react'

type DensityChoices = { sequenceCompact: boolean; conversations: Record<string, boolean> }

// In-memory only: choices follow this capture across SPA navigation, but a fresh
// page load starts Compact again. Never carry choices into another capture.
const densityBySession = new Map<string, DensityChoices>()
const MAX_DENSITY_SESSIONS = 32

function choicesFor(sessionId: string): DensityChoices {
  const saved = densityBySession.get(sessionId)
  if (!saved) return { sequenceCompact: true, conversations: {} }
  // A read counts as use, so the oldest inactive session is evicted first.
  densityBySession.delete(sessionId)
  densityBySession.set(sessionId, saved)
  return saved
}

function rememberChoices(sessionId: string, choices: DensityChoices) {
  densityBySession.delete(sessionId)
  densityBySession.set(sessionId, choices)
  if (densityBySession.size > MAX_DENSITY_SESSIONS) {
    densityBySession.delete(densityBySession.keys().next().value!)
  }
}

export function useCompactRequestCards(sessionId: string) {
  const [state, setState] = useState(() => ({ sessionId, compact: choicesFor(sessionId).sequenceCompact }))
  const compact = state.sessionId === sessionId ? state.compact : choicesFor(sessionId).sequenceCompact

  function setCompact(value: boolean) {
    rememberChoices(sessionId, { ...choicesFor(sessionId), sequenceCompact: value })
    setState({ sessionId, compact: value })
  }

  return [compact, setCompact] as const
}

export function useSelectedRequest(newestId: string | null) {
  const [selectedId, setSelectedId] = useState<string | null>(newestId)
  // Selection survives polling. A genuinely new head follows latest again.
  useEffect(() => { setSelectedId(newestId) }, [newestId])
  return [selectedId ?? newestId, setSelectedId] as const
}

export function useConversationCardDensity(sessionId: string) {
  const [state, setState] = useState(() => ({ sessionId, overrides: choicesFor(sessionId).conversations }))
  const overrides = state.sessionId === sessionId ? state.overrides : choicesFor(sessionId).conversations

  function setGroupCompact(groupKey: string, compact: boolean) {
    const next = { ...overrides, [groupKey]: compact }
    rememberChoices(sessionId, { ...choicesFor(sessionId), conversations: next })
    setState({ sessionId, overrides: next })
  }

  return [(groupKey: string) => overrides[groupKey] ?? true, setGroupCompact] as const
}
