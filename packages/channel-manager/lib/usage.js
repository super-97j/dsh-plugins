/**
 * The channel manager's own "today's usage" meter.
 *
 * Reads today's Session logs (zstd JSONL) and sums each assistant message's
 * reported usage per provider, pricing it at DeepSeek's official list price
 * (off-peak baseline, peak windows ×2; Beijing weekends and public holidays
 * are off-peak). Non-DeepSeek models fall back to a small built-in price table
 * for the models this profile actually routes to.
 *
 * This replaces the ledger of the former dsh-cost-meter plugin.
 */
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { homedir } from 'node:os'

const DAY_MS = 24 * 3600 * 1000

/** DeepSeek official prices, USD per 1M tokens (off-peak baseline; peak ×2). */
const DEEPSEEK_OFFPEAK = { cacheHit: 0.003, cacheMiss: 0.15, cacheWrite: 0.15, output: 0.6 }
const DEEPSEEK_PEAK = { cacheHit: 0.006, cacheMiss: 0.3, cacheWrite: 0.3, output: 1.2 }
/** Peak windows in UTC hours [start, end): Beijing 09–12 and 14–18, weekdays only. */
const PEAK_WINDOWS = [{ start: 1, end: 4 }, { start: 6, end: 10 }]
const PEAK_EFFECTIVE_AT = Date.parse('2026-08-01T00:00:00Z')
/** Chinese public holidays that are off-peak all day (2026). */
const PEAK_HOLIDAYS = new Set([
  '2026-01-01', '2026-01-02', '2026-01-03',
  '2026-02-15', '2026-02-16', '2026-02-17', '2026-02-18', '2026-02-19', '2026-02-20', '2026-02-21', '2026-02-22', '2026-02-23',
  '2026-04-04', '2026-04-05', '2026-04-06',
  '2026-05-01', '2026-05-02', '2026-05-03', '2026-05-04', '2026-05-05',
  '2026-06-19', '2026-06-20', '2026-06-21',
  '2026-09-25', '2026-09-26', '2026-09-27',
  '2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04', '2026-10-05', '2026-10-06', '2026-10-07',
])

/** USD per 1M tokens for non-DeepSeek models this profile routes to. */
const OTHER_PRICES = {
  'gpt-6.3-astra': { cacheHit: 0.4, cacheMiss: 8, cacheWrite: 10, output: 40 },
  'minimax-m4': { cacheHit: 0.05, cacheMiss: 0.8, cacheWrite: 0.8, output: 3.1 },
}

/** USD→CNY display rate (fixed; the ledger used the same value). */
export const USD_CNY = 6.7038

