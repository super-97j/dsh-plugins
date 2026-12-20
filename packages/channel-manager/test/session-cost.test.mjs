import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zstdCompressSync } from 'node:zlib'
import { costUsdOf, computeSessionUsages, USD_CNY } from '../lib/usage.js'
import { foldEvent, sessionCostProjection, SESSION_COST_KEY } from '../lib/session-cost.js'

test('costUsdOf prices DeepSeek at the official peak/off-peak rates', () => {
  // Wednesday 10:30 Beijing → peak: input 1M × 0.3 + output 1M × 1.2 = 1.5 USD
  const peak = costUsdOf('deepseek-v4.1-flash', Date.parse('2026-12-16T02:30:00Z'), {
    inputTokens: 1_000_000, outputTokens: 1_000_000,
  })
  assert.ok(Math.abs(peak - 1.5) < 1e-9)
  // Sunday → off-peak: input 0.15 + output 0.6 + cache read 0.003 = 0.753 USD
  const off = costUsdOf('deepseek-v4.1-flash', Date.parse('2026-12-20T02:30:00Z'), {
    inputTokens: 1_000_000, outputTokens: 1_000_000, cacheReadTokens: 1_000_000,
  })
  assert.ok(Math.abs(off - 0.753) < 1e-9)
  assert.equal(costUsdOf('unknown-model', Date.now(), { inputTokens: 1 }), null)
})

test('sessionCost projection folds per-turn and whole-session list price', () => {
  const off = Date.parse('2026-12-20T02:30:00Z') // Sunday → off-peak
  let state = sessionCostProjection.init()
  state = foldEvent(state, { type: 'request/header', time: off, data: { header: { config: { provider: 'alpha', model: 'deepseek-v4.1-flash' } } } })
  state = foldEvent(state, { type: 'assistant/message', time: off, data: { turn: 1, usage: { inputTokens: 1_000_000, outputTokens: 0 } } })
  state = foldEvent(state, { type: 'assistant/message', time: off, data: { turn: 1, usage: { inputTokens: 0, outputTokens: 1_000_000 } } })
  state = foldEvent(state, { type: 'request/header', time: off, data: { header: { config: { provider: 'beta', model: 'gpt-6.3-astra' } } } })
  state = foldEvent(state, { type: 'assistant/message', time: off, data: { turn: 2, usage: { inputTokens: 1_000_000, outputTokens: 0 } } })
  // An unrelated event returns the same state reference.
  const same = foldEvent(state, { type: 'turn/start', time: off, data: { turn: 3 } })
  assert.equal(same, state)

  const view = sessionCostProjection.wire.view(state)
  assert.equal(view.turns['1'].calls, 2)
  assert.ok(Math.abs(view.turns['1'].costCny - (0.15 + 0.6) * USD_CNY) < 1e-9)
  assert.equal(view.turns['1'].input, 1_000_000)
  assert.equal(view.turns['1'].output, 1_000_000)
  assert.equal(view.turns['1'].models.length, 1)
  assert.equal(view.turns['1'].models[0].provider, 'alpha')
  assert.ok(Math.abs(view.turns['2'].costCny - 8 * USD_CNY) < 1e-9)
  assert.ok(Math.abs(view.total.costCny - view.turns['1'].costCny - view.turns['2'].costCny) < 1e-9)
  assert.equal(view.total.calls, 3)
  // The view is memoized per state reference.
  assert.equal(sessionCostProjection.wire.view(state), view)
  // The outgoing schema round-trips the view.
  assert.deepEqual(sessionCostProjection.wire.viewSchema.parse(view), view)
  // Unknown-price models are counted but flagged.
  let unknown = sessionCostProjection.init()
  unknown = foldEvent(unknown, { type: 'request/header', time: off, data: { header: { config: { provider: 'x', model: 'mystery' } } } })
  unknown = foldEvent(unknown, { type: 'assistant/message', time: off, data: { turn: 1, usage: { inputTokens: 100 } } })
  const uview = sessionCostProjection.wire.view(unknown)
  assert.equal(uview.total.costCny, 0)
  assert.equal(uview.total.unpriced, 1)
  assert.equal(SESSION_COST_KEY, 'channelManagerSessionCost')
})

test('computeSessionUsages totals one session log across days', async () => {
  const home = await mkdtemp(join(tmpdir(), 'channel-manager-session-cost-'))
  try {
    const dir = join(home, 'sessions', 'proj', 'session-abc')
    await mkdir(dir, { recursive: true })
    const off = Date.parse('2026-12-20T02:30:00Z')
    const events = [
      { type: 'request/header', time: off, data: { header: { config: { provider: 'alpha', model: 'deepseek-v4.1-flash' } } } },
      { type: 'assistant/message', time: off, data: { usage: { inputTokens: 1_000_000, outputTokens: 0 } } },
      { type: 'assistant/message', time: off, data: { usage: { inputTokens: 0, outputTokens: 1_000_000 } } },
    ]
    const text = events.map(event => JSON.stringify(event)).join('\n') + '\n'
    await writeFile(join(dir, 'session.v4.jsonl.zstd'), zstdCompressSync(Buffer.from(text, 'utf8')))
    const costs = computeSessionUsages(['session-abc', 'session-missing'], { root: join(home, 'sessions') })
    assert.equal(costs['session-missing'], null)
    assert.equal(costs['session-abc'].calls, 2)
    assert.ok(Math.abs(costs['session-abc'].cost - 0.75 * USD_CNY) < 1e-9)
    assert.equal(costs['session-abc'].input, 1_000_000)
    assert.equal(costs['session-abc'].output, 1_000_000)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})
