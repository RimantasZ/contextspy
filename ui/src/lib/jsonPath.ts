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
const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/

/** Render a typed JSON path as readable text: ["messages", 3, "content"] -> messages[3].content */
export function formatJsonPath(path: readonly (string | number)[]): string {
  return path.reduce<string>((text, segment, index) => {
    if (typeof segment === 'number') return `${text}[${segment}]`
    if (IDENTIFIER.test(segment)) return index === 0 ? segment : `${text}.${segment}`
    return `${text}[${JSON.stringify(segment)}]`
  }, '')
}