/** Local calendar day key (YYYY-MM-DD) of a timestamp. */
export function dayKeyOf(ms) {
  const d = new Date(ms)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/** Whether a call at `ms` falls in DeepSeek's peak (standard-price) window. */
export function isPeakAt(ms) {
  if (!(ms >= PEAK_EFFECTIVE_AT)) return false
  const beijing = new Date(ms + 8 * 3600 * 1000)
  const weekday = beijing.getUTCDay()
  if (weekday === 0 || weekday === 6) return false
  if (PEAK_HOLIDAYS.has(beijing.toISOString().slice(0, 10))) return false
  const d = new Date(ms)
  const hour = d.getUTCHours() + d.getUTCMinutes() / 60
  return PEAK_WINDOWS.some(w => hour >= w.start && hour < w.end)
}

/** Unit prices (USD per 1M tokens) for one model id, or null when unknown. */
export function priceOf(modelId) {
  const id = String(modelId ?? '').trim().toLowerCase()
  if (id === '') return null
  if (id.includes('deepseek')) return { deepseek: true }
  const exact = OTHER_PRICES[id]
  if (exact) return exact
  // tolerate a vendor prefix such as "openai/gpt-6.3-astra"
  const slash = id.lastIndexOf('/')
  if (slash >= 0) return OTHER_PRICES[id.slice(slash + 1)] ?? null
  return null
}

function priceForTime(modelId, ms) {
  const price = priceOf(modelId)
  if (price === null) return null
  if (price.deepseek) return isPeakAt(ms) ? DEEPSEEK_PEAK : DEEPSEEK_OFFPEAK
  return price
}

/**
 * USD list cost of one assistant message at `time` (DeepSeek official price
 * with peak/off-peak for DeepSeek models, the small built-in table for the
 * other routed models). Returns null when the model has no known price.
 */
export function costUsdOf(modelId, time, usage) {
  const price = priceForTime(modelId, time)
  if (price === null) return null
  const input = Number(usage?.inputTokens) || 0
  const output = Number(usage?.outputTokens) || 0
  const cacheRead = Number(usage?.cacheReadTokens) || 0
  const cacheWrite = Number(usage?.cacheWriteTokens) || 0
  return (cacheRead * price.cacheHit + input * price.cacheMiss + cacheWrite * price.cacheWrite + output * price.output) / 1e6
}

/** Split one zstd stream file into decompressed chunks (frames are concatenated). */
function decompressFrames(buf) {
  const chunks = []
  let i = 0
  while (i + 4 <= buf.length) {
    if (buf.readUInt32LE(i) !== 0xFD2FB528) { i++; continue }
    let end = i + 4
    while (end + 4 <= buf.length && buf.readUInt32LE(end) !== 0xFD2FB528) end++
    if (end + 4 > buf.length) end = buf.length
    try {
      chunks.push(zlib.zstdDecompressSync(buf.subarray(i, end)).toString('utf8'))
    } catch {
      // A truncated trailing frame is simply skipped.
    }
    i = end
  }
  return chunks
}

/** Where Session logs live for this DSH home. */
export function sessionsRoot() {
  const home = typeof process.env.DSH_HOME === 'string' && process.env.DSH_HOME.length > 0
    ? process.env.DSH_HOME
    : path.join(homedir(), '.dsh')
  return path.join(home, 'sessions')
}

/**
 * Aggregate one Session log's assistant usage by local day and provider.
 *
 * @param {string} text - decompressed JSONL events of one Session.
 * @returns {Record<string, Record<string, { calls: number, input: number, output: number, cacheRead: number, cacheWrite: number, usd: number }>>}
 */
export function aggregateSessionText(text) {
  const days = {}
  let provider = null
  let model = null
  for (const line of text.split('\n')) {
    if (!line) continue
    let event
    try { event = JSON.parse(line) } catch { continue }
    if (event === null || typeof event !== 'object') continue
    if (event.type === 'request/header') {
      const config = event.data?.header?.config
      provider = typeof config?.provider === 'string' ? config.provider : null
      model = typeof config?.model === 'string' ? config.model : null
      continue
    }
    if (event.type !== 'assistant/message' || provider === null) continue
    const time = Number(event.time)
    if (!Number.isFinite(time)) continue
    const usage = event.data?.usage
    if (usage === null || typeof usage !== 'object') continue
    const input = Number(usage.inputTokens) || 0
    const output = Number(usage.outputTokens) || 0
    const cacheRead = Number(usage.cacheReadTokens) || 0
    const cacheWrite = Number(usage.cacheWriteTokens) || 0
    const day = dayKeyOf(time)
    const byProvider = days[day] ??= {}
    let entry = byProvider[provider]
    if (entry === undefined) entry = byProvider[provider] = { calls: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, usd: 0 }
    entry.calls += 1
    entry.input += input
    entry.output += output
    entry.cacheRead += cacheRead
    entry.cacheWrite += cacheWrite
    const usd = costUsdOf(model, time, usage)
    if (usd !== null) entry.usd += usd
  }
  return days
}

/* Per-file cache: unchanged logs are not re-read on every refresh. */
const fileCache = new Map()

function readSessionFile(file, stat) {
  const cached = fileCache.get(file)
  if (cached !== undefined && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    return cached.days
  }
  let days = {}
  try {
    const buf = fs.readFileSync(file)
    // Route state (request/header) lives across frames, so fold the whole
    // session text in order instead of frame by frame.
    days = aggregateSessionText(decompressFrames(buf).join(''))
  } catch {
    days = {}
  }
  fileCache.set(file, { mtimeMs: stat.mtimeMs, size: stat.size, days })
  return days
}

/** Walk the sessions directory and return Session log files touched since `sinceMs`. */
function sessionFiles(root, sinceMs) {
  const files = []
  const walk = (dir) => {
    let entries
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) { walk(full); continue }
      if (!entry.name.startsWith('session.v4') || !entry.name.endsWith('.zstd')) continue
      try {
        const stat = fs.statSync(full)
        if (stat.mtimeMs >= sinceMs) files.push({ file: full, stat })
      } catch { /* vanished */ }
    }
  }
  walk(root)
  return files
}

