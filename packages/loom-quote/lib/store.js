import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export class QuoteError extends Error {
  constructor(message, status = 400) {
    super(message)
    this.name = 'QuoteError'
    this.status = status
  }
}

const fail = (message, status = 400) => {
  throw new QuoteError(message, status)
}
const check = (condition, message, status = 400) => {
  if (!condition) fail(message, status)
}
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value)

export const QUOTE_IMAGE_MAX = 5 * 1024 * 1024
const QUOTE_IMAGE_MIMES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']
const QUOTE_TEXT_MAX = 4000
const REFLECTION_MAX = 4000

/** Saved quotes taken from code blocks or ASCII diagrams must keep their columns. */
export function isPreformattedQuote(text) {
  if (!text || !text.includes('\n')) return false
  if (/[┌┐└┘├┤┬┴┼─━│┃↓↑→←]/.test(text)) return true
  if (text.includes('\t')) return true
  const lines = text.split('\n')
  if (lines.filter(line => /^(?: {2,}|\t)/.test(line)).length >= 2) return true
  return /\S {2,}\S/.test(text)
}

/** Normal text keeps its existing trim rules; a code/diagram quote keeps the first line's indentation. */
function quoteText(value, max = QUOTE_TEXT_MAX) {
  check(typeof value === 'string', '摘句内容必须是文字')
  const trimmed = value.trim()
  check(trimmed.length > 0, '请填写摘句内容')
  check(trimmed.length <= max, `单句摘录最多 ${max.toLocaleString('en-US')} 字`)
  return isPreformattedQuote(trimmed) ? value.replace(/[\s\u00a0]+$/, '') || trimmed : trimmed
}

function optionalText(value, max, label) {
  if (value === undefined || value === null) return undefined
  check(typeof value === 'string', `${label}格式不对`)
  const trimmed = value.trim()
  check(trimmed.length <= max, `${label}最多 ${max.toLocaleString('en-US')} 字`)
  return trimmed || undefined
}

function requiredText(value, max, label) {
  const result = optionalText(value, max, label)
  check(result !== undefined, `缺少${label}`)
  return result
}

function sessionTitleOf(value) {
  if (typeof value !== 'string') return undefined
  const title = value.replace(/\s+/g, ' ').trim().slice(0, 200)
  return title || undefined
}

function occurrenceOf(value) {
  if (value === undefined) return undefined
  check(typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value < 2147483647, '无效的原文位置')
  return value
}

