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
import type { StructuredNode } from './types'

function indentation(line: string): number {
  const leading = line.match(/^[ \t]*/)?.[0] ?? ''
  return [...leading].reduce((total, char) => total + (char === '\t' ? 4 : 1), 0)
}

export function buildIndentationTree(content: string): StructuredNode[] {
  const roots: StructuredNode[] = []
  const stack: Array<{ indent: number; node: StructuredNode }> = []
  let nextId = 0

  content.split('\n').forEach((text) => {
    const node: StructuredNode = { id: nextId++, text, children: [] }
    if (!text.trim()) {
      if (stack.length > 0) stack[stack.length - 1].node.children.push(node)
      else roots.push(node)
      return
    }
    const level = indentation(text)
    while (stack.length > 0 && level <= stack[stack.length - 1].indent) stack.pop()
    if (stack.length > 0) stack[stack.length - 1].node.children.push(node)
    else roots.push(node)
    stack.push({ indent: level, node })
  })
  return roots
}

export function buildTomlTree(content: string): StructuredNode[] {
  const roots: StructuredNode[] = []
  let section: StructuredNode | null = null
  let nextId = 0
  content.split('\n').forEach((text) => {
    const node: StructuredNode = { id: nextId++, text, children: [] }
    if (/^\s*\[\[?.+\]?\]\s*$/.test(text)) {
      roots.push(node)
      section = node
    } else if (section) section.children.push(node)
    else roots.push(node)
  })
  return roots
}
