import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

let loaded
globalThis.window = {
  __ModuleLoader__: {
    load(definition) { loaded = definition },
  },
}
await import('../client.js')
assert.equal(loaded.id, 'dsh-session-list-guard')
const plugin = loaded.factory(() => {
  throw new Error('the guard should not require runtime modules')
})
const {
  missingSummaryIds,
  missingPermissionProjectionIds,
  mainViewSessionIds,
  permissionCatalogStore,
  createPermissionProjectionFetcher,
  createPermissionCatalogRepairController,
  createRecoveryController,
  createProjectionRepairController,
  installGuard,
  RETRY_DELAYS_MS,
  BOOT_REFRESH_MS,
} = plugin

const flush = async () => {
  for (let i = 0; i < 8; i += 1) await Promise.resolve()
}

function makeScheduler() {
  let now = 0
  let nextId = 1
  const queue = new Map()
  return {
    setTimeout(fn, ms) {
      const id = nextId++
      queue.set(id, { at: now + ms, fn })
      return id
    },
    clearTimeout(id) { queue.delete(id) },
    get pending() { return queue.size },
    async advance(ms) {
      const target = now + ms
      for (;;) {
        let next
        for (const [id, entry] of queue) {
          if (entry.at <= target && (next === undefined || entry.at < next.entry.at)) {
            next = { id, entry }
          }
        }
        if (next === undefined) break
        queue.delete(next.id)
        now = next.entry.at
        next.entry.fn()
        await flush()
      }
      now = target
      await flush()
    },
  }
}

function makeRuntimeScheduler() {
  let now = 0
  let nextId = 1
  const timeouts = new Map()
  const intervals = new Map()
  return {
    now: () => now,
    setTimeout(fn, ms) {
      const id = nextId++
      timeouts.set(id, { at: now + ms, fn })
      return id
    },
    clearTimeout(id) { timeouts.delete(id) },
    setInterval(fn, ms) {
      const id = nextId++
      intervals.set(id, { at: now + ms, every: ms, fn })
      return id
    },
    clearInterval(id) { intervals.delete(id) },
    get pending() { return timeouts.size + intervals.size },
    async advance(ms) {
      const target = now + ms
      for (;;) {
        let next
        for (const [id, entry] of timeouts) {
          if (entry.at <= target && (next === undefined || entry.at < next.at)) {
            next = { kind: 'timeout', id, at: entry.at, entry }
          }
        }
        for (const [id, entry] of intervals) {
          if (entry.at <= target && (next === undefined || entry.at < next.at)) {
            next = { kind: 'interval', id, at: entry.at, entry }
          }
        }
        if (next === undefined) break
        now = next.at
        if (next.kind === 'timeout') {
          timeouts.delete(next.id)
        } else {
          next.entry.at = now + next.entry.every
        }
        next.entry.fn()
        await flush()
      }
      now = target
      await flush()
    },
  }
}

function makeEventTarget() {
  const listeners = new Map()
  return {
    addEventListener(name, fn) {
      const set = listeners.get(name) ?? new Set()
      set.add(fn)
      listeners.set(name, set)
    },
    removeEventListener(name, fn) {
      listeners.get(name)?.delete(fn)
    },
    emit(name) {
      for (const fn of [...(listeners.get(name) ?? [])]) fn()
    },
    listenerCount(name) {
      return listeners.get(name)?.size ?? 0
    },
  }
}

function makeConnection() {
  let current
  const listeners = new Set()
  return {
    generation: {
      getSnapshot: () => current,
      subscribe(fn) {
        listeners.add(fn)
        return () => { listeners.delete(fn) }
      },
    },
    setGeneration(next) {
      current = next
      for (const fn of [...listeners]) fn()
    },
  }
}

function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

