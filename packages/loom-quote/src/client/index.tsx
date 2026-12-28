import { useSyncExternalStore } from 'react'
import { BookmarkPlus } from 'lucide-react'
import { QuoteFloat, type QuoteWorkspace } from './quotes.js'
import { ReflectionBubbles, type ReflectionRequest } from './reflections.js'
import { installQuoteHighlights, selectedOccurrence, type ReflectionMark } from './quote-highlights.js'
import { QuoteHubContext, type QuoteHub } from './api.js'
import { turnStartsFromSnapshot } from './turn-starts.js'
import './quote.css'

declare const LOOM_QUOTE_CSS: string

function store<T>(initial: T) {
  let value = initial
  const listeners = new Set<() => void>()
  const get = () => value
  const subscribe = (fn: () => void) => {
    listeners.add(fn)
    return () => { listeners.delete(fn) }
  }
  return {
    use: () => useSyncExternalStore(subscribe, get),
    get,
    set(next: T) {
      value = next
      listeners.forEach(fn => fn())
    },
  }
}

/** DSH's selection text trims the whole selection, removing the first line's
 *  indentation in code blocks. Read the raw range for a selection wholly inside one <pre>. */
function exactSelectedText(fallback: string): string {
  const normalized = fallback.trim()
  try {
    const selection = window.getSelection()
    if (!selection?.rangeCount) return normalized
    const range = selection.getRangeAt(0)
    const elementOf = (node: Node) => node.nodeType === Node.ELEMENT_NODE ? node as Element : node.parentElement
    const start = elementOf(range.startContainer)?.closest('pre')
    const end = elementOf(range.endContainer)?.closest('pre')
    if (!start || start !== end) return normalized
    const raw = range.toString().replace(/[\s\u00a0]+$/, '')
    return raw.trim() ? raw : normalized
  } catch {
    return normalized
  }
}

export const inject = ['slots', 'sessions', 'uiWorkspace', 'workspaces']

