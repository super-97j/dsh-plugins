import { useSyncExternalStore } from 'react'

export interface PanelState {
  open: boolean
  nonce: number
  sessionId?: string
  seedText?: string
  autoStart: boolean
}

let state: PanelState = { open: false, nonce: 0, autoStart: false }
const listeners = new Set<() => void>()

// Session-scoped draft bridge registered by the composer launcher so the
// root-scoped panel and floating selection trigger can read the live draft.
let draftReader: (() => string) | undefined
let currentSessionId: string | undefined

function publish(next: PanelState) {
  state = next
  listeners.forEach(listener => listener())
}

export function registerComposerDraft(sessionId: string | undefined, reader: () => string): () => void {
  draftReader = reader
  if (sessionId) currentSessionId = sessionId
  return () => {
    if (draftReader === reader) draftReader = undefined
  }
}

export function readComposerDraft(): string {
  try {
    return draftReader?.() ?? ''
  } catch {
    return ''
  }
}

export const panelStore = {
  get: () => state,
  getSessionId: () => currentSessionId,
  subscribe(listener: () => void) {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  },
  use(): PanelState {
    return useSyncExternalStore(panelStore.subscribe, panelStore.get)
  },
  open(options: { sessionId?: string; seedText?: string; autoStart?: boolean } = {}) {
    const sessionId = options.sessionId ?? currentSessionId ?? state.sessionId
    if (sessionId) currentSessionId = sessionId
    publish({
      open: true,
      nonce: state.nonce + 1,
      sessionId,
      seedText: options.seedText,
      autoStart: options.autoStart === true,
    })
  },
  close() {
    if (!state.open) return
    publish({ ...state, open: false, seedText: undefined, autoStart: false })
  },
}
