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
import { buildIndentationTree } from './structure'
import type { ContentLanguageAdapter } from './types'

export const textAdapter: ContentLanguageAdapter = {
  id: 'text',
  label: 'Text',
  detect() { return { confidence: 0.01, reason: 'plain-text fallback' } },
  format(content) { return { content, status: 'unsupported', preservesMeaning: true } },
  highlight(line) { return highlightLine(line, 'text') },
  structure(content) { return buildIndentationTree(content) },
}
