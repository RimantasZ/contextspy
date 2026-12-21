// Copyright 2026 Rimantas Zukaitis
import type { SpeedSummary as Summary } from '../api/client'
import { formatTokensPerSecond } from '../lib/format'

function SpeedCard({ label, summary, hint }: { label: string; summary: Summary | undefined; hint: string }) {
  const has = summary != null && summary.qualified > 0
  return (
    <div className="panel" data-testid={`speed-${label}`}>
      <p className="eyebrow mb-1">{label}</p>
      <p className="text-2xl font-semibold text-[var(--text)]">
        {has ? formatTokensPerSecond(summary.weighted_tps) : '—'}
      </p>
      <p className="mt-0.5 text-xs text-[var(--text-muted)]">
        {has
          ? `median ${formatTokensPerSecond(summary.median_tps)} · ${summary.qualified} of ${summary.total} requests${summary.reported > 0 ? ` (${summary.reported} reported by server)` : ''}`
          : summary == null ? 'Loading…' : hint}
      </p>
    </div>
  )
}

/** Session-level generation and prompt-processing speed (token-weighted average over qualifying requests). */
export function SpeedSummary({ speed }: { speed: { prefill: Summary; decode: Summary } | undefined }) {
  return (
    <div className="grid grid-cols-2 gap-4">
      <SpeedCard label="Generation speed" summary={speed?.decode}
        hint="No request qualified (needs 50+ output tokens and a 200 ms+ generation window)" />
      <SpeedCard label="Prompt processing speed" summary={speed?.prefill}
        hint="No request qualified (needs 5k+ uncached tokens over HTTP, or server-reported timings)" />
    </div>
  )
}
