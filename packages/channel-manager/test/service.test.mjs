import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createChannelManager, cycleBoundsOf } from '../lib/service.js'
import { createChannelStore } from '../lib/store.js'
import { dayKeyOf } from '../lib/usage.js'

function makeFixture(initialProviders = {}) {
  const entry = {
    options: {
      id: 'llm-pi-ai',
      name: '@deepseek-ai/dsh-llm-pi-ai',
      config: { providers: structuredClone(initialProviders) },
    },
  }
  const editor = {
    entries: () => [entry],
    async edit(target, change) {
      assert.equal(target, entry)
      const next = change(structuredClone(entry.options.config), {})
      entry.options.config = next
    },
  }
  const secrets = new Map()
  const credentials = {
    async describe(ref) {
      return secrets.has(ref)
        ? { configured: true, source: 'stored', writable: true, masked: 'sk-…' + String(secrets.get(ref)).slice(-3) }
        : { configured: false, writable: true }
    },
    async resolve(ref) { return secrets.has(ref) ? { value: secrets.get(ref), source: 'stored' } : undefined },
    async set(ref, value) { secrets.set(ref, value) },
    async unset(ref) { secrets.delete(ref) },
    async describeRecord() { return { configured: false } },
  }
  let selection = null
  const defaultModel = {
    currentSelection: () => selection,
    async saveSelection(next) { selection = next },
  }
  const llm = {
    listProviders: () => [
      { id: 'alpha', name: 'Alpha' },
      { id: 'beta', name: 'Beta' },
      { id: 'native', name: 'Native account' },
    ],
    async listModels(provider) {
      if (provider === 'alpha') return [{ id: 'm1', name: 'Model One' }]
      if (provider === 'beta') return [{ id: 'm2', name: 'Model Two' }]
      return []
    },
    async resolveModelInfo(provider, model) {
      if (provider === 'alpha' && model === 'm1') {
        return {
          provider, id: model, name: 'Model One',
          reasoning: { efforts: [{ id: 'low', name: 'low' }, { id: 'high', name: 'high' }], defaultEffort: 'low' },
        }
      }
      if (provider === 'beta' && model === 'm2') return { provider, id: model, name: 'Model Two' }
      if (provider === 'native' && model === 'n1') return { provider, id: model, name: 'Native' }
      if (provider === 'gamma' && model === 'g1') return { provider, id: model, name: 'Gamma One' }
      throw new Error('unknown model')
    },
    async *stream() {
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text: 'OK' }
      yield { type: 'usage', usage: { inputTokens: 8, outputTokens: 1 } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
  const modelController = {
    async catalog() {
      return {
        default: selection ?? { provider: 'alpha', model: 'm1', reasoningEffort: 'low' },
        routableProviders: ['alpha', 'beta', 'native'],
        groups: [
          {
            id: 'alpha', name: 'Alpha', models: [{
              id: 'm1', name: 'Model One',
              reasoning: { efforts: [{ id: 'low', name: 'low' }, { id: 'high', name: 'high' }], defaultEffort: 'low' },
            }],
          },
          { id: 'beta', name: 'Beta', models: [{ id: 'm2', name: 'Model Two' }] },
          { id: 'native', name: 'Native account', models: [{ id: 'n1', name: 'Native model' }] },
        ],
        failures: [],
      }
    },
  }
  const costMeter = {
    async getLocalState() {
      return {
        config: { currency: 'CNY', symbol: '¥', fxRates: { USD: 1, CNY: 6.7 } },
        today: {
          byProviderModel: {
            'alpha:m1': { input: 1000, output: 200, cacheRead: 3000, cacheWrite: 0, calls: 3, cost: 0.1, apiCost: 0.1, costCny: 0.7, apiCostCny: 0.7 },
            'alpha:m2': { input: 500, output: 100, cacheRead: 0, cacheWrite: 0, calls: 1, cost: 0.05, apiCost: 0.05, costCny: 0.35, apiCostCny: 0.35 },
            'native:n1': { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, calls: 1, cost: 0.001, apiCost: 0.001, costCny: 0.007, apiCostCny: 0.007 },
          },
        },
        meta: { dayKey: '2026-12-20' },
      }
    },
  }
  const services = { configEditor: editor, credentials, llm, agentDefaultModel: defaultModel, modelController, costMeter }
  const ctx = { get: name => services[name] }
  return { ctx, entry, secrets, services }
}

async function withManager(fn, initialProviders) {
  const dir = await mkdtemp(join(tmpdir(), 'channel-manager-test-'))
  try {
    const fixture = makeFixture(initialProviders)
    const store = createChannelStore({ dir })
    const manager = createChannelManager(fixture.ctx, { store })
    await fn({ ...fixture, store, manager, dir })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test('state lists managed and native channels with safe credential info', async () => {
  await withManager(async ({ manager, secrets }) => {
    secrets.set('ALPHA_KEY', 'sk-alpha-secret')
    const state = await manager.state()
    assert.equal(state.channels.length, 3)
    const alpha = state.channels.find(c => c.id === 'alpha')
    assert.equal(alpha.managed, true)
    assert.equal(alpha.registered, true)
    assert.equal(alpha.credential.configured, true)
    assert.equal(JSON.stringify(state).includes('sk-alpha-secret'), false)
    const native = state.channels.find(c => c.id === 'native')
    assert.equal(native.managed, false)
    assert.equal(native.credential.kind, 'none')
    assert.equal(state.default.provider, 'alpha')
    assert.equal(state.default.model, 'm1')
  }, {
    alpha: {
      displayName: 'Alpha',
      apiKeyEnv: 'ALPHA_KEY',
      models: [{ id: 'm1', name: 'Model One', reasoningEfforts: { low: 'low', high: 'high' } }],
    },
  })
})

test('add, key lifecycle, set default, and delete enforce invariants', async () => {
  await withManager(async ({ manager, entry, secrets }) => {
    const created = await manager.saveChannel({
      mode: 'create',
      provider: 'gamma',
      displayName: 'Gamma Gateway',
      api: 'openai-completions',
      baseURL: 'https://gamma.example.com/v1',
      apiKeyEnv: '',
      key: 'sk-gamma-secret',
      models: [{ id: 'g1', name: 'Gamma One', contextWindow: 128000, maxTokens: 8192 }],
    })
    assert.equal(entry.options.config.providers.gamma.apiKeyEnv, 'CHM_GAMMA_API_KEY')
    assert.equal(secrets.get('CHM_GAMMA_API_KEY'), 'sk-gamma-secret')
    const gamma = created.state.channels.find(c => c.id === 'gamma')
    assert.equal(gamma.credential.configured, true)
    assert.equal(JSON.stringify(created.state).includes('sk-gamma-secret'), false)

    await manager.clearKey({ provider: 'gamma' })
    assert.equal(secrets.has('CHM_GAMMA_API_KEY'), false)

    await assert.rejects(
      () => manager.saveChannel({ mode: 'edit', provider: 'gamma', apiKeyEnv: '', key: 'sk-other', models: [{ id: 'g1' }] }),
      /密钥引用/,
    )

    await manager.setKey({ provider: 'gamma', key: 'sk-gamma-2' })
    assert.equal(secrets.get('CHM_GAMMA_API_KEY'), 'sk-gamma-2')

    await assert.rejects(
      () => manager.setDefault({ provider: 'gamma', model: 'g1', reasoningEffort: 'high' }),
      /没有声明思考等级/,
    )
    const withDefault = await manager.setDefault({ provider: 'gamma', model: 'g1' })
    assert.equal(withDefault.state.default.provider, 'gamma')
    assert.equal(withDefault.state.default.model, 'g1')
    assert.equal(withDefault.state.default.reasoningEffort, undefined)

    await assert.rejects(() => manager.deleteChannel({ provider: 'gamma' }), /默认模型/)
    await manager.setDefault({ provider: 'beta', model: 'm2' })
    const deleted = await manager.deleteChannel({ provider: 'gamma' })
    assert.equal(entry.options.config.providers.gamma, undefined)
    assert.equal(deleted.state.channels.some(c => c.id === 'gamma'), false)

    await assert.rejects(
      () => manager.saveChannel({ mode: 'create', provider: 'native', api: 'openai-completions', baseURL: 'https://x.example.com', models: ['m'] }),
      /已被内置渠道|占用/,
    )
    await assert.rejects(
      () => manager.saveChannel({ mode: 'edit', provider: 'native', displayName: 'X' }),
      /找不到可编辑/,
    )
  }, {
    alpha: {
      displayName: 'Alpha', apiKeyEnv: 'ALPHA_KEY',
      models: [{ id: 'm1', name: 'Model One', reasoningEfforts: { low: 'low', high: 'high' } }],
    },
    beta: { displayName: 'Beta', models: [{ id: 'm2', name: 'Model Two' }] },
  })
})

test('editing preserves provider and per-model extras', async () => {
  await withManager(async ({ manager, entry }) => {
    await manager.saveChannel({
      mode: 'edit',
      provider: 'alpha',
      displayName: 'Alpha Renamed',
      api: '',
      baseURL: '',
      apiKeyEnv: 'ALPHA_KEY',
      models: [{ id: 'm1', name: 'Model One', contextWindow: 1000000, maxTokens: 384000 }],
    })
    const alpha = entry.options.config.providers.alpha
    assert.equal(alpha.displayName, 'Alpha Renamed')
    assert.equal(alpha.compat.keep, true)
    assert.equal(alpha.models[0].reasoningEfforts.max, 'max')
    assert.equal(alpha.models[0].input[0], 'text')
  }, {
    alpha: {
      displayName: 'Alpha', apiKeyEnv: 'ALPHA_KEY', compat: { keep: true },
      models: [{ id: 'm1', name: 'Model One', input: ['text', 'image'], reasoningEfforts: { max: 'max' } }],
    },
  })
})

test('speed probe records metrics and keeps them separate from secrets', async () => {
  await withManager(async ({ manager }) => {
    const result = await manager.testChannel({ provider: 'alpha', model: 'm1', reasoningEffort: 'high' })
    assert.equal(result.test.ok, true)
    assert.equal(result.test.provider, 'alpha')
    assert.equal(result.test.model, 'm1')
    assert.equal(result.test.outputTokens, 1)
    assert.equal(result.test.estimated, false)
    assert.equal(typeof result.test.ttftMs, 'number')
    assert.equal(typeof result.test.tps, 'number')
    assert.equal(result.test.effort, 'high')
    assert.equal('preview' in result.test, false)
    assert.equal(result.state.tests.length, 1)
    assert.equal(result.state.tests[0].model, 'm1')
  }, {
    alpha: {
      displayName: 'Alpha', apiKeyEnv: 'ALPHA_KEY',
      models: [{ id: 'm1', name: 'Model One', reasoningEfforts: { low: 'low', high: 'high' } }],
    },
  })
})

test('failing stream becomes an explicit failed test rather than a throw', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'channel-manager-test-'))
  try {
    const fixture = makeFixture({
      alpha: { displayName: 'Alpha', apiKeyEnv: 'ALPHA_KEY', models: [{ id: 'm1', name: 'Model One' }] },
    })
    fixture.services.llm.stream = async function* () {
      yield { type: 'finish', reason: { kind: 'error', failure: { message: 'QUOTA: quota exhausted', code: 'QUOTA' } } }
    }
    const manager = createChannelManager(fixture.ctx, { store: createChannelStore({ dir }) })
    const result = await manager.testChannel({ provider: 'alpha', model: 'm1' })
    assert.equal(result.test.ok, false)
    assert.match(result.test.error, /quota exhausted/)
    assert.equal(result.state.tests.length, 1)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('upstream errors are redacted before they reach state, storage or callers', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'channel-manager-test-'))
  try {
    const fixture = makeFixture({
      alpha: { displayName: 'Alpha', apiKeyEnv: 'ALPHA_KEY', models: [{ id: 'm1', name: 'Model One' }] },
    })
    const secret = 'KEY_ALPHA_SUPERSECRET'
    fixture.secrets.set('ALPHA_KEY', secret)
    fixture.services.llm.stream = async function* () {
      throw new Error(`upstream failed: ${secret}; Authorization: Bearer abcdefgh12345678; ?api_key=querysecret123`)
    }
    const manager = createChannelManager(fixture.ctx, { store: createChannelStore({ dir }) })
    const result = await manager.testChannel({ provider: 'alpha', model: 'm1' })
    assert.equal(result.test.ok, false)
    assert.equal(result.test.error.includes(secret), false)
    assert.equal(result.test.error.includes('abcdefgh12345678'), false)
    assert.equal(result.test.error.includes('querysecret123'), false)
    assert.match(result.test.error, /\[REDACTED\]/)
    assert.equal(JSON.stringify(result.state).includes(secret), false)
    const persisted = JSON.stringify(await createChannelStore({ dir }).read())
    assert.equal(persisted.includes(secret), false)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a key-store failure after config save returns a warning instead of trapping a create retry', async () => {
  await withManager(async ({ manager, entry, services }) => {
    services.credentials.set = async () => { throw new Error('key store offline for secret-key-XYZ987') }
    const result = await manager.saveChannel({
      mode: 'create',
      provider: 'partial',
      displayName: 'Partial',
      api: 'openai-completions',
      baseURL: 'https://partial.example.com/v1',
      apiKeyEnv: 'PARTIAL_KEY',
      key: 'secret-key-XYZ987',
      models: [{ id: 'p1' }],
    })
    assert.ok(entry.options.config.providers.partial, 'config was saved')
    assert.equal(typeof result.warning, 'string')
    assert.equal(result.warning.includes('secret-key-XYZ987'), false)
    assert.match(result.warning, /\[REDACTED\]/)
    const channel = result.state.channels.find(item => item.id === 'partial')
    assert.ok(channel)
    assert.equal(channel.credential.configured, false)
  })
})

test('quota snapshot marks unsupported channels and manual quotas can be saved and cleared', async () => {
  await withManager(async ({ manager, store }) => {
    const initial = await manager.quotas({ force: true })
    assert.equal(initial.quotas.alpha.status, 'unsupported')
    assert.equal(initial.quotas.alpha.windows.length, 0)

    const saved = await manager.saveManualQuota({
      provider: 'alpha', remaining: 12000, total: 20000, unit: 'Credits',
      resetsAt: '2027-01-20', note: 'from console',
    })
    assert.equal(saved.provider, 'alpha')
    assert.equal(saved.manual.remaining, 12000)
    assert.equal(saved.manual.total, 20000)
    assert.equal(saved.manual.resetsAt, '2027-01-20')
    assert.equal((await store.read()).manualQuotas.alpha.remaining, 12000)
    const afterSave = await manager.quotas({ force: true })
    assert.equal(afterSave.quotas.alpha.manual.remaining, 12000)

    await assert.rejects(() => manager.saveManualQuota({ provider: 'missing-channel', remaining: 1 }), /找不到渠道/)
    await assert.rejects(() => manager.saveManualQuota({ provider: 'alpha', remaining: 25000, total: 20000 }), /不能大于/)
    await assert.rejects(() => manager.saveManualQuota({ provider: 'alpha', remaining: -1 }), /非负数/)

    const cleared = await manager.clearManualQuota({ provider: 'alpha' })
    assert.equal(cleared.manual, null)
    assert.equal((await store.read()).manualQuotas.alpha, undefined)
    const afterClear = await manager.quotas({ force: true })
    assert.equal(afterClear.quotas.alpha.manual, undefined)
  }, {
    alpha: { displayName: 'Alpha', apiKeyEnv: 'ALPHA_KEY', models: [{ id: 'm1', name: 'Model One' }] },
  })
})

test('custom channel order is persisted, applied, and cleaned up on delete', async () => {
  await withManager(async ({ manager, store }) => {
    const initial = await manager.state()
    assert.deepEqual(initial.channels.map(c => c.id), ['alpha', 'beta', 'native'])

    const saved = await manager.setOrder({ order: ['native', 'alpha', 'beta'] })
    assert.deepEqual(saved.order, ['native', 'alpha', 'beta'])
    assert.deepEqual(saved.state.channels.map(c => c.id), ['native', 'alpha', 'beta'])
    assert.deepEqual((await store.read()).order, ['native', 'alpha', 'beta'])

    // New channels are appended after the custom order.
    await manager.saveChannel({
      mode: 'create', provider: 'gamma', displayName: 'Gamma Gateway',
      api: 'openai-completions', baseURL: 'https://gamma.example.com/v1', apiKeyEnv: '',
      models: [{ id: 'g1', name: 'Gamma One' }],
    })
    assert.deepEqual((await manager.state()).channels.map(c => c.id), ['native', 'alpha', 'beta', 'gamma'])

    // The custom order can move the new channel to the front.
    const front = await manager.setOrder({ order: ['gamma', 'native', 'alpha', 'beta'] })
    assert.deepEqual(front.state.channels.map(c => c.id), ['gamma', 'native', 'alpha', 'beta'])

    // Deleting a channel drops it from the stored order.
    await manager.deleteChannel({ provider: 'gamma' })
    assert.deepEqual((await store.read()).order, ['native', 'alpha', 'beta'])
    assert.deepEqual((await manager.state()).channels.map(c => c.id), ['native', 'alpha', 'beta'])

    // Unknown ids are ignored; channels omitted from the submission are appended.
    const partial = await manager.setOrder({ order: ['beta', 'ghost'] })
    assert.deepEqual(partial.order, ['beta', 'native', 'alpha'])

    await assert.rejects(() => manager.setOrder({ order: 'nope' }), /请求格式无效/)
  }, {
    alpha: { displayName: 'Alpha', apiKeyEnv: 'ALPHA_KEY', models: [{ id: 'm1', name: 'Model One' }] },
    beta: { displayName: 'Beta', apiKeyEnv: 'BETA_KEY', models: [{ id: 'm2', name: 'Model Two' }] },
  })
})

async function withSessionLog(events, fn) {
  const { mkdir } = await import('node:fs/promises')
  const { zstdCompressSync } = await import('node:zlib')
  const home = await mkdtemp(join(tmpdir(), 'channel-manager-home-'))
  const dir = join(home, 'sessions', 'proj', 'session-1')
  await mkdir(dir, { recursive: true })
  const text = events.map(event => JSON.stringify(event)).join('\n') + '\n'
  await writeFile(join(dir, 'session.v4.jsonl.zstd'), zstdCompressSync(Buffer.from(text, 'utf8')))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    await fn(home)
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await rm(home, { recursive: true, force: true })
  }
}

test('today usage is aggregated from the session logs and priced at DeepSeek list rates', async () => {
  const now = Date.now()
  const yesterday = now - 2 * 24 * 3600 * 1000
  const events = [
    { type: 'request/header', time: now, data: { header: { config: { provider: 'alpha', model: 'deepseek-v4.1-flash' } } } },
    { type: 'assistant/message', time: now, data: { usage: { inputTokens: 1000000, outputTokens: 500000, cacheReadTokens: 2000000, cacheWriteTokens: 0 } } },
    { type: 'assistant/message', time: now, data: { usage: { inputTokens: 1000000, outputTokens: 500000, cacheReadTokens: 0, cacheWriteTokens: 0 } } },
    { type: 'request/header', time: now, data: { header: { config: { provider: 'beta', model: 'gpt-6.3-astra' } } } },
    { type: 'assistant/message', time: now, data: { usage: { inputTokens: 1000000, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 } } },
    // yesterday's message is ignored
    { type: 'assistant/message', time: yesterday, data: { usage: { inputTokens: 9000000, outputTokens: 9000000 } } },
  ]
  await withSessionLog(events, async () => {
    await withManager(async ({ manager }) => {
      const snapshot = await manager.state()
      assert.equal(snapshot.usage.available, true)
      assert.equal(snapshot.usage.currency, 'CNY')
      assert.equal(snapshot.usage.symbol, '¥')
      assert.equal(snapshot.usage.day, new Date(now).toLocaleDateString('sv-SE'))
      assert.equal(snapshot.usage.rates.CNY, 6.7038)
      const alpha = snapshot.usage.byProvider.alpha
      // (1M×0.15 + 0.5M×0.6 + 2M×0.003) + (1M×0.15 + 0.5M×0.6) = 0.906 USD → ×6.7038
      assert.ok(Math.abs(alpha.cost - 0.906 * 6.7038) < 1e-6, String(alpha.cost))
      assert.equal(alpha.calls, 2)
      assert.equal(alpha.input, 2000000)
      assert.equal(alpha.output, 1000000)
      assert.equal(alpha.cacheRead, 2000000)
      assert.equal(alpha.tokens, 5000000)
      const beta = snapshot.usage.byProvider.beta
      assert.ok(Math.abs(beta.cost - 8 * 6.7038) < 1e-6, String(beta.cost))
      assert.equal(beta.calls, 1)
    }, {
      alpha: { displayName: 'Alpha', apiKeyEnv: 'ALPHA_KEY', models: [{ id: 'm1', name: 'Model One' }] },
      beta: { displayName: 'Beta', models: [{ id: 'm2', name: 'Model Two' }] },
    })
  })
})

test('usage is empty when no session log exists for today', async () => {
  const home = await mkdtemp(join(tmpdir(), 'channel-manager-home-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    await withManager(async ({ manager }) => {
      const snapshot = await manager.state()
      assert.equal(snapshot.usage.available, true)
      assert.deepEqual(snapshot.usage.byProvider, {})
    }, {
      alpha: { displayName: 'Alpha', apiKeyEnv: 'ALPHA_KEY', models: [{ id: 'm1', name: 'Model One' }] },
    })
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await rm(home, { recursive: true, force: true })
  }
})

