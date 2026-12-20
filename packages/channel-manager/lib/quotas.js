/** Read-only quota/balance providers for channels that expose an official endpoint. */

const MAX_BODY_BYTES = 512 * 1024
const DEFAULT_TIMEOUT_MS = 10_000

const MINIMAX_ENDPOINTS = [
  'https://api.minimax.cn/backend/account/token_plan/remains_percent',
  'https://api.minimaxi.com/backend/account/token_plan/remains_percent',
  'https://api.minimaxi.com/v1/token_plan/remains',
  'https://www.minimax.cn/v1/token_plan/remains',
  'https://api.minimaxi.com/v1/api/openplatform/coding_plan/remains',
  'https://www.minimax.cn/v1/api/openplatform/coding_plan/remains',
]

const GO_USAGE_URL = 'https://opencode.ai/inference/go/v1/usage'
const DEEPSEEK_BALANCE_URL = 'https://api.deepseek.com/user/balance'

function clampPercent(value) {
  const number = Number(value)
  if (!Number.isFinite(number)) return null
  return Math.max(0, Math.min(100, Math.round(number * 10) / 10))
}

function finiteNumber(value) {
  if (value === null || value === undefined || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

/** Accept epoch seconds/milliseconds, numeric strings, and ISO timestamps. */
export function toIsoTime(value) {
  if (value === null || value === undefined || value === '') return null
  if (typeof value === 'number' && Number.isFinite(value)) {
    const ms = value > 1e12 ? value : value > 1e9 ? value * 1000 : null
    return ms === null ? null : new Date(ms).toISOString()
  }
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text) return null
  if (/^\d+(?:\.\d+)?$/.test(text)) return toIsoTime(Number(text))
  const ms = Date.parse(text)
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null
}

function jsonSafe(data) {
  try {
    const text = JSON.stringify(data)
    if (text.length > MAX_BODY_BYTES) return null
    return JSON.parse(text)
  } catch {
    return null
  }
}

async function fetchJson(url, { headers = {}, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), Math.max(1, timeoutMs))
  timer.unref?.()
  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        accept: 'application/json',
        'user-agent': 'dsh-channel-manager/0.2 (quota)',
        ...headers,
      },
      redirect: 'error',
      signal: controller.signal,
    })
    const text = await response.text()
    if (Buffer.byteLength(text, 'utf8') > MAX_BODY_BYTES) {
      return { ok: false, status: response.status, errorCode: 'no-data' }
    }
    let data = null
    if (text.trim()) {
      try { data = JSON.parse(text) } catch { data = null }
    }
    return { ok: response.ok, status: response.status, data: jsonSafe(data), errorCode: response.ok ? null : undefined }
  } catch {
    return { ok: false, status: 0, data: null, errorCode: 'network' }
  } finally {
    clearTimeout(timer)
  }
}

function errorCodeForHttp(status) {
  if (status === 401) return 'auth'
  if (status === 403) return 'forbidden'
  if (status === 429) return 'rate-limit'
  if (!status) return 'network'
  return 'http'
}

function errorQuota(provider, source, errorCode, httpStatus) {
  return {
    provider,
    source,
    status: 'error',
    windows: [],
    errorCode,
    ...(httpStatus ? { httpStatus } : {}),
    fetchedAt: Date.now(),
  }
}

function okQuota(provider, source, windows) {
  return { provider, source, status: 'ok', windows, fetchedAt: Date.now() }
}

function disabledQuota(provider, source, errorCode) {
  return { provider, source, status: errorCode === 'unsupported' ? 'unsupported' : 'not-configured', windows: [], errorCode, fetchedAt: Date.now() }
}

/* ------------------------------------------------------------------ *
 * MiniMax M Plan / Token Plan
 * ------------------------------------------------------------------ */

function miniMaxErrorCode(data) {
  const raw = data?.base_resp?.status_code ?? data?.data?.base_resp?.status_code
  const code = typeof raw === 'string' && /^-?\d+$/.test(raw.trim()) ? Number(raw) : raw
  return Number.isSafeInteger(code) && code !== 0 ? code : null
}

