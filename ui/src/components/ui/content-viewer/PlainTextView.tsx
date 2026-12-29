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
import type { BaseTextRange, TextMatch } from '../../../lib/textRanges'
import { DecoratedText } from './DecoratedText'
import type { SearchMarkRefs } from './types'

export function PlainTextView({ text, matches, activeIndex, markRefs, baseRanges = [] }: {
  text: string
  matches: TextMatch[]
  activeIndex: number
  markRefs: SearchMarkRefs
  baseRanges?: BaseTextRange[]
}) {
  return <pre className="min-w-0 [overflow-wrap:anywhere] [white-space:pre-wrap]"><DecoratedText text={text} baseRanges={baseRanges} matches={matches} activeIndex={activeIndex} markRefs={markRefs} /></pre>
}