function fixture({ sessionIds, workspaceIds, sessionsPhase = 'ready', workspacesPhase = 'ready' }) {
  const sessionListeners = new Set()
  const workspaceListeners = new Set()
  let sessionSnapshot = { phase: sessionsPhase, ids: [...sessionIds] }
  let workspaceSnapshot = {
    phase: workspacesPhase,
    items: [{ workspaceId: 'ws', sessionIds: [...workspaceIds] }],
  }
  const sessions = {
    refreshCalls: 0,
    nextRefresh: null,
    onRefresh: null,
    list: {
      getSnapshot: () => sessionSnapshot,
      subscribe(fn) { sessionListeners.add(fn); return () => sessionListeners.delete(fn) },
    },
    async refresh() {
      this.refreshCalls += 1
      if (this.onRefresh !== null) this.onRefresh()
      if (this.nextRefresh !== null) await this.nextRefresh
    },
    setSessionIds(ids, phase = 'ready') {
      sessionSnapshot = { phase, ids: [...ids] }
      for (const fn of sessionListeners) fn()
    },
  }
  const workspaces = {
    list: {
      getSnapshot: () => workspaceSnapshot,
      subscribe(fn) { workspaceListeners.add(fn); return () => workspaceListeners.delete(fn) },
    },
    setWorkspaceIds(ids, phase = 'ready') {
      workspaceSnapshot = {
        phase,
        items: [{ workspaceId: 'ws', sessionIds: [...ids] }],
      }
      for (const fn of workspaceListeners) fn()
    },
  }
  return { sessions, workspaces }
}

test('missingSummaryIds reports only ready workspace members absent from ready catalog', () => {
  const ready = {
    phase: 'ready',
    ids: ['a', 'b'],
  }
  const workspaces = {
    phase: 'ready',
    items: [
      { workspaceId: 'w1', sessionIds: ['a', 'c', 'd'] },
      { workspaceId: 'w2', sessionIds: ['b', 'c'] },
    ],
  }
  assert.deepEqual(missingSummaryIds(ready, workspaces), ['c', 'd'])
  assert.deepEqual(missingSummaryIds({ ...ready, phase: 'pending' }, workspaces), [])
  assert.deepEqual(missingSummaryIds(ready, { ...workspaces, phase: 'pending' }), [])
  assert.deepEqual(missingSummaryIds({ phase: 'ready', ids: ['a', 'b', 'c', 'd'] }, workspaces), [])
})

test('missingPermissionProjectionIds reports only main-view sessions lacking permissions', () => {
  const snapshot = {
    phase: 'ready',
    byId: {
      main: { id: 'main', retainedBy: { mainView: 1 } },
      other: { id: 'other', retainedBy: { mainView: 0 } },
      ready: { id: 'ready', retainedBy: { mainView: 1 } },
    },
    projectionsBySession: {
      main: { values: {}, state: 'idle', error: null },
      other: { values: {}, state: 'idle', error: null },
      ready: { values: { permissions: { currentValue: 'workspace-write' } }, state: 'ready', error: null },
    },
  }
  assert.deepEqual(missingPermissionProjectionIds(snapshot), ['main'])
  assert.deepEqual(missingPermissionProjectionIds({ ...snapshot, phase: 'pending' }), [])
})

function projectionFixture({ ids, mainIds, permissionById }) {
  let listSnapshot = null
  const permissions = new Map(Object.entries(permissionById))
  const listeners = new Set()
  const build = () => ({
    phase: 'ready',
    ids: [...ids],
    byId: Object.fromEntries(ids.map(id => [id, {
      id,
      retainedBy: { mainView: mainIds.includes(id) ? 1 : 0 },
    }])),
    projectionsBySession: Object.fromEntries(ids.map(id => [id, {
      values: permissions.has(id) ? { permissions: { currentValue: permissions.get(id) } } : {},
      state: permissions.has(id) ? 'ready' : 'idle',
      error: null,
    }])),
  })
  listSnapshot = build()
  return {
    sessions: {
      refreshProjectionCalls: 0,
      onRefreshProjection: null,
      list: {
        getSnapshot: () => listSnapshot,
        subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
      },
      async refreshProjections(id) {
        this.refreshProjectionCalls += 1
        if (this.onRefreshProjection !== null) await this.onRefreshProjection(id)
        listSnapshot = build()
        for (const fn of listeners) fn()
      },
      setPermission(id, value) {
        permissions.set(id, value)
        listSnapshot = build()
        for (const fn of listeners) fn()
      },
    },
  }
}