function miniMaxRemaining(row, remainingKey, usedKey, totalKey, usageKey, remainKey) {
  if (!row || typeof row !== 'object') return null
  const direct = finiteNumber(row[remainingKey])
  if (direct !== null) return clampPercent(direct)
  const usedRaw = row[usedKey]
  if (typeof usedRaw === 'string') {
    const match = usedRaw.trim().match(/^(\d+(?:\.\d+)?)%$/)
    if (match) return clampPercent(100 - Number(match[1]))
  }
  const usedPercent = finiteNumber(usedRaw)
  if (usedPercent !== null && usedPercent >= 0 && usedPercent <= 100) return clampPercent(100 - usedPercent)
  const total = finiteNumber(row[totalKey])
  const remain = finiteNumber(row[remainKey])
  const used = finiteNumber(row[usageKey])
  if (total !== null && total > 0) {
    if (remain !== null) return clampPercent((remain / total) * 100)
    if (used !== null) return clampPercent(((total - used) / total) * 100)
  }
  return null
}

function miniMaxWindows(row) {
  if (!row || typeof row !== 'object') return []
  const windows = []
  if (Number(row.current_interval_status) === 3) {
    windows.push({ id: 'fiveHour', unit: 'percent', unlimited: true })
  } else {
    const remaining = miniMaxRemaining(
      row,
      'current_interval_remaining_percent',
      'current_interval_used_percent',
      'current_interval_total_count',
      'current_interval_usage_count',
      'current_interval_remain_count',
    )
    if (remaining !== null) {
      const resetsAt = toIsoTime(row.end_time ?? row.reset_time ?? row.next_reset_time ?? row.interval_end_time)
      windows.push({
        id: 'fiveHour', unit: 'percent', remainingPercent: remaining,
        ...(resetsAt ? { resetsAt } : {}),
      })
    }
  }
  if (Number(row.current_weekly_status) === 3) {
    windows.push({ id: 'weekly', unit: 'percent', unlimited: true })
  } else {
    const remaining = miniMaxRemaining(
      row,
      'current_weekly_remaining_percent',
      'current_weekly_used_percent',
      'current_weekly_total_count',
      'current_weekly_usage_count',
      'current_weekly_remain_count',
    )
    if (remaining !== null) {
      const resetsAt = toIsoTime(row.weekly_end_time ?? row.weekly_reset_time)
      windows.push({
        id: 'weekly', unit: 'percent', remainingPercent: remaining,
        ...(resetsAt ? { resetsAt } : {}),
      })
    }
  }
  return windows
}

function pickMiniMaxRow(rows) {
  const list = rows.filter(row => row && typeof row === 'object'
    && !/^(video|speech|audio|image)(?:$|[-_])/i.test(String(row.model_name ?? '')))
  return list.find(row => String(row.model_name ?? '').toLowerCase() === 'general')
    ?? list.find(row => /^minimax-m/i.test(String(row.model_name ?? '')))
    ?? list.find(row => miniMaxWindows(row).length > 0)
    ?? null
}

/** Parse MiniMax's `remains_percent` / `token_plan/remains` envelopes. */
export function parseMiniMaxQuota(data) {
  if (!data || typeof data !== 'object' || miniMaxErrorCode(data) !== null) return null
  const payload = data.data && typeof data.data === 'object' && !Array.isArray(data.data) ? data.data : data
  const rows = Array.isArray(data.model_remains)
    ? data.model_remains
    : Array.isArray(data.data?.model_remains) ? data.data.model_remains : null
  if (rows) {
    const row = pickMiniMaxRow(rows)
    const fromRow = miniMaxWindows(row)
    if (fromRow.length > 0) return fromRow
  }
  const flat = miniMaxWindows(payload)
  if (flat.length > 0) return flat
  return null
}

/** Query MiniMax with one key across the documented CN/global endpoints. */
export async function queryMiniMaxQuota(key) {
  const provider = 'minimax'
  const started = Date.now()
  let lastCode = 'no-data'
  let sawAuth = false
  for (const url of MINIMAX_ENDPOINTS) {
    const elapsed = Date.now() - started
    if (elapsed > 12_000) break
    const remainingMs = Math.min(6_000, 12_000 - elapsed)
    const response = await fetchJson(url, {
      timeoutMs: remainingMs,
      headers: { authorization: `Bearer ${String(key).trim()}` },
    })
    if (response.ok && response.data) {
      const windows = parseMiniMaxQuota(response.data)
      if (windows && windows.length > 0) return okQuota(provider, 'minimax', windows)
      lastCode = 'no-data'
      continue
    }
    if (response.status === 401 || response.status === 403) { sawAuth = true; lastCode = 'auth'; continue }
    if (response.status === 429) return errorQuota(provider, 'minimax', 'rate-limit', 429)
    if (response.errorCode) { lastCode = response.errorCode; continue }
    lastCode = errorCodeForHttp(response.status)
  }
  return errorQuota(provider, 'minimax', sawAuth ? 'auth' : lastCode)
}

