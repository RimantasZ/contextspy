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
/** Where a row's label goes in the "on the bar" layout: inside the bar when it fits, else just after the bar. */
export type LabelPlacement = 'inside' | 'outside'

const INSIDE_PADDING = 12
/** Rough width of one character at the label's font size; only used where nothing can be measured (tests). */
export const ESTIMATED_CHAR_WIDTH = 6.5
export const ESTIMATED_TRACK_WIDTH = 600

/**
 * Pure decision so it can be tested without layout. All widths are in pixels; `barWidth` is the filled part
 * of the track. A label that does not fit goes outside, unless the bar is so long that more room is left inside.
 */
export function labelPlacement(textWidth: number, barWidth: number, trackWidth: number): LabelPlacement {
  if (textWidth + INSIDE_PADDING <= barWidth) return 'inside'
  return barWidth > trackWidth - barWidth ? 'inside' : 'outside'
}

/** Fraction (0-100) of the largest row's metric, never invisible for a non-zero value. */
export function barPercent(value: number, largest: number): number {
  if (largest <= 0 || value <= 0) return 0
  return Math.min(100, (value / largest) * 100)
}

/** Share of a whole, one decimal. */
export function sharePct(part: number, whole: number): number {
  return whole > 0 ? Math.round((1000 * part) / whole) / 10 : 0
}
