import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

test('client bundle registers the sidebar panel and localized dictionaries', async () => {
  let captured
  globalThis.window = { __ModuleLoader__: { load(entry) { captured = entry } } }
  globalThis.document = {
    createElement: () => ({ setAttribute() {}, textContent: '', remove() {} }),
    head: { appendChild() {} },
  }
  await import('../client.js?test=' + Date.now())
  assert.ok(captured)
  assert.equal(captured.id, 'dsh-channel-manager')

  const React = {
    createElement() {}, Fragment: Symbol('Fragment'),
    useState() {}, useEffect() {}, useMemo() {}, useCallback() {}, useRef() {},
  }
  const plugin = captured.factory(name => {
    assert.equal(name, 'react')
    return React
  })
  const registrations = []
  const dictionaries = {}
  const ctx = {
    effect(fn) { fn() },
    locale: {
      bind: namespace => key => `${namespace}.${key}`,
      register: (namespace, dict) => { dictionaries[namespace] = dict; return () => {} },
    },
    slots: {
      inject(_name, fn) { fn() },
      register(options) { registrations.push(options); return () => {} },
    },
  }
  plugin.apply(ctx)
  assert.deepEqual(plugin.inject, ['slots', 'locale'])
  assert.deepEqual(registrations.map(item => `${item.name}:${item.id || item.key}`), [
    'sidebar.panellist:channel-manager',
    'main:channel-manager',
    'sidebar.footer.action:channel-manager-today',
    'conversation.chat.turnTail:channel-manager-turn-cost',
    'conversation.composer.dock:channel-manager-session-cost',
  ])

  const zh = new Set(Object.keys(dictionaries.channelManager.zh))
  const en = new Set(Object.keys(dictionaries.channelManager.en))
  assert.equal(zh.size, en.size)
  const source = readFileSync(join(root, 'client.js'), 'utf8')
  for (const match of source.matchAll(/\bt\('([^']+)'\)/g)) {
    assert.ok(zh.has(match[1]), `missing zh key: ${match[1]}`)
    assert.ok(en.has(match[1]), `missing en key: ${match[1]}`)
  }
})

test('memberPriceOf applies the Ollama plan discount to the list price', async () => {
  let captured
  globalThis.window = { __ModuleLoader__: { load(entry) { captured = entry } } }
  await import('../client.js?test=' + Date.now())
  const React = {
    createElement() {}, Fragment: Symbol('Fragment'),
    useState() {}, useEffect() {}, useMemo() {}, useCallback() {}, useRef() {},
  }
  const plugin = captured.factory(() => React)
  const usage = { currency: 'CNY', symbol: '¥', rates: { USD: 1, CNY: 6.7038 } }
  const entry = { cost: 14.09, calls: 1080 }
  const quota = {
    provider: 'ollama', status: 'ok',
    windows: [
      { id: 'monthly', unit: 'percent', remainingPercent: 94.5 },
      { id: 'balance', unit: 'currency', remaining: 56.68656, currency: 'USD', allowance: 60 },
    ],
  }
  const member = plugin.memberPriceOf(entry, quota, usage)
  assert.ok(member)
  // Pro: $20/月 ÷ $60 额度 = 1/3 价 → 14.09 × 20 / 60 ≈ ¥4.70
  assert.ok(Math.abs(member.discount - 20 / 60) < 1e-9)
  assert.ok(Math.abs(member.amount - 14.09 * 20 / 60) < 1e-9)
  assert.equal(member.fee, 20)
  assert.equal(member.allowance, 60)
  assert.equal(member.currency, 'CNY')

  // Max / Team allowances map to their own fees.
  assert.ok(Math.abs(plugin.memberPriceOf(entry, { ...quota, windows: [{ unit: 'currency', remaining: 200, allowance: 300 }] }, usage).discount - 100 / 300) < 1e-9)
  // Unknown allowance (no published plan fee) -> no member price.
  assert.equal(plugin.memberPriceOf(entry, { ...quota, windows: [{ unit: 'currency', remaining: 5, allowance: 25 }] }, usage), null)
  // No quota at all (Nexus) -> null, list price only.
  assert.equal(plugin.memberPriceOf(entry, null, usage), null)
  // No list cost -> nothing to discount.
  assert.equal(plugin.memberPriceOf({ cost: 0, calls: 1 }, quota, usage), null)
})

