import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildNextProvider,
  deriveEnvName,
  modelsFromConfig,
  normalizeModelsInput,
  redactSecrets,
  validateBaseURL,
  validateEnvName,
  validateKeyValue,
  validateProviderId,
} from '../lib/util.js'

test('provider id and env name validation', () => {
  assert.equal(validateProviderId(' my-gateway_1 '), 'my-gateway_1')
  assert.throws(() => validateProviderId(''), /渠道标识/)
  assert.throws(() => validateProviderId('bad id'), /渠道标识/)
  assert.equal(validateEnvName('MY_GATEWAY_KEY'), 'MY_GATEWAY_KEY')
  assert.throws(() => validateEnvName('1BAD'), /环境变量名/)
  assert.equal(deriveEnvName('my-gateway-1'), 'CHM_MY_GATEWAY_1_API_KEY')
})

test('key and URL validation never echo the key', () => {
  assert.equal(validateKeyValue('  sk-abc123  '), 'sk-abc123')
  assert.throws(() => validateKeyValue('   '), /不能为空/)
  assert.throws(() => validateKeyValue('line1\nline2'), /换行/)
  const secret = 'sk-very-secret-value'
  try {
    validateKeyValue(`${secret}\n`)
  } catch (error) {
    assert.equal(String(error.message).includes(secret), false)
  }
  assert.equal(validateBaseURL('https://api.example.com/v1///'), 'https://api.example.com/v1')
  assert.throws(() => validateBaseURL('ftp://example.com'), /http/)
  assert.throws(() => validateBaseURL('not a url'), /http/)
})

test('error text redaction removes exact secrets and common credential shapes', () => {
  const secret = 'KEY_ALPHA_SUPERSECRET'
  const raw = `failed for ${secret}: Authorization: Bearer abcdefgh12345678, url=https://x.test/v1?api_key=querysecret123&x=1 api_key: headersecret999`
  const safe = redactSecrets(raw, [secret])
  assert.equal(safe.includes(secret), false)
  assert.equal(safe.includes('abcdefgh12345678'), false)
  assert.equal(safe.includes('querysecret123'), false)
  assert.equal(safe.includes('headersecret999'), false)
  assert.match(safe, /\[REDACTED\]/)
  assert.match(safe, /api_key=\[REDACTED\]&x=1/)
})

test('models input normalization', () => {
  const models = normalizeModelsInput([
    { id: 'm1', name: ' Model 1 ', contextWindow: '1000000', maxTokens: 384000 },
    'm2',
  ])
  assert.deepEqual(models, [
    { id: 'm1', name: 'Model 1', contextWindow: 1000000, maxTokens: 384000 },
    { id: 'm2', name: 'm2', contextWindow: null, maxTokens: null },
  ])
  assert.throws(() => normalizeModelsInput([]), /至少填写一个模型/)
  assert.throws(() => normalizeModelsInput([{ id: 'm1' }, { id: 'm1' }]), /重复/)
  assert.throws(() => normalizeModelsInput([{ id: 'm1', contextWindow: 0 }]), /正整数/)
})

test('building a new provider fills a complete profile', () => {
  const next = buildNextProvider(undefined, {
    displayName: 'My Gateway',
    api: 'openai-completions',
    baseURL: 'https://gw.example.com/v1/',
    apiKeyEnv: 'MY_GW_KEY',
    models: [{ id: 'deepseek-v4.1-flash', name: 'DeepSeek', contextWindow: 1000000, maxTokens: 384000 }],
  }, { create: true })
  assert.equal(next.api, 'openai-completions')
  assert.equal(next.baseURL, 'https://gw.example.com/v1')
  assert.equal(next.apiKeyEnv, 'MY_GW_KEY')
  assert.deepEqual(next.models, [{
    id: 'deepseek-v4.1-flash',
    name: 'DeepSeek',
    contextWindow: 1000000,
    maxTokens: 384000,
  }])
  assert.throws(() => buildNextProvider(undefined, { models: [{ id: 'm' }] }, { create: true }), /API 协议/)
})

test('editing a provider preserves unknown fields and per-model settings', () => {
  const existing = {
    displayName: 'Old',
    api: 'anthropic-messages',
    baseURL: 'https://old.example.com',
    apiKeyEnv: 'OLD_KEY',
    headers: { 'x-team': 'a' },
    compat: { supportsStore: false },
    models: [{
      id: 'm1',
      name: 'Model One',
      reasoningEfforts: { low: 'low', high: 'high' },
      input: ['text', 'image'],
      contextWindow: 500000,
    }],
  }
  const next = buildNextProvider(existing, {
    displayName: 'New',
    api: 'anthropic-messages',
    baseURL: 'https://new.example.com',
    apiKeyEnv: 'NEW_KEY',
    models: [
      { id: 'm1', name: 'Model One', contextWindow: 1000000, maxTokens: 65536 },
      { id: 'm2', name: '', contextWindow: null, maxTokens: null },
    ],
  })
  assert.equal(next.displayName, 'New')
  assert.equal(next.headers['x-team'], 'a')
  assert.equal(next.compat.supportsStore, false)
  assert.deepEqual(next.models[0], {
    id: 'm1',
    name: 'Model One',
    reasoningEfforts: { low: 'low', high: 'high' },
    input: ['text', 'image'],
    contextWindow: 1000000,
    maxTokens: 65536,
  })
  assert.deepEqual(next.models[1], { id: 'm2', name: 'm2' })
  assert.equal(next.models[0].reasoningEfforts.low, 'low')
})

test('loader expressions block edits', () => {
  assert.throws(
    () => buildNextProvider({ apiKeyEnv: { __jsExpr: 'process.env.KEY' }, models: [{ id: 'm' }] }, { displayName: 'X' }),
    /!!js/,
  )
})

test('config models become client-safe models with reasoning', () => {
  const models = modelsFromConfig([
    { id: 'm1', name: 'M1', contextWindow: 1000000, maxTokens: 384000, reasoningEfforts: { low: 'low', high: 'high' } },
    { id: 'm2' },
    { name: 'missing id' },
  ])
  assert.equal(models.length, 2)
  assert.equal(models[0].name, 'M1')
  assert.deepEqual(models[0].reasoning.efforts.map(e => e.id), ['low', 'high'])
  assert.equal(models[1].name, 'm2')
})