test('check refreshes once and resets after the catalog catches up', async () => {
  const { sessions, workspaces } = fixture({ sessionIds: ['current'], workspaceIds: ['current', 'old'] })
  const scheduler = makeScheduler()
  const controller = createRecoveryController({
    sessions, workspaces, setTimer: scheduler.setTimeout, clearTimer: scheduler.clearTimeout,
  })
  // Simulate refresh making the old Session's summary appear.
  sessions.onRefresh = () => { sessions.setSessionIds(['current', 'old']) }
  controller.check()
  assert.equal(scheduler.pending, 1)
  await scheduler.advance(0)
  assert.equal(sessions.refreshCalls, 1)
  assert.equal(scheduler.pending, 0)
  controller.dispose()
  assert.equal(sessions.refreshCalls, 1)
  assert.deepEqual(missingSummaryIds(sessions.list.getSnapshot(), workspaces.list.getSnapshot()), [])
})

test('refreshNow runs even when the catalog is currently complete', async () => {
  const { sessions, workspaces } = fixture({ sessionIds: ['a'], workspaceIds: ['a'] })
  const scheduler = makeScheduler()
  const controller = createRecoveryController({
    sessions, workspaces, setTimer: scheduler.setTimeout, clearTimer: scheduler.clearTimeout,
  })
  await controller.refreshNow()
  assert.equal(sessions.refreshCalls, 1)
  assert.equal(scheduler.pending, 0)
  controller.dispose()
})

test('a pending session catalog is kicked and bounded like a missing row', async () => {
  const { sessions, workspaces } = fixture({
    sessionIds: [],
    workspaceIds: ['a'],
    sessionsPhase: 'pending',
  })
  const scheduler = makeScheduler()
  const controller = createRecoveryController({
    sessions,
    workspaces,
    setTimer: scheduler.setTimeout,
    clearTimer: scheduler.clearTimeout,
    retryDelaysMs: [30],
    logger: { warn() {} },
  })
  assert.equal(controller.needsRefresh(), true)
  controller.check()
  await scheduler.advance(0)
  assert.equal(sessions.refreshCalls, 1)
  assert.equal(scheduler.pending, 1)
  // The catalog never becomes ready: one bounded retry, then stop.
  await scheduler.advance(30)
  assert.equal(sessions.refreshCalls, 2)
  assert.equal(scheduler.pending, 0)
  controller.check()
  assert.equal(scheduler.pending, 0)
  // Recovery to a ready complete catalog clears the repair flag.
  sessions.setSessionIds(['a'])
  assert.equal(controller.needsRefresh(), false)
  controller.dispose()
})

test('startup race: a partial first pull converges to the full workspace set', async () => {
  const { sessions, workspaces } = fixture({
    sessionIds: [],
    workspaceIds: ['current', 'old', 'older'],
    sessionsPhase: 'pending',
  })
  const scheduler = makeScheduler()
  const responses = [
    ['current'],
    ['current', 'old'],
    ['current', 'old', 'older'],
  ]
  sessions.onRefresh = () => { sessions.setSessionIds(responses.shift()) }
  const controller = createRecoveryController({
    sessions,
    workspaces,
    setTimer: scheduler.setTimeout,
    clearTimer: scheduler.clearTimeout,
    logger: { warn() {} },
  })
  controller.check()
  await scheduler.advance(0)
  assert.deepEqual(sessions.list.getSnapshot().ids, ['current'])
  assert.equal(scheduler.pending, 1)
  await scheduler.advance(300)
  assert.deepEqual(sessions.list.getSnapshot().ids, ['current', 'old'])
  assert.equal(scheduler.pending, 1)
  await scheduler.advance(1000)
  assert.deepEqual(sessions.list.getSnapshot().ids, ['current', 'old', 'older'])
  assert.equal(scheduler.pending, 0)
  assert.equal(sessions.refreshCalls, 3)
  controller.dispose()
})