test('memberPriceOf uses a manually recorded plan: fee ÷ allowance, or the fee spread over the month', async () => {
  let captured
  globalThis.window = { __ModuleLoader__: { load(entry) { captured = entry } } }
  await import('../client.js?test=' + Date.now())
  const React = {
    createElement() {}, Fragment: Symbol('Fragment'),
    useState() {}, useEffect() {}, useMemo() {}, useCallback() {}, useRef() {},
  }
  const plugin = captured.factory(() => React)
  const usage = { currency: 'CNY', symbol: '¥', rates: { USD: 1, CNY: 6.7038 }, day: '2026-12-20' }
  const entry = { cost: 30, calls: 1 }

  const withAllowance = plugin.memberPriceOf(entry, null, usage, { tier: 'Pro', fee: 20, currency: 'USD', allowance: 60 })
  assert.equal(withAllowance.source, 'plan')
  assert.ok(Math.abs(withAllowance.discount - 20 / 60) < 1e-9)
  assert.ok(Math.abs(withAllowance.amount - 10) < 1e-9)

  // CNY plan, no allowance: December has 31 days → 31 / 31 = ¥1.
  const daily = plugin.memberPriceOf(entry, null, usage, { tier: 'X', fee: 31, currency: 'CNY', allowance: null })
  assert.equal(daily.source, 'plan-daily')
  assert.ok(Math.abs(daily.amount - 1) < 1e-9)

  // Without a plan the old Ollama allowance → fee fallback still applies.
  const quota = { status: 'ok', windows: [{ unit: 'currency', remaining: 56.68656, allowance: 60, currency: 'USD' }] }
  const fallback = plugin.memberPriceOf(entry, quota, usage)
  assert.equal(fallback.source, 'quota')
  assert.ok(Math.abs(fallback.amount - 10) < 1e-9)
})

test('memberPriceOf converts a USD allowance into CNY when the fee is in CNY', async () => {
  let captured
  globalThis.window = { __ModuleLoader__: { load(entry) { captured = entry } } }
  await import('../client.js?test=' + Date.now())
  const React = {
    createElement() {}, Fragment: Symbol('Fragment'),
    useState() {}, useEffect() {}, useMemo() {}, useCallback() {}, useRef() {},
  }
  const plugin = captured.factory(() => React)
  const usage = { currency: 'CNY', symbol: '¥', rates: { USD: 1, CNY: 6.7038 }, day: '2026-12-20' }
  // Ollama: ¥140/月, $60 allowance → discount = 140 / (60 × 6.7038) ≈ 0.348
  const member = plugin.memberPriceOf({ cost: 30 }, null, usage, {
    tier: '包月', fee: 140, currency: 'CNY', allowance: 60, allowanceCurrency: 'USD',
  })
  assert.equal(member.source, 'plan')
  assert.ok(Math.abs(member.discount - 140 / (60 * 6.7038)) < 1e-9)
  assert.ok(Math.abs(member.amount - 30 * 140 / (60 * 6.7038)) < 1e-9)
  assert.equal(member.allowanceCurrency, 'USD')

  // A quota allowance (USD) also works when the plan is a CNY plan without an explicit allowance.
  const fromQuota = plugin.memberPriceOf({ cost: 30 }, {
    status: 'ok', windows: [{ unit: 'currency', remaining: 56, allowance: 60, currency: 'USD' }],
  }, usage, { tier: '包月', fee: 140, currency: 'CNY', allowance: null })
  assert.equal(fromQuota.source, 'plan')
  assert.ok(Math.abs(fromQuota.discount - 140 / (60 * 6.7038)) < 1e-9)
})

