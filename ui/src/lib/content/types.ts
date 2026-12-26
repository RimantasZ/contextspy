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
interface DetectionResult {
  confidence: number
  reason: string
}

export type ContentLanguage = 'json' | 'xml' | 'toml' | 'yaml' | 'javascript' | 'python' | 'text'
type FormatStatus = 'formatted' | 'unchanged' | 'unsupported' | 'invalid'
export type SyntaxKind = 'plain' | 'key' | 'string' | 'number' | 'boolean' | 'keyword' | 'comment'

interface FormatResult {
  content: string
  status: FormatStatus
  preservesMeaning: boolean
}

export interface SyntaxSegment {
  start: number
  end: number
  kind: SyntaxKind
}

export interface StructuredNode {
  id: number
  text: string
  children: StructuredNode[]
}

export interface ContentLanguageAdapter {
  id: ContentLanguage
  label: string
  detect(content: string): DetectionResult
  format?(content: string): FormatResult
  highlight(line: string): SyntaxSegment[]
  structure?(content: string): StructuredNode[]
}

export interface AnalyzedContent {
  formatted: string
  canFormat: boolean
  formatStatus: FormatStatus
  language: ContentLanguage
  languageLabel: string
  adapter: ContentLanguageAdapter
}