test('persistent missing sessions get bounded backoff retries then stop', async () => {
  const { sessions, workspaces } = fixture({ sessionIds: ['a'], workspaceIds: ['a', 'missing'] })
  const scheduler = makeScheduler()
  const controller = createRecoveryController({
    sessions,
    workspaces,
    setTimer: scheduler.setTimeout,
    clearTimer: scheduler.clearTimeout,
    retryDelaysMs: [10, 20, 40],
    logger: { warn() {} },
  })
  controller.check()
  await scheduler.advance(0)
  assert.equal(sessions.refreshCalls, 1)
  await scheduler.advance(10)
  assert.equal(sessions.refreshCalls, 2)
  await scheduler.advance(20)
  assert.equal(sessions.refreshCalls, 3)
  await scheduler.advance(40)
  assert.equal(sessions.refreshCalls, 4)
  assert.equal(scheduler.pending, 0)
  // More watchdog checks without a change must not restart an exhausted cycle.
  controller.check()
  assert.equal(scheduler.pending, 0)
  // A newly changed missing set gets a fresh retry budget.
  workspaces.setWorkspaceIds(['a', 'missing', 'another'])
  controller.check()
  assert.equal(scheduler.pending, 1)
  controller.dispose()
  assert.equal(scheduler.pending, 0)
})

test('a changed missing set before success restarts the retry budget', async () => {
  const { sessions, workspaces } = fixture({ sessionIds: ['a'], workspaceIds: ['a', 'old'] })
  const scheduler = makeScheduler()
  const controller = createRecoveryController({
    sessions,
    workspaces,
    setTimer: scheduler.setTimeout,
    clearTimer: scheduler.clearTimeout,
    retryDelaysMs: [50],
    logger: { warn() {} },
  })
  controller.check()
  await scheduler.advance(0)
  assert.equal(sessions.refreshCalls, 1)
  assert.equal(scheduler.pending, 1)
  workspaces.setWorkspaceIds(['a', 'old', 'other'])
  controller.check()
  assert.equal(scheduler.pending, 1)
  await scheduler.advance(0)
  assert.equal(sessions.refreshCalls, 2)
  assert.equal(scheduler.pending, 1)
  await scheduler.advance(50)
  assert.equal(sessions.refreshCalls, 3)
  assert.equal(scheduler.pending, 0)
  controller.dispose()
})

test('a rejected refresh is contained and retried', async () => {
  const { sessions, workspaces } = fixture({ sessionIds: ['a'], workspaceIds: ['a', 'old'] })
  const scheduler = makeScheduler()
  let warnings = 0
  const controller = createRecoveryController({
    sessions,
    workspaces,
    setTimer: scheduler.setTimeout,
    clearTimer: scheduler.clearTimeout,
    retryDelaysMs: [25],
    logger: { warn() { warnings += 1 } },
  })
  sessions.nextRefresh = Promise.reject(new Error('offline'))
  controller.check()
  await scheduler.advance(0)
  assert.equal(warnings, 1)
  assert.equal(scheduler.pending, 1)
  sessions.nextRefresh = null
  sessions.onRefresh = () => { sessions.setSessionIds(['a', 'old']) }
  await scheduler.advance(25)
  assert.equal(sessions.refreshCalls, 2)
  assert.equal(scheduler.pending, 0)
  controller.dispose()
})

test('missing permission projection is refreshed and stops once present', async () => {
  const { sessions } = projectionFixture({
    ids: ['main', 'other'],
    mainIds: ['main'],
    permissionById: { other: 'workspace-write' },
  })
  const scheduler = makeScheduler()
  sessions.onRefreshProjection = async (id) => {
    if (id === 'main') sessions.setPermission(id, 'workspace-write')
  }
  const controller = createProjectionRepairController({
    sessions,
    setTimer: scheduler.setTimeout,
    clearTimer: scheduler.clearTimeout,
  })
  assert.deepEqual(missingPermissionProjectionIds(sessions.list.getSnapshot()), ['main'])
  controller.check()
  await scheduler.advance(0)
  assert.equal(sessions.refreshProjectionCalls, 1)
  assert.deepEqual(missingPermissionProjectionIds(sessions.list.getSnapshot()), [])
  assert.equal(scheduler.pending, 0)
  controller.dispose()
})

