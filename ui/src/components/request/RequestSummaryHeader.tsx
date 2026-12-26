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
import { Link } from 'react-router-dom'
import type { Request } from '../../api/client'
import { formatRequestDuration, formatDateTime } from '../../lib/format'
import { purposeLabel, purposeSummary } from '../../lib/purpose'

function statusTone(request: Request): string {
  if (request.invocation_outcome === 'completed' || (request.status_code != null && request.status_code >= 200 && request.status_code < 300)) return 'status-success'
  if (request.invocation_outcome === 'failed' || (request.status_code != null && request.status_code >= 500)) return 'status-danger'
  if (request.invocation_outcome === 'incomplete' || (request.status_code != null && request.status_code >= 400)) return 'status-warning'
  return ''
}

export function RequestSummaryHeader({ request, label, session, onBack, onDirection }: {
  request: Request
  /** The session the request belongs to (name once loaded); the tile links to its page. */
  session?: { id: string; name: string | null } | null
  /** Conversation request id such as #C1-33 (same format as the conversation view). */
  label?: string
  onBack: () => void
  onDirection: (direction: 'input' | 'output') => void
}) {
  const cachedSharePct = request.context_accounting.cached_share_pct
  const purpose = purposeLabel(request.purpose)
  const purposeText = purposeSummary(request)

  return (
    <header className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={onBack} className="app-button min-h-9" aria-label="Go back">← Back</button>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-bold tracking-tight">{label ? `Request ${label}` : 'Request detail'}</h1>
            <span className={`app-badge ${statusTone(request)}`}>{request.status_code ?? request.invocation_outcome}</span>
            {purpose && <span className="app-badge" title="Inferred main purpose of this request">{purpose}</span>}
          </div>
          <p className="mt-0.5 truncate text-xs text-[var(--text-muted)]">{request.provider} · {request.model ?? 'Unknown model'} · {formatDateTime(request.timestamp)}</p>
          {purposeText && <p className="mt-0.5 truncate text-xs text-[var(--text-muted)]">{purposeText}</p>}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-5">
        <button type="button" onClick={() => onDirection('input')} className="panel p-3 text-left hover:border-[var(--accent)]">
          <span className="eyebrow block">Context</span><strong className="text-lg tabular-nums">{request.tokens_total_input.toLocaleString()}</strong>
        </button>
        <button type="button" onClick={() => onDirection('output')} className="panel p-3 text-left hover:border-[var(--accent)]">
          <span className="eyebrow block">Generated</span><strong className="text-lg tabular-nums">{request.tokens_total_output.toLocaleString()}</strong>
        </button>
        <div className="panel p-3"><span className="eyebrow block">Duration</span><strong className="text-lg tabular-nums">{formatRequestDuration(request.duration_ms)}</strong></div>
        <div className="panel p-3 min-w-0">
          <span className="eyebrow block">Session</span>
          {session ? (
            <Link to={`/sessions/${session.id}`} className="block truncate text-sm font-semibold text-[var(--accent)] hover:underline" title={`Open session ${session.name ?? session.id}`}>
              {session.name ?? 'Open session'}
            </Link>
          ) : <strong className="block text-sm">—</strong>}
        </div>
        <div className="panel col-span-2 p-3 sm:col-span-4 lg:col-span-1"><span className="eyebrow block">Cache hit</span><strong className="text-sm tabular-nums" title="Share of provider-reported input tokens served from the prompt cache">{cachedSharePct != null ? `${cachedSharePct.toFixed(1)}%` : '—'}</strong></div>
      </div>
    </header>
  )
}
