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
import { purposeLabel, purposeSummary } from './purpose'

describe('purposeLabel', () => {
  it('labels known purposes, passes unknown ones through and hides unclassified requests', () => {
    expect(purposeLabel('user_turn')).toBe('User turn')
    expect(purposeLabel('tool_continuation')).toBe('Tool continuation')
    expect(purposeLabel('compaction')).toBe('Compaction')
    expect(purposeLabel('some_future_purpose')).toBe('some_future_purpose')
    expect(purposeLabel(null)).toBeNull()
  })
})

describe('purposeSummary', () => {
  it('describes trailing results and the response', () => {
    expect(purposeSummary({ purpose_detail: { trailing_tool_results: ['Read', 'Grep'], response: { kind: 'tool_calls', tool_calls: ['Edit'] } } }))
      .toBe('results from Read, Grep → calls Edit')
  })

  it('covers every response kind', () => {
    expect(purposeSummary({ purpose_detail: { response: { kind: 'final_text' } } })).toBe('final answer')
    expect(purposeSummary({ purpose_detail: { response: { kind: 'empty' } } })).toBe('no visible output')
    expect(purposeSummary({ purpose_detail: { response: { kind: 'mixed', tool_calls: ['Bash'] } } })).toBe('text and calls Bash')
    expect(purposeSummary({ purpose_detail: { response: { kind: 'tool_calls' } } })).toBe('calls tools')
  })

  it('returns null without detail', () => {
    expect(purposeSummary({ purpose_detail: null })).toBeNull()
    expect(purposeSummary({ purpose_detail: { has_user_text: true } })).toBeNull()
  })
})
