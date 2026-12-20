import test from 'node:test'
import assert from 'node:assert/strict'
import {
  parseDeepSeekAccountBalance,
  parseDeepSeekBalance,
  buildNewApiQuotaWindows,
  newApiOrigin,
  parseMiniMaxQuota,
  parseNewApiTokenUsage,
  parseOllamaCloudQuota,
  parseOpenCodeGoQuota,
  queryMiniMaxQuota,
  queryOpenCodeGoQuota,
  toIsoTime,
} from '../lib/quotas.js'

test('timestamp normalization accepts epoch seconds, milliseconds and ISO', () => {
  assert.equal(toIsoTime(1_800_000_000), new Date(1_800_000_000_000).toISOString())
  assert.equal(toIsoTime(1_800_000_000_000), new Date(1_800_000_000_000).toISOString())
  assert.equal(toIsoTime('2026-12-27T00:00:00Z'), '2026-12-27T00:00:00.000Z')
  assert.equal(toIsoTime(''), null)
  assert.equal(toIsoTime('not a time'), null)
})

test('MiniMax parser reads remaining percentages and reset times', () => {
  const windows = parseMiniMaxQuota({
    model_remains: [
      { model_name: 'video', current_interval_remaining_percent: 100 },
      {
        model_name: 'general',
        current_interval_status: 1,
        current_interval_remaining_percent: 68.4,
        current_weekly_remaining_percent: 92.1,
        end_time: 1_800_000_000_000,
        weekly_end_time: 1_800_600_000_000,
      },
    ],
  })
  assert.equal(windows.length, 2)
  const five = windows.find(window => window.id === 'fiveHour')
  const week = windows.find(window => window.id === 'weekly')
  assert.equal(five.remainingPercent, 68.4)
  assert.equal(week.remainingPercent, 92.1)
  assert.equal(five.resetsAt, new Date(1_800_000_000_000).toISOString())
  assert.equal(week.resetsAt, new Date(1_800_600_000_000).toISOString())
})

test('MiniMax parser accepts used-percent strings and count fallbacks', () => {
  const fromStrings = parseMiniMaxQuota({
    data: {
      current_interval_used_percent: '35%',
      current_weekly_used_percent: '10%',
      next_reset_time: '2026-12-20T10:00:00Z',
      weekly_end_time: '2026-12-27T00:00:00Z',
    },
  })
  assert.equal(fromStrings.find(w => w.id === 'fiveHour').remainingPercent, 65)
  assert.equal(fromStrings.find(w => w.id === 'weekly').remainingPercent, 90)
  assert.equal(fromStrings.find(w => w.id === 'fiveHour').resetsAt, '2026-12-20T10:00:00.000Z')

  const fromCounts = parseMiniMaxQuota({
    data: {
      model_remains: [{
        model_name: 'general',
        current_interval_total_count: 100,
        current_interval_usage_count: 40,
        current_weekly_total_count: 200,
        current_weekly_usage_count: 50,
      }],
    },
  })
  assert.equal(fromCounts.find(w => w.id === 'fiveHour').remainingPercent, 60)
  assert.equal(fromCounts.find(w => w.id === 'weekly').remainingPercent, 75)
})

test('MiniMax parser honors unlimited status and rejects error envelopes', () => {
  const unlimited = parseMiniMaxQuota({
    data: { current_interval_status: 3, current_weekly_remaining_percent: 50 },
  })
  assert.equal(unlimited.find(w => w.id === 'fiveHour').unlimited, true)
  assert.equal(unlimited.find(w => w.id === 'weekly').remainingPercent, 50)
  assert.equal(parseMiniMaxQuota({ base_resp: { status_code: 1004 } }), null)
  assert.equal(parseMiniMaxQuota({ data: {} }), null)
})

test('OpenCode Go parser converts used% to remaining% and keeps reset info', () => {
  const windows = parseOpenCodeGoQuota({
    usage: {
      rolling: { status: 'ok', percent: 30, resetsAt: '2026-12-20T14:00:00.000Z' },
      weekly: { status: 'rate-limited', percent: 100, resetsAt: '2026-12-22T00:00:00.000Z' },
      monthly: { status: 'ok', percent: 50, resetsAt: '2027-01-01T00:00:00.000Z' },
    },
  })
  const five = windows.find(w => w.id === 'fiveHour')
  const week = windows.find(w => w.id === 'weekly')
  assert.equal(five.remainingPercent, 70)
  assert.equal(five.resetsAt, '2026-12-20T14:00:00.000Z')
  assert.equal(week.remainingPercent, 0)
  assert.equal(week.exhausted, true)
  assert.equal(week.status, 'rate-limited')
  assert.equal(parseOpenCodeGoQuota({ usage: {} }), null)
})

test('DeepSeek official balance prefers CNY and keeps wallet breakdown', () => {
  const windows = parseDeepSeekBalance({
    is_available: true,
    balance_infos: [
      { currency: 'USD', total_balance: '3.00', granted_balance: '1.00', topped_up_balance: '2.00' },
      { currency: 'CNY', total_balance: '18.60', granted_balance: '2.10', topped_up_balance: '16.50' },
    ],
  })
  assert.equal(windows.length, 1)
  assert.equal(windows[0].unit, 'currency')
  assert.equal(windows[0].currency, 'CNY')
  assert.equal(windows[0].remaining, 18.6)
  assert.equal(windows[0].grantedBalance, 2.1)
  assert.equal(windows[0].toppedUpBalance, 16.5)
  assert.equal(parseDeepSeekBalance({}), null)
})

