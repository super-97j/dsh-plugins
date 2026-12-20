import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export class GlossaryError extends Error {
  constructor(message, status = 400) {
    super(message)
    this.name = 'GlossaryError'
    this.status = status
  }
}

export const FALLBACK_CATEGORY = '其他'
export const DEFAULT_CATEGORIES = ['游戏开发', FALLBACK_CATEGORY]
export const UNCATEGORIZED = FALLBACK_CATEGORY
export const TERM_MAX = 100
export const CATEGORY_MAX = 30
export const DEFINITION_MAX = 5000
export const NOTE_MAX = 2000
export const ALIAS_MAX = 60
export const ALIAS_COUNT_MAX = 12

const fail = (message, status = 400) => {
  throw new GlossaryError(message, status)
}
const check = (condition, message, status = 400) => {
  if (!condition) fail(message, status)
}
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value)

/** Case- and width-insensitive key used only to spot the same term twice. */
const nameKey = value => value.normalize('NFKC').trim().toLowerCase()
const collapse = value => value.replace(/[\s\u00a0]+/g, ' ').trim()

function termName(value, label = '术语') {
  if (value === undefined || value === null) fail(`请填写${label}`)
  check(typeof value === 'string', `${label}必须是文字`)
  const term = collapse(value)
  check(term.length > 0, `请填写${label}`)
  check(term.length <= TERM_MAX, `${label}最多 ${TERM_MAX} 字`)
  return term
}

function categoryName(value) {
  if (value === undefined || value === null) return ''
  check(typeof value === 'string', '分类必须是文字')
  const category = collapse(value)
  if (!category) return ''
  check(category.length <= CATEGORY_MAX, `分类名最多 ${CATEGORY_MAX} 字`)
  return category
}

function normalizeCategoryList(list) {
  const categories = []
  for (const raw of Array.isArray(list) ? list : DEFAULT_CATEGORIES) {
    if (typeof raw !== 'string') continue
    const name = collapse(raw)
    if (!name || name.length > CATEGORY_MAX || categories.includes(name)) continue
    categories.push(name)
  }
  if (!categories.includes(FALLBACK_CATEGORY)) categories.push(FALLBACK_CATEGORY)
  return [...categories.filter(name => name !== FALLBACK_CATEGORY), FALLBACK_CATEGORY]
}

/** Accepts an array or a comma/顿号 separated string; drops blanks and case-insensitive repeats. */
export function parseAliases(value) {
  if (value === undefined || value === null) return []
  let parts
  if (Array.isArray(value)) parts = value
  else if (typeof value === 'string') parts = value.split(/[,，、;；\n]/)
  else fail('别名必须是文字列表')
  const seen = new Set()
  const aliases = []
  for (const part of parts) {
    check(typeof part === 'string', '别名必须是文字')
    const alias = collapse(part)
    if (!alias) continue
    check(alias.length <= ALIAS_MAX, `单个别名最多 ${ALIAS_MAX} 字`)
    const key = nameKey(alias)
    if (key === '' || seen.has(key)) continue
    seen.add(key)
    aliases.push(alias)
  }
  check(aliases.length <= ALIAS_COUNT_MAX, `别名最多 ${ALIAS_COUNT_MAX} 个`)
  return aliases
}

function definitionText(value) {
  if (value === undefined || value === null) fail('请填写说明')
  check(typeof value === 'string', '说明必须是文字')
  const definition = value.replace(/\r\n?/g, '\n').trim()
  check(definition.length > 0, '请填写说明')
  check(definition.length <= DEFINITION_MAX, `说明最多 ${DEFINITION_MAX.toLocaleString('en-US')} 字`)
  return definition
}

function noteText(value) {
  if (value === undefined || value === null) return undefined
  check(typeof value === 'string', '补充必须是文字')
  const note = value.replace(/\r\n?/g, '\n').trim()
  check(note.length <= NOTE_MAX, `补充最多 ${NOTE_MAX.toLocaleString('en-US')} 字`)
  return note || undefined
}