test('DeepSeek peak pricing doubles the rate inside the Beijing weekday peak window', async () => {
  const { isPeakAt, priceOf, USD_CNY } = await import('../lib/usage.js')
  // Wednesday 2026-12-16 10:30 Beijing = 02:30 UTC → peak window [1,4)
  assert.equal(isPeakAt(Date.parse('2026-12-16T02:30:00Z')), true)
  // Same day 13:30 Beijing = 05:30 UTC → outside windows → off-peak
  assert.equal(isPeakAt(Date.parse('2026-12-16T05:30:00Z')), false)
  // Sunday 2026-12-20 10:30 Beijing → weekend → off-peak
  assert.equal(isPeakAt(Date.parse('2026-12-20T02:30:00Z')), false)
  assert.deepEqual(priceOf('deepseek-v4.1-flash'), { deepseek: true })
  assert.equal(priceOf('gpt-6.3-astra').cacheMiss, 8)
  assert.equal(USD_CNY, 6.7038)
})

test('loading a legacy store strips old model-output previews from memory and disk', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'channel-manager-store-'))
  try {
    const legacy = {
      version: 1,
      tests: [{ provider: 'a', model: 'm', ok: true, at: 1, preview: 'legacy output' }],
    }
    await writeFile(join(dir, 'state.json'), JSON.stringify(legacy))
    const store = createChannelStore({ dir })
    const state = await store.read()
    assert.equal('preview' in state.tests[0], false)
    const disk = JSON.parse(await readFile(join(dir, 'state.json'), 'utf8'))
    assert.equal('preview' in disk.tests[0], false)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('store persists tests and removes them with a provider', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'channel-manager-store-'))
  try {
    const store = createChannelStore({ dir })
    await store.recordTest({ provider: 'a', model: 'm', ok: true, at: 1 })
    await store.recordTest({ provider: 'b', model: 'm', ok: true, at: 2 })
    await store.recordTest({ provider: 'a', model: 'm', ok: false, at: 3, error: 'x' })
    let state = await store.read()
    assert.equal(state.tests.length, 2)
    assert.equal(state.tests.find(t => t.provider === 'a').ok, false)
    const again = createChannelStore({ dir })
    state = await again.read()
    assert.equal(state.tests.length, 2)
    await again.removeProvider('a')
    state = await again.read()
    assert.deepEqual(state.tests.map(t => t.provider), ['b'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('membership plans can be recorded per channel and cleared', async () => {
  await withManager(async ({ manager }) => {
    const saved = await manager.savePlan({ provider: 'alpha', tier: 'Pro', fee: 20, currency: 'USD', allowance: 60 })
    assert.equal(saved.provider, 'alpha')
    assert.equal(saved.plan.tier, 'Pro')
    assert.equal(saved.plan.fee, 20)
    assert.equal(saved.plan.currency, 'USD')
    assert.equal(saved.plan.allowance, 60)
    let snapshot = await manager.state()
    assert.equal(snapshot.plans.alpha.tier, 'Pro')
    assert.equal(snapshot.plans.alpha.allowance, 60)

    // Allowance is optional; fee must be positive and the channel must exist.
    await manager.savePlan({ provider: 'beta', tier: 'Team', fee: 8, currency: 'CNY', allowance: null })
    snapshot = await manager.state()
    assert.equal(snapshot.plans.beta.allowance, null)
    assert.equal(snapshot.plans.beta.currency, 'CNY')
    await assert.rejects(() => manager.savePlan({ provider: 'alpha', fee: 0 }), /会员费必须是正数/)
    await assert.rejects(() => manager.savePlan({ provider: 'alpha', fee: 5, allowance: -1 }), /每月额度必须是正数/)
    await assert.rejects(() => manager.savePlan({ provider: 'missing-channel', fee: 5 }), /找不到渠道/)

    const cleared = await manager.clearPlan({ provider: 'alpha' })
    assert.equal(cleared.plan, null)
    snapshot = await manager.state()
    assert.equal(snapshot.plans.alpha, undefined)
    assert.equal(snapshot.plans.beta.tier, 'Team')
  }, {
    alpha: { displayName: 'Alpha', apiKeyEnv: 'ALPHA_KEY', models: [{ id: 'm1', name: 'Model One' }] },
    beta: { displayName: 'Beta', models: [{ id: 'm2', name: 'Model Two' }] },
  })
})


test('a plan start date drives the since-start cumulative usage and is validated', async () => {
  const now = Date.now()
  const day = dayKeyOf(now)
  const events = [
    { type: 'request/header', time: now, data: { header: { config: { provider: 'alpha', model: 'deepseek-v4.1-flash' } } } },
    { type: 'assistant/message', time: now, data: { usage: { inputTokens: 1000000, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 } } },
  ]
  await withSessionLog(events, async () => {
    await withManager(async ({ manager }) => {
      await manager.savePlan({ provider: 'alpha', tier: '包月', fee: 39, currency: 'CNY', startedAt: day })
      const snapshot = await manager.state()
      assert.equal(snapshot.plans.alpha.startedAt, day)
      assert.equal(snapshot.usage.since.alpha.from, day)
      assert.ok(Math.abs(snapshot.usage.since.alpha.cost - 0.15 * 6.7038) < 1e-6, String(snapshot.usage.since.alpha.cost))
      assert.equal(snapshot.usage.cycle.alpha.from, day)
      assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(snapshot.usage.cycle.alpha.next))
      assert.ok(Math.abs(snapshot.usage.cycle.alpha.cost - 0.15 * 6.7038) < 1e-6)
      await assert.rejects(
        () => manager.savePlan({ provider: 'alpha', fee: 39, startedAt: '2026/12/01' }),
        /开通日期格式/,
      )
    }, {
      alpha: { displayName: 'Alpha', apiKeyEnv: 'ALPHA_KEY', models: [{ id: 'm1', name: 'Model One' }] },
    })
  })
})


test('cycleBoundsOf returns the current monthly anniversary window', () => {
  assert.deepEqual(cycleBoundsOf('2026-11-20', '2026-12-20'), { from: '2026-12-20', next: '2027-01-20' })
  assert.deepEqual(cycleBoundsOf('2026-11-25', '2026-12-20'), { from: '2026-11-25', next: '2026-12-25' })
  assert.deepEqual(cycleBoundsOf('2026-12-19', '2026-12-20'), { from: '2026-12-19', next: '2027-01-19' })
  assert.deepEqual(cycleBoundsOf('2026-12-20', '2026-12-20'), { from: '2026-12-20', next: '2027-01-20' })
  // Month-end anniversaries clamp to the last day of shorter months.
  assert.deepEqual(cycleBoundsOf('2026-01-31', '2026-02-28'), { from: '2026-02-28', next: '2026-03-31' })
})

test('accountBalance reports the DeepSeek account wallet balance separately', async () => {
  await withManager(async ({ manager, services }) => {
    // No DeepSeek account service → no balance.
    assert.equal(await manager.accountBalance(), null)
    services.deepseekAccount = {
      async getBalance() {
        return {
          status: 'ready',
          value: [{ currency: 'CNY', balance: 6.4 }],
          bonusWallets: [{ currency: 'CNY', balance: 0.0087 }],
        }
      },
    }
    const balance = await manager.accountBalance({ fresh: true })
    assert.equal(balance.provider, 'deepseek-account')
    assert.equal(balance.currency, 'CNY')
    assert.ok(Math.abs(balance.remaining - 6.4087) < 1e-9)
    assert.ok(Math.abs(balance.toppedUp - 6.4) < 1e-9)
    assert.ok(Math.abs(balance.granted - 0.0087) < 1e-9)
    // Cached briefly: a second call without fresh returns the same snapshot.
    services.deepseekAccount = { async getBalance() { return null } }
    assert.equal((await manager.accountBalance()).remaining, balance.remaining)
  })
})
