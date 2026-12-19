export type QuoteImportance = 'important'

export interface Quote {
  id: string
  text: string
  sessionId?: string
  sessionTitle?: string
  messageKey?: string
  createdAt: string
  reflection?: string
  reflectedAt?: string
  sourceText?: string
  occurrence?: number
  importance?: QuoteImportance
  image?: { name: string; mime: string; size: number }
}