test('planPayback compares the current cycle list price against one monthly fee, plus cumulative totals', async () => {
  let captured
  globalThis.window = { __ModuleLoader__: { load(entry) { captured = entry } } }
  await import('../client.js?test=' + Date.now())
  const React = {
    createElement() {}, Fragment: Symbol('Fragment'),
    useState() {}, useEffect() {}, useMemo() {}, useCallback() {}, useRef() {},
  }
  const plugin = captured.factory(() => React)
  const usage = {
    day: '2026-12-20', currency: 'CNY', symbol: '¥', rates: { USD: 1, CNY: 6.7038 },
    month: { byProvider: { alpha: { cost: 10 } } },
    since: { alpha: { from: '2026-11-20', cost: 200 } },
    cycle: { alpha: { from: '2026-12-20', next: '2027-01-20', cost: 120 } },
  }
  // Started 11-20 → current cycle 12-20 → 01-20: list ¥120 vs fee ¥140 → not paid back yet.
  // Cumulative since start ¥200 vs one month paid ¥140 → paid back by ¥60.
  const pb = plugin.planPayback('alpha', { fee: 140, currency: 'CNY', startedAt: '2026-11-20' }, usage)
  assert.equal(pb.basis, 'since')
  assert.equal(pb.months, 1)
  assert.equal(pb.cycleFrom, '2026-12-20')
  assert.equal(pb.cycleNext, '2027-01-20')
  assert.equal(pb.used, 120)
  assert.equal(pb.paid, 140)
  assert.equal(pb.done, false)
  assert.equal(pb.diff, 20)
  assert.equal(pb.cumulative, 200)
  assert.equal(pb.paidAll, 140)
  assert.equal(pb.allDone, true)
  assert.equal(pb.allDiff, 60)

  // Started 10-20 → two months paid → cumulative ¥200 vs ¥280 → still short.
  const pb2 = plugin.planPayback('alpha', { fee: 140, currency: 'CNY', startedAt: '2026-10-20' }, usage)
  assert.equal(pb2.months, 2)
  assert.equal(pb2.paidAll, 280)
  assert.equal(pb2.allDone, false)

  // No start date → falls back to this calendar month vs one monthly fee.
  const pb3 = plugin.planPayback('alpha', { fee: 140, currency: 'CNY' }, usage)
  assert.equal(pb3.basis, 'month')
  assert.equal(pb3.used, 10)
  assert.equal(pb3.paid, 140)
  assert.equal(pb3.done, false)
  assert.equal(pb3.cycleFrom, '2026-12-01')
  assert.equal(pb3.cycleNext, '2027-01-01')
})

test('planAllowanceText formats the recorded monthly allowance and falls back to the fee currency', async () => {
  let captured
  globalThis.window = { __ModuleLoader__: { load(entry) { captured = entry } } }
  await import('../client.js?test=' + Date.now())
  const React = {
    createElement() {}, Fragment: Symbol('Fragment'),
    useState() {}, useEffect() {}, useMemo() {}, useCallback() {}, useRef() {},
  }
  const plugin = captured.factory(() => React)
  assert.equal(plugin.planAllowanceText({ fee: 140, currency: 'CNY', allowance: 60, allowanceCurrency: 'USD' }), '¥402.23')
  assert.equal(plugin.planAllowanceText({ fee: 140, currency: 'CNY', allowance: 60, allowanceCurrency: 'USD' }, 7), '¥420')
  assert.equal(plugin.planAllowanceText({ fee: 140, currency: 'CNY', allowance: 500 }), '¥500')
  assert.equal(plugin.planAllowanceText({ fee: 140, currency: 'CNY', allowance: null }), '')
  assert.equal(plugin.planAllowanceText(null), '')
  // Quota money is always displayed in CNY, even when the source amount is USD.
  const usd = plugin.formatMoney(56.68656, 'USD')
  assert.ok(usd.startsWith('¥'), usd)
  assert.ok(Math.abs(Number(usd.slice(1).replace(/,/g, '')) - 56.68656 * 6.7038) < 0.01, usd)
  assert.equal(plugin.formatMoney(12.5, 'CNY'), '¥12.50')
})

