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
import { toolsViewHref, toolsViewLinks } from './toolsViewLink'

function nodeOf(href: string): string | null {
  return new URL(href, 'http://x').searchParams.get('node')
}

describe('toolsViewHref', () => {
  it('opens the whole-session call tree', () => {
    const url = new URL(toolsViewHref('s1'), 'http://x')
    expect(url.pathname).toBe('/sessions/s1')
    expect(Object.fromEntries(url.searchParams)).toEqual({ view: 'tools', tab: 'tree', scope: 'session' })
  })

  it('selects a tool by its node key', () => {
    expect(nodeOf(toolsViewHref('s1', 'Bash'))).toBe('tool:Bash')
  })

  it.each(['mcp__server__tool', 'mcp:github/create issue', 'a&b=c#d', 'x y/z:é'])('round-trips %s', (name) => {
    expect(nodeOf(toolsViewHref('s1', name))).toBe(`tool:${name}`)
  })
})

describe('toolsViewLinks', () => {
  it('has no link for the unknown tool', () => {
    const links = toolsViewLinks('s1')
    expect(links.tool('unknown')).toBeNull()
    expect(links.tool('Bash')).toBe(toolsViewHref('s1', 'Bash'))
    expect(links.all).toBe(toolsViewHref('s1'))
  })
})
