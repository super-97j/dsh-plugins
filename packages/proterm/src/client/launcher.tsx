import { useEffect, useRef } from 'react'
import { Wand2 } from 'lucide-react'
import { panelStore, registerComposerDraft } from './store.js'

const MAX_TEXT = 2000

interface LauncherProps {
  sessionId: string
  useInput?: (selector: (state: { draft: string }) => string) => string
}

/** Read selected text inside the composer contenteditable, if any. */
function readComposerSelection(): string {
  const active = document.activeElement as HTMLElement | null
  const host = (active?.closest?.('[data-composer-input]') ?? document.querySelector('[data-composer-input]')) as HTMLElement | null
  if (!host) return ''
  if (host instanceof HTMLTextAreaElement || host instanceof HTMLInputElement) {
    const start = host.selectionStart ?? 0
    const end = host.selectionEnd ?? 0
    return end > start ? host.value.slice(start, end) : ''
  }
  const selection = window.getSelection()
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return ''
  const range = selection.getRangeAt(0)
  if (!host.contains(range.commonAncestorContainer)) return ''
  return selection.toString()
}

/** Compact control in the composer toolbar. Opens the panel prefilled with the composer draft. */
export function ProtermLauncher({ sessionId, useInput }: LauncherProps) {
  const draft = useInput ? useInput(state => state.draft) : ''
  const draftRef = useRef(draft)
  draftRef.current = draft

  useEffect(() => registerComposerDraft(sessionId, () => draftRef.current), [sessionId])

  return (
    <button
      type="button"
      className="proterm-launcher"
      aria-label="打开行话：自动填入输入框内容并翻成专业表达"
      aria-haspopup="dialog"
      title={draft.trim() ? '行话：填入输入框当前内容（或选中的文字）翻成专业表达' : '行话：把大白话翻成专业表达'}
      onClick={() => {
        const selected = readComposerSelection().trim()
        const value = (selected || draftRef.current || '').trim().slice(0, MAX_TEXT)
        panelStore.open({ sessionId, seedText: value || undefined })
      }}
    >
      <Wand2 size={14} aria-hidden />
      <span>行话</span>
    </button>
  )
}