test('planFooterSummary exposes current-cycle usage, payback and header totals for the sidebar card', async () => {
  let captured
  globalThis.window = { __ModuleLoader__: { load(entry) { captured = entry } } }
  await import('../client.js?test=' + Date.now())
  const React = {
    createElement() {}, Fragment: Symbol('Fragment'),
    useState() {}, useEffect() {}, useMemo() {}, useCallback() {}, useRef() {},
  }
  const plugin = captured.factory(() => React)
  const usage = {
    day: '2026-12-20', currency: 'CNY', symbol: '¥', rates: { USD: 1, CNY: 6.7038 },
    byProvider: { alpha: { cost: 30 }, beta: { cost: 5 }, gamma: { cost: 0 }, delta: { cost: 0 } },
    month: { byProvider: { alpha: { cost: 10 }, beta: { cost: 4 }, gamma: { cost: 1 }, delta: { cost: 5 } } },
    since: {
      alpha: { from: '2026-11-20', cost: 200 },
      delta: { from: '2026-12-01', cost: 83.71 },
    },
    cycle: {
      alpha: { from: '2026-12-20', next: '2027-01-20', cost: 120 },
      delta: { from: '2026-12-01', next: '2027-01-01', cost: 83.71 },
    },
  }
  const plans = {
    alpha: { tier: '包月', fee: 140, currency: 'CNY', startedAt: '2026-11-20' },
    beta: { tier: '包月', fee: 31, currency: 'CNY' },
    gamma: { tier: '包月', fee: 70, currency: 'CNY' },
    delta: { tier: '包月', fee: 39, currency: 'CNY', startedAt: '2026-12-01' },
  }
  const summary = plugin.planFooterSummary(plans, usage, { alpha: 'Alpha', beta: 'Beta', delta: 'Delta' })
  assert.equal(summary.rows.length, 4)
  assert.equal(summary.total, 4)

  const alpha = summary.rows.find(row => row.provider === 'alpha')
  assert.equal(alpha.name, 'Alpha')
  assert.equal(alpha.amount, 30)
  assert.equal(alpha.payback.basis, 'since')
  assert.equal(alpha.payback.used, 120)
  assert.equal(alpha.payback.paid, 140)
  assert.equal(alpha.payback.done, false)
  assert.equal(alpha.payback.cumulative, 200)
  assert.equal(alpha.payback.allDone, true)

  // No start date → calendar-month list price vs one monthly fee.
  const beta = summary.rows.find(row => row.provider === 'beta')
  assert.equal(beta.amount, 5)
  assert.equal(beta.payback.basis, 'month')
  assert.equal(beta.payback.used, 4)
  assert.equal(beta.payback.paid, 31)
  assert.equal(beta.payback.done, false)

  // Channel name falls back to the provider id when no display name is given.
  const gamma = summary.rows.find(row => row.provider === 'gamma')
  assert.equal(gamma.name, 'gamma')

  const delta = summary.rows.find(row => row.provider === 'delta')
  assert.equal(delta.amount, 0)
  assert.equal(delta.payback.done, true)
  assert.equal(delta.payback.diff, 83.71 - 39)

  assert.equal(summary.today, 35)
  assert.ok(Math.abs(summary.used - (120 + 4 + 1 + 83.71)) < 1e-9)
  assert.ok(Math.abs(summary.paid - (140 + 31 + 70 + 39)) < 1e-9)
  assert.equal(summary.done, 1)

  // Each row carries its share of the cycle total; the shares add up to 100%.
  assert.ok(Math.abs(alpha.share - (120 / summary.used) * 100) < 1e-9)
  assert.ok(Math.abs(delta.share - (83.71 / summary.used) * 100) < 1e-9)
  const shareSum = summary.rows.reduce((total, row) => total + row.share, 0)
  assert.ok(Math.abs(shareSum - 100) < 1e-9)

  // No recorded plans → every channel is still listed with today's price only.
  const empty = plugin.planFooterSummary({}, usage)
  assert.equal(empty.total, 0)
  assert.equal(empty.today, 35)
  assert.deepEqual(empty.rows.map(row => row.provider), ['alpha', 'beta', 'gamma', 'delta'])
  assert.ok(empty.rows.every(row => row.payback === null && row.share === null && row.planned === false))

  // A zero cycle total has no meaningful share.
  const zero = plugin.planFooterSummary(
    { alpha: { tier: '包月', fee: 10, currency: 'CNY' } },
    { day: '2026-12-20', currency: 'CNY', symbol: '¥', rates: { USD: 1, CNY: 6.7038 } },
  )
  assert.equal(zero.rows[0].share, null)

  // Rows follow the channel manager's channel order; providers not listed
  // there keep their original order after the ranked ones.
  const ordered = plugin.planFooterSummary(plans, usage, { alpha: 'Alpha', beta: 'Beta', delta: 'Delta' }, ['delta', 'beta'])
  assert.deepEqual(ordered.rows.map(row => row.provider), ['delta', 'beta', 'alpha', 'gamma'])
  const fullOrder = plugin.planFooterSummary(plans, usage, {}, ['gamma', 'alpha', 'delta', 'beta'])
  assert.deepEqual(fullOrder.rows.map(row => row.provider), ['gamma', 'alpha', 'delta', 'beta'])
  // The totals do not depend on the display order.
  assert.equal(fullOrder.used, summary.used)
  assert.equal(fullOrder.today, summary.today)
})

