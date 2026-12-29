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
import { formatJsonPath } from './jsonPath'

describe('formatJsonPath', () => {
  it('renders keys and indexes', () => {
    expect(formatJsonPath(['messages', 3, 'content', 1])).toBe('messages[3].content[1]')
    expect(formatJsonPath(['system'])).toBe('system')
    expect(formatJsonPath(['tools', 1, 'tools', 0])).toBe('tools[1].tools[0]')
  })

  it('quotes keys that are not identifiers', () => {
    expect(formatJsonPath(['input', 'a-b', 2])).toBe('input["a-b"][2]')
  })

  it('handles an empty path', () => {
    expect(formatJsonPath([])).toBe('')
  })
})