const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })
const clone = value => JSON.parse(JSON.stringify(value))

export function createGlossaryStore({ dir, categories: configuredCategories = DEFAULT_CATEGORIES, now = () => new Date().toISOString(), createId = () => `glossary-${randomUUID()}` } = {}) {
  if (typeof dir !== 'string' || !dir) throw new Error('createGlossaryStore: dir is required')
  const dataFile = join(dir, 'terms.json')
  const initialCategories = normalizeCategoryList(configuredCategories)
  const emptyState = () => ({ version: 2, categories: [...initialCategories], terms: [] })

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
          check(isRecord(parsed) && Array.isArray(parsed.terms), '词典存储文件格式异常')
          for (const term of parsed.terms) {
            check(isRecord(term) && typeof term.id === 'string' && typeof term.term === 'string'
              && typeof term.definition === 'string', '词典存储文件格式异常')
          }
          const hadCategories = Array.isArray(parsed.categories)
          const allowed = hadCategories ? normalizeCategoryList(parsed.categories) : [...initialCategories]
          let migrated = parsed.version !== 2 || !hadCategories || allowed.length !== parsed.categories?.length
          const terms = parsed.terms.map(term => {
            const rawCategory = typeof term.category === 'string' && term.category ? term.category : ''
            let category = allowed.includes(rawCategory) ? rawCategory : FALLBACK_CATEGORY
            if (!hadCategories && rawCategory === '游戏' && allowed.includes('游戏开发')) category = '游戏开发'
            if (category !== rawCategory) migrated = true
            return { ...term, category }
          })
          state = {
            version: 2,
            categories: allowed,
            terms,
          }
          if (migrated) await persist()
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

  function exclusive(operation) {
    const run = lock.then(async () => {
      await ensureLoaded()
      return operation()
    })
    lock = run.then(() => undefined, () => undefined)
    return run
  }

  const findTerm = id => {
    check(typeof id === 'string' && id.length > 0 && id.length <= 200, '缺少词条编号')
    const index = state.terms.findIndex(term => term.id === id)
    if (index < 0) fail('词条不存在', 404)
    return { index, term: state.terms[index] }
  }

  const duplicateOf = (term, exceptId) => {
    const key = nameKey(term)
    return state.terms.find(entry => entry.id !== exceptId && nameKey(entry.term) === key)
  }

  const pickCategory = value => {
    const category = categoryName(value)
    if (!category) return FALLBACK_CATEGORY
    if (state.categories.includes(category)) return category
    fail(`分类只能从已有分类里选：${state.categories.join('、')}`)
  }

  const sorted = () => {
    const order = new Map(state.categories.map((name, index) => [name, index]))
    return clone([...state.terms].sort((a, b) =>
      (order.get(a.category) ?? state.categories.length) - (order.get(b.category) ?? state.categories.length)
      || collator.compare(a.term, b.term)
      || a.id.localeCompare(b.id)))
  }

  return {
    async list() {
      return exclusive(async () => sorted())
    },

    async categories() {
      return exclusive(async () => clone(state.categories))
    },

    async save(input = {}) {
      return exclusive(async () => {
        check(isRecord(input), '参数无效')
        const term = termName(input.term)
        const category = pickCategory(input.category)
        const aliases = parseAliases(input.aliases)
        const definition = definitionText(input.definition)
        const note = noteText(input.note)
        const existing = duplicateOf(term)
        if (existing) fail(`「${term}」已经在「${existing.category}」分类里了，可以直接编辑那条词条`, 409)

        const timestamp = now()
        const entry = {
          id: createId(),
          term,
          category,
          ...(aliases.length ? { aliases } : {}),
          definition,
          ...(note ? { note } : {}),
          createdAt: timestamp,
          updatedAt: timestamp,
        }
        state.terms.push(entry)
        try {
          await persist()
        } catch (error) {
          state.terms.pop()
          throw error
        }
        return entry.id
      })
    },

    async update(input = {}) {
      return exclusive(async () => {
        check(isRecord(input), '参数无效')
        const { term: entry } = findTerm(input.id)
        const before = { ...entry }
        const term = input.term === undefined ? entry.term : termName(input.term)
        const category = input.category === undefined ? entry.category : pickCategory(input.category)
        const aliases = input.aliases === undefined ? entry.aliases : parseAliases(input.aliases)
        const definition = input.definition === undefined ? entry.definition : definitionText(input.definition)
        const note = input.note === undefined ? entry.note : noteText(input.note)
        const existing = duplicateOf(term, entry.id)
        if (existing) fail(`「${term}」已经在「${existing.category}」分类里了，可以直接编辑那条词条`, 409)

        entry.term = term
        entry.category = category
        entry.definition = definition
        if (aliases && aliases.length) entry.aliases = aliases
        else delete entry.aliases
        if (note) entry.note = note
        else delete entry.note
        entry.updatedAt = now()
        try {
          await persist()
        } catch (error) {
          for (const key of Object.keys(entry)) delete entry[key]
          Object.assign(entry, before)
          throw error
        }
        return entry.id
      })
    },

    async remove(id) {
      return exclusive(async () => {
        const { index, term } = findTerm(id)
        state.terms.splice(index, 1)
        await persist()
        return term.id
      })
    },

    /** Add one deliberate category to the selectable list; the fallback stays last. */
    async addCategory(name) {
      return exclusive(async () => {
        const category = categoryName(name)
        check(category.length > 0, '请填写分类名')
        check(category !== FALLBACK_CATEGORY, '「其他」是保底分类，已经存在')
        check(!state.categories.includes(category), `已经有「${category}」分类了`)
        const index = state.categories.indexOf(FALLBACK_CATEGORY)
        state.categories.splice(index < 0 ? state.categories.length : index, 0, category)
        try {
          await persist()
        } catch (error) {
          state.categories = state.categories.filter(entry => entry !== category)
          throw error
        }
        return category
      })
    },

    /** Rename one category across all its terms; the target must not already exist. */
    async renameCategory(from, to) {
      return exclusive(async () => {
        const source = categoryName(from)
        const target = categoryName(to)
        check(source.length > 0, '缺少分类名')
        check(target.length > 0, '请填写新的分类名')
        check(source !== FALLBACK_CATEGORY, '「其他」不能重命名')
        check(target !== FALLBACK_CATEGORY, '不能重命名为「其他」')
        check(source !== target, '新分类名和原来一样')
        const categoryIndex = state.categories.indexOf(source)
        check(categoryIndex >= 0, '分类不存在', 404)
        if (state.categories.includes(target)) fail(`已经有「${target}」分类了`, 409)
        const affected = state.terms.filter(entry => entry.category === source)

        const timestamp = now()
        const previous = affected.map(entry => entry.category)
        state.categories[categoryIndex] = target
        for (const entry of affected) {
          entry.category = target
          entry.updatedAt = timestamp
        }
        try {
          await persist()
        } catch (error) {
          state.categories[categoryIndex] = source
          affected.forEach((entry, index) => { entry.category = previous[index] })
          throw error
        }
        return affected.length
      })
    },

    /** Delete one category: its terms stay and move to 其他. */
    async removeCategory(name) {
      return exclusive(async () => {
        const source = categoryName(name)
        check(source.length > 0, '缺少分类名')
        check(source !== FALLBACK_CATEGORY, '「其他」不能删除')
        const categoryIndex = state.categories.indexOf(source)
        check(categoryIndex >= 0, '分类不存在', 404)
        const affected = state.terms.filter(entry => entry.category === source)
        const timestamp = now()
        state.categories.splice(categoryIndex, 1)
        const previous = affected.map(entry => entry.category)
        for (const entry of affected) {
          entry.category = FALLBACK_CATEGORY
          entry.updatedAt = timestamp
        }
        try {
          await persist()
        } catch (error) {
          state.categories.splice(categoryIndex, 0, source)
          affected.forEach((entry, index) => { entry.category = previous[index] })
          throw error
        }
        return affected.length
      })
    },
  }
}