/* ------------------------------------------------------------------ *
 * OpenCode Go
 * ------------------------------------------------------------------ */

/** Parse the usage response. `percent` is used%; this module exposes remaining%. */
export function parseOpenCodeGoQuota(data) {
  const usage = data?.usage
  if (!usage || typeof usage !== 'object') return null
  const map = [['rolling', 'fiveHour'], ['weekly', 'weekly'], ['monthly', 'monthly']]
  const windows = []
  for (const [sourceKey, id] of map) {
    const raw = usage[sourceKey]
    if (!raw || typeof raw !== 'object') continue
    const used = finiteNumber(raw.percent)
    if (used === null || used < 0 || used > 100) continue
    const remaining = clampPercent(100 - used)
    const resetsAt = toIsoTime(raw.resetsAt ?? raw.resets_at)
    windows.push({
      id,
      unit: 'percent',
      remainingPercent: remaining,
      ...(resetsAt ? { resetsAt } : {}),
      ...(raw.status && raw.status !== 'ok' ? { status: String(raw.status) } : {}),
      ...(remaining <= 0 ? { exhausted: true } : {}),
    })
  }
  return windows.length > 0 ? windows : null
}

export async function queryOpenCodeGoQuota(key) {
  const provider = 'opencode-go'
  const trimmed = String(key).trim().replace(/^Bearer\s+/i, '').trim()
  const response = await fetchJson(GO_USAGE_URL, {
    headers: { authorization: `Bearer ${trimmed}` },
  })
  if (!response.ok) return errorQuota(provider, 'opencode-go', errorCodeForHttp(response.status), response.status)
  const windows = parseOpenCodeGoQuota(response.data)
  if (!windows) return errorQuota(provider, 'opencode-go', 'no-data')
  return okQuota(provider, 'opencode-go', windows)
}

/* ------------------------------------------------------------------ *
 * DeepSeek official balance
 * ------------------------------------------------------------------ */

function pickBalanceInfo(infos) {
  if (!Array.isArray(infos)) return null
  const usable = infos.filter(info => info && typeof info === 'object'
    && typeof info.currency === 'string' && finiteNumber(info.total_balance) !== null)
  return usable.find(info => info.currency.toUpperCase() === 'CNY') ?? usable[0] ?? null
}

export function parseDeepSeekBalance(data) {
  const info = pickBalanceInfo(data?.balance_infos)
  if (!info) return null
  const currency = info.currency.toUpperCase()
  const total = finiteNumber(info.total_balance)
  const granted = finiteNumber(info.granted_balance)
  const toppedUp = finiteNumber(info.topped_up_balance)
  if (total === null) return null
  return [{
    id: 'balance',
    unit: 'currency',
    remaining: total,
    currency,
    ...(granted !== null ? { grantedBalance: granted } : {}),
    ...(toppedUp !== null ? { toppedUpBalance: toppedUp } : {}),
  }]
}

export async function queryDeepSeekOfficialBalance(key) {
  const provider = 'deepseek-official'
  const response = await fetchJson(DEEPSEEK_BALANCE_URL, {
    headers: { authorization: `Bearer ${String(key).trim()}` },
  })
  if (!response.ok) return errorQuota(provider, 'deepseek-balance', errorCodeForHttp(response.status), response.status)
  const windows = parseDeepSeekBalance(response.data)
  if (!windows) return errorQuota(provider, 'deepseek-balance', 'no-data')
  return okQuota(provider, 'deepseek-balance', windows)
}

/* ------------------------------------------------------------------ *
 * DeepSeek account wallet
 * ------------------------------------------------------------------ */

