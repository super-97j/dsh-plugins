import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  GlossaryError, parseAliases, TERM_MAX, CATEGORY_MAX, DEFINITION_MAX, NOTE_MAX, FALLBACK_CATEGORY,
} from './store.js'

export const PROPOSAL_SOURCE_MIN = 8
export const PROPOSAL_SOURCE_MAX = 8000
export const PROPOSAL_ITEMS_MAX = 8
const PROPOSAL_KEEP = 20
const PROPOSAL_MAX_AGE = 24 * 60 * 60 * 1000
const PROPOSAL_TIMEOUT = 2 * 60 * 1000

const fail = (message, status = 400) => { throw new GlossaryError(message, status) }
const check = (condition, message, status = 400) => { if (!condition) fail(message, status) }
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const collapse = value => value.replace(/[\s\u00a0]+/g, ' ').trim()
const nameKey = value => value.normalize('NFKC').trim().toLowerCase()
const clone = value => JSON.parse(JSON.stringify(value))

function cleanItem(input, now, categories) {
  check(isRecord(input), '候选词条格式无效')
  const term = collapse(typeof input.term === 'string' ? input.term : '')
  check(term.length > 0, '候选词条缺少术语')
  check(term.length <= TERM_MAX, `候选术语最多 ${TERM_MAX} 字`)
  const definition = typeof input.definition === 'string'
    ? input.definition.replace(/\r\n?/g, '\n').trim()
    : ''
  check(definition.length > 0, `候选词条「${term}」缺少说明`)
  check(definition.length <= DEFINITION_MAX, `候选词条「${term}」的说明太长`)
  const rawCategory = collapse(typeof input.category === 'string' ? input.category : '')
  check(rawCategory.length <= CATEGORY_MAX, `候选分类最多 ${CATEGORY_MAX} 字`)
  const category = categories.includes(rawCategory) ? rawCategory : FALLBACK_CATEGORY
  const aliases = parseAliases(input.aliases)
  const note = typeof input.note === 'string' ? input.note.replace(/\r\n?/g, '\n').trim() : ''
  check(note.length <= NOTE_MAX, `候选补充最多 ${NOTE_MAX.toLocaleString('en-US')} 字`)
  return {
    id: `proposal-item-${randomUUID()}`,
    term,
    category,
    ...(aliases.length ? { aliases } : {}),
    definition,
    ...(note ? { note } : {}),
    createdAt: now,
  }
}

/**
 * Pending candidate batches produced by the assistant. Nothing here is in the dictionary until
 * the owner confirms it through the review UI and the host saves it with the term store.
 */
