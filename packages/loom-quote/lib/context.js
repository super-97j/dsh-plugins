const clip = (value, length) => value.length > length ? value.slice(0, length - 1) + '…' : value
const importanceWords = importance => importance === 'important' ? 'important 收藏 重要摘句' : ''
const matches = (query, fields) => {
  const needle = String(query ?? '').trim().toLowerCase()
  if (!needle) return true
  return fields.some(value => typeof value === 'string' && value.toLowerCase().includes(needle))
}

/** Read-only view of saved quotes for the agent tool. Never mutates its input. */
export function searchQuotes(quotes, query) {
  return quotes
    .filter(quote => matches(query, [
      quote.text, quote.reflection, quote.workspaceTitle, quote.sessionTitle, quote.image?.name, importanceWords(quote.importance),
    ]))
    .slice(0, 12)
    .map(quote => {
      const text = quote.text || '（图片摘句）'
      const reflection = quote.reflection ?? ''
      return {
        text: clip(text, 400),
        ...(reflection ? { reflection: clip(reflection, 1000) } : {}),
        ...(quote.image ? { image: true } : {}),
        ...(quote.workspaceTitle ? { workspaceTitle: quote.workspaceTitle } : {}),
        ...(quote.sessionTitle ? { sessionTitle: quote.sessionTitle } : {}),
        ...(quote.importance ? { importance: quote.importance } : {}),
        createdAt: quote.createdAt,
        ...(text.length > 400 || reflection.length > 1000 ? { truncated: true } : {}),
      }
    })
}

/** Read-only view of quotes that carry an explicit personal reflection. */
export function searchReflections(reflections, query) {
  return reflections
    .filter(entry => matches(query, [
      entry.text, entry.reflection, entry.workspaceTitle, entry.sessionTitle, importanceWords(entry.importance),
    ]))
    .slice(0, 12)
    .map(entry => {
      const text = entry.text || '（图片摘句）'
      const reflection = entry.reflection ?? ''
      return {
        text: clip(text, 400),
        reflection: clip(reflection, 1000),
        reflectedAt: entry.reflectedAt,
        ...(entry.workspaceTitle ? { workspaceTitle: entry.workspaceTitle } : {}),
        ...(entry.sessionTitle ? { sessionTitle: entry.sessionTitle } : {}),
        ...(entry.importance ? { importance: entry.importance } : {}),
        ...(text.length > 400 || reflection.length > 1000 ? { truncated: true } : {}),
      }
    })
}