test('persistent missing permission projection retries boundedly and can be rearmed by focus', async () => {
  const { sessions } = projectionFixture({
    ids: ['main'],
    mainIds: ['main'],
    permissionById: {},
  })
  const scheduler = makeScheduler()
  const controller = createProjectionRepairController({
    sessions,
    setTimer: scheduler.setTimeout,
    clearTimer: scheduler.clearTimeout,
    retryDelaysMs: [10],
    logger: { warn() {} },
  })
  controller.check()
  await scheduler.advance(0)
  assert.equal(sessions.refreshProjectionCalls, 1)
  await scheduler.advance(10)
  assert.equal(sessions.refreshProjectionCalls, 2)
  assert.equal(scheduler.pending, 0)
  controller.check()
  assert.equal(scheduler.pending, 0)
  await controller.refreshNow()
  assert.equal(sessions.refreshProjectionCalls, 3)
  assert.equal(scheduler.pending, 1)
  controller.dispose()
  assert.equal(scheduler.pending, 0)
})

test('the permission fetcher reads exact projections and applies the missing value', async () => {
  const applied = []
  const calls = []
  const sessions = {
    binding: id => (id === 'main'
      ? { session: { projections: { apply(key, value, seq) { applied.push({ key, value, seq }) } } } }
      : undefined),
  }
  const remote = {
    session: {
      async projections(request) {
        calls.push(request)
        return { ok: true, value: { kind: 'sequenced', asOfSeq: 42, values: { permissions: { currentValue: 'workspace-write' } } } }
      },
    },
  }
  const fetchPermission = createPermissionProjectionFetcher({ sessions, remote })
  assert.equal(await fetchPermission('main'), true)
  assert.deepEqual(calls, [{ sessionId: 'main' }])
  assert.deepEqual(applied, [{ key: 'permissions', value: { currentValue: 'workspace-write' }, seq: 42 }])

  // A missing binding, a failed read, or a host without the value writes nothing.
  assert.equal(await fetchPermission('other'), false)
  assert.equal(applied.length, 1)
  const failed = createPermissionProjectionFetcher({
    sessions,
    remote: { session: { async projections() { return { ok: false, error: { code: 'gateway/internal' } } } } },
  })
  assert.equal(await failed('main'), false)
  const withoutValue = createPermissionProjectionFetcher({
    sessions,
    remote: { session: { async projections() { return { ok: true, value: { kind: 'sequenced', asOfSeq: 7, values: {} } } } } },
  })
  assert.equal(await withoutValue('main'), false)
  assert.equal(applied.length, 1)
})

test('a ready projection load that refreshProjections cannot reload is repaired by the direct fetch', async () => {
  const { sessions } = projectionFixture({ ids: ['main'], mainIds: ['main'], permissionById: {} })
  const scheduler = makeScheduler()
  // DSH 0.4.1: refreshProjections returns immediately when the load is 'ready'.
  sessions.refreshProjections = async () => {}
  let fetched = 0
  const controller = createProjectionRepairController({
    sessions,
    fetchPermission: async (id) => {
      fetched += 1
      sessions.setPermission(id, 'workspace-write')
      return true
    },
    setTimer: scheduler.setTimeout,
    clearTimer: scheduler.clearTimeout,
  })
  controller.check()
  await scheduler.advance(0)
  assert.equal(fetched, 1)
  assert.deepEqual(missingPermissionProjectionIds(sessions.list.getSnapshot()), [])
  controller.dispose()
})

function catalogFixture() {
  const store = {
    value: null,
    getSnapshot() { return { value: this.value } },
    set(next) { this.value = next.value },
  }
  const ctx = {
    reflect: {
      get(name) {
        if (name !== 'slots') return undefined
        return {
          entries(slot) {
            if (slot !== 'conversation.input.permission') return []
            return [{
              module: '@deepseek-ai/dsh-client-ui-permission-presets',
              inject: () => ({ hooks: { permissionCatalog: store } }),
            }]
          },
        }
      },
    },
  }
  const sessions = {
    list: {
      getSnapshot: () => ({
        phase: 'ready',
        ids: ['main'],
        byId: { main: { id: 'main', retainedBy: { mainView: 1 } } },
      }),
    },
  }
  return { ctx, sessions, store }
}

