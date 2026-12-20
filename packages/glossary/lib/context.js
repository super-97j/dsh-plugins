/** Pure read helpers shared by the tools and the per-turn recall. Nothing here writes or leaves the machine. */

const normalize = value => String(value ?? '').normalize('NFKC').toLowerCase()
const clip = (value, length) => value.length > length ? value.slice(0, length - 1) + '…' : value

export const LOOKUP_LIMIT_DEFAULT = 8
export const LOOKUP_LIMIT_MAX = 20
export const RECALL_LIMIT = 3

function publicEntry(entry, definitionLimit, noteLimit) {
  return {
    术语: entry.term,
    分类: entry.category,
    ...(entry.aliases && entry.aliases.length ? { 别名: [...entry.aliases] } : {}),
    说明: clip(entry.definition, definitionLimit),
    ...(entry.note ? { 补充: clip(entry.note, noteLimit) } : {}),
    更新时间: entry.updatedAt,
  }
}

/**
 * Search the owner's glossary for the assistant: an exact term wins over a prefix, an alias,
 * a mention inside the explanation, or the category name.
 */
export function lookupTerms(terms, { query, category, limit } = {}) {
  const q = normalize(typeof query === 'string' ? query.trim() : '')
  const wanted = typeof category === 'string' ? category.trim() : ''
  const cap = Number.isInteger(limit) ? Math.min(LOOKUP_LIMIT_MAX, Math.max(1, limit))
    : Number.isSafeInteger(limit) ? Math.min(LOOKUP_LIMIT_MAX, Math.max(1, limit))
      : LOOKUP_LIMIT_DEFAULT

  const scored = []
  for (const entry of terms) {
    if (wanted && wanted !== '全部' && entry.category !== wanted) continue
    if (!q) {
      scored.push({ entry, score: 0 })
      continue
    }
    const term = normalize(entry.term)
    const aliases = (entry.aliases ?? []).map(normalize)
    let score = 0
    if (term === q) score = 100
    else if (term.startsWith(q)) score = 80
    else if (aliases.includes(q)) score = 70
    else if (term.includes(q)) score = 60
    else if (aliases.some(alias => alias.includes(q))) score = 50
    else if (normalize(entry.definition).includes(q)) score = 30
    else if (normalize(entry.note ?? '').includes(q)) score = 20
    else if (normalize(entry.category).includes(q)) score = 10
    if (score > 0) scored.push({ entry, score })
  }
  scored.sort((a, b) => b.score - a.score || a.entry.term.localeCompare(b.entry.term, 'zh-CN'))

  return {
    匹配数: scored.length,
    词条: scored.slice(0, cap).map(({ entry }) => publicEntry(entry, 1500, 400)),
  }
}

/** ASCII-only names need word boundaries so "AI" does not hit "said"; CJK names match as substrings. */
function containsName(text, needle) {
  if (/^[\x20-\x7e]+$/.test(needle)) {
    let from = 0
    while (from <= text.length - needle.length) {
      const at = text.indexOf(needle, from)
      if (at < 0) return false
      const before = at === 0 ? '' : text[at - 1]
      const after = text[at + needle.length] ?? ''
      if (!/[a-z0-9]/.test(before) && !/[a-z0-9]/.test(after)) return true
      from = at + 1
    }
    return false
  }
  return text.includes(needle)
}

/**
 * Pick at most three glossary entries whose term or alias appears in the user's message.
 * A longer name (the full term rather than a short alias) ranks higher.
 */
export function recallTerms(terms, question, limit = RECALL_LIMIT) {
  const text = normalize(question)
  if (!text.trim()) return []
  const cap = Number.isSafeInteger(limit) ? Math.min(5, Math.max(1, limit)) : RECALL_LIMIT
  const hits = []
  for (const entry of terms) {
    let best = 0
    for (const name of [entry.term, ...(entry.aliases ?? [])]) {
      const needle = normalize(name).trim()
      if (needle.length < 2 || needle.length <= best) continue
      if (containsName(text, needle)) best = needle.length
    }
    if (best > 0) hits.push({ entry, score: best })
  }
  hits.sort((a, b) => b.score - a.score || a.entry.term.localeCompare(b.entry.term, 'zh-CN'))
  return hits.slice(0, cap).map(({ entry }) => {
    const item = publicEntry(entry, 600, 300)
    delete item.更新时间
    return item
  })
}
