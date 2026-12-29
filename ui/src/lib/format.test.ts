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
import { describe, expect, it } from 'vitest'
import { formatBytes, formatElapsedDuration, formatPercent, formatRequestDuration, formatSpeedPair, formatTokensPerSecond, speedLabel } from './format'

describe('formatBytes', () => {
  it('uses binary units with one decimal', () => {
    expect(formatBytes(0)).toBe('0 bytes')
    expect(formatBytes(1023)).toBe('1,023 bytes')
    expect(formatBytes(1024)).toBe('1.0 KiB')
    expect(formatBytes(3 * 1024 * 1024)).toBe('3.0 MiB')
    expect(formatBytes(2.5 * 1024 ** 3)).toBe('2.5 GiB')
    expect(formatBytes(5 * 1024 ** 4)).toBe('5.0 TiB')
  })
})

describe('shared value formatting', () => {
  it('formats request and elapsed durations consistently', () => {
    expect(formatRequestDuration(250)).toBe('250ms')
    expect(formatRequestDuration(1_250)).toBe('1.3s')
    expect(formatElapsedDuration(65_000)).toBe('1m 5s')
    expect(formatElapsedDuration(null, 'active')).toBe('active')
  })

  it('formats percentages only with a usable denominator', () => {
    expect(formatPercent(25, 200)).toBe('12.5%')
    expect(formatPercent(25, 0)).toBeNull()
    expect(formatPercent(25)).toBeNull()
  })
})

describe('speed formatting', () => {
  it('formats token rates with a sensible precision', () => {
    expect(formatTokensPerSecond(7.46)).toBe('7.5 tok/s')
    expect(formatTokensPerSecond(134.4)).toBe('134 tok/s')
    expect(formatTokensPerSecond(12_345)).toBe('12k tok/s')
    expect(formatTokensPerSecond(1_250)).toBe('1.3k tok/s')
    expect(formatTokensPerSecond(null)).toBe('—')
  })

  it('labels a value with its source, or gives the reason there is none', () => {
    expect(speedLabel({ tps: 50, reason: null }, 'reported')).toBe('50 tok/s (reported by server)')
    expect(speedLabel({ tps: 50, reason: null }, 'inferred')).toBe('50 tok/s (estimated)')
    expect(speedLabel({ tps: null, reason: 'No timing data' }, 'unknown')).toBe('— (No timing data)')
    expect(speedLabel({ tps: null, reason: null }, 'unknown')).toBe('—')
  })

  it('formats the generation / prompt pair compactly', () => {
    const v = (tps: number | null) => ({ tps })
    expect(formatSpeedPair({ decode: v(7.46), prefill: v(999.6) })).toBe('7.5 / 1.0k')
    expect(formatSpeedPair({ decode: v(null), prefill: v(25_000) })).toBe('— / 25k')
    expect(formatSpeedPair({ decode: v(null), prefill: v(null) })).toBe('— / —')
  })
})