test('permissionCatalogStore resolves the catalog observable through the slot inject factory', () => {
  const { ctx, store } = catalogFixture()
  assert.equal(permissionCatalogStore(ctx, 'main'), store)
  assert.equal(permissionCatalogStore({ reflect: { get: () => undefined } }, 'main'), null)
  assert.deepEqual(mainViewSessionIds({ phase: 'ready', byId: { main: { id: 'main', retainedBy: { mainView: 1 } } } }), ['main'])
})

test('an empty permission catalog is re-fetched through the public Remote and published to the store', async () => {
  const { ctx, sessions, store } = catalogFixture()
  const scheduler = makeScheduler()
  let calls = 0
  const controller = createPermissionCatalogRepairController({
    sessions,
    ctx,
    remote: {
      async catalog() {
        calls += 1
        return { ok: true, value: { options: [{ value: 'workspace-write', name: 'workspace-write' }], defaultPreset: 'workspace-write' } }
      },
    },
    setTimer: scheduler.setTimeout,
    clearTimer: scheduler.clearTimeout,
  })
  assert.equal(controller.needsRepair(), true)
  controller.check()
  await scheduler.advance(0)
  assert.equal(calls, 1)
  assert.equal(controller.needsRepair(), false)
  assert.deepEqual(store.value, { options: [{ value: 'workspace-write', name: 'workspace-write' }], defaultPreset: 'workspace-write' })
  controller.dispose()
})

test('a failed catalog read is retried boundedly and left alone once the store fills', async () => {
  const { ctx, sessions, store } = catalogFixture()
  const scheduler = makeScheduler()
  let calls = 0
  const controller = createPermissionCatalogRepairController({
    sessions,
    ctx,
    remote: {
      async catalog() {
        calls += 1
        if (calls < 2) return { ok: false, error: { code: 'gateway/internal' } }
        return { ok: true, value: { options: [], defaultPreset: 'workspace-write' } }
      },
    },
    retryDelaysMs: [10],
    logger: { warn() {} },
    setTimer: scheduler.setTimeout,
    clearTimer: scheduler.clearTimeout,
  })
  controller.check()
  await scheduler.advance(0)
  assert.equal(calls, 1)
  assert.equal(scheduler.pending, 1)
  await scheduler.advance(10)
  assert.equal(calls, 2)
  assert.equal(controller.needsRepair(), false)
  assert.deepEqual(store.value, { options: [], defaultPreset: 'workspace-write' })
  controller.dispose()
})

test('refreshNow joins an in-flight refresh instead of issuing duplicates', async () => {
  const { sessions, workspaces } = fixture({ sessionIds: ['a'], workspaceIds: ['a', 'old'] })
  const scheduler = makeScheduler()
  const gate = deferred()
  sessions.nextRefresh = gate.promise
  const controller = createRecoveryController({
    sessions, workspaces, setTimer: scheduler.setTimeout, clearTimer: scheduler.clearTimeout,
  })
  const first = controller.refreshNow()
  const second = controller.refreshNow()
  assert.equal(first, second)
  assert.equal(sessions.refreshCalls, 1)
  sessions.setSessionIds(['a', 'old'])
  gate.resolve()
  await first
  assert.equal(scheduler.pending, 0)
  controller.dispose()
})

test('default retry delays and metadata are well-formed', async () => {
  assert.deepEqual(RETRY_DELAYS_MS, [300, 1000, 3000, 8000, 15000])
  assert.deepEqual(BOOT_REFRESH_MS, [500, 2000])
  for (const file of ['../package.json', '../locale/en.json', '../locale/zh.json']) {
    const parsed = JSON.parse(await readFile(new URL(file, import.meta.url), 'utf8'))
    assert.equal(typeof parsed, 'object')
  }
  const icon = await readFile(new URL('../icon.svg', import.meta.url), 'utf8')
  assert.equal(icon.includes('<svg'), true)
  assert.equal(icon.length <= 256 * 1024, true)
})

