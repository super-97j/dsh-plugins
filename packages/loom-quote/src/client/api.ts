import { createContext, useContext } from 'react'

export const base = '/loom-quote/'

export async function api<T = any>(action: string, input: object = {}): Promise<T> {
  const response = await fetch(base + 'api', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'X-Loom-Quote': '1' },
    cache: 'no-store',
    body: JSON.stringify({ action, input }),
  })
  const data = await response.json().catch(() => null)
  if (!response.ok || data === null) {
    throw Error((data as { error?: string } | null)?.error ?? `摘句服务连接失败（${response.status}）`)
  }
  return data as T
}

export interface QuoteHub {
  notify: (text: string) => void
  openSession: (id: string) => boolean
}

export const QuoteHubContext = createContext<QuoteHub | null>(null)

export function useLoom(): QuoteHub {
  const hub = useContext(QuoteHubContext)
  if (!hub) throw Error('摘句服务未连接')
  return hub
}
