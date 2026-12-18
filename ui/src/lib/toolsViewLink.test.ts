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
