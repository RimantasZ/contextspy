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

export const javascriptAdapter: ContentLanguageAdapter = {
  id: 'javascript',
  label: 'JavaScript',
  detect(content) {
    const strong = /\b(?:const|let|var|function|export|interface)\b/.test(content) || /=>/.test(content)
      || /(?:===|!==|\b(?:console|document|window)\.)/.test(content)
    const braces = /[{}]\s*;?\s*$/.test(content.trim())
    return strong || braces
      ? { confidence: strong ? 0.82 : 0.56, reason: strong ? 'JavaScript keyword or operator' : 'brace-delimited code' }
      : { confidence: 0, reason: 'no JavaScript syntax' }
  },
  format(content) {
    return { content, status: 'unsupported', preservesMeaning: true }
  },
  highlight(line) { return highlightLine(line, 'javascript') },
  structure(content) { return buildIndentationTree(content) },
}
