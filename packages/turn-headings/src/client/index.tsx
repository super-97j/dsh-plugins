import { useEffect, useRef, useState } from 'react'
import './outline.css'

declare const TURN_HEADINGS_CSS: string

type OutlineItem = { el: HTMLElement; title: string; level: number }
type OutlineData = {
  scroll: HTMLElement
  turn: number
  items: OutlineItem[]
  active: number
  right: number
  top: number
  height: number
  width: number
  narrow: boolean
  signature: string
}

const isZh = () => /^zh\b/i.test(navigator.language || '')

/** Ported from loom-next-2's client/loom-next-2-outline.tsx. */
export function measureOutline(scroll: HTMLElement, session: string, turn: number, view: DOMRect, col: DOMRect, line: number): OutlineData | null {
  const items: OutlineItem[] = []
  let active = -1
  for (const row of scroll.querySelectorAll<HTMLElement>(`[data-chat-node-key][data-chat-turn="${turn}"]:not([data-chat-flow-kind="user"])`)) {
    for (const el of row.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6')) {
      if (el.closest('pre,blockquote') || !el.getClientRects().length) continue
      const title = el.innerText.trim()
      if (!title) continue
      if (el.getBoundingClientRect().top <= line + 2) active = items.length
      items.push({ el, title, level: Number(el.tagName[1]) })
    }
  }
  if (!items.length || view.height < 120) return null
  const right = innerWidth - view.right + 16
  const top = view.top + 16
  const height = view.height - 32
  const space = view.right - col.right - 32
  const narrow = space < 160
  const width = Math.min(narrow ? 244 : space, 252, view.width - 32)
  const signature = JSON.stringify([session, turn, right, top, height, width, narrow, active, items.map(item => [item.level, item.title])])
  return { scroll, turn, items, active, right, top, height, width, narrow, signature }
}

function ListTreeIcon() {
  return <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" aria-hidden><path d="M4 6h3M4 12h3M4 18h3M10 6h10M10 12h10M10 18h10" /></svg>
}

function ChevronRightIcon() {
  return <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m9 6 6 6-6 6" /></svg>
}

function Outline({ data }: { data: OutlineData }) {
  const [fold, setFold] = useState(false)
  const [popup, setPopup] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  const zh = isZh()
  useEffect(() => setPopup(false), [data.scroll, data.turn, data.narrow])
  useEffect(() => {
    const box = list.current
    const button = box?.querySelector<HTMLElement>('[aria-current]')
    if (!box || !button) return
    const b = button.getBoundingClientRect()
    const v = box.getBoundingClientRect()
    if (b.top < v.top || b.bottom > v.bottom) box.scrollTop += b.top - v.top - v.height / 3
  }, [data.active, data.turn, fold, popup])
  const open = data.narrow ? popup : !fold
  const min = Math.min(...data.items.map(item => item.level))
  return <nav className="dsh-turn-headings" aria-label={zh ? '本轮目录' : 'Turn outline'}
    style={{ right: data.right, top: data.top, width: open ? data.width : 32, maxHeight: data.height }}
    onKeyDown={event => { if (event.key === 'Escape') data.narrow ? setPopup(false) : setFold(true) }}>
    <button type="button" aria-expanded={open}
      title={open ? (zh ? '收起目录' : 'Collapse outline') : (zh ? '展开目录' : 'Expand outline')}
      onClick={() => data.narrow ? setPopup(!popup) : setFold(!fold)}>
      <ListTreeIcon />
      {open && <>{zh ? `第 ${data.turn} 轮 · 目录` : `Turn ${data.turn} · outline`}<ChevronRightIcon /></>}
    </button>
    {open && <div ref={list} key={data.turn}>
      {data.items.map(({ title, el, level }, index) => <button key={index} title={title}
        aria-current={index === data.active ? 'location' : undefined}
        style={{ paddingLeft: 10 + 10 * (level - min) }}
        onClick={() => {
          if (!data.scroll.contains(el)) return
          const offset = Math.min(180, data.scroll.getBoundingClientRect().height * .3)
          data.scroll.scrollBy({ top: el.getBoundingClientRect().top - data.scroll.getBoundingClientRect().top - offset, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
          setPopup(false)
        }}>{title}</button>)}
    </div>}
  </nav>
}

function TurnHeadings() {
  const [data, setData] = useState<OutlineData | null>(null)
  const frame = useRef(0)

  useEffect(() => {
    let resize: ResizeObserver | undefined
    let observedScroller: HTMLElement | undefined
    let observedColumn: HTMLElement | undefined

    const update = () => {
      frame.current = 0
      let root: HTMLElement | undefined
      for (const candidate of document.querySelectorAll<HTMLElement>('[data-conversation-session]')) {
        if (candidate.getClientRects().length > 0 && candidate.querySelector('[data-conversation-scroll]')) { root = candidate; break }
      }
      const scroller = root?.querySelector<HTMLElement>('[data-conversation-scroll]')
      const column = scroller?.querySelector<HTMLElement>('[data-chat-flow]')
      if (!root || !scroller || !column || column.getClientRects().length === 0) { setData(null); return }
      if (observedScroller !== scroller || observedColumn !== column) {
        resize?.disconnect()
        resize = new ResizeObserver(schedule)
        resize.observe(scroller)
        resize.observe(column)
        observedScroller = scroller
        observedColumn = column
      }
      const view = scroller.getBoundingClientRect()
      const col = column.getBoundingClientRect()
      if (view.height < 40 || col.width < 120) { setData(null); return }
      const session = root.getAttribute('data-conversation-session') ?? ''
      const visible: { turn: number; row: HTMLElement }[] = []
      for (const row of scroller.querySelectorAll<HTMLElement>('[data-chat-node-key][data-chat-turn]')) {
        const turn = Number(row.getAttribute('data-chat-turn'))
        if (!Number.isFinite(turn)) continue
        const rect = row.getBoundingClientRect()
        if (rect.width > 0 && rect.height > 0 && rect.bottom > view.top + 1 && rect.top < view.bottom - 1) visible.push({ turn, row })
      }
      const line = view.top + Math.min(180, view.height * .3)
      const current = visible.find(v => v.row.getBoundingClientRect().bottom > line) ?? visible.at(-1)
      const next = current ? measureOutline(scroller, session, current.turn, view, col, line) : null
      setData(old => old && next && old.signature === next.signature && old.items.every((item, i) => item.el === next.items[i]?.el) ? old : next)
    }

    const schedule = () => { if (!frame.current) frame.current = requestAnimationFrame(update) }
    schedule()
    const observer = new MutationObserver(schedule)
    observer.observe(document.body, { childList: true, subtree: true, characterData: true })
    window.addEventListener('scroll', schedule, true)
    window.addEventListener('resize', schedule)
    return () => {
      if (frame.current) cancelAnimationFrame(frame.current)
      observer.disconnect()
      resize?.disconnect()
      window.removeEventListener('scroll', schedule, true)
      window.removeEventListener('resize', schedule)
    }
  }, [])

  return data ? <Outline data={data} /> : null
}

export const inject = ['slots']

export function apply(ctx: any) {
  ctx.effect(() => {
    const style = document.createElement('style')
    style.setAttribute('data-dsh-turn-headings', 'style')
    style.textContent = TURN_HEADINGS_CSS
    document.head.appendChild(style)
    return () => style.remove()
  })
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay', id: 'dsh-turn-headings', order: -40,
  }, TurnHeadings))
}
