// Copyright 2026 Rimantas Zukaitis
import { useId, useState } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'

const WIDTH = 288
const MARGIN = 8

interface Placement { left: number; top: number; above: boolean }

/**
 * Hover/focus tooltip rendered in a portal with fixed positioning, so a scrolling table wrapper
 * cannot clip it (the native `title` attribute is not reliable in every shell the UI runs in).
 * `text` may contain newlines. The tooltip is right-aligned to the trigger and kept inside the viewport.
 */
export function HoverTip({ text, children, className = '' }: { text: string; children: ReactNode; className?: string }) {
  const id = useId()
  const [placement, setPlacement] = useState<Placement | null>(null)

  function show(element: HTMLElement) {
    const rect = element.getBoundingClientRect()
    const left = Math.min(Math.max(MARGIN, rect.right - WIDTH), window.innerWidth - WIDTH - MARGIN)
    const above = rect.bottom + 200 > window.innerHeight && rect.top > 200
    setPlacement({ left, top: above ? rect.top - 6 : rect.bottom + 6, above })
  }

  return (
    <span
      tabIndex={0}
      aria-describedby={placement ? id : undefined}
      className={`cursor-help ${className}`}
      onMouseEnter={(event) => show(event.currentTarget)}
      onMouseLeave={() => setPlacement(null)}
      onFocus={(event) => show(event.currentTarget)}
      onBlur={() => setPlacement(null)}
      onKeyDown={(event) => { if (event.key === 'Escape') setPlacement(null) }}
    >
      {children}
      {placement && createPortal(
        <span
          id={id}
          role="tooltip"
          style={{ position: 'fixed', left: placement.left, top: placement.top, width: WIDTH, transform: placement.above ? 'translateY(-100%)' : undefined }}
          className="pointer-events-none z-[100] whitespace-pre-line rounded-md border border-[var(--border)] bg-[var(--chart-tooltip)] p-2.5 text-left text-xs font-normal leading-relaxed text-[var(--chart-tooltip-text)] shadow-lg"
        >
          {text}
        </span>,
        document.body,
      )}
    </span>
  )
}