test('installGuard wires pending-startup recovery, connection refresh, boot follow-ups, runtime repair, and cleanup', async () => {
  const { sessions, workspaces } = fixture({
    sessionIds: [],
    workspaceIds: ['current', 'old'],
    sessionsPhase: 'pending',
  })
  sessions.onRefresh = () => {
    sessions.setSessionIds(['current', 'old'])
  }
  const scheduler = makeRuntimeScheduler()
  const win = makeEventTarget()
  const doc = makeEventTarget()
  doc.visibilityState = 'visible'
  const connection = makeConnection()
  const dispose = installGuard(
    { sessions, workspaces, connection },
    {
      window: win,
      document: doc,
      setTimeout: scheduler.setTimeout,
      clearTimeout: scheduler.clearTimeout,
      setInterval: scheduler.setInterval,
      clearInterval: scheduler.clearInterval,
      now: scheduler.now,
      logger: { warn() {} },
    },
  )

  // A pending catalog gets an immediate kick, then two boot follow-ups remain armed.
  await scheduler.advance(0)
  assert.equal(sessions.refreshCalls, 1)
  assert.equal(scheduler.pending, 3)
  connection.setGeneration({ id: 1 })
  await flush()
  assert.equal(sessions.refreshCalls, 2)
  await scheduler.advance(500)
  assert.equal(sessions.refreshCalls, 3)
  await scheduler.advance(1500)
  assert.equal(sessions.refreshCalls, 4)
  assert.equal(scheduler.pending, 1)

  // Losing a summary while running is observed through the snapshot subscription.
  sessions.setSessionIds(['current'])
  await scheduler.advance(0)
  assert.equal(sessions.refreshCalls, 5)
  assert.deepEqual(sessions.list.getSnapshot().ids, ['current', 'old'])

  // A complete catalog needs no extra refresh when the window gains focus.
  win.emit('focus')
  await flush()
  assert.equal(sessions.refreshCalls, 5)
  assert.equal(win.listenerCount('focus'), 1)
  assert.equal(doc.listenerCount('visibilitychange'), 1)

  dispose()
  dispose()
  assert.equal(win.listenerCount('focus'), 0)
  assert.equal(doc.listenerCount('visibilitychange'), 0)
  assert.equal(scheduler.pending, 0)
  connection.setGeneration({ id: 2 })
  sessions.setSessionIds(['current'])
  await scheduler.advance(0)
  assert.equal(sessions.refreshCalls, 5)
})

test('installGuard repairs a missing main-view permission projection through the public sessions API', async () => {
  const { sessions } = projectionFixture({
    ids: ['main'],
    mainIds: ['main'],
    permissionById: {},
  })
  sessions.onRefreshProjection = async (id) => {
    sessions.setPermission(id, 'workspace-write')
  }
  const scheduler = makeRuntimeScheduler()
  const win = makeEventTarget()
  const doc = makeEventTarget()
  doc.visibilityState = 'visible'
  const connection = makeConnection()
  connection.setGeneration({ id: 1 })
  const workspaces = {
    list: {
      getSnapshot: () => ({ phase: 'pending', items: [] }),
      subscribe: () => () => {},
    },
  }
  const dispose = installGuard(
    { sessions, workspaces, connection },
    {
      window: win,
      document: doc,
      setTimeout: scheduler.setTimeout,
      clearTimeout: scheduler.clearTimeout,
      setInterval: scheduler.setInterval,
      clearInterval: scheduler.clearInterval,
      now: scheduler.now,
      logger: { warn() {} },
      bootRefreshMs: [],
    },
  )
  await scheduler.advance(0)
  await flush()
  assert.equal(sessions.refreshProjectionCalls >= 1, true)
  assert.deepEqual(missingPermissionProjectionIds(sessions.list.getSnapshot()), [])
  dispose()
  assert.equal(scheduler.pending, 0)
})

test('apply installs the guard effect through the public plugin shape', async () => {
  const { sessions, workspaces } = fixture({ sessionIds: ['a'], workspaceIds: ['a'] })
  const connection = makeConnection()
  connection.setGeneration({ id: 1 })
  let dispose
  const ctx = {
    sessions,
    workspaces,
    connection,
    effect(callback) {
      dispose = callback()
      return dispose
    },
  }
  plugin.apply(ctx)
  await flush()
  assert.equal(typeof dispose, 'function')
  assert.equal(sessions.refreshCalls, 1)
  dispose()
  await flush()
})
