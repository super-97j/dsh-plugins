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

function publish(next: PanelState) {
  state = next
  listeners.forEach(listener => listener())
}

export const panelStore = {
  get: () => state,
  subscribe(listener: () => void) {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  },
  use(): PanelState {
    return useSyncExternalStore(panelStore.subscribe, panelStore.get)
  },
  open(options: { sessionId?: string; seedText?: string; autoStart?: boolean } = {}) {
    publish({
      open: true,
      nonce: state.nonce + 1,
      sessionId: options.sessionId ?? state.sessionId,
      seedText: options.seedText,
      autoStart: options.autoStart === true,
    })
  },
  close() {
    if (!state.open) return
    publish({ ...state, open: false, seedText: undefined, autoStart: false })
  },
}
