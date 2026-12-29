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
import { CONTENT_FIXTURES } from '../../test/contentFixtures'
import { analyzeContent, buildStructuredLines, syntaxSegments } from '.'

describe('content language registry', () => {
  it.each([
    ['json', CONTENT_FIXTURES.json, 'json'],
    ['xml', CONTENT_FIXTURES.xml, 'xml'],
    ['toml', CONTENT_FIXTURES.toml, 'toml'],
    ['javascript', CONTENT_FIXTURES.javascript, 'javascript'],
    ['python', CONTENT_FIXTURES.python, 'python'],
    ['yaml', CONTENT_FIXTURES.yaml, 'yaml'],
  ] as const)('detects %s content', (_name, content, language) => {
    expect(analyzeContent(content).language).toBe(language)
  })

  it('formats JSON and simple TOML deterministically', () => {
    for (const content of [CONTENT_FIXTURES.json, CONTENT_FIXTURES.toml]) {
      const once = analyzeContent(content)
      const twice = analyzeContent(once.formatted)
      expect(twice.formatted).toBe(once.formatted)
      expect(once.formatStatus).toBe('formatted')
    }
  })

  it('preserves mixed XML and code when safe formatting is unavailable', () => {
    for (const content of [CONTENT_FIXTURES.mixedXml, CONTENT_FIXTURES.javascript, CONTENT_FIXTURES.python]) {
      const analysis = analyzeContent(content)
      expect(analysis.formatted).toBe(content)
      expect(analysis.formatStatus).toBe('unsupported')
    }
  })

  it('provides safe plain-text fallback for empty and invalid content', () => {
    expect(analyzeContent(CONTENT_FIXTURES.empty)).toMatchObject({ language: 'text', formatted: '', formatStatus: 'unsupported' })
    expect(analyzeContent('{invalid')).toMatchObject({ formatted: '{invalid' })
  })

  it('builds structure and syntax through the selected adapter', () => {
    const tree = buildStructuredLines(CONTENT_FIXTURES.python, 'python')
    expect(tree[0].children.length).toBeGreaterThan(0)
    expect(syntaxSegments('const ready = true // state', 'javascript').map((segment) => segment.kind))
      .toEqual(expect.arrayContaining(['keyword', 'boolean', 'comment']))
  })
})
