import { useSyncExternalStore } from 'react'
import { api } from './api.js'

export interface CaptureState {
  reviewOpen: boolean
  capturing: boolean
  sourceText: string
  error: string
  notice?: { text: string; tone: 'info' | 'error'; seq: number }
}

let state: CaptureState = { reviewOpen: false, capturing: false, sourceText: '', error: '' }
let noticeSeq = 0
const listeners = new Set<() => void>()

function emit(partial: Partial<CaptureState>) {
  state = { ...state, ...partial }
  for (const listener of listeners) listener()
}

/** Shared state between the selection action and the floating dictionary review. */
export const capture = {
  subscribe(listener: () => void) {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  },
  snapshot() {
    return state
  },
  set(partial: Partial<CaptureState>) {
    emit(partial)
  },
  notify(text: string, tone: 'info' | 'error' = 'info') {
    emit({ notice: { text, tone, seq: ++noticeSeq } })
  },
  openReview() {
    emit({ reviewOpen: true, error: '' })
  },
  closeReview() {
    emit({ reviewOpen: false, error: '' })
  },
  async start(sessionId: string, text: string) {
    emit({ reviewOpen: true, capturing: true, sourceText: text, error: '', notice: undefined })
    try {
      await api('proposal.start', { sessionId, text })
      emit({ capturing: false })
    } catch (error) {
      emit({
        capturing: false,
        error: error instanceof Error ? error.message : '识别请求发送失败，请稍后重试',
      })
    }
  },
}

export function useCapture() {
  return useSyncExternalStore(capture.subscribe, capture.snapshot, capture.snapshot)
}
