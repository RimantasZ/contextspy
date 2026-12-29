import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { SpeedSummary } from './SpeedSummary'

const none = { qualified: 0, total: 4, weighted_tps: null, median_tps: null, reported: 0 }

describe('SpeedSummary', () => {
  it('shows the weighted average, median and how many requests qualified', () => {
    render(<SpeedSummary speed={{
      decode: { qualified: 3, total: 5, weighted_tps: 134.2, median_tps: 140, reported: 0 },
      prefill: { qualified: 2, total: 5, weighted_tps: 12_000, median_tps: 11_000, reported: 2 },
    }} />)
    const decode = screen.getByTestId('speed-Generation speed')
    expect(decode.textContent).toContain('134 tok/s')
    expect(decode.textContent).toContain('median 140 tok/s · 3 of 5 requests')
    expect(decode.textContent).not.toContain('reported by server')
    const prefill = screen.getByTestId('speed-Prompt processing speed')
    expect(prefill.textContent).toContain('2 of 5 requests (2 reported by server)')
  })

  it('shows the rule hint, not a number, when no request qualified', () => {
    render(<SpeedSummary speed={{ decode: none, prefill: none }} />)
    expect(screen.getByTestId('speed-Generation speed').textContent).toContain('—')
    expect(screen.getByTestId('speed-Generation speed').textContent).toContain('needs 50+ output tokens')
    expect(screen.getByTestId('speed-Prompt processing speed').textContent).toContain('needs 5k+ uncached tokens')
  })

  it('shows loading before the trend arrives', () => {
    render(<SpeedSummary speed={undefined} />)
    expect(screen.getAllByText('Loading…')).toHaveLength(2)
  })
})