/** Validate an uploaded quote image without trusting its MIME label; never accept SVG/HTML. */
export function parseQuoteImage(value) {
  check(isRecord(value), '图片内容无效')
  check(typeof value.name === 'string' && value.name.trim().length > 0 && value.name.trim().length <= 200, '图片文件名无效')
  const name = value.name.trim()
  const mime = value.mime
  check(QUOTE_IMAGE_MIMES.includes(mime), '图片仅支持 PNG、JPEG、WebP 或 GIF 格式')
  const data = value.data
  check(typeof data === 'string' && data.length <= 7_100_000 && /^[A-Za-z0-9+/]+={0,2}$/.test(data), '图片内容无效')
  const body = Buffer.from(data, 'base64')
  check(body.length > 0 && body.length <= QUOTE_IMAGE_MAX, '图片不能超过 5 MiB')
  const ascii = (start, length) => body.subarray(start, start + length).toString('ascii')
  const ok = mime === 'image/png'
    ? body.length >= 8 && body[0] === 0x89 && ascii(1, 3) === 'PNG' && body[4] === 0x0d && body[5] === 0x0a && body[6] === 0x1a && body[7] === 0x0a
    : mime === 'image/jpeg'
      ? body.length >= 3 && body[0] === 0xff && body[1] === 0xd8 && body[2] === 0xff
      : mime === 'image/gif'
        ? body.length >= 6 && (ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a')
        : body.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP'
  check(ok, '图片内容与格式不符')
  return { name, mime, size: body.length, body }
}

const words = new Intl.Segmenter('zh-CN', { granularity: 'word' })
const skip = new Set('如何 怎么 什么 哪些 为何 为什么 能否 这个 那个 我们 你们 他们 需要 可以 应该 现在 一下 一个 一些 之前 继续 讨论 问题 看看 帮我 给我 请问 总结 关于 感悟 摘句 我的 你的 自己 进行 如果 还有 觉得 以及 这样 方案 设计 the and how what for from with this that are you can'.split(' '))
const normalize = value => String(value ?? '').normalize('NFKC').toLowerCase()
const clip = (value, length) => value.length > length ? value.slice(0, length - 1) + '…' : value

/** Newest first from the owner-scoped read. Nothing leaves this machine for ranking. */
export function recallReflections(notes, sessionId, question) {
  const terms = new Set()
  for (const { isWordLike, segment } of words.segment(normalize(question))) {
    if (isWordLike && segment.length >= 2 && !skip.has(segment) && !/^[0-9]+$/.test(segment)) terms.add(segment)
    if (terms.size >= 48) break
  }
  const matches = notes.map(note => {
    const self = normalize(note.reflection)
    const context = normalize(`${note.text}\n${note.sessionTitle ?? ''}`)
    let score = 0
    for (const word of terms) {
      if (self.includes(word)) score += 3
      else if (context.includes(word)) score += 2
    }
    // Importance only adds weight when the content is actually related.
    const weight = note.importance === 'important' ? 1 : 0
    return { note, score: score + (score > 0 ? weight : 0), same: note.sessionId === sessionId }
  })
  const recent = matches.filter(entry => entry.same).slice(0, 2)
  const related = matches.filter(entry => entry.score && !recent.includes(entry)).sort((a, b) => b.score - a.score)
  return [...recent, ...related].slice(0, 3).map(({ same, note }) => ({
    来源: same ? '本次对话' : note.sessionTitle || '其他个人记录',
    时间: note.reflectedAt,
    摘录: clip(note.text, 240),
    本人感悟: clip(note.reflection, 500),
    ...(note.importance ? { 重要程度: '重要' } : {}),
  }))
}

export const QUOTE_SCOPES = ['workspace', 'global']
export const DEFAULT_QUOTE_SCOPE = 'workspace'

const normalizeScope = value => QUOTE_SCOPES.includes(value) ? value : DEFAULT_QUOTE_SCOPE
const normalizeSettings = value => ({
  scope: normalizeScope(isRecord(value) ? value.scope : undefined),
})
const emptyState = () => ({ version: 2, quotes: [], settings: { scope: DEFAULT_QUOTE_SCOPE } })

/** Workspace scope keeps quotes and reflections from other workspaces out of the panel and context. */
export function filterByScope(items, scope, workspaceId) {
  if (scope !== 'workspace') return items
  const target = typeof workspaceId === 'string' && workspaceId ? workspaceId : undefined
  return items.filter(item => {
    const owner = typeof item.workspaceId === 'string' && item.workspaceId ? item.workspaceId : undefined
    return target === undefined ? owner === undefined : owner === target
  })
}

export function createQuoteStore({
  dir,
  now = () => new Date().toISOString(),
  createId = () => `loom-quote-${randomUUID()}`,
  resolveWorkspace,
} = {}) {
  if (typeof dir !== 'string' || !dir) throw new Error('createQuoteStore: dir is required')
  const dataFile = join(dir, 'quotes.json')
  const imageDir = join(dir, 'images')
  const imageFile = id => join(imageDir, id)

  let state
  let loading
  let lock = Promise.resolve()

  async function ensureLoaded() {
    if (state) return
    if (!loading) {
      loading = (async () => {
        try {
          const raw = await readFile(dataFile, 'utf8')
          const parsed = JSON.parse(raw)
          check(isRecord(parsed) && Array.isArray(parsed.quotes), '摘句存储文件格式异常')
          state = { version: 2, quotes: parsed.quotes, settings: normalizeSettings(parsed.settings) }
        } catch (error) {
          if (error && error.code === 'ENOENT') state = emptyState()
          else throw error
        }
      })()
    }
    await loading
  }

  async function persist() {
    await mkdir(dir, { recursive: true, mode: 0o700 })
    const temporary = `${dataFile}.${process.pid}.tmp`
    await writeFile(temporary, JSON.stringify(state), { mode: 0o600 })
    await rename(temporary, dataFile)
  }

  function lookupWorkspace(query) {
    if (typeof resolveWorkspace !== 'function') return undefined
    try {
      const found = resolveWorkspace(query)
      return isRecord(found) && typeof found.id === 'string' && found.id ? found : undefined
    } catch {
      return undefined
    }
  }

  /** Link legacy quotes to the workspace their source session belongs to, and refresh workspace titles. */
  async function linkWorkspaces() {
    let changed = false
    for (const quote of state.quotes) {
      const found = quote.workspaceId
        ? lookupWorkspace({ workspaceId: quote.workspaceId })
        : (quote.sessionId ? lookupWorkspace({ sessionId: quote.sessionId }) : undefined)
      if (!found) continue
      const title = sessionTitleOf(found.title)
      if (!quote.workspaceId && quote.sessionId) {
        quote.workspaceId = found.id
        changed = true
      }
      if (title && quote.workspaceTitle !== title) {
        quote.workspaceTitle = title
        changed = true
      }
    }
    if (changed) await persist()
  }

  function exclusive(operation) {
    const run = lock.then(async () => {
      await ensureLoaded()
      await linkWorkspaces()
      return operation()
    })
    lock = run.then(() => undefined, () => undefined)
    return run
  }

  async function writeImage(id, image) {
    await mkdir(imageDir, { recursive: true, mode: 0o700 })
    await writeFile(imageFile(id), image.body, { mode: 0o600 })
  }

  async function safeUnlink(path) {
    try {
      await unlink(path)
    } catch (error) {
      if (!error || error.code !== 'ENOENT') throw error
    }
  }

  const findQuote = id => {
    check(typeof id === 'string' && id.length > 0 && id.length <= 200, '缺少摘句编号')
    const index = state.quotes.findIndex(quote => quote.id === id)
    if (index < 0) fail('摘句不存在', 404)
    return { index, quote: state.quotes[index] }
  }

  const clone = value => JSON.parse(JSON.stringify(value))
  const reflectionRows = () => clone(state.quotes
    .filter(quote => typeof quote.reflection === 'string' && quote.reflection.length > 0)
    .map(quote => ({
      text: quote.sourceText ?? quote.text,
      reflection: quote.reflection,
      reflectedAt: quote.reflectedAt ?? quote.createdAt,
      ...(quote.sessionId ? { sessionId: quote.sessionId } : {}),
      ...(quote.sessionTitle ? { sessionTitle: quote.sessionTitle } : {}),
      ...(quote.workspaceId ? { workspaceId: quote.workspaceId } : {}),
      ...(quote.workspaceTitle ? { workspaceTitle: quote.workspaceTitle } : {}),
      ...(quote.importance ? { importance: quote.importance } : {}),
    }))
    .sort((a, b) => b.reflectedAt.localeCompare(a.reflectedAt) || b.text.localeCompare(a.text)))

  function workspaceOfInput(input, sessionId) {
    const providedId = optionalText(input.workspaceId, 200, '工作区标识')
    const found = (sessionId ? lookupWorkspace({ sessionId }) : undefined)
      ?? (providedId ? lookupWorkspace({ workspaceId: providedId }) : undefined)
    const id = found?.id ?? providedId
    if (!id) return undefined
    const title = sessionTitleOf(found?.title) ?? optionalText(input.workspaceTitle, 200, '工作区名称')
    return { id, ...(title ? { title } : {}) }
  }

  return {
    async settings() {
      return exclusive(async () => clone(state.settings))
    },

    async setScope(scope) {
      return exclusive(async () => {
        check(QUOTE_SCOPES.includes(scope), '无效的摘句范围')
        if (state.settings.scope !== scope) {
          state.settings.scope = scope
          await persist()
        }
        return clone(state.settings)
      })
    },

    async list() {
      return exclusive(async () => clone([...state.quotes].sort((a, b) =>
        (b.createdAt ?? '').localeCompare(a.createdAt ?? '') || (b.id ?? '').localeCompare(a.id ?? ''))))
    },

    async save(input = {}) {
      return exclusive(async () => {
        check(isRecord(input), '参数无效')
        const image = input.image === undefined ? undefined : parseQuoteImage(input.image)
        const text = image
          ? (typeof input.text === 'string' && input.text.trim() ? quoteText(input.text) : '')
          : quoteText(input.text)
        const sessionId = optionalText(input.sessionId, 256, '会话标识')
        const messageKey = optionalText(input.messageKey, 1024, '消息标识')
        const sessionTitle = sessionTitleOf(input.sessionTitle)
        const occurrence = occurrenceOf(input.occurrence)
        const workspace = workspaceOfInput(input, sessionId)
        const workspaceId = workspace?.id
        const workspaceTitle = workspace?.title

        // Saving the same line twice from the same conversation keeps one copy.
        if (!image) {
          const existing = state.quotes.find(quote =>
            quote.text === text
            && quote.sessionId === sessionId
            && (quote.workspaceId ?? undefined) === workspaceId)
          if (existing) {
            let changed = false
            if (messageKey && !existing.messageKey) { existing.messageKey = messageKey; changed = true }
            if (occurrence !== undefined && existing.occurrence === undefined) { existing.occurrence = occurrence; changed = true }
            if (sessionTitle && !existing.sessionTitle) { existing.sessionTitle = sessionTitle; changed = true }
            if (workspaceId && !existing.workspaceId) { existing.workspaceId = workspaceId; changed = true }
            if (workspaceTitle && !existing.workspaceTitle) { existing.workspaceTitle = workspaceTitle; changed = true }
            if (changed) await persist()
            return existing.id
          }
        }

        const id = createId()
        const quote = { id, text, createdAt: now() }
        if (sessionId !== undefined) quote.sessionId = sessionId
        if (sessionTitle !== undefined) quote.sessionTitle = sessionTitle
        if (messageKey !== undefined) quote.messageKey = messageKey
        if (occurrence !== undefined) quote.occurrence = occurrence
        if (workspaceId !== undefined) quote.workspaceId = workspaceId
        if (workspaceTitle !== undefined) quote.workspaceTitle = workspaceTitle
        if (image) {
          await writeImage(id, image)
          quote.image = { name: image.name, mime: image.mime, size: image.size }
        }
        state.quotes.push(quote)
        try {
          await persist()
        } catch (error) {
          state.quotes.pop()
          if (image) await safeUnlink(imageFile(id)).catch(() => {})
          throw error
        }
        return id
      })
    },

    async reflect(input = {}) {
      return exclusive(async () => {
        check(isRecord(input), '参数无效')
        if (input.id !== undefined) {
          const { quote } = findQuote(input.id)
          check(typeof input.reflection === 'string', '请填写感悟')
          const note = optionalText(input.reflection, REFLECTION_MAX, '感悟')
          if (note === undefined) {
            delete quote.reflection
            delete quote.reflectedAt
          } else {
            quote.reflection = note
            quote.reflectedAt = now()
          }
          await persist()
          return quote.id
        }

        const text = quoteText(input.text)
        const note = requiredText(input.reflection, REFLECTION_MAX, '感悟')
        const sessionId = requiredText(input.sessionId, 256, '会话标识')
        const messageKey = requiredText(input.messageKey, 1024, '消息标识')
        const occurrence = input.occurrence === undefined ? 0 : occurrenceOf(input.occurrence)
        const sessionTitle = sessionTitleOf(input.sessionTitle)
        const workspace = workspaceOfInput(input, sessionId)
        const workspaceId = workspace?.id
        const workspaceTitle = workspace?.title
        const existing = state.quotes.find(quote =>
          quote.sessionId === sessionId
          && (quote.sourceText ?? quote.text) === text
          && (quote.messageKey === messageKey || quote.messageKey === undefined)
          && (quote.occurrence === occurrence || quote.occurrence === undefined))
        if (existing) {
          check(!existing.reflection || existing.reflection === note, '这段已有感悟，请从摘句中打开后编辑', 409)
          existing.messageKey = messageKey
          existing.occurrence = occurrence
          if (sessionTitle && !existing.sessionTitle) existing.sessionTitle = sessionTitle
          if (workspaceId && !existing.workspaceId) existing.workspaceId = workspaceId
          if (workspaceTitle && !existing.workspaceTitle) existing.workspaceTitle = workspaceTitle
          existing.reflection = note
          existing.reflectedAt = now()
          await persist()
          return existing.id
        }

        const id = createId()
        const quote = { id, text, createdAt: now(), sessionId, messageKey, occurrence, reflection: note, reflectedAt: now() }
        if (sessionTitle !== undefined) quote.sessionTitle = sessionTitle
        if (workspaceId !== undefined) quote.workspaceId = workspaceId
        if (workspaceTitle !== undefined) quote.workspaceTitle = workspaceTitle
        state.quotes.push(quote)
        await persist()
        return id
      })
    },

    async update(input = {}) {
      return exclusive(async () => {
        check(isRecord(input), '参数无效')
        const { quote } = findQuote(input.id)
        const image = input.image === undefined ? undefined : parseQuoteImage(input.image)
        const keepsImage = image !== undefined || (quote.image !== undefined && input.removeImage !== true)
        const text = keepsImage
          ? (typeof input.text === 'string' && input.text.trim() ? quoteText(input.text) : '')
          : quoteText(input.text)
        if (quote.sessionId && quote.text !== text) quote.sourceText = quote.sourceText ?? quote.text
        quote.text = text
        if (input.reflection !== undefined) {
          check(typeof input.reflection === 'string', '无效的感悟')
          const note = optionalText(input.reflection, REFLECTION_MAX, '感悟')
          if (note === undefined) {
            delete quote.reflection
            delete quote.reflectedAt
          } else {
            quote.reflection = note
            quote.reflectedAt = now()
          }
        }
        if (image) {
          await writeImage(quote.id, image)
          quote.image = { name: image.name, mime: image.mime, size: image.size }
        } else if (input.removeImage === true) {
          await safeUnlink(imageFile(quote.id))
          delete quote.image
        }
        await persist()
        return quote.id
      })
    },

    async remove(id) {
      return exclusive(async () => {
        const { index, quote } = findQuote(id)
        state.quotes.splice(index, 1)
        await safeUnlink(imageFile(id))
        await persist()
        return quote.id
      })
    },

    async setImportance(id, importance) {
      return exclusive(async () => {
        check(importance === null || importance === undefined || importance === 'important', '无效的重要程度')
        const { quote } = findQuote(id)
        if (importance === 'important') quote.importance = 'important'
        else delete quote.importance
        await persist()
        return quote.id
      })
    },

    async reflections() {
      return exclusive(async () => reflectionRows())
    },

    async recall(sessionId, question, scope = {}) {
      return exclusive(async () => {
        const mode = QUOTE_SCOPES.includes(scope.scope) ? scope.scope : state.settings.scope
        return recallReflections(filterByScope(reflectionRows(), mode, scope.workspaceId), sessionId, question)
      })
    },

    async image(id) {
      return exclusive(async () => {
        let found
        try {
          found = findQuote(id).quote
        } catch (error) {
          if (error instanceof QuoteError && error.status === 404) return null
          throw error
        }
        if (!found.image) return null
        try {
          const body = await readFile(imageFile(id))
          return { ...found.image, body }
        } catch (error) {
          if (error && error.code === 'ENOENT') return null
          throw error
        }
      })
    },
  }
}
