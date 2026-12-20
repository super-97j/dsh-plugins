export const base = '/glossary/'

export async function api<T = unknown>(action: string, input: object = {}): Promise<T> {
  let response: Response
  try {
    response = await fetch(base + 'api', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'X-Glossary': '1' },
      cache: 'no-store',
      body: JSON.stringify({ action, input }),
    })
  } catch {
    throw Error('词典服务连接失败，请检查服务后重试')
  }
  const data = await response.json().catch(() => null)
  if (!response.ok || data === null) {
    throw Error((data as { error?: string } | null)?.error ?? `词典服务连接失败（${response.status}）`)
  }
  return data as T
}

export interface GlossaryTerm {
  id: string
  term: string
  category: string
  aliases?: string[]
  definition: string
  note?: string
  createdAt: string
  updatedAt: string
}

export interface GlossaryResponse {
  terms: GlossaryTerm[]
  categories?: string[]
}

export interface ProposalItem {
  id: string
  term: string
  category: string
  aliases?: string[]
  definition: string
  note?: string
  createdAt: string
}

export interface GlossaryProposal {
  id: string
  sessionId: string
  sourceText: string
  status: 'analyzing' | 'ready' | 'error'
  error?: string
  items: ProposalItem[]
  createdAt: string
  updatedAt: string
}

export interface ProposalListResponse {
  proposals: GlossaryProposal[]
}

export interface ProposalConfirmResponse {
  saved: number
  savedIds: string[]
  failed: Array<{ itemId: string; term: string; error: string }>
  proposal: GlossaryProposal | null
  terms: GlossaryTerm[]
  categories?: string[]
}
