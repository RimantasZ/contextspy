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
import { highlightLine } from './highlighter'
import { buildTomlTree } from './structure'
import type { ContentLanguageAdapter } from './types'

function formatToml(content: string): string {
  const lines = content.replace(/\r\n?/g, '\n').split('\n')
  const formatted: string[] = []
  lines.forEach((line) => {
    const section = /^\s*\[\[?.+\]?\]\s*$/.test(line)
    if (section && formatted.length > 0 && formatted[formatted.length - 1] !== '') formatted.push('')
    const assignment = line.match(/^(\s*[A-Za-z0-9_.-]+)\s*=\s*(.*)$/)
    formatted.push(assignment ? `${assignment[1]} = ${assignment[2]}` : line)
  })
  return formatted.join('\n')
}

export const tomlAdapter: ContentLanguageAdapter = {
  id: 'toml',
  label: 'TOML',
  detect(content) {
    const section = /^\s*\[\[?[A-Za-z0-9_.-]+\]?\]\s*$/m.test(content)
    const assignment = /^\s*[A-Za-z0-9_.-]+\s*=\s*.+$/m.test(content)
    return section || assignment
      ? { confidence: section ? 0.84 : 0.72, reason: section ? 'TOML section' : 'TOML assignment' }
      : { confidence: 0, reason: 'no TOML syntax' }
  },
  format(content) {
    if (/(?:'''|""")/.test(content)) return { content, status: 'unsupported', preservesMeaning: true }
    return { content: formatToml(content), status: 'formatted', preservesMeaning: true }
  },
  highlight(line) { return highlightLine(line, 'toml') },
  structure(content) { return buildTomlTree(content) },
}
