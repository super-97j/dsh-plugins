import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Wand2 } from 'lucide-react'
import { panelStore } from './store.js'

const MAX_TEXT = 2000

interface BubbleState {
  text: string
  left: number
  top: number
  below: boolean
}

function readSelectedBubble(): BubbleState | null {
  // Never trigger from inside Proterm's own surfaces.
  const active = document.activeElement as HTMLElement | null
  if (active?.closest?.('.proterm-panel, [data-proterm-float]')) return null

  if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) {
    const start = active.selectionStart ?? 0
    const end = active.selectionEnd ?? 0
    if (end <= start) return null
    const text = active.value.slice(start, end).trim()
    if (!text) return null
    const rect = active.getBoundingClientRect()
    return positionBubble(text, { left: rect.left, width: rect.width, top: rect.top, bottom: rect.bottom })
  }

  const selection = window.getSelection()
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null
  const text = selection.toString().trim()
  if (!text) return null
  const range = selection.getRangeAt(0)
  const anchorEl = range.commonAncestorContainer instanceof Element
    ? range.commonAncestorContainer
    : range.commonAncestorContainer.parentElement
  if (!anchorEl) return null
  if (anchorEl.closest('.proterm-panel, [data-proterm-float]')) return null
  // Chat message selections already get DSH's selection pill with 「翻成行话」 inside.
  if (anchorEl.closest('[data-text-interaction-source]')) return null

  const rects = Array.from(range.getClientRects()).filter(item => item.width > 0 || item.height > 0)
  const rect = rects[0] ?? range.getBoundingClientRect()
  if (rect.width === 0 && rect.height === 0) return null
  const last = rects[rects.length - 1] ?? rect
  return positionBubble(text, { left: rect.left, width: rect.width, top: rect.top, bottom: last.bottom })
}

function positionBubble(
  text: string,
  rect: { left: number; width: number; top: number; bottom: number },
): BubbleState {
  const viewport = window.innerWidth || 1200
  const center = rect.left + rect.width / 2
  const left = Math.max(90, Math.min(viewport - 90, center))
  const below = rect.top < 64
  return { text, left, top: below ? rect.bottom + 10 : rect.top - 10, below }
}

/**
 * Floating 「翻成行话」 pill for text selected in the composer input box or other
 * non-chat areas. Clicking opens Proterm with the selected wording and starts translating.
 */
export function ProtermFloatingSelection() {
  const panel = panelStore.use()
  const [bubble, setBubble] = useState<BubbleState | null>(null)

  useEffect(() => {
    if (panel.open) setBubble(null)
  }, [panel.open])

  useEffect(() => {
    let pointerDown = false
    const update = () => {
      if (panelStore.get().open) { setBubble(null); return }
      setBubble(readSelectedBubble())
    }
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null
      if (target?.closest?.('[data-proterm-float]')) return
      pointerDown = true
      setBubble(null)
    }
    const onPointerUp = () => {
      pointerDown = false
      window.setTimeout(update, 10)
    }
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.shiftKey || event.key.startsWith('Arrow')) window.setTimeout(update, 10)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setBubble(null)
    }
    const onSelectionChange = () => {
      if (pointerDown) return
      setBubble(current => {
        if (!current) return null
        const active = document.activeElement
        if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) {
          if ((active.selectionEnd ?? 0) > (active.selectionStart ?? 0)) return current
        } else {
          const sel = window.getSelection()
          if (sel && !sel.isCollapsed && sel.toString().trim() === current.text) return current
        }
        return null
      })
    }
    const onDismiss = () => setBubble(null)

    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('pointerup', onPointerUp)
    document.addEventListener('keyup', onKeyUp)
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('selectionchange', onSelectionChange)
    document.addEventListener('scroll', onDismiss, true)
    window.addEventListener('resize', onDismiss)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('pointerup', onPointerUp)
      document.removeEventListener('keyup', onKeyUp)
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('selectionchange', onSelectionChange)
      document.removeEventListener('scroll', onDismiss, true)
      window.removeEventListener('resize', onDismiss)
    }
  }, [])

  if (!bubble || panel.open) return null
  const value = bubble.text.slice(0, MAX_TEXT)
  return createPortal(
    <div
      className="proterm-float-bar"
      data-proterm-float="selection"
      style={{ left: bubble.left, top: bubble.top, transform: bubble.below ? 'translate(-50%, 0)' : 'translate(-50%, -100%)' }}
    >
      <button
        type="button"
        className="proterm-float-btn"
        title="把选中文字填进行话并立即翻译"
        onMouseDown={event => { event.preventDefault() }}
        onPointerDown={event => { event.preventDefault(); event.stopPropagation() }}
        onClick={() => {
          setBubble(null)
          panelStore.open({ sessionId: panelStore.getSessionId(), seedText: value, autoStart: value.length >= 2 })
        }}
      >
        <Wand2 size={13} aria-hidden />
        <span>翻成行话</span>
      </button>
    </div>,
    document.body,
  )
}