export function createProposalStore({ dir, now = () => new Date().toISOString(), createId = () => `proposal-${randomUUID()}` } = {}) {
  if (typeof dir !== 'string' || !dir) throw new Error('createProposalStore: dir is required')
  const dataFile = join(dir, 'proposals.json')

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
          check(isRecord(parsed) && Array.isArray(parsed.proposals), '词典候选文件格式异常')
          for (const proposal of parsed.proposals) {
            check(isRecord(proposal) && typeof proposal.id === 'string' && typeof proposal.sessionId === 'string'
              && typeof proposal.sourceText === 'string' && Array.isArray(proposal.items), '词典候选文件格式异常')
          }
          state = { version: 1, proposals: parsed.proposals }
        } catch (error) {
          if (error && error.code === 'ENOENT') state = { version: 1, proposals: [] }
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

  function prune() {
    const cutoff = Date.parse(now()) - PROPOSAL_MAX_AGE
    state.proposals = state.proposals
      .filter(proposal => {
        const stamp = Date.parse(proposal.updatedAt || proposal.createdAt)
        return Number.isFinite(stamp) ? stamp >= cutoff : true
      })
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
      .slice(0, PROPOSAL_KEEP)
  }

  const find = id => {
    check(typeof id === 'string' && id.length > 0 && id.length <= 200, '缺少识别请求编号')
    const index = state.proposals.findIndex(proposal => proposal.id === id)
    if (index < 0) fail('这次识别请求已不存在，请重新圈选文字', 404)
    return { index, proposal: state.proposals[index] }
  }

  async function persistWithRollback(rollback) {
    try {
      await persist()
    } catch (error) {
      rollback()
      throw error
    }
  }

  return {
    async create(input = {}) {
      return exclusive(async () => {
        check(isRecord(input), '参数无效')
        const sessionId = typeof input.sessionId === 'string' ? input.sessionId.trim() : ''
        check(sessionId.length > 0 && sessionId.length <= 200, '缺少当前对话')
        const sourceText = typeof input.text === 'string' ? input.text.replace(/\r\n?/g, '\n').trim() : ''
        check(sourceText.length >= PROPOSAL_SOURCE_MIN, `圈选的文字太短，至少选一句或一段（${PROPOSAL_SOURCE_MIN} 字以上）再识别`)
        check(sourceText.length <= PROPOSAL_SOURCE_MAX, `圈选的文字太长了（最多 ${PROPOSAL_SOURCE_MAX.toLocaleString('en-US')} 字），请分几次圈选`)
        const timestamp = now()
        const proposal = {
          id: createId(),
          sessionId,
          sourceText,
          status: 'analyzing',
          createdAt: timestamp,
          updatedAt: timestamp,
          items: [],
        }
        state.proposals.unshift(proposal)
        prune()
        await persistWithRollback(() => { state.proposals = state.proposals.filter(entry => entry.id !== proposal.id) })
        return clone(proposal)
      })
    },

    async list() {
      return exclusive(async () => {
        prune()
        const timestamp = now()
        const nowMs = Date.parse(timestamp)
        let changed = false
        for (const proposal of state.proposals) {
          if (proposal.status !== 'analyzing') continue
          const created = Date.parse(proposal.createdAt)
          if (!Number.isFinite(created) || nowMs - created <= PROPOSAL_TIMEOUT) continue
          proposal.status = 'error'
          proposal.error = '助手没有及时返回候选，请重新圈选文字再试'
          proposal.updatedAt = timestamp
          changed = true
        }
        if (changed) await persist()
        return clone(state.proposals)
      })
    },

    async get(id) {
      return exclusive(async () => clone(find(id).proposal))
    },

    /** Accept candidates from the assistant, dropping duplicates within the batch or the dictionary. */
    async addItems(id, inputs, existingTerms = [], categories = []) {
      return exclusive(async () => {
        check(Array.isArray(inputs), '候选词条必须是列表')
        const { proposal } = find(id)
        check(proposal.status !== 'error', '这次识别请求已失效，请重新圈选文字')
        const beforeItems = proposal.items
        const beforeStatus = proposal.status
        const beforeError = proposal.error
        const beforeUpdatedAt = proposal.updatedAt
        const taken = new Set([...existingTerms, ...proposal.items.map(item => item.term)].map(nameKey))
        const timestamp = now()
        let accepted = 0
        let skipped = 0
        for (const input of inputs) {
          if (proposal.items.length >= PROPOSAL_ITEMS_MAX) { skipped++; continue }
          const item = cleanItem(input, timestamp, categories)
          const key = nameKey(item.term)
          if (taken.has(key)) { skipped++; continue }
          taken.add(key)
          proposal.items.push(item)
          accepted++
        }
        proposal.status = 'ready'
        delete proposal.error
        proposal.updatedAt = timestamp
        await persistWithRollback(() => {
          proposal.items = beforeItems
          proposal.status = beforeStatus
          if (beforeError === undefined) delete proposal.error
          else proposal.error = beforeError
          proposal.updatedAt = beforeUpdatedAt
        })
        return { accepted, skipped, proposal: clone(proposal) }
      })
    },

    async fail(id, message) {
      return exclusive(async () => {
        const { proposal } = find(id)
        proposal.status = 'error'
        proposal.error = typeof message === 'string' && message.trim() ? message.trim() : '识别失败，请重新圈选文字再试'
        proposal.updatedAt = now()
        await persist()
        return clone(proposal)
      })
    },

    /** Remove the given item ids; a batch with no remaining candidates disappears. */
    async removeItems(id, itemIds) {
      return exclusive(async () => {
        const { index, proposal } = find(id)
        const remove = new Set((Array.isArray(itemIds) ? itemIds : []).filter(itemId => typeof itemId === 'string'))
        const before = proposal.items
        proposal.items = before.filter(item => !remove.has(item.id))
        proposal.updatedAt = now()
        if (proposal.items.length === 0) {
          state.proposals.splice(index, 1)
          await persistWithRollback(() => {
            proposal.items = before
            state.proposals.splice(index, 0, proposal)
          })
          return null
        }
        await persistWithRollback(() => { proposal.items = before })
        return clone(proposal)
      })
    },

    async removeItem(id, itemId) {
      check(typeof itemId === 'string' && itemId.length > 0, '缺少候选编号')
      return this.removeItems(id, [itemId])
    },

    async remove(id) {
      return exclusive(async () => {
        const { index, proposal } = find(id)
        state.proposals.splice(index, 1)
        await persistWithRollback(() => { state.proposals.splice(index, 0, proposal) })
        return proposal.id
      })
    },
  }
}