export function apply(ctx: any) {
  ctx.effect(() => {
    const style = document.createElement('style')
    style.setAttribute('data-loom-quote', 'style')
    style.textContent = LOOM_QUOTE_CSS
    document.head.appendChild(style)
    return () => style.remove()
  })

  const reflection = store<ReflectionRequest | undefined>(undefined)
  const marks = store<ReflectionMark[]>([])
  const workspace = store<QuoteWorkspace>({})
  const notice = store('')
  let alarm: number | undefined
  const notify = (text: string) => {
    notice.set(text)
    window.clearTimeout(alarm)
    alarm = window.setTimeout(() => notice.set(''), 2800)
  }
  const hub: QuoteHub = {
    notify,
    openSession(sessionId: string) {
      try {
        const sessions = ctx.sessions
        const known = sessions?.list?.getSnapshot?.().byId
        if (known && !known[sessionId]) {
          notify('当前账号没有这条对话')
          return false
        }
        ctx.uiWorkspace.openSession(sessionId)
        return true
      } catch {
        notify('打开原对话失败')
        return false
      }
    },
  }

  const workspaceFor = (sessionId: string | undefined) => {
    if (!sessionId) return undefined
    try {
      const sessions = ctx.sessions.list.getSnapshot()
      const items = ctx.workspaces.list.getSnapshot().items
      const seen = new Set<string>()
      let current: string | undefined = sessionId
      while (current && !seen.has(current)) {
        seen.add(current)
        const found = items.find((item: any) => item.sessionIds.includes(current))
        if (found) return found
        current = sessions.byId?.[current]?.parentId
      }
    } catch {
      // Workspace state is not ready yet; the subscription will update it.
    }
    return undefined
  }

  ctx.effect(() => {
    const update = () => {
      try {
        const snapshot = ctx.sessions.list.getSnapshot()
        const main = Object.values(snapshot.byId ?? {}).find((row: any) => (row.retainedBy?.mainView ?? 0) > 0) as any
        const previous = workspace.get()
        if (!main) {
          // No conversation is open (e.g. the plugins page): keep the last workspace context.
          if (previous.sessionId === undefined) return
          workspace.set(previous.workspaceId || previous.workspaceTitle ? { ...previous, sessionId: undefined } : {})
          return
        }
        const found = workspaceFor(main.id)
        const next: QuoteWorkspace = {
          sessionId: main.id,
          ...(found ? { workspaceId: found.workspaceId, workspaceTitle: found.title, workspacePath: found.path } : {}),
        }
        if (previous.sessionId === next.sessionId
          && previous.workspaceId === next.workspaceId
          && previous.workspaceTitle === next.workspaceTitle
          && previous.workspacePath === next.workspacePath) return
        workspace.set(next)
      } catch {
        workspace.set({})
      }
    }
    const stopSessions = ctx.sessions.list.subscribe(update)
    const stopWorkspaces = ctx.workspaces.list.subscribe(update)
    update()
    return () => {
      stopSessions()
      stopWorkspaces()
    }
  })

  ctx.effect(() => installQuoteHighlights({
    marks: marks.set,
    turnStarts: (sessionId: string) => {
      try {
        const snapshot = ctx.get('uiConversation')?.binding(sessionId)?.target('chat').getSnapshot()
        return turnStartsFromSnapshot(snapshot)
      } catch {
        return new Map()
      }
    },
  }))

  const add = (name: string, opts: object, view: any) =>
    ctx.slots.inject(name, () => ctx.slots.register({ name, ...opts }, view))

  add('shell.overlay', { id: 'loom-quote-float', order: -50 }, function QuotesFloat() {
    return <QuoteHubContext.Provider value={hub}><QuoteFloat reflection={reflection} workspace={workspace} /></QuoteHubContext.Provider>
  })
  add('shell.overlay', { id: 'loom-quote-toast', order: 100 }, function Toast() {
    const text = notice.use()
    return text ? <div className="loom-quote-notice" role="status">{text}</div> : null
  })
  add('conversation.chat.turnTail', { id: 'loom-quote-reflections', order: -50 },
    function Reflections({ sessionId, turn }: { sessionId: string; turn: { turn: number } }) {
      const current = marks.use().filter(mark => mark.item.sessionId === sessionId && mark.turn === turn.turn)
      return current.length ? <ReflectionBubbles marks={current} open={reflection.set} /> : null
    })
  add('conversation.chat.selection-actions', { id: 'loom-quote-selection', order: 10 },
    function QuoteSelection({ sessionId, readText, clearSelection, dismiss }: {
      sessionId: string
      readText: () => string | null
      clearSelection: () => void
      dismiss: () => void
    }) {
      const begin = () => {
        const read = readText()
        if (!read) return
        const text = exactSelectedText(read)
        if (!text) return
        if (text.length > 4000) {
          notify('单句摘录最多 4,000 字')
          return
        }
        let title: string | undefined
        try {
          title = ctx.sessions.list.getSnapshot().byId[sessionId]?.title
        } catch {
          title = undefined
        }
        let messageKey: string | undefined
        try {
          const node = window.getSelection()?.anchorNode
          const element = (node?.nodeType === Node.TEXT_NODE ? node.parentElement : node instanceof Element ? node : null) as Element | null
          messageKey = element?.closest('[data-text-interaction-source]')?.closest('[data-chat-node-key]')?.getAttribute('data-chat-node-key') ?? undefined
        } catch {
          messageKey = undefined
        }
        const selected = window.getSelection()
        if (!messageKey || !selected?.rangeCount) {
          notify('请重新选择原文')
          return
        }
        const range = selected.getRangeAt(0)
        const anchor = range.getBoundingClientRect()
        const occurrence = selectedOccurrence(range, text)
        const ws = workspaceFor(sessionId)
        clearSelection()
        dismiss()
        reflection.set({
          source: {
            text, sessionId, sessionTitle: title, messageKey, occurrence,
            ...(ws ? { workspaceId: ws.workspaceId, workspaceTitle: ws.title } : {}),
          },
          anchor,
        })
      }
      return <button type="button" className="loom-quote-selection-action" onMouseDown={event => event.preventDefault()} onClick={begin}>
        <BookmarkPlus size={14} aria-hidden />记下
      </button>
    })
}