test('planFooterSummary lists every channel with today\'s price, including DeepSeek account and DeepSeek API without plans', async () => {
  let captured
  globalThis.window = { __ModuleLoader__: { load(entry) { captured = entry } } }
  await import('../client.js?test=' + Date.now())
  const React = {
    createElement() {}, Fragment: Symbol('Fragment'),
    useState() {}, useEffect() {}, useMemo() {}, useCallback() {}, useRef() {},
  }
  const plugin = captured.factory(() => React)
  const usage = {
    day: '2026-12-29', currency: 'CNY', symbol: '¥', rates: { USD: 1, CNY: 6.7038 },
    byProvider: {
      nexus: { cost: 12.5 },
      'deepseek-account': { cost: 1.25 },
      'deepseek-official': { cost: 0.75 },
      'legacy-provider': { cost: 0.5 },
    },
    month: { byProvider: { nexus: { cost: 30 } } },
    cycle: { nexus: { from: '2026-12-10', next: '2027-01-10', cost: 100 } },
  }
  const plans = {
    nexus: {
      tier: 'Pro', fee: 50, currency: 'CNY', allowance: 100,
      allowanceCurrency: 'CNY', startedAt: '2026-12-10',
    },
  }
  const names = {
    nexus: 'Nexus (Fireworks)',
    ollama: 'Ollama Cloud',
    'deepseek-account': 'DeepSeek 账号',
    'deepseek-official': 'DeepSeek API',
  }
  const order = ['nexus', 'ollama', 'deepseek-account', 'deepseek-official']
  const summary = plugin.planFooterSummary(plans, usage, names, order)
  assert.deepEqual(summary.rows.map(row => row.provider),
    ['nexus', 'ollama', 'deepseek-account', 'deepseek-official', 'legacy-provider'])

  const nexus = summary.rows.find(row => row.provider === 'nexus')
  assert.equal(nexus.name, 'Nexus (Fireworks)')
  assert.equal(nexus.amount, 12.5)
  assert.equal(nexus.planned, true)
  assert.notEqual(nexus.payback, null)
  assert.equal(nexus.share, 100)

  // DeepSeek account and DeepSeek API appear even without a recorded plan.
  const account = summary.rows.find(row => row.provider === 'deepseek-account')
  assert.equal(account.name, 'DeepSeek 账号')
  assert.equal(account.amount, 1.25)
  assert.equal(account.payback, null)
  assert.equal(account.share, null)
  assert.equal(account.planned, false)

  const api = summary.rows.find(row => row.provider === 'deepseek-official')
  assert.equal(api.name, 'DeepSeek API')
  assert.equal(api.amount, 0.75)
  assert.equal(api.payback, null)
  assert.equal(api.share, null)

  // A known channel with no usage today is still listed at ¥0.
  const idle = summary.rows.find(row => row.provider === 'ollama')
  assert.equal(idle.amount, 0)
  assert.equal(idle.payback, null)

  // A provider only present in today's usage falls back to its provider id.
  const legacy = summary.rows.find(row => row.provider === 'legacy-provider')
  assert.equal(legacy.name, 'legacy-provider')
  assert.equal(legacy.amount, 0.5)

  // Header total covers every channel; cycle totals stay plan-only.
  assert.equal(summary.today, 15)
  assert.equal(summary.used, 100)
  assert.equal(summary.paid, 50)
  assert.equal(summary.done, 1)
  assert.equal(summary.total, 1)
})

test('formatCostCny and formatTokenCount keep per-turn costs readable', async () => {
  let captured
  globalThis.window = { __ModuleLoader__: { load(entry) { captured = entry } } }
  await import('../client.js?test=' + Date.now())
  const React = {
    createElement() {}, Fragment: Symbol('Fragment'),
    useState() {}, useEffect() {}, useMemo() {}, useCallback() {}, useRef() {},
  }
  const plugin = captured.factory(() => React)
  assert.equal(plugin.formatCostCny(0), '¥0')
  assert.equal(plugin.formatCostCny(0.0428), '¥0.0428')
  assert.equal(plugin.formatCostCny(0.00004), '<¥0.0001')
  assert.equal(plugin.formatCostCny(1.2345), '¥1.235')
  assert.equal(plugin.formatCostCny(12.3456), '¥12.35')
  assert.equal(plugin.formatCostCny(1234.5), '¥1,235')
  assert.equal(plugin.formatCostCny(-1), '—')
  assert.equal(plugin.formatTokenCount(999), '999')
  assert.equal(plugin.formatTokenCount(12345), '12.3K')
  assert.equal(plugin.formatTokenCount(1234567), '1.23M')
})
