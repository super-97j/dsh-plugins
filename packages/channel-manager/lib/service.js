import {
  newApiOrigin,
  queryDeepSeekAccountBalance,
  queryDeepSeekOfficialBalance,
  queryMiniMaxQuota,
  queryNewApiQuota,
  queryOllamaCloudQuota,
  queryOpenCodeGoQuota,
} from './quotas.js'
import { computeDayUsage, computeMonthUsage, computeRangeUsage, dayKeyOf, USD_CNY } from './usage.js'
import {
  ChannelError,
  buildNextProvider,
  cleanLabel,
  containsExpression,
  deriveEnvName,
  errorMessage,
  isRecord,
  modelsFromConfig,
  redactSecrets,
  truncate,
  validateBaseURL,
  validateEnvName,
  validateKeyValue,
  validateProviderId,
} from './util.js'

const PI_AI_PACKAGE = '@deepseek-ai/dsh-llm-pi-ai'
const TEST_PROMPT = 'Reply with exactly: OK'
const MAX_OUTPUT_TOKENS = 64

function withTimeout(promise, ms, fallback) {
  let timer
  const timeout = new Promise(resolve => {
    timer = setTimeout(() => resolve(fallback), ms)
    timer.unref?.()
  })
  return Promise.race([Promise.resolve(promise), timeout]).finally(() => clearTimeout(timer))
}

function findPiEntry(editor) {
  if (!editor?.entries) return undefined
  const entries = editor.entries()
  return entries.find(entry =>
    entry?.options?.name === PI_AI_PACKAGE
    && entry?.options?.id === 'llm-pi-ai')
    ?? entries.find(entry => entry?.options?.name === PI_AI_PACKAGE)
}

function readPiConfig(editor) {
  if (!editor) return { entry: undefined, config: {}, providers: {}, editable: false }
  const entry = findPiEntry(editor)
  if (!entry) return { entry: undefined, config: {}, providers: {}, editable: false }
  const config = isRecord(entry.options?.config) ? entry.options.config : {}
  return {
    entry,
    config,
    providers: isRecord(config.providers) ? config.providers : {},
    editable: true,
  }
}

function normalizeCatalogModels(list) {
  if (!Array.isArray(list)) return []
  const models = []
  for (const raw of list) {
    if (!isRecord(raw) || typeof raw.id !== 'string' || !raw.id) continue
    const model = {
      id: raw.id,
      name: cleanLabel(raw.name, 120) || raw.id,
    }
    if (typeof raw.description === 'string' && raw.description.trim()) {
      model.description = truncate(raw.description.trim(), 180)
    }
    if (Number.isInteger(raw.contextWindow) && raw.contextWindow > 0) model.contextWindow = raw.contextWindow
    if (Number.isInteger(raw.maxTokens) && raw.maxTokens > 0) model.maxTokens = raw.maxTokens
    if (isRecord(raw.reasoning) && Array.isArray(raw.reasoning.efforts)) {
      const efforts = raw.reasoning.efforts
        .filter(effort => isRecord(effort) && typeof effort.id === 'string' && effort.id)
        .map(effort => ({
          id: effort.id,
          name: cleanLabel(effort.name, 60) || effort.id,
          ...(typeof effort.description === 'string' && effort.description ? { description: truncate(effort.description, 120) } : {}),
        }))
      if (efforts.length > 0) {
        model.reasoning = {
          efforts,
          ...(typeof raw.reasoning.defaultEffort === 'string' && raw.reasoning.defaultEffort
            ? { defaultEffort: raw.reasoning.defaultEffort }
            : {}),
        }
      }
    }
    models.push(model)
  }
  return models
}

function enrichModels(models, rawModels) {
  if (!Array.isArray(rawModels) || rawModels.length === 0) return models
  const byId = new Map(rawModels.filter(isRecord).map(model => [model.id, model]))
  return models.map(model => {
    const raw = byId.get(model.id)
    if (!raw) return model
    const out = { ...model }
    if (!out.contextWindow && Number.isInteger(raw.contextWindow) && raw.contextWindow > 0) out.contextWindow = raw.contextWindow
    if (!out.maxTokens && Number.isInteger(raw.maxTokens) && raw.maxTokens > 0) out.maxTokens = raw.maxTokens
    if (!out.reasoning && isRecord(raw.reasoningEfforts)) {
      const efforts = Object.entries(raw.reasoningEfforts)
        .filter(([id]) => typeof id === 'string' && id)
        .map(([id, value]) => ({
          id,
          name: typeof value === 'string' && value ? value : id,
        }))
      if (efforts.length > 0) {
        const off = efforts.find(effort => effort.id === 'off')
        out.reasoning = { efforts, ...(off ? { defaultEffort: off.id } : {}) }
      }
    }
    return out
  })
}

function editableSnapshot(raw, models) {
  const ownModels = Array.isArray(raw.models) ? raw.models.filter(isRecord) : []
  const sourceModels = ownModels.length > 0
    ? ownModels.map(model => ({
        id: typeof model.id === 'string' ? model.id : '',
        name: typeof model.name === 'string' ? model.name : '',
        contextWindow: Number.isInteger(model.contextWindow) ? model.contextWindow : null,
        maxTokens: Number.isInteger(model.maxTokens) ? model.maxTokens : null,
      }))
    : models.map(model => ({
        id: model.id,
        name: model.name || model.id,
        contextWindow: Number.isInteger(model.contextWindow) ? model.contextWindow : null,
        maxTokens: Number.isInteger(model.maxTokens) ? model.maxTokens : null,
      }))
  return {
    displayName: typeof raw.displayName === 'string' ? raw.displayName : '',
    api: typeof raw.api === 'string' ? raw.api : '',
    baseURL: typeof raw.baseURL === 'string' ? raw.baseURL : '',
    apiKeyEnv: typeof raw.apiKeyEnv === 'string' ? raw.apiKeyEnv : '',
    models: sourceModels.filter(model => model.id),
  }
}

