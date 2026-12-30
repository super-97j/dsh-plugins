const base = '/proterm/'

export async function api<T = unknown>(action: string, input: object = {}): Promise<T> {
  let response: Response
  try {
    response = await fetch(base + 'api', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'X-Proterm': '1' },
      cache: 'no-store',
      body: JSON.stringify({ action, input }),
    })
  } catch {
    throw Error('行话服务连接失败，请检查服务后重试')
  }
  const data = await response.json().catch(() => null)
  if (!response.ok || data === null) {
    throw Error((data as { error?: string } | null)?.error ?? `行话服务连接失败（${response.status}）`)
  }
  return data as T
}

export interface ProtermTerm {
  term: string
  plain: string
  why: string
  fromGlossary?: boolean
  glossaryCategory?: string
}

export interface ProtermMetric {
  name: string
  how: string
}

export interface ProtermAlternative {
  label: string
  text: string
}

export interface ProtermResult {
  professional: string
  diagnosis: string
  terms: ProtermTerm[]
  metrics: ProtermMetric[]
  alternatives: ProtermAlternative[]
  question: string
  scene?: string
}

export interface TranslateState {
  id: string
  status: 'analyzing' | 'ready' | 'error' | 'cancelled'
  mode?: 'isolated' | 'conversation'
  result?: ProtermResult
  error?: string
  createdAt?: number
  updatedAt?: number
}

export interface GlossaryTerm {
  id: string
  term: string
  category: string
  aliases?: string[]
  definition: string
  note?: string
}

export interface GlossaryResponse {
  terms: GlossaryTerm[]
  categories?: string[]
}

async function glossaryApi<T>(action: string, input: object = {}): Promise<T> {
  const response = await fetch('/glossary/api', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'X-Glossary': '1' },
    cache: 'no-store',
    body: JSON.stringify({ action, input }),
  })
  const data = await response.json().catch(() => null)
  if (!response.ok || data === null) {
    throw Error((data as { error?: string } | null)?.error ?? '词典服务不可用')
  }
  return data as T
}

/** Glossary is optional: callers treat any failure as "the dictionary plugin is not available". */
export async function getGlossaryData(): Promise<{ terms: GlossaryTerm[]; categories: string[] } | null> {
  try {
    const data = await glossaryApi<GlossaryResponse>('term.list')
    if (!Array.isArray(data.terms)) return null
    return { terms: data.terms, categories: Array.isArray(data.categories) ? data.categories : [] }
  } catch {
    return null
  }
}

export async function glossarySave(input: { term: string; definition: string; category?: string; note?: string }): Promise<GlossaryResponse> {
  return glossaryApi<GlossaryResponse>('term.save', input)
}