test('DeepSeek account balance sums recharge and bonus wallets', () => {
  const windows = parseDeepSeekAccountBalance({
    status: 'ready',
    value: [{ currency: 'CNY', balance: '12.50' }],
    bonusWallets: [{ currency: 'CNY', balance: '3.25' }],
  })
  assert.equal(windows[0].remaining, 15.75)
  assert.equal(windows[0].toppedUpBalance, 12.5)
  assert.equal(windows[0].grantedBalance, 3.25)
  assert.equal(parseDeepSeekAccountBalance({ status: 'failed' }), null)
})

test('MiniMax query: a bad first endpoint falls through to a working one', async () => {
  const originalFetch = globalThis.fetch
  const calls = []
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), authorization: options?.headers?.authorization })
    if (String(url).includes('api.minimax.cn/backend')) {
      return { ok: false, status: 401, async text() { return '' } }
    }
    return {
      ok: true,
      status: 200,
      async text() {
        return JSON.stringify({
          model_remains: [{ model_name: 'general', current_interval_remaining_percent: 77, current_weekly_remaining_percent: 88 }],
        })
      },
    }
  }
  try {
    const result = await queryMiniMaxQuota('test-minimax-key')
    assert.equal(result.status, 'ok')
    assert.equal(result.provider, 'minimax')
    assert.equal(result.windows.find(w => w.id === 'fiveHour').remainingPercent, 77)
    assert.equal(result.windows.find(w => w.id === 'weekly').remainingPercent, 88)
    assert.ok(calls.length >= 2)
    assert.ok(calls.every(call => call.authorization === 'Bearer test-minimax-key'))
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('OpenCode Go query maps 401 to auth and never exposes upstream bodies', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => ({ ok: false, status: 401, async text() { return 'secret body sk-leak' } })
  try {
    const result = await queryOpenCodeGoQuota('test-go-key')
    assert.equal(result.status, 'error')
    assert.equal(result.errorCode, 'auth')
    assert.equal(JSON.stringify(result).includes('sk-leak'), false)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('Ollama Cloud parser maps included balance to a monthly percent and USD balance', () => {
  const windows = parseOllamaCloudQuota({
    included: {
      balance_usd: 59.72384,
      allowance_usd: 60,
      period: { until: '2027-01-20T03:36:07Z' },
      session: { remaining_percent: 85, resets_at: '2026-12-20T12:00:00Z' },
      weekly: { remaining_percent: 40, resets_at: '2026-12-27T00:00:00Z' },
    },
    purchased: { balance_usd: 0 },
  })
  const monthly = windows.find(w => w.id === 'monthly')
  assert.equal(monthly.remainingPercent, 99.5)
  assert.equal(monthly.resetsAt, '2027-01-20T03:36:07.000Z')
  const balance = windows.find(w => w.id === 'balance')
  assert.equal(balance.unit, 'currency')
  assert.equal(balance.currency, 'USD')
  assert.equal(balance.remaining, 59.72384)
  assert.equal(balance.allowance, 60)
  assert.equal(windows.find(w => w.id === 'fiveHour').remainingPercent, 85)
  assert.equal(windows.find(w => w.id === 'weekly').remainingPercent, 40)
  assert.equal(parseOllamaCloudQuota({}), null)
})

test('new-api relay parser reads the user quota and converts quota units to USD', () => {
  const usage = parseNewApiTokenUsage({
    code: true,
    data: {
      object: 'token_usage',
      name: 'jg01-pro',
      total_granted: 13347978,
      total_used: 13348003,
      total_available: -25,
      unlimited_quota: true,
      user_quota: { total_available: 46726997, total_used: 13348003 },
    },
  })
  assert.equal(usage.available, 46726997)
  assert.equal(usage.used, 13348003)
  assert.equal(usage.unlimited, false)
  const windows = buildNewApiQuotaWindows(usage, 500000)
  assert.equal(windows[0].unit, 'currency')
  assert.equal(windows[0].currency, 'USD')
  assert.ok(Math.abs(windows[0].remaining - 93.453994) < 1e-9)
  assert.ok(Math.abs(windows[0].used - 26.696006) < 1e-9)
  assert.equal(parseNewApiTokenUsage({ data: { object: 'other' } }), null)
  const unlimited = parseNewApiTokenUsage({
    data: { object: 'token_usage', unlimited_quota: true, total_available: 0, total_used: 10 },
  })
  assert.equal(unlimited.unlimited, true)
  assert.equal(buildNewApiQuotaWindows(unlimited)[0].unlimited, true)
})

test('newApiOrigin only accepts https base URLs', () => {
  assert.equal(newApiOrigin('https://token.stellaisle.com/v1'), 'https://token.stellaisle.com')
  assert.equal(newApiOrigin('http://example.com/v1'), null)
  assert.equal(newApiOrigin(''), null)
})
