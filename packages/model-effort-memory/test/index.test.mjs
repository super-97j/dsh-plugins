import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { decideEffort, loadStore, saveStore, routeKey } from '../index.js'

const empty = () => ({ version: 1, efforts: {} })

test('an explicit effort change on the current model is remembered', () => {
  const current = { provider: 'nexus', model: 'a', reasoningEffort: 'high' }
  const decision = decideEffort(empty(), { provider: 'nexus', model: 'a', reasoningEffort: 'low' }, current, ['low', 'high'])
  assert.equal(decision.request.reasoningEffort, 'low')
  assert.equal(decision.store.efforts['nexus/a'], 'low')
})

test('switching to a model replays the effort it was last given', () => {
  const store = { version: 1, efforts: { 'nexus/a': 'low' } }
  const current = { provider: 'nexus', model: 'b', reasoningEffort: 'high' }
  const decision = decideEffort(store, { provider: 'nexus', model: 'a', reasoningEffort: 'high' }, current, ['low', 'high'])
  assert.equal(decision.request.reasoningEffort, 'low')
  assert.equal(decision.store, store)
})

test('a model with no memory keeps the request default', () => {
  const current = { provider: 'nexus', model: 'b', reasoningEffort: 'high' }
  const decision = decideEffort(empty(), { provider: 'nexus', model: 'a', reasoningEffort: 'high' }, current, ['low', 'high'])
  assert.equal(decision.request.reasoningEffort, 'high')
  assert.deepEqual(decision.store.efforts, {})
})

test('a remembered effort the model no longer offers is ignored', () => {
  const store = { version: 1, efforts: { 'nexus/a': 'max' } }
  const current = { provider: 'nexus', model: 'b' }
  const decision = decideEffort(store, { provider: 'nexus', model: 'a', reasoningEffort: 'high' }, current, ['low', 'high'])
  assert.equal(decision.request.reasoningEffort, 'high')
})

test('memory is per provider and model route', () => {
  const store = { version: 1, efforts: { 'nexus/a': 'low' } }
  const current = { provider: 'qwen', model: 'b' }
  const decision = decideEffort(store, { provider: 'qwen', model: 'a', reasoningEffort: 'high' }, current, ['low', 'high'])
  assert.equal(decision.request.reasoningEffort, 'high')
  assert.equal(routeKey('qwen', 'a'), 'qwen/a')
})

test('a selection without an effort forgets the remembered one', () => {
  const store = { version: 1, efforts: { 'nexus/a': 'low' } }
  const current = { provider: 'nexus', model: 'a', reasoningEffort: 'low' }
  const decision = decideEffort(store, { provider: 'nexus', model: 'a' }, current, ['low', 'high'])
  assert.equal(decision.request.reasoningEffort, undefined)
  assert.deepEqual(decision.store.efforts, {})
})

test('store roundtrip and malformed files', () => {
  const dir = mkdtempSync(join(tmpdir(), 'effort-memory-'))
  const file = join(dir, 'memory.json')
  assert.deepEqual(loadStore(file), empty())
  saveStore(file, { version: 1, efforts: { 'nexus/a': 'low', 'bad': 42 } })
  assert.deepEqual(loadStore(file), { version: 1, efforts: { 'nexus/a': 'low' } })
  writeFileSync(file, 'not json', 'utf8')
  assert.deepEqual(loadStore(file), empty())
})

class FakeController {
  constructor() {
    this.calls = []
    this.current = { provider: 'nexus', model: 'a', reasoningEffort: 'high' }
  }
  async resolveAgent() {
    return { agent: { model: { current: () => this.current } } }
  }
  async selectModel(request) {
    this.calls.push({ ...request })
    this.current = { ...request }
    return { selected: { ...request } }
  }
}

function install(controller, dir) {
  const saved = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  let cleanup
  const ctx = {
    sessionController: { [Symbol.for('cordis.original')]: controller },
    llm: { async resolveModelInfo() { return { reasoning: { efforts: [{ id: 'low' }, { id: 'high' }, { id: 'max' }] } } } },
    logger: { warn() {} },
    effect(fn) { cleanup = fn(); return cleanup },
  }
  return {
    ctx,
    dispose() { cleanup(); if (saved === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = saved },
  }
}

test('apply records a choice and replays it after a switch, surviving reload', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'effort-memory-'))
  const { apply } = await import('../index.js')

  const controller = new FakeController()
  const first = install(controller, dir)
  apply(first.ctx)

  // switch a -> b (default), then pick low on b
  await controller.selectModel({ sessionId: 's', provider: 'nexus', model: 'b', reasoningEffort: 'high' })
  await controller.selectModel({ sessionId: 's', provider: 'nexus', model: 'b', reasoningEffort: 'low' })
  // switch to a, then back to b: low comes back
  await controller.selectModel({ sessionId: 's', provider: 'nexus', model: 'a', reasoningEffort: 'high' })
  await controller.selectModel({ sessionId: 's', provider: 'nexus', model: 'b', reasoningEffort: 'high' })
  assert.equal(controller.calls.at(-1).reasoningEffort, 'low')
  const saved = JSON.parse(readFileSync(join(dir, 'storages', 'model-effort-memory.json'), 'utf8'))
  assert.equal(saved.efforts['nexus/b'], 'low')
  first.dispose()
  assert.equal(Object.prototype.hasOwnProperty.call(controller, 'selectModel'), false)

  // A fresh plugin instance (restart) still remembers.
  const second = install(controller, dir)
  apply(second.ctx)
  await controller.selectModel({ sessionId: 's', provider: 'nexus', model: 'a', reasoningEffort: 'high' })
  await controller.selectModel({ sessionId: 's', provider: 'nexus', model: 'b', reasoningEffort: 'high' })
  assert.equal(controller.calls.at(-1).reasoningEffort, 'low')
  second.dispose()
})
