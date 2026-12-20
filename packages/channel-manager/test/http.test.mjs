import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../index.js'

function makeHarness() {
  const entry = {
    options: {
      id: 'llm-pi-ai',
      name: '@deepseek-ai/dsh-llm-pi-ai',
      config: {
        providers: {
          alpha: {
            displayName: 'Alpha',
            apiKeyEnv: 'ALPHA_KEY',
            models: [{ id: 'm1', name: 'Model One' }],
          },
        },
      },
    },
  }
  const secrets = new Map()
  const services = {
    configEditor: {
      entries: () => [entry],
      async edit(_target, change) {
        entry.options.config = change(structuredClone(entry.options.config), {})
      },
    },
    credentials: {
      async describe(ref) {
        return secrets.has(ref)
          ? { configured: true, source: 'stored', writable: true, masked: 'sk-…' }
          : { configured: false, writable: true }
      },
      async resolve(ref) { return secrets.has(ref) ? { value: secrets.get(ref), source: 'stored' } : undefined },
      async set(ref, value) { secrets.set(ref, value) },
      async unset(ref) { secrets.delete(ref) },
      async describeRecord() { return { configured: false } },
    },
    llm: {
      listProviders: () => [{ id: 'alpha', name: 'Alpha' }, { id: 'native', name: 'Native' }],
      async listModels(id) { return id === 'alpha' ? [{ id: 'm1', name: 'Model One' }] : [] },
      async resolveModelInfo(provider, model) {
        if (provider === 'alpha' && model === 'm1') return { provider, id: model, name: 'Model One' }
        throw new Error('unknown model')
      },
      async *stream() {
        yield { type: 'text-delta', index: 0, text: 'OK' }
        yield { type: 'usage', usage: { outputTokens: 1 } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    },
    modelController: { async catalog() { return null } },
    agentDefaultModel: {
      currentSelection: () => null,
      async saveSelection() {},
    },
  }
  let route
  const tools = []
  const ctx = {
    get: name => services[name],
    effect(fn) { fn() },
    webServer: { register(definition) { route = definition; return () => {} } },
    tools: { register(tool) { tools.push(tool); return () => {} } },
    sessionProjections: { register() { return { dispose() {} } } },
  }
  return { ctx, entry, secrets, getRoute: () => route, tools }
}

async function call(route, payload, { method = 'POST', headers = {}, peer = { principal: { kind: 'owner' } } } = {}) {
  const body = payload === undefined ? Buffer.alloc(0) : Buffer.from(JSON.stringify(payload))
  const req = {
    method,
    headers: { 'content-type': 'application/json', 'x-channel-manager': '1', ...headers },
    async *[Symbol.asyncIterator]() { yield body },
  }
  let status = 0
  let responseBody = ''
  const res = {
    writeHead(code) { status = code },
    end(chunk) { responseBody = chunk ? String(chunk) : '' },
  }
  await route.handler(req, res, peer)
  return { status, json: responseBody ? JSON.parse(responseBody) : null }
}

test('HTTP route enforces owner, POST, content type and header checks', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'channel-manager-http-'))
  try {
    const harness = makeHarness()
    apply(harness.ctx, { dataDir: dir })
    const route = harness.getRoute()
    assert.equal(route.path, '/channel-manager/api')
    assert.equal(route.auth, 'required')

    const denied = await call(route, { action: 'state' }, { peer: { principal: { kind: 'guest' } } })
    assert.equal(denied.status, 403)

    const missingHeader = await call(route, { action: 'state' }, { headers: { 'x-channel-manager': '0' } })
    assert.equal(missingHeader.status, 403)

    const wrongMethod = await call(route, undefined, { method: 'GET' })
    assert.equal(wrongMethod.status, 405)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('HTTP actions drive the same manager operations as the UI without echoing secrets', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'channel-manager-http-'))
  try {
    const harness = makeHarness()
    apply(harness.ctx, { dataDir: dir })
    const route = harness.getRoute()

    const state = await call(route, { action: 'state', input: {} })
    assert.equal(state.status, 200)
    assert.equal(state.json.ok, true)
    assert.equal(state.json.result.channels.length, 2)

    const quotas = await call(route, { action: 'quotas', input: {} })
    assert.equal(quotas.status, 200)
    assert.equal(quotas.json.result.quotas.alpha.status, 'unsupported')

    const manual = await call(route, { action: 'saveManualQuota', input: { provider: 'alpha', remaining: 12000, total: 20000, unit: 'Credits', resetsAt: '2027-01-20' } })
    assert.equal(manual.status, 200)
    assert.equal(manual.json.result.manual.remaining, 12000)
    assert.equal(manual.json.result.provider, 'alpha')

    const afterManual = await call(route, { action: 'quotas', input: {} })
    assert.equal(afterManual.json.result.quotas.alpha.manual.remaining, 12000)

    const clearedManual = await call(route, { action: 'clearManualQuota', input: { provider: 'alpha' } })
    assert.equal(clearedManual.status, 200)
    assert.equal(clearedManual.json.result.manual, null)
    const afterClear = await call(route, { action: 'quotas', input: {} })
    assert.equal(afterClear.json.result.quotas.alpha.manual, undefined)

    const created = await call(route, {
      action: 'saveChannel',
      input: {
        mode: 'create',
        provider: 'webcreated',
        displayName: 'Web Created',
        api: 'openai-completions',
        baseURL: 'https://webcreated.example.com/v1',
        apiKeyEnv: '',
        key: 'sk-webcreated-secret',
        models: [{ id: 'w1' }],
      },
    })
    assert.equal(created.status, 200)
    assert.equal(JSON.stringify(created.json).includes('sk-webcreated-secret'), false)
    assert.equal(harness.entry.options.config.providers.webcreated.apiKeyEnv, 'CHM_WEBCREATED_API_KEY')
    assert.equal(harness.secrets.get('CHM_WEBCREATED_API_KEY'), 'sk-webcreated-secret')

    const saved = await call(route, { action: 'setKey', input: { provider: 'alpha', key: 'sk-alpha-new' } })
    assert.equal(saved.status, 200)
    assert.equal(JSON.stringify(saved.json).includes('sk-alpha-new'), false)
    assert.equal(harness.secrets.get('ALPHA_KEY'), 'sk-alpha-new')

    const cleared = await call(route, { action: 'clearKey', input: { provider: 'alpha' } })
    assert.equal(cleared.status, 200)
    assert.equal(harness.secrets.has('ALPHA_KEY'), false)

    const probed = await call(route, { action: 'test', input: { provider: 'alpha', model: 'm1' } })
    assert.equal(probed.status, 200)
    assert.equal(probed.json.result.test.ok, true)
    assert.equal('preview' in probed.json.result.test, false)

    const notFound = await call(route, { action: 'deleteChannel', input: { provider: 'missing-provider' } })
    assert.equal(notFound.status, 404)
    assert.equal(notFound.json.ok, false)

    const unknown = await call(route, { action: 'nope' })
    assert.equal(unknown.status, 400)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('tools are registered with the expected names', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'channel-manager-http-'))
  try {
    const harness = makeHarness()
    apply(harness.ctx, { dataDir: dir })
    assert.deepEqual(harness.tools.map(tool => tool.name), ['channels_status', 'channels_manage'])
    const status = await harness.tools[0].execute({})
    const parsed = JSON.parse(status)
    assert.equal(parsed.channels.length, 2)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