function walletGroup(list) {
  if (!Array.isArray(list)) return null
  const wallets = []
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') return null
    const currency = typeof entry.currency === 'string' ? entry.currency.toUpperCase() : ''
    if (!['CNY', 'USD'].includes(currency)) return null
    const balance = finiteNumber(entry.balance)
    if (balance === null) return null
    wallets.push({ currency, balance })
  }
  return wallets
}

/** Parse `AccountDetails['balance']` returned by deepseekAccount.getBalance(). */
export function parseDeepSeekAccountBalance(details) {
  if (!details || details.status !== 'ready') return null
  const normal = walletGroup(details.value)
  const bonus = walletGroup(details.bonusWallets ?? [])
  if (normal === null || bonus === null) return null
  const totals = new Map()
  for (const wallet of [...normal, ...bonus]) {
    totals.set(wallet.currency, (totals.get(wallet.currency) ?? 0) + wallet.balance)
  }
  const currency = totals.has('CNY') ? 'CNY' : totals.has('USD') ? 'USD' : null
  if (!currency) return null
  const sum = group => group.filter(wallet => wallet.currency === currency).reduce((acc, wallet) => acc + wallet.balance, 0)
  const toppedUp = sum(normal)
  const granted = sum(bonus)
  return [{
    id: 'balance',
    unit: 'currency',
    remaining: toppedUp + granted,
    currency,
    grantedBalance: granted,
    toppedUpBalance: toppedUp,
  }]
}

export async function queryDeepSeekAccountBalance(account) {
  const provider = 'deepseek-account'
  if (typeof account?.getBalance !== 'function') return disabledQuota(provider, 'deepseek-account', 'unsupported')
  try {
    const details = await account.getBalance({
      version: '',
      locale: 'en',
      timezoneOffsetSeconds: -new Date().getTimezoneOffset() * 60,
    })
    if (details === null) {
      let status = 'unknown'
      try { status = (await account.getState?.())?.status ?? 'unknown' } catch {}
      return disabledQuota(provider, 'deepseek-account', status === 'signed-out' ? 'not-configured' : 'auth')
    }
    const windows = parseDeepSeekAccountBalance(details)
    if (!windows) return errorQuota(provider, 'deepseek-account', 'no-data')
    return okQuota(provider, 'deepseek-account', windows)
  } catch {
    return errorQuota(provider, 'deepseek-account', 'unknown')
  }
}

/* ------------------------------------------------------------------ *
 * Ollama Cloud
 * ------------------------------------------------------------------ */

const OLLAMA_BALANCE_URL = 'https://ollama.com/api/balance'

export function parseOllamaCloudQuota(data) {
  const included = data?.included
  if (!included || typeof included !== 'object') return null
  const balance = finiteNumber(included.balance_usd)
  const allowance = finiteNumber(included.allowance_usd)
  const purchased = finiteNumber(data?.purchased?.balance_usd) ?? 0
  const resetsAt = toIsoTime(included.period?.until)
  const windows = []
  if (balance !== null) {
    if (allowance !== null && allowance > 0) {
      windows.push({
        id: 'monthly',
        unit: 'percent',
        remainingPercent: clampPercent((balance / allowance) * 100),
        ...(resetsAt ? { resetsAt } : {}),
      })
    }
    windows.push({
      id: 'balance',
      unit: 'currency',
      remaining: Math.max(0, balance + purchased),
      currency: 'USD',
      ...(allowance !== null && allowance > 0 ? { allowance } : {}),
    })
  }
  for (const [sourceKey, id] of [['session', 'fiveHour'], ['weekly', 'weekly']]) {
    const row = included[sourceKey]
    if (!row || typeof row !== 'object') continue
    const remaining = finiteNumber(row.remaining_percent)
    if (remaining === null || remaining < 0 || remaining > 100) continue
    const reset = toIsoTime(row.resets_at)
    windows.push({
      id,
      unit: 'percent',
      remainingPercent: clampPercent(remaining),
      ...(reset ? { resetsAt: reset } : {}),
    })
  }
  return windows.length > 0 ? windows : null
}

export async function queryOllamaCloudQuota(key) {
  const provider = 'ollama'
  const trimmed = String(key).trim().replace(/^Bearer\s+/i, '').trim()
  const response = await fetchJson(OLLAMA_BALANCE_URL, {
    headers: { authorization: `Bearer ${trimmed}` },
  })
  if (!response.ok) return errorQuota(provider, 'ollama-cloud', errorCodeForHttp(response.status), response.status)
  const windows = parseOllamaCloudQuota(response.data)
  if (!windows) return errorQuota(provider, 'ollama-cloud', 'no-data')
  return okQuota(provider, 'ollama-cloud', windows)
}