function emptyTotals() {
  return { usd: 0, calls: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
}

function addRow(into, row) {
  into.usd += row.usd
  into.calls += row.calls
  into.input += row.input
  into.output += row.output
  into.cacheRead += row.cacheRead
  into.cacheWrite += row.cacheWrite
}

function finalize(byProvider) {
  const out = {}
  for (const [provider, row] of Object.entries(byProvider)) {
    const costCny = row.usd * USD_CNY
    out[provider] = {
      cost: costCny,
      apiCost: costCny,
      calls: row.calls,
      input: row.input,
      output: row.output,
      cacheRead: row.cacheRead,
      cacheWrite: row.cacheWrite,
      tokens: row.input + row.output + row.cacheRead + row.cacheWrite,
    }
  }
  return out
}

/**
 * Today's usage per provider, computed from the Session logs.
 *
 * @param {{ dayKey: string, root?: string }} options
 * @returns {Record<string, { cost: number, apiCost: number, calls: number, input: number, output: number, cacheRead: number, cacheWrite: number, tokens: number }>}
 */
export function computeDayUsage({ dayKey, root = sessionsRoot() }) {
  const dayStart = new Date(`${dayKey}T00:00:00`).getTime()
  if (!Number.isFinite(dayStart)) return {}
  const totals = {}
  for (const { file, stat } of sessionFiles(root, dayStart)) {
    const days = readSessionFile(file, stat)
    const part = days[dayKey]
    if (part === undefined) continue
    for (const [provider, row] of Object.entries(part)) {
      addRow(totals[provider] ??= emptyTotals(), row)
    }
  }
  return finalize(totals)
}

/**
 * Month-to-date usage per provider (used for the "has this plan paid for
 * itself yet" comparison). Cached per file, so only changed logs are re-read.
 *
 * @param {{ monthKey: string, root?: string }} options - monthKey is YYYY-MM.
 */
export function computeMonthUsage({ monthKey, root = sessionsRoot() }) {
  const monthStart = new Date(`${monthKey}-01T00:00:00`).getTime()
  if (!Number.isFinite(monthStart)) return {}
  const totals = {}
  for (const { file, stat } of sessionFiles(root, monthStart)) {
    const days = readSessionFile(file, stat)
    for (const [dayKey, part] of Object.entries(days)) {
      if (!dayKey.startsWith(`${monthKey}-`)) continue
      for (const [provider, row] of Object.entries(part)) {
        addRow(totals[provider] ??= emptyTotals(), row)
      }
    }
  }
  return finalize(totals)
}

/**
 * Usage per provider between two local day keys, inclusive of `fromDay` and
 * `toDay`. Used for "since the membership started" payback comparisons.
 *
 * @param {{ fromDay: string, toDay: string, root?: string }} options
 */
export function computeRangeUsage({ fromDay, toDay, root = sessionsRoot() }) {
  const from = new Date(`${fromDay}T00:00:00`).getTime()
  const to = new Date(`${toDay}T00:00:00`).getTime() + DAY_MS
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) return {}
  const totals = {}
  for (const { file, stat } of sessionFiles(root, from)) {
    const days = readSessionFile(file, stat)
    for (const [dayKey, part] of Object.entries(days)) {
      const dayStart = new Date(`${dayKey}T00:00:00`).getTime()
      if (!(dayStart >= from && dayStart < to)) continue
      for (const [provider, row] of Object.entries(part)) {
        addRow(totals[provider] ??= emptyTotals(), row)
      }
    }
  }
  return finalize(totals)
}

/** Map every session directory under the sessions root to its log file. */
function sessionFileIndex(root) {
  const map = new Map()
  let workspaces
  try { workspaces = fs.readdirSync(root, { withFileTypes: true }) } catch { return map }
  for (const workspace of workspaces) {
    if (!workspace.isDirectory()) continue
    const workspaceDir = path.join(root, workspace.name)
    let entries
    try { entries = fs.readdirSync(workspaceDir, { withFileTypes: true }) } catch { continue }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const dir = path.join(workspaceDir, entry.name)
      let names
      try { names = fs.readdirSync(dir) } catch { continue }
      const file = names.find(name => name.startsWith('session.v4') && name.endsWith('.zstd'))
      if (file) map.set(entry.name, path.join(dir, file))
    }
  }
  return map
}

/**
 * Whole-log list-price usage of each requested session (CNY), keyed by
 * session id. A session whose log cannot be found maps to null. Used by the
 * sidebar conversation list to show how much each conversation cost.
 *
 * @param {string[]} sessionIds
 * @param {{ root?: string }} [options]
 * @returns {Record<string, { cost: number, calls: number, input: number, output: number, cacheRead: number, cacheWrite: number, tokens: number } | null>}
 */
export function computeSessionUsages(sessionIds, { root = sessionsRoot() } = {}) {
  const out = {}
  const ids = Array.isArray(sessionIds)
    ? sessionIds.filter(id => typeof id === 'string' && id !== '')
    : []
  if (ids.length === 0) return out
  const index = sessionFileIndex(root)
  for (const id of ids) {
    const file = index.get(id)
    if (!file) { out[id] = null; continue }
    let stat
    try { stat = fs.statSync(file) } catch { out[id] = null; continue }
    const days = readSessionFile(file, stat)
    const totals = {}
    for (const part of Object.values(days)) {
      for (const [provider, row] of Object.entries(part)) addRow(totals[provider] ??= emptyTotals(), row)
    }
    const byProvider = finalize(totals)
    const sum = { cost: 0, calls: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, tokens: 0 }
    for (const row of Object.values(byProvider)) {
      sum.cost += row.cost
      sum.calls += row.calls
      sum.input += row.input
      sum.output += row.output
      sum.cacheRead += row.cacheRead
      sum.cacheWrite += row.cacheWrite
      sum.tokens += row.tokens
    }
    out[id] = sum
  }
  return out
}