async function describeCredential(credentials, provider, raw) {
  const apiKeyEnv = typeof raw.apiKeyEnv === 'string' && raw.apiKeyEnv.trim() ? raw.apiKeyEnv.trim() : ''
  if (apiKeyEnv) {
    if (!credentials?.describe) {
      return { kind: 'env', ref: apiKeyEnv, configured: false, source: null, writable: false, masked: null }
    }
    try {
      const info = await credentials.describe(apiKeyEnv)
      return {
        kind: 'env',
        ref: apiKeyEnv,
        configured: Boolean(info?.configured),
        source: typeof info?.source === 'string' ? info.source : null,
        writable: info?.writable !== false,
        masked: typeof info?.masked === 'string' ? info.masked : null,
      }
    } catch (error) {
      return {
        kind: 'env',
        ref: apiKeyEnv,
        configured: false,
        source: null,
        writable: false,
        masked: null,
        error: errorMessage(error),
      }
    }
  }
  if (credentials?.describeRecord) {
    try {
      const record = await credentials.describeRecord(`llm-pi-ai/${provider}`)
      if (record?.configured) {
        return {
          kind: 'record',
          ref: `llm-pi-ai/${provider}`,
          configured: true,
          recordKind: typeof record.kind === 'string' ? record.kind : null,
          writable: record.writable !== false,
        }
      }
    } catch {
      // A missing/unsupported record is just "not logged in through a record".
    }
  }
  return { kind: 'none', configured: false, writable: false }
}

/**
 * Current billing cycle of a monthly plan: the latest monthly anniversary of
 * `startedAt` on or before `dayKey`, plus the next anniversary (next reset).
 */
export function cycleBoundsOf(startedAt, dayKey) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(startedAt || ''))
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dayKey || ''))
  if (!m || !d) return { from: dayKey, next: dayKey }
  const anniversaryDay = (year, month) => Math.min(Number(m[3]), new Date(year, month, 0).getDate())
  let year = Number(d[1])
  let month = Number(d[2])
  if (Number(d[3]) < anniversaryDay(year, month)) {
    month -= 1
    if (month === 0) { month = 12; year -= 1 }
  }
  const from = `${year}-${String(month).padStart(2, '0')}-${String(anniversaryDay(year, month)).padStart(2, '0')}`
  let nextYear = year
  let nextMonth = month + 1
  if (nextMonth === 13) { nextMonth = 1; nextYear += 1 }
  const next = `${nextYear}-${String(nextMonth).padStart(2, '0')}-${String(anniversaryDay(nextYear, nextMonth)).padStart(2, '0')}`
  return { from, next }
}

