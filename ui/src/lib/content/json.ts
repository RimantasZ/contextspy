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
import type { ContentLanguageAdapter } from './types'

export const jsonAdapter: ContentLanguageAdapter = {
  id: 'json',
  label: 'JSON',
  detect(content) {
    const trimmed = content.trim()
    if (!trimmed) return { confidence: 0, reason: 'empty' }
    try {
      JSON.parse(trimmed)
      return { confidence: 1, reason: 'valid JSON' }
    } catch {
      return { confidence: 0, reason: 'invalid JSON' }
    }
  },
  format(content) {
    try {
      return { content: JSON.stringify(JSON.parse(content), null, 2), status: 'formatted', preservesMeaning: true }
    } catch {
      return { content, status: 'invalid', preservesMeaning: true }
    }
  },
  highlight(line) { return highlightLine(line, 'json') },
}
