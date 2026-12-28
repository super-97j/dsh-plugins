export type QuoteImportance = 'important'
export type QuoteScope = 'workspace' | 'global'

export interface QuoteSettings {
  scope: QuoteScope
}

export interface Quote {
  id: string
  text: string
  sessionId?: string
  sessionTitle?: string
  workspaceId?: string
  workspaceTitle?: string
  messageKey?: string
  createdAt: string
  reflection?: string
  reflectedAt?: string
  sourceText?: string
  occurrence?: number
  importance?: QuoteImportance
  image?: { name: string; mime: string; size: number }
}