export function createChannelManager(ctx, { store, config = {} } = {}) {
  const timeoutValue = Number(config?.testTimeoutMs)
  const testTimeoutMs = Number.isFinite(timeoutValue)
    ? Math.min(120_000, Math.max(5_000, Math.round(timeoutValue)))
    : 45_000

  function requireEditor() {
    const editor = ctx.get('configEditor')
    if (!editor?.edit || !editor?.entries) {
      throw new ChannelError('当前 profile 没有可用的配置编辑器，无法修改渠道', 503, 'NO_CONFIG_EDITOR')
    }
    return editor
  }

  function requireEntry() {
    const editor = requireEditor()
    const pi = readPiConfig(editor)
    if (!pi.entry) throw new ChannelError('没有找到 llm-pi-ai 配置行，无法修改自定义渠道', 503, 'NO_PI_AI')
    return { editor, ...pi }
  }

  let usageCache = { at: 0, value: null }

  function emptyUsage() {
    return { available: false, day: null, currency: '', symbol: '', byProvider: {} }
  }

  /**
   * Today's consumption per provider, computed from the Session logs by this
   * plugin itself (see lib/usage.js): DeepSeek models at DeepSeek's official
   * list price with peak/off-peak, plus a small table for the other models
   * this profile routes to. Amounts are in CNY.
   */
  async function usageSummary({ fresh = false } = {}) {
    const now = Date.now()
    if (!fresh && usageCache.value && now - usageCache.at < 15_000) return usageCache.value
    try {
      const day = dayKeyOf(now)
      const monthKey = day.slice(0, 7)
      const byProvider = computeDayUsage({ dayKey: day })
      let monthByProvider = {}
      try {
        monthByProvider = computeMonthUsage({ monthKey })
      } catch {
        monthByProvider = {}
      }
      // Cumulative list price since each plan's start date, plus the current
      // billing cycle's list price (latest monthly anniversary → today).
      const since = {}
      const cycle = {}
      try {
        const stored = store?.read ? await store.read() : null
        const plans = isRecord(stored?.plans) ? stored.plans : {}
        const ranges = new Map()
        const rangeFor = (from) => {
          if (!ranges.has(from)) ranges.set(from, computeRangeUsage({ fromDay: from, toDay: day }))
          return ranges.get(from)
        }
        for (const [provider, plan] of Object.entries(plans)) {
          const startedAt = typeof plan?.startedAt === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(plan.startedAt)
            ? plan.startedAt
            : null
          if (!startedAt) continue
          const row = rangeFor(startedAt)[provider]
          since[provider] = {
            from: startedAt,
            cost: Number(row?.cost) || 0,
            calls: Number(row?.calls) || 0,
            tokens: Number(row?.tokens) || 0,
          }
          const bounds = cycleBoundsOf(startedAt, day)
          const cycleRow = rangeFor(bounds.from)[provider]
          cycle[provider] = {
            from: bounds.from,
            next: bounds.next,
            cost: Number(cycleRow?.cost) || 0,
            calls: Number(cycleRow?.calls) || 0,
            tokens: Number(cycleRow?.tokens) || 0,
          }
        }
      } catch {
        // Cumulative payback data is best-effort; the rest of the snapshot stands.
      }
      const value = {
        available: true,
        day,
        currency: 'CNY',
        symbol: '¥',
        rates: { USD: 1, CNY: USD_CNY },
        byProvider,
        month: { key: monthKey, byProvider: monthByProvider },
        since,
        cycle,
      }
      usageCache = { at: now, value }
      return value
    } catch {
      const value = emptyUsage()
      usageCache = { at: now, value }
      return value
    }
  }

  async function state({ freshUsage = false } = {}) {
    const llm = ctx.get('llm')
    let registered = []
    let registeredError = null
    try {
      if (llm?.listProviders) registered = llm.listProviders() ?? []
    } catch (error) {
      registeredError = errorMessage(error)
    }
    const registeredIds = new Set(registered.map(item => item.id))
    const registeredById = new Map(registered.map(item => [item.id, item]))
    let pi
    try {
      pi = readPiConfig(ctx.get('configEditor'))
    } catch {
      pi = { entry: undefined, config: {}, providers: {}, editable: false }
    }
    const credentials = ctx.get('credentials')

    let catalog = null
    const modelController = ctx.get('modelController')
    if (modelController?.catalog) {
      try {
        catalog = await withTimeout(modelController.catalog(), 5000, null)
      } catch {
        catalog = null
      }
    }
    const groups = new Map((catalog?.groups ?? []).filter(isRecord).map(group => [group.id, group]))
    const failures = new Map((catalog?.failures ?? []).filter(isRecord).map(failure => [failure.id, failure]))

    let defaultSelection = null
    try {
      defaultSelection = ctx.get('agentDefaultModel')?.currentSelection?.() ?? null
    } catch {
      defaultSelection = null
    }
    if (!defaultSelection && isRecord(catalog?.default)) defaultSelection = catalog.default
    if (isRecord(defaultSelection)) {
      defaultSelection = {
        provider: typeof defaultSelection.provider === 'string' ? defaultSelection.provider : '',
        model: typeof defaultSelection.model === 'string' ? defaultSelection.model : '',
        ...(typeof defaultSelection.reasoningEffort === 'string' && defaultSelection.reasoningEffort
          ? { reasoningEffort: defaultSelection.reasoningEffort }
          : {}),
      }
    } else {
      defaultSelection = null
    }

    const channels = []

    for (const [id, raw] of Object.entries(pi.providers)) {
      if (!isRecord(raw)) continue
      const group = groups.get(id)
      let models = normalizeCatalogModels(group?.models)
      if (models.length === 0) models = modelsFromConfig(raw.models)
      if (models.length === 0 && llm?.listModels && registeredIds.has(id)) {
        try {
          const listed = await withTimeout(Promise.resolve(llm.listModels(id)), 3500, null)
          if (Array.isArray(listed)) models = normalizeCatalogModels(listed)
        } catch {
          // Model listing is best-effort; the channel still renders.
        }
      }
      models = enrichModels(models, raw.models)
      channels.push({
        id,
        name: cleanLabel(raw.displayName, 120) || cleanLabel(group?.name, 120) || cleanLabel(registeredById.get(id)?.name, 120) || id,
        source: 'pi-ai',
        managed: Boolean(pi.editable),
        locked: containsExpression(raw),
        registered: registeredIds.has(id),
        models,
        modelError: typeof failures.get(id)?.message === 'string' ? truncate(failures.get(id).message, 300) : null,
        credential: await describeCredential(credentials, id, raw),
        api: typeof raw.api === 'string' ? raw.api : '',
        baseURL: typeof raw.baseURL === 'string' ? raw.baseURL : '',
        config: editableSnapshot(raw, models),
      })
    }

    for (const info of registered) {
      if (!info || typeof info.id !== 'string' || pi.providers[info.id] !== undefined) continue
      const group = groups.get(info.id)
      let models = normalizeCatalogModels(group?.models)
      if (models.length === 0 && llm?.listModels) {
        try {
          const listed = await withTimeout(Promise.resolve(llm.listModels(info.id)), 3500, null)
          if (Array.isArray(listed)) models = normalizeCatalogModels(listed)
        } catch {
          // Best-effort only.
        }
      }
      channels.push({
        id: info.id,
        name: cleanLabel(info.name, 120) || cleanLabel(group?.name, 120) || info.id,
        source: 'native',
        managed: false,
        locked: false,
        registered: true,
        models,
        modelError: typeof failures.get(info.id)?.message === 'string' ? truncate(failures.get(info.id).message, 300) : null,
        credential: await describeCredential(credentials, info.id, {}),
        api: '',
        baseURL: '',
        config: null,
      })
    }

    let tests = []
    let order = []
    let plans = {}
    if (store?.read) {
      try {
        const stored = await store.read()
        tests = stored.tests
        order = Array.isArray(stored.order) ? stored.order : []
        plans = isRecord(stored.plans) ? stored.plans : {}
      } catch {
        tests = []
      }
    }

    channels.sort((a, b) => {
      const aDefault = a.id === defaultSelection?.provider
      const bDefault = b.id === defaultSelection?.provider
      if (aDefault !== bDefault) return aDefault ? -1 : 1
      if (a.managed !== b.managed) return a.managed ? -1 : 1
      return a.name.localeCompare(b.name, 'zh-Hans-CN') || a.id.localeCompare(b.id)
    })

    // A user-defined order wins; channels that are not listed yet (new ones)
    // keep the default ordering and land after the ordered ones.
    if (order.length > 0) {
      const rank = new Map(order.map((id, index) => [id, index]))
      channels.sort((a, b) => {
        const ra = rank.has(a.id) ? rank.get(a.id) : Number.MAX_SAFE_INTEGER
        const rb = rank.has(b.id) ? rank.get(b.id) : Number.MAX_SAFE_INTEGER
        return ra - rb
      })
    }

    return {
      default: defaultSelection,
      channels,
      tests,
      plans,
      usage: await usageSummary({ fresh: freshUsage }),
      meta: {
        llmAvailable: Boolean(llm),
        configEditable: Boolean(pi.editable),
        registeredError,
        testTimeoutMs,
        serverTime: Date.now(),
      },
    }
  }

  let quotaCache = { at: 0, value: null }
  let accountBalanceCache = { at: 0, value: null }
  function invalidateQuotaCache() {
    quotaCache = { at: 0, value: null }
  }

  async function resolveCredentialValue(ref) {
    const name = typeof ref === 'string' ? ref.trim() : ''
    if (!name) return null
    try {
      const hit = await ctx.get('credentials')?.resolve?.(name)
      if (typeof hit?.value === 'string' && hit.value.trim()) return hit.value.trim()
    } catch {
      // A missing credential is reported by the caller as not-configured.
    }
    return null
  }

  function deepSeekOfficialCredentialRef() {
    try {
      const entries = ctx.get('configEditor')?.entries?.() ?? []
      const entry = entries.find(item => item?.options?.name === '@deepseek-ai/dsh-llm-deepseek-api-key')
        ?? entries.find(item => item?.options?.name === '@deepseek-ai/dsh-llm-deepseek')
      const config = isRecord(entry?.options?.config) ? entry.options.config : {}
      if (typeof config.apiKeyEnv === 'string' && config.apiKeyEnv.trim()) return config.apiKeyEnv.trim()
    } catch {
      // Fall back to the adapter's conventional reference below.
    }
    return 'DEEPSEEK_API_KEY'
  }

  function quotaDisabled(provider, source, errorCode, status = 'not-configured') {
    return { provider, source, status, windows: [], errorCode, fetchedAt: Date.now() }
  }

  async function quotaForChannel(channel, manual) {
    const provider = channel.id
    let result
    if (provider === 'minimax-cn' || provider === 'minimax') {
      const source = 'minimax'
      const ref = channel.credential?.kind === 'env' ? channel.credential.ref : 'MINIMAX_CN_API_KEY'
      const key = await resolveCredentialValue(ref) ?? await resolveCredentialValue('MINIMAX_CN_API_KEY') ?? await resolveCredentialValue('MINIMAX_API_KEY')
      result = key ? await queryMiniMaxQuota(key) : quotaDisabled(provider, source, 'not-configured')
      result.provider = provider
      result.source = source
    } else if (provider === 'opencode-go') {
      const source = 'opencode-go'
      const ref = channel.credential?.kind === 'env' ? channel.credential.ref : 'OPENCODE_GO_API_KEY'
      const key = await resolveCredentialValue(ref) ?? await resolveCredentialValue('OPENCODE_GO_API_KEY') ?? await resolveCredentialValue('OPENCODE_API_KEY')
      result = key ? await queryOpenCodeGoQuota(key) : quotaDisabled(provider, source, 'not-configured')
      result.provider = provider
      result.source = source
    } else if (provider === 'deepseek-official') {
      const source = 'deepseek-balance'
      const key = await resolveCredentialValue(deepSeekOfficialCredentialRef()) ?? await resolveCredentialValue('DEEPSEEK_API_KEY')
      result = key ? await queryDeepSeekOfficialBalance(key) : quotaDisabled(provider, source, 'not-configured')
      result.provider = provider
      result.source = source
    } else if (provider === 'deepseek-account') {
      result = await queryDeepSeekAccountBalance(ctx.get('deepseekAccount'))
      result.provider = provider
    } else if (provider === 'ollama') {
      const source = 'ollama-cloud'
      const ref = channel.credential?.kind === 'env' ? channel.credential.ref : 'OLLAMA_API_KEY'
      const key = await resolveCredentialValue(ref) ?? await resolveCredentialValue('OLLAMA_API_KEY')
      result = key ? await queryOllamaCloudQuota(key) : quotaDisabled(provider, source, 'not-configured')
      result.provider = provider
      result.source = source
    } else if (provider === 'fxapi' || (provider !== 'nexus' && channel.baseURL && newApiOrigin(channel.baseURL))) {
      // new-api style relays expose the token quota at /api/usage/token.
      const source = 'new-api'
      const ref = channel.credential?.kind === 'env' ? channel.credential.ref : ''
      const key = ref ? await resolveCredentialValue(ref) : null
      let attempt = null
      if (key) attempt = await queryNewApiQuota(key, channel.baseURL, provider)
      if (provider === 'fxapi') {
        result = attempt ?? quotaDisabled(provider, source, 'not-configured')
      } else {
        // Only surface a quota when the relay actually speaks the new-api shape.
        result = attempt && attempt.status === 'ok'
          ? attempt
          : quotaDisabled(provider, 'none', 'unsupported', 'unsupported')
      }
      result.provider = provider
    } else {
      result = quotaDisabled(provider, 'none', 'unsupported', 'unsupported')
    }
    if (manual) result.manual = manual
    return result
  }

  async function quotas({ force = false } = {}) {
    const cacheMs = 60_000
    if (!force && quotaCache.value && Date.now() - quotaCache.at < cacheMs) return quotaCache.value
    const current = await state()
    let manual = {}
    try {
      if (store?.read) manual = (await store.read()).manualQuotas || {}
    } catch {
      manual = {}
    }
    const entries = await Promise.all((current.channels || []).map(async channel => {
      try {
        return await quotaForChannel(channel, manual[channel.id] || null)
      } catch {
        return quotaDisabled(channel.id, 'none', 'unknown', 'error')
      }
    }))
    const map = {}
    for (const entry of entries) map[entry.provider] = entry
    const snapshot = { at: Date.now(), quotas: map }
    quotaCache = { at: snapshot.at, value: snapshot }
    return snapshot
  }

  /**
   * Remaining balance of the signed-in DeepSeek account wallet (the
   * "DeepSeek Account" route), shown separately from membership plans.
   */
  async function accountBalance({ fresh = false } = {}) {
    const now = Date.now()
    if (!fresh && accountBalanceCache.value && now - accountBalanceCache.at < 30_000) {
      return accountBalanceCache.value
    }
    let value = null
    try {
      const quota = await queryDeepSeekAccountBalance(ctx.get('deepseekAccount'))
      if (quota?.status === 'ok') {
        const win = (quota.windows || []).find(w => w && w.unit === 'currency' && Number.isFinite(Number(w.remaining)))
        if (win) {
          value = {
            provider: 'deepseek-account',
            remaining: Number(win.remaining),
            currency: win.currency === 'USD' ? 'USD' : 'CNY',
            ...(Number.isFinite(Number(win.grantedBalance)) ? { granted: Number(win.grantedBalance) } : {}),
            ...(Number.isFinite(Number(win.toppedUpBalance)) ? { toppedUp: Number(win.toppedUpBalance) } : {}),
          }
        }
      }
    } catch {
      value = null
    }
    accountBalanceCache = { at: now, value }
    return value
  }

  async function saveManualQuota(input) {
    if (!isRecord(input)) throw new ChannelError('请求格式无效')
    const provider = validateProviderId(input.provider)
    if (!store?.setManualQuota) throw new ChannelError('状态存储不可用', 503)
    const current = await state()
    if (!current.channels.some(channel => channel.id === provider)) {
      throw new ChannelError(`找不到渠道「${provider}」`, 404)
    }
    const remaining = Number(input.remaining)
    if (!Number.isFinite(remaining) || remaining < 0) throw new ChannelError('剩余额度必须是非负数')
    const total = input.total === null || input.total === undefined || input.total === ''
      ? null
      : Number(input.total)
    if (total !== null && (!Number.isFinite(total) || total <= 0)) throw new ChannelError('总额度必须是正数')
    if (total !== null && remaining > total) throw new ChannelError('剩余额度不能大于总额度')
    const units = ['Credits', 'CNY', 'USD', 'requests', 'tokens']
    const unit = units.includes(input.unit) ? input.unit : 'Credits'
    let resetsAt = null
    if (typeof input.resetsAt === 'string' && input.resetsAt.trim()) {
      const date = input.resetsAt.trim()
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) {
        throw new ChannelError('重置日期格式应为 YYYY-MM-DD')
      }
      resetsAt = date
    }
    const note = typeof input.note === 'string' ? cleanLabel(input.note, 200) : ''
    const manual = await store.setManualQuota(provider, { remaining, total, unit, resetsAt, note, updatedAt: Date.now() })
    invalidateQuotaCache()
    return { provider, manual }
  }

  async function clearManualQuota(input) {
    if (!isRecord(input)) throw new ChannelError('请求格式无效')
    const provider = validateProviderId(input.provider)
    if (!store?.removeManualQuota) throw new ChannelError('状态存储不可用', 503)
    await store.removeManualQuota(provider)
    invalidateQuotaCache()
    return { provider, manual: null }
  }

  /**
   * Record (or replace) the membership plan of one channel: tier name,
   * monthly fee, currency and the included monthly usage when known.
   */
  async function savePlan(input) {
    if (!isRecord(input)) throw new ChannelError('请求格式无效')
    const provider = validateProviderId(input.provider)
    if (!store?.setPlan) throw new ChannelError('状态存储不可用', 503)
    const current = await state()
    if (!current.channels.some(channel => channel.id === provider)) {
      throw new ChannelError(`找不到渠道「${provider}」`, 404)
    }
    const fee = Number(input.fee)
    if (!Number.isFinite(fee) || fee <= 0 || fee > 1e7) throw new ChannelError('会员费必须是正数')
    const currency = input.currency === 'CNY' ? 'CNY' : 'USD'
    let allowance = null
    if (input.allowance !== null && input.allowance !== undefined && input.allowance !== '') {
      allowance = Number(input.allowance)
      if (!Number.isFinite(allowance) || allowance <= 0 || allowance > 1e9) throw new ChannelError('每月额度必须是正数')
    }
    const tier = typeof input.tier === 'string' ? cleanLabel(input.tier, 80) : ''
    const allowanceCurrency = input.allowanceCurrency === 'CNY' || input.allowanceCurrency === 'USD'
      ? input.allowanceCurrency
      : currency
    let startedAt = null
    if (typeof input.startedAt === 'string' && input.startedAt.trim()) {
      const date = input.startedAt.trim()
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) {
        throw new ChannelError('开通日期格式应为 YYYY-MM-DD')
      }
      startedAt = date
    }
    const plan = await store.setPlan(provider, {
      tier, fee, currency, allowance, allowanceCurrency, startedAt, updatedAt: Date.now(),
    })
    // The cached usage snapshot embeds per-plan since-start totals.
    usageCache = { at: 0, value: null }
    return { provider, plan }
  }

  async function clearPlan(input) {
    if (!isRecord(input)) throw new ChannelError('请求格式无效')
    const provider = validateProviderId(input.provider)
    if (!store?.removePlan) throw new ChannelError('状态存储不可用', 503)
    await store.removePlan(provider)
    usageCache = { at: 0, value: null }
    return { provider, plan: null }
  }

  /** Persist the channel list order (array of provider ids). */
  async function setOrder(input) {
    if (!isRecord(input) || !Array.isArray(input.order)) throw new ChannelError('请求格式无效')
    if (!store?.setOrder) throw new ChannelError('状态存储不可用', 503)
    const current = await state()
    const known = new Set(current.channels.map(channel => channel.id))
    const ordered = []
    for (const value of input.order) {
      if (typeof value !== 'string') continue
      const id = value.trim()
      if (!id || !known.has(id) || ordered.includes(id)) continue
      ordered.push(id)
    }
    // Append channels missing from the submitted list so nothing is lost.
    for (const channel of current.channels) {
      if (!ordered.includes(channel.id)) ordered.push(channel.id)
    }
    await store.setOrder(ordered)
    return { state: await state(), order: ordered }
  }

  async function setDefault(input) {
    if (!isRecord(input)) throw new ChannelError('请求格式无效')
    const provider = typeof input.provider === 'string' ? input.provider.trim() : ''
    const model = typeof input.model === 'string' ? input.model.trim() : ''
    if (!provider || !model) throw new ChannelError('缺少渠道或模型')
    const requestedEffort = typeof input.reasoningEffort === 'string' ? input.reasoningEffort.trim() : ''

    const llm = ctx.get('llm')
    if (!llm?.resolveModelInfo) throw new ChannelError('LLM 服务不可用', 503)
    let info = null
    try {
      info = await withTimeout(Promise.resolve(llm.resolveModelInfo(provider, model)), 6000, null)
    } catch (error) {
      throw new ChannelError(`模型不可用：${errorMessage(error)}`, 400)
    }
    const supported = info?.reasoning?.efforts?.map(effort => effort.id) ?? []
    let effort = requestedEffort
    if (effort && supported.length > 0 && !supported.includes(effort)) {
      throw new ChannelError(`该模型不支持思考等级「${effort}」`)
    }
    if (effort && supported.length === 0) {
      throw new ChannelError('该模型没有声明思考等级，请留空后再设置默认模型')
    }
    if (!effort && supported.length > 0) {
      const fallback = info.reasoning.defaultEffort
      if (typeof fallback === 'string' && supported.includes(fallback)) effort = fallback
    }

    const defaultModel = ctx.get('agentDefaultModel')
    if (!defaultModel?.saveSelection) throw new ChannelError('默认模型服务不可用', 503)
    await defaultModel.saveSelection({
      provider,
      model,
      ...(effort ? { reasoningEffort: effort } : {}),
    })
    return { state: await state() }
  }

  async function saveChannel(input, { allowKey = true } = {}) {
    if (!isRecord(input)) throw new ChannelError('请求格式无效')
    const mode = input.mode === 'create' ? 'create' : 'edit'
    const provider = validateProviderId(input.provider)
    const { editor, providers } = requireEntry()
    const existing = providers[provider]

    if (mode === 'create' && existing !== undefined) {
      throw new ChannelError(`渠道标识「${provider}」已存在，请换一个标识`, 409)
    }
    if (mode === 'edit' && existing === undefined) {
      throw new ChannelError(`找不到可编辑的自定义渠道「${provider}」`, 404)
    }
    if (mode === 'create') {
      let registeredIds = new Set()
      try {
        registeredIds = new Set((ctx.get('llm')?.listProviders?.() ?? []).map(item => item.id))
      } catch {
        // An unavailable registry will reject the save in the adapter anyway.
      }
      if (registeredIds.has(provider)) {
        throw new ChannelError(`路由「${provider}」已被内置渠道或其他插件占用`, 409)
      }
    }
    if (isRecord(existing) && containsExpression(existing)) {
      throw new ChannelError('该渠道的配置包含 !!js 表达式，请直接在 cordis.patch.yml 中修改', 409)
    }

    let submission = { ...input }
    delete submission.key

    let key = null
    if (allowKey && typeof input.key === 'string' && input.key.trim() !== '') {
      key = validateKeyValue(input.key)
    }
    let envName = ''
    if (submission.apiKeyEnv !== undefined) {
      envName = typeof submission.apiKeyEnv === 'string' ? submission.apiKeyEnv.trim() : ''
    } else if (isRecord(existing) && typeof existing.apiKeyEnv === 'string') {
      envName = existing.apiKeyEnv.trim()
    }
    if (key) {
      if (!envName && mode === 'create') envName = deriveEnvName(provider)
      if (!envName) {
        throw new ChannelError('要保存 API Key，请先填写密钥引用（apiKeyEnv）')
      }
      envName = validateEnvName(envName)
      submission = { ...submission, apiKeyEnv: envName }
      if (!ctx.get('credentials')?.set) {
        throw new ChannelError('凭据服务不可用，无法保存 API Key', 503)
      }
    } else if (envName) {
      validateEnvName(envName)
    } else if (mode === 'create' && submission.apiKeyEnv === '') {
      // Explicitly empty: let buildNextProvider remove the field.
    }

    // Validate editable scalar fields early so obvious mistakes never touch config.
    if (submission.baseURL !== undefined && typeof submission.baseURL === 'string' && submission.baseURL.trim()) {
      validateBaseURL(submission.baseURL)
    }

    let savedProvider = null
    await editor.edit(requireEntry().entry, current => {
      const config = isRecord(current) ? current : {}
      const currentProviders = isRecord(config.providers) ? config.providers : {}
      const currentExisting = currentProviders[provider]
      if (mode === 'create' && currentExisting !== undefined) {
        throw new ChannelError(`渠道标识「${provider}」已存在，请换一个标识`, 409)
      }
      if (mode === 'edit' && currentExisting === undefined) {
        throw new ChannelError(`找不到可编辑的自定义渠道「${provider}」`, 404)
      }
      savedProvider = buildNextProvider(currentExisting, submission, { create: mode === 'create' })
      return {
        ...config,
        providers: { ...currentProviders, [provider]: savedProvider },
      }
    })

    let warning = ''
    if (key) {
      const savedEnv = typeof savedProvider?.apiKeyEnv === 'string' ? savedProvider.apiKeyEnv.trim() : ''
      if (!savedEnv) {
        warning = '渠道已保存，但没有可用的密钥引用，API Key 未保存。请编辑渠道补上密钥引用后重试。'
      } else {
        try {
          await ctx.get('credentials').set(savedEnv, key)
        } catch (error) {
          warning = redactSecrets(
            `渠道已保存，但 API Key 未保存：${errorMessage(error, '保存密钥失败')}。可在「管理」里重试设置密钥。`,
            [key],
          )
        }
      }
    }

    invalidateQuotaCache()
    return { state: await state(), ...(warning ? { warning } : {}) }
  }

  async function deleteChannel(input) {
    if (!isRecord(input)) throw new ChannelError('请求格式无效')
    const provider = validateProviderId(input.provider)
    const { editor, providers } = requireEntry()
    if (providers[provider] === undefined) {
      throw new ChannelError(`找不到自定义渠道「${provider}」`, 404)
    }
    let defaultSelection = null
    try {
      defaultSelection = ctx.get('agentDefaultModel')?.currentSelection?.() ?? null
    } catch {
      defaultSelection = null
    }
    if (defaultSelection?.provider === provider) {
      throw new ChannelError('这是当前默认模型所在的渠道，请先把默认模型切换到其他渠道再删除', 409)
    }
    await editor.edit(requireEntry().entry, current => {
      const config = isRecord(current) ? current : {}
      const currentProviders = isRecord(config.providers) ? { ...config.providers } : {}
      if (currentProviders[provider] === undefined) {
        throw new ChannelError(`找不到自定义渠道「${provider}」`, 404)
      }
      delete currentProviders[provider]
      return { ...config, providers: currentProviders }
    })
    try {
      await store?.removeProvider?.(provider)
    } catch {
      // Derived test history cleanup is best-effort.
    }
    invalidateQuotaCache()
    return { state: await state() }
  }

  async function requireKeyProvider(input) {
    if (!isRecord(input)) throw new ChannelError('请求格式无效')
    const provider = validateProviderId(input.provider)
    const { providers } = requireEntry()
    const raw = providers[provider]
    if (!isRecord(raw)) throw new ChannelError(`找不到自定义渠道「${provider}」`, 404)
    if (containsExpression(raw)) {
      throw new ChannelError('该渠道的密钥引用是 !!js 表达式，请直接在 cordis.patch.yml 中修改', 409)
    }
    const envName = typeof raw.apiKeyEnv === 'string' ? raw.apiKeyEnv.trim() : ''
    if (!envName) {
      throw new ChannelError('该渠道没有声明密钥引用（apiKeyEnv）；请先在「编辑渠道」里填写')
    }
    validateEnvName(envName)
    return { provider, envName }
  }

  async function setKey(input) {
    const key = validateKeyValue(input?.key)
    const credentials = ctx.get('credentials')
    if (!credentials?.set) throw new ChannelError('凭据服务不可用', 503)
    const { envName } = await requireKeyProvider(input)
    try {
      await credentials.set(envName, key)
    } catch (error) {
      throw new ChannelError(redactSecrets(errorMessage(error, '保存密钥失败'), [key]), 500, 'CREDENTIAL_WRITE_FAILED')
    }
    invalidateQuotaCache()
    return { state: await state() }
  }

  async function clearKey(input) {
    const credentials = ctx.get('credentials')
    if (!credentials?.unset) throw new ChannelError('凭据服务不可用', 503)
    const { envName } = await requireKeyProvider(input)
    await credentials.unset(envName)
    invalidateQuotaCache()
    return { state: await state() }
  }

  async function testChannel(input) {
    if (!isRecord(input)) throw new ChannelError('请求格式无效')
    const provider = typeof input.provider === 'string' ? input.provider.trim() : ''
    const model = typeof input.model === 'string' ? input.model.trim() : ''
    if (!provider || !model) throw new ChannelError('缺少渠道或模型')
    const llm = ctx.get('llm')
    if (!llm?.stream) throw new ChannelError('LLM 服务不可用', 503)

    let info = null
    try {
      info = await withTimeout(Promise.resolve(llm.resolveModelInfo(provider, model)), 6000, null)
    } catch (error) {
      throw new ChannelError(`无法解析模型：${errorMessage(error)}`, 400)
    }
    const supported = info?.reasoning?.efforts?.map(effort => effort.id) ?? []
    let effort = typeof input.reasoningEffort === 'string' ? input.reasoningEffort.trim() : ''
    if (effort) {
      if (supported.length === 0) throw new ChannelError('该模型没有声明思考等级，请留空后再测速')
      if (!supported.includes(effort)) throw new ChannelError(`该模型不支持思考等级「${effort}」`)
    } else if (supported.length > 0) {
      const fallback = info.reasoning.defaultEffort
      if (typeof fallback === 'string' && supported.includes(fallback)) effort = fallback
    }

    // Collect known secret values so an upstream error that echoes a key or
    // signed URL can be scrubbed before it is stored, logged or returned.
    const secretValues = []
    try {
      const editor = ctx.get('configEditor')
      const raw = editor ? readPiConfig(editor).providers[provider] : undefined
      const envName = isRecord(raw) && typeof raw.apiKeyEnv === 'string' ? raw.apiKeyEnv.trim() : ''
      const credentials = ctx.get('credentials')
      if (envName && credentials?.resolve) {
        const resolved = await withTimeout(Promise.resolve(credentials.resolve(envName)), 2000, null)
        if (typeof resolved?.value === 'string' && resolved.value.trim()) secretValues.push(resolved.value)
      }
    } catch {
      // Redaction still applies its pattern-based net if this lookup fails.
    }

    const controller = new AbortController()
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, testTimeoutMs)
    timer.unref?.()

    const started = performance.now()
    let firstChunkAt = null
    let firstTextAt = null
    let lastChunkAt = null
    let finishedAt = null
    let text = ''
    let reasoning = ''
    let usage = null
    let failure = ''

    try {
      const stream = llm.stream({
        provider,
        model,
        ...(effort ? { reasoningEffort: effort } : {}),
        messages: [{ role: 'user', content: [{ type: 'text', text: TEST_PROMPT }] }],
        maxTokens: MAX_OUTPUT_TOKENS,
        signal: controller.signal,
      })
      for await (const chunk of stream) {
        const now = performance.now()
        lastChunkAt = now
        if (!chunk || typeof chunk !== 'object') continue
        if (chunk.type === 'text-delta' || chunk.type === 'reasoning-delta' || chunk.type === 'tool-call-delta') {
          if (firstChunkAt === null) firstChunkAt = now
          if (chunk.type === 'text-delta') {
            if (firstTextAt === null) firstTextAt = now
            if (typeof chunk.text === 'string') text += chunk.text
          } else if (chunk.type === 'reasoning-delta' && typeof chunk.text === 'string') {
            reasoning += chunk.text
          }
        } else if (chunk.type === 'usage') {
          usage = isRecord(chunk.usage) ? chunk.usage : null
        } else if (chunk.type === 'finish') {
          finishedAt = now
          const reason = chunk.reason
          if (reason?.kind === 'error' || reason?.kind === 'aborted') {
            failure = typeof reason?.failure?.message === 'string' && reason.failure.message
              ? reason.failure.message
              : reason.kind === 'aborted' ? '请求被中止' : '模型返回错误'
          }
        }
      }
    } catch (error) {
      failure = timedOut
        ? `测速超时（${Math.round(testTimeoutMs / 1000)} 秒）`
        : errorMessage(error, '测速失败')
    } finally {
      clearTimeout(timer)
      try { controller.abort() } catch {}
    }
    if (timedOut && !failure) failure = `测速超时（${Math.round(testTimeoutMs / 1000)} 秒）`

    const ended = finishedAt ?? lastChunkAt ?? performance.now()
    const outputTokens = Number.isFinite(usage?.outputTokens) && usage.outputTokens > 0
      ? usage.outputTokens
      : null
    const estimated = outputTokens === null
    const tokens = outputTokens ?? Math.max(1, Math.ceil((text.length + reasoning.length) / 4))
    if (!failure && text.length === 0 && reasoning.length === 0 && outputTokens === null) {
      failure = '模型没有返回可读内容'
    }
    const generationMs = firstChunkAt === null ? null : Math.max(50, ended - firstChunkAt)
    const safeFailure = failure ? redactSecrets(truncate(failure, 300), secretValues) : ''
    const result = {
      provider,
      model,
      effort: effort || null,
      at: Date.now(),
      ok: !failure,
      ttftMs: (firstTextAt ?? firstChunkAt) === null ? null : Math.max(0, Math.round((firstTextAt ?? firstChunkAt) - started)),
      firstChunkMs: firstChunkAt === null ? null : Math.max(0, Math.round(firstChunkAt - started)),
      totalMs: Math.max(0, Math.round(ended - started)),
      outputTokens: tokens,
      estimated,
      tps: generationMs === null ? null : Math.round((tokens / generationMs) * 10_000) / 10,
      ...(failure ? { error: safeFailure } : {}),
    }

    if (store?.recordTest) {
      try {
        await store.recordTest(result)
      } catch {
        // A persistence failure must not hide a test that actually ran.
      }
    }
    usageCache = { at: 0, value: null }
    return { state: await state(), test: result }
  }

  return {
    state,
    quotas,
    accountBalance,
    usage: usageSummary,
    savePlan,
    clearPlan,
    saveManualQuota,
    clearManualQuota,
    setOrder,
    setDefault,
    saveChannel,
    deleteChannel,
    setKey,
    clearKey,
    testChannel,
    get testTimeoutMs() { return testTimeoutMs },
  }
}
