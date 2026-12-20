import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

const MAX_TESTS = 300
const VERSION = 1

export function resolveDataDir(config = {}) {
  if (typeof config.dataDir === 'string' && config.dataDir.trim()) return config.dataDir.trim()
  if (process.env.DSH_CHANNEL_MANAGER_DATA_DIR) return process.env.DSH_CHANNEL_MANAGER_DATA_DIR
  return join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'storages', 'channel-manager')
}

function emptyState() {
  return { version: VERSION, tests: [], manualQuotas: {}, plans: {}, order: [] }
}

/**
 * One manually recorded membership plan for a channel:
 * { tier, fee, currency, allowance }. `allowance` is the included monthly
 * usage (same currency as the fee) when known; null means "not stated".
 */
function normalizePlan(raw) {
  if (!raw || typeof raw !== 'object') return null
  const tier = typeof raw.tier === 'string' ? raw.tier.trim().slice(0, 80) : ''
  const fee = Number(raw.fee)
  if (!Number.isFinite(fee) || fee <= 0 || fee > 1e7) return null
  const currency = raw.currency === 'CNY' ? 'CNY' : 'USD'
  let allowance = null
  if (raw.allowance !== null && raw.allowance !== undefined && raw.allowance !== '') {
    const value = Number(raw.allowance)
    if (!Number.isFinite(value) || value <= 0 || value > 1e9) return null
    allowance = value
  }
  const allowanceCurrency = raw.allowanceCurrency === 'CNY' || raw.allowanceCurrency === 'USD'
    ? raw.allowanceCurrency
    : currency
  let startedAt = null
  if (typeof raw.startedAt === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.startedAt.trim())) {
    const date = raw.startedAt.trim()
    if (!Number.isNaN(Date.parse(`${date}T00:00:00Z`))) startedAt = date
  }
  return {
    tier,
    fee,
    currency,
    allowance,
    allowanceCurrency: allowance === null ? null : allowanceCurrency,
    startedAt,
    updatedAt: Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : 0,
  }
}

function normalizeManualQuota(raw) {
  if (!raw || typeof raw !== 'object') return null
  const remaining = Number(raw.remaining)
  if (!Number.isFinite(remaining) || remaining < 0) return null
  const total = raw.total === null || raw.total === undefined || raw.total === '' ? null : Number(raw.total)
  if (total !== null && (!Number.isFinite(total) || total <= 0)) return null
  const units = ['Credits', 'CNY', 'USD', 'requests', 'tokens']
  return {
    remaining,
    total,
    unit: units.includes(raw.unit) ? raw.unit : 'Credits',
    resetsAt: typeof raw.resetsAt === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.resetsAt) ? raw.resetsAt : null,
    note: typeof raw.note === 'string' ? raw.note.slice(0, 200) : '',
    updatedAt: Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : 0,
  }
}

function normalizeState(raw) {
  if (!raw || typeof raw !== 'object') return emptyState()
  const tests = Array.isArray(raw.tests)
    ? raw.tests
      .filter(item => item && typeof item === 'object')
      .map(item => {
        // `preview` was written by an earlier build; never keep model output
        // in derived state. Drop it (and any other future unknown fields)
        // when loading the store.
        const { preview: _preview, ...rest } = item
        return rest
      })
    : []
  const manualQuotas = {}
  if (raw.manualQuotas && typeof raw.manualQuotas === 'object' && !Array.isArray(raw.manualQuotas)) {
    for (const [provider, value] of Object.entries(raw.manualQuotas)) {
      const normalized = normalizeManualQuota(value)
      if (normalized) manualQuotas[provider] = normalized
    }
  }
  const plans = {}
  if (raw.plans && typeof raw.plans === 'object' && !Array.isArray(raw.plans)) {
    for (const [provider, value] of Object.entries(raw.plans)) {
      const normalized = normalizePlan(value)
      if (normalized) plans[provider] = normalized
    }
  }
  const order = Array.isArray(raw.order)
    ? [...new Set(raw.order
      .filter(id => typeof id === 'string' && id.trim())
      .map(id => id.trim()))].slice(0, 500)
    : []
  return { version: VERSION, tests: tests.slice(0, MAX_TESTS), manualQuotas, plans, order }
}

function clone(value) {
  return JSON.parse(JSON.stringify(value))
}

/**
 * Tiny JSON store for derived, non-secret state (currently: latest speed-test
 * result per provider+model). Writes are serialized and atomic; failures in
 * persistence never break the calling operation.
 */
export function createChannelStore({ dir } = {}) {
  if (!dir) throw new Error('channel store requires a data directory')
  const file = join(dir, 'state.json')
  let state = null
  let tail = Promise.resolve()

  async function load() {
    if (state !== null) return state
    try {
      const raw = await readFile(file, 'utf8')
      const parsed = JSON.parse(raw)
      state = normalizeState(parsed)
      if (JSON.stringify(parsed) !== JSON.stringify(state)) {
        // Drop legacy fields (such as the old `preview`) from disk too.
        await persist()
      }
    } catch {
      state = emptyState()
    }
    return state
  }

  function persist() {
    const snapshot = JSON.stringify(state, null, 2)
    tail = tail.then(async () => {
      await mkdir(dir, { recursive: true })
      const tmp = `${file}.tmp-${process.pid}`
      await writeFile(tmp, snapshot, { mode: 0o600 })
      await rename(tmp, file)
    }).catch(() => {})
    return tail
  }

  return {
    async read() {
      return clone(await load())
    },

    async recordTest(result) {
      const current = await load()
      const tests = current.tests.filter(item =>
        !(item && item.provider === result.provider && item.model === result.model))
      tests.unshift(result)
      current.tests = tests.slice(0, MAX_TESTS)
      await persist()
      return clone(result)
    },

    async removeProvider(provider) {
      const current = await load()
      const before = current.tests.length
      current.tests = current.tests.filter(item => item && item.provider !== provider)
      const hadManual = Object.prototype.hasOwnProperty.call(current.manualQuotas, provider)
      if (hadManual) delete current.manualQuotas[provider]
      const hadPlan = Object.prototype.hasOwnProperty.call(current.plans, provider)
      if (hadPlan) delete current.plans[provider]
      const beforeOrder = current.order.length
      current.order = current.order.filter(id => id !== provider)
      if (current.tests.length !== before || hadManual || hadPlan || current.order.length !== beforeOrder) await persist()
    },

    async setOrder(order) {
      const current = await load()
      current.order = Array.isArray(order)
        ? [...new Set(order
          .filter(id => typeof id === 'string' && id.trim())
          .map(id => id.trim()))].slice(0, 500)
        : []
      await persist()
      return clone(current.order)
    },

    async setManualQuota(provider, record) {
      const current = await load()
      const normalized = normalizeManualQuota(record)
      if (!normalized) throw new Error('invalid manual quota')
      current.manualQuotas[provider] = normalized
      await persist()
      return clone(normalized)
    },

    async removeManualQuota(provider) {
      const current = await load()
      if (Object.prototype.hasOwnProperty.call(current.manualQuotas, provider)) {
        delete current.manualQuotas[provider]
        await persist()
      }
    },

    async setPlan(provider, record) {
      const current = await load()
      const normalized = normalizePlan(record)
      if (!normalized) throw new Error('invalid plan')
      normalized.updatedAt = Date.now()
      current.plans[provider] = normalized
      await persist()
      return clone(normalized)
    },

    async removePlan(provider) {
      const current = await load()
      if (Object.prototype.hasOwnProperty.call(current.plans, provider)) {
        delete current.plans[provider]
        await persist()
      }
    },
  }
}
