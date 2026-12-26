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
import { barPercent, labelPlacement, sharePct } from './labelFit'

describe('labelFit', () => {
  it('puts the label inside a bar that holds it and outside one that does not', () => {
    expect(labelPlacement(100, 300, 400)).toBe('inside')
    expect(labelPlacement(100, 60, 400)).toBe('outside')
  })
  it('keeps a long label inside when the bar leaves more room than the rest of the track', () => {
    expect(labelPlacement(500, 300, 400)).toBe('inside')
    expect(labelPlacement(500, 150, 400)).toBe('outside')
  })
  it('scales to the largest value and handles empty input', () => {
    expect(barPercent(25, 100)).toBe(25)
    expect(barPercent(0, 100)).toBe(0)
    expect(barPercent(5, 0)).toBe(0)
    expect(sharePct(8, 1000)).toBe(0.8)
    expect(sharePct(1, 0)).toBe(0)
  })
})
