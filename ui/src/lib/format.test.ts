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
import { formatBytes, formatElapsedDuration, formatPercent, formatRequestDuration } from './format'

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