/* ------------------------------------------------------------------ *
 * new-api style relays (fxapi and compatible custom channels)
 * ------------------------------------------------------------------ */

export const NEW_API_QUOTA_PER_USD = 500_000

export function newApiOrigin(baseURL) {
  try {
    const url = new URL(String(baseURL || ''))
    if (url.protocol !== 'https:') return null
    return url.origin
  } catch {
    return null
  }
}

/** `/api/usage/token` on new-api returns the token quota and the owning user's quota. */
export function parseNewApiTokenUsage(data) {
  const payload = data?.data
  if (!payload || typeof payload !== 'object') return null
  if (payload.object !== 'token_usage') return null
  const userQuota = payload.user_quota && typeof payload.user_quota === 'object' ? payload.user_quota : null
  const userAvailable = finiteNumber(userQuota?.total_available)
  const userUsed = finiteNumber(userQuota?.total_used)
  const tokenAvailable = finiteNumber(payload.total_available)
  const tokenUsed = finiteNumber(payload.total_used)
  if (userAvailable === null && tokenAvailable === null) return null
  return {
    // A token-level "unlimited" flag does not remove the owning user's quota.
    unlimited: payload.unlimited_quota === true && userAvailable === null,
    available: userAvailable ?? tokenAvailable,
    used: userUsed ?? tokenUsed ?? 0,
    name: typeof payload.name === 'string' ? payload.name : '',
  }
}

export function buildNewApiQuotaWindows(usage, quotaPerUsd = NEW_API_QUOTA_PER_USD) {
  if (!usage) return null
  if (usage.unlimited) return [{ id: 'balance', unit: 'percent', unlimited: true }]
  const rate = Number.isFinite(quotaPerUsd) && quotaPerUsd > 0 ? quotaPerUsd : NEW_API_QUOTA_PER_USD
  return [{
    id: 'balance',
    unit: 'currency',
    remaining: Math.max(0, usage.available) / rate,
    used: Math.max(0, usage.used) / rate,
    currency: 'USD',
  }]
}

/**
 * Query a new-api style relay. `/api/usage/token` gives the remaining quota in
 * quota units; `/v1/dashboard/billing/usage` gives total spend in cents, which
 * lets us convert units to USD without assuming the relay's quota-per-unit.
 */
export async function queryNewApiQuota(key, baseURL, provider = 'fxapi') {
  const origin = newApiOrigin(baseURL)
  if (!origin) return errorQuota(provider, 'new-api', 'unsupported')
  const trimmed = String(key).trim().replace(/^Bearer\s+/i, '').trim()
  const headers = { authorization: `Bearer ${trimmed}` }
  // Some relays answer /api/usage/token with a 301 to the trailing-slash path.
  let tokenResponse = await fetchJson(`${origin}/api/usage/token/`, { headers })
  if (!tokenResponse.ok) {
    const plain = await fetchJson(`${origin}/api/usage/token`, { headers })
    if (plain.ok || plain.errorCode !== 'network') tokenResponse = plain
  }
  if (!tokenResponse.ok) return errorQuota(provider, 'new-api', errorCodeForHttp(tokenResponse.status), tokenResponse.status)
  const usage = parseNewApiTokenUsage(tokenResponse.data)
  if (!usage) return errorQuota(provider, 'new-api', 'no-data')
  let quotaPerUsd = NEW_API_QUOTA_PER_USD
  if (!usage.unlimited && usage.used > 0) {
    const end = new Date().toISOString().slice(0, 10)
    const usageResponse = await fetchJson(
      `${origin}/v1/dashboard/billing/usage?start_date=2020-01-01&end_date=${end}`,
      { headers },
    )
    if (usageResponse.ok) {
      const cents = finiteNumber(usageResponse.data?.total_usage)
      if (cents !== null && cents > 0) quotaPerUsd = usage.used / (cents / 100)
    }
  }
  const windows = buildNewApiQuotaWindows(usage, quotaPerUsd)
  if (!windows) return errorQuota(provider, 'new-api', 'no-data')
  return okQuota(provider, 'new-api', windows)
}
