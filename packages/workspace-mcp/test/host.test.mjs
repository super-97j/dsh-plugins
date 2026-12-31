import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { apply } from '../index.js'
import { resourcePromptText } from '../lib/core.js'
import { createConfigStore } from '../lib/store.js'

const flush = async () => {
  for (let i = 0; i < 12; i += 1) await Promise.resolve()
  await new Promise(resolve => setImmediate(resolve))
}

function makeAgent(id, sessionId) {
  const restrictions = []
  const guards = []
  const sections = new Map()
  const effects = []
  const agent = {
    id,
    session: { id: sessionId },
    ctx: {
      tools: {
        restrict(filter) {
          const record = { filter, active: true }
          restrictions.push(record)
          return () => { record.active = false }
        },
        guard(fn) {
          const record = { fn, active: true }
          guards.push(record)
          return () => { record.active = false }
        },
      },
      systemPrompt: {
        getSectionOrder(name) { return name === 'MCP_SERVERS' ? 500 : 0 },
        section(section) {
          const record = { ...section, active: true }
          sections.set(section.name, record)
          return () => {
            if (sections.get(section.name) === record) sections.delete(section.name)
            record.active = false
          }
        },
      },
      effect(fn) {
        const dispose = fn()
        effects.push(dispose)
        return dispose
      },
    },
    _restrictions: restrictions,
    _guards: guards,
    _sections: sections,
    _disposeContext() {
      for (const dispose of effects.splice(0).reverse()) dispose?.()
    },
  }
  return agent
}

function harness(options = {}) {
  const routes = new Map()
  const listeners = new Map()
  const cleanups = []
  const state = {
    toolNames: [...(options.toolNames ?? [])],
    servers: [...(options.servers ?? [])],
    rows: [...(options.rows ?? [])],
    workspaces: [...(options.workspaces ?? [])],
    environments: new Map(options.environments ?? []),
    paths: new Map(options.paths ?? []),
    agents: [...(options.agents ?? [])],
  }
  const ctx = {
    logger: { warn() {} },
    effect(fn) {
      const dispose = fn()
      if (typeof dispose === 'function') cleanups.push(dispose)
      return dispose
    },
    on(event, listener) {
      const list = listeners.get(event) ?? []
      list.push(listener)
      listeners.set(event, list)
      return () => {
        const current = listeners.get(event) ?? []
        const index = current.indexOf(listener)
        if (index >= 0) current.splice(index, 1)
      }
    },
    inject(deps, callback) {
      if (deps.includes('webServer')) {
        callback({
          webServer: ctx.webServer,
          effect: ctx.effect,
          get: ctx.get,
        })
      }
    },
    get(name) {
      if (name === 'configEditor') return { configuration: () => state.rows }
      if (name === 'mcpManager') return { list: () => state.servers }
      if (name === 'workspaceRegistry') {
        return {
          list: () => state.workspaces,
          environments: {
            mainDirectory(id) {
              const path = state.environments.get(id)
              if (path === undefined) throw new Error('unknown environment')
              return path
            },
          },
        }
      }
      if (name === 'agents') return { list: () => state.agents }
      return undefined
    },
    webServer: {
      register(route) {
        routes.set(route.path, route)
        return () => routes.delete(route.path)
      },
    },
    tools: {
      getAll(scope) {
        if (options.ptc === true) return [{ name: 'run_code' }]
        return state.toolNames.map(name => ({ name }))
      },
      layers: {
        global: {
          tools: { keys: () => state.toolNames[Symbol.iterator]() },
          includes: { values: () => [] },
        },
        scoped: new Map(),
        chainLayers() { return [] },
      },
    },
    workingDirectory: {
      async ensure(agent) {
        if (typeof options.ensure === 'function') return options.ensure(agent)
        const path = state.paths.get(agent.id)
        if (path === undefined) throw new Error('missing directory')
        return path
      },
      get(session) {
        const agent = state.agents.find(candidate => candidate.session === session)
        return agent === undefined ? undefined : state.paths.get(agent.id)
      },
    },
  }
  return { ctx, routes, listeners, cleanups, state }
}

async function callRoute(route, options = {}) {
  const {
    method = 'GET',
    action = 'read',
    body,
    rawBody,
    headers = {},
    peer = { principal: { kind: 'owner' } },
  } = options
  const payload = rawBody !== undefined
    ? [Buffer.from(rawBody)]
    : body === undefined ? [] : [Buffer.from(JSON.stringify(body))]
  const req = Readable.from(payload)
  req.method = method
  req.url = `/workspace-mcp/${action}`
  req.headers = { ...headers }
  if (payload.length > 0) {
    if (req.headers['content-type'] === undefined) req.headers['content-type'] = 'application/json'
    if (req.headers['x-workspace-mcp'] === undefined) req.headers['x-workspace-mcp'] = '1'
    req.headers['content-length'] = String(payload[0].length)
  }
  const res = {
    statusCode: 0,
    headers: {},
    body: '',
    setHeader(name, value) { this.headers[name.toLowerCase()] = value },
    end(chunk) { this.body = chunk === undefined ? '' : String(chunk) },
  }
  await route.handler(req, res, peer)
  return { status: res.statusCode, json: res.body === '' ? null : JSON.parse(res.body) }
}

const TOOLS = [
  'mcp__ahub__ping',
  'mcp__yunmou__query',
  'mcp__yunmou__load_tools',
  'mcp__loom-inner__pg_query',
  'list_mcp_resources',
  'list_mcp_resource_templates',
  'read_mcp_resource',
  'read_file',
]

function activeRestriction(agent) {
  return agent._restrictions.filter(record => record.active).at(-1)
}

test('host applies, updates and lifts a workspace allowlist for an existing agent', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workspace-mcp-host-'))
  try {
    const file = join(dir, 'workspace-mcp.json')
    const agent = makeAgent('a1', 's1')
    const { ctx, routes, listeners, state, cleanups } = harness({
      toolNames: TOOLS,
      servers: [
        { name: 'ahub', configured: true, status: { state: 'connected', toolCount: 1 } },
        { name: 'yunmou', configured: true, status: { state: 'connected', toolCount: 2 } },
        { name: 'loom-inner', configured: false, status: { state: 'connected', toolCount: 1 } },
      ],
      workspaces: [{ path: '/work/alpha', title: 'Alpha' }, { path: '/work/beta', title: 'Beta' }],
      paths: [['a1', '/work/alpha']],
      agents: [agent],
      ptc: true,
    })
    await apply(ctx, { storeFile: file })
    await flush()

    // Existing Agent with no record inherits everything.
    assert.equal(agent._restrictions.length, 0)
    assert.equal(agent._guards.length, 0)
    assert.equal(agent._sections.size, 0)

    const route = routes.get('/workspace-mcp')
    assert.ok(route)
    assert.equal(route.auth, 'required')
    const read = await callRoute(route)
    assert.equal(read.status, 200)
    assert.deepEqual(read.json.value.servers.map(server => server.name), ['ahub', 'loom-inner', 'yunmou'])
    assert.deepEqual(read.json.value.knownWorkspaces.map(workspace => workspace.path), ['/work/alpha', '/work/beta'])

    const written = await callRoute(route, {
      method: 'POST',
      action: 'write',
      body: { workspace: '/work/alpha', scope: { enabled: ['ahub'] } },
    })
    assert.equal(written.status, 200)
    assert.deepEqual(written.json.value.workspaces['/work/alpha'], { enabled: ['ahub'] })
    assert.deepEqual(JSON.parse(await readFile(file, 'utf8')).workspaces['/work/alpha'], { enabled: ['ahub'] })

    const restriction = activeRestriction(agent)
    assert.ok(restriction)
    for (const denied of ['mcp__yunmou__query', 'mcp__yunmou__load_tools', 'mcp__loom-inner__pg_query']) {
      assert.ok(restriction.filter.deny.includes(denied), denied)
    }
    assert.equal(restriction.filter.deny.includes('mcp__ahub__ping'), false)
    assert.equal(restriction.filter.deny.includes('read_file'), false)
    assert.equal(restriction.filter.deny.includes('run_code'), false)
    assert.equal(restriction.filter.deny.includes('list_mcp_resources'), false)

    const guard = agent._guards.filter(record => record.active).at(-1).fn
    assert.match(guard({ name: 'mcp__yunmou__query', arguments: {} }), /not enabled in this workspace/)
    assert.match(guard({ name: 'mcp__loom-inner__pg_query', arguments: {} }), /not enabled in this workspace/)
    assert.equal(guard({ name: 'mcp__ahub__ping', arguments: {} }), undefined)
    assert.equal(guard({ name: 'read_file', arguments: {} }), undefined)
    assert.match(guard({ name: 'list_mcp_resources', arguments: { server: 'yunmou' } }), /not enabled in this workspace/)
    assert.equal(guard({ name: 'list_mcp_resources', arguments: { server: 'ahub' } }), undefined)
    assert.equal(guard({ name: 'read_mcp_resource', arguments: { server: 'ahub', uri: 'x' } }), undefined)
    assert.match(guard({ name: 'read_mcp_resource', arguments: { server: 'loom-inner', uri: 'x' } }), /not enabled/)

    assert.equal(agent._sections.get('mcp:yunmou').text(), '')
    assert.equal(agent._sections.get('mcp:loom-inner').text(), '')
    assert.equal(agent._sections.has('mcp:ahub'), false)
    assert.equal(agent._sections.get('mcp-resource-servers').text(), resourcePromptText(['ahub']))

    // A newly registered tool on a disabled server joins the deny list after tools/change.
    const before = activeRestriction(agent)
    state.toolNames.push('mcp__yunmou__new_tool')
    for (const listener of listeners.get('tools/change') ?? []) listener()
    await flush()
    const after = activeRestriction(agent)
    assert.notEqual(after, before)
    assert.equal(before.active, false)
    assert.ok(after.filter.deny.includes('mcp__yunmou__new_tool'))

    // /cd to beta re-binds to beta's allowlist.
    const beta = await callRoute(route, {
      method: 'POST',
      action: 'write',
      body: { workspace: '/work/beta', scope: { enabled: ['yunmou'] } },
    })
    assert.equal(beta.status, 200)
    state.paths.set('a1', '/work/beta')
    for (const listener of listeners.get('session/event') ?? []) {
      listener(agent.session, { type: 'workspace-root/change', data: { cwd: '/work/beta' } })
    }
    await flush()
    const betaRestriction = activeRestriction(agent)
    assert.ok(betaRestriction.filter.deny.includes('mcp__ahub__ping'))
    assert.equal(betaRestriction.filter.deny.includes('mcp__yunmou__query'), false)
    assert.equal(agent._sections.get('mcp:ahub').text(), '')
    assert.equal(agent._sections.has('mcp:yunmou'), false)
    assert.equal(agent._sections.get('mcp-resource-servers').text(), resourcePromptText(['yunmou']))
    const betaGuard = agent._guards.filter(record => record.active).at(-1).fn
    assert.equal(betaGuard({ name: 'mcp__yunmou__query', arguments: {} }), undefined)
    assert.match(betaGuard({ name: 'mcp__ahub__ping', arguments: {} }), /not enabled/)

    // Reset removes the record and lifts every mask on that agent.
    const reset = await callRoute(route, {
      method: 'POST',
      action: 'reset',
      body: { workspace: '/work/beta' },
    })
    assert.equal(reset.status, 200)
    assert.equal(Object.hasOwn(reset.json.value.workspaces, '/work/beta'), false)
    assert.equal(agent._restrictions.some(record => record.active), false)
    assert.equal(agent._guards.some(record => record.active), false)
    assert.equal(agent._sections.size, 0)

    // Re-apply alpha, then unload the plugin: its masks must disappear.
    await callRoute(route, {
      method: 'POST',
      action: 'write',
      body: { workspace: '/work/beta', scope: { enabled: [] } },
    })
    assert.ok(agent._restrictions.some(record => record.active))
    const emptyGuard = agent._guards.filter(record => record.active).at(-1).fn
    assert.match(emptyGuard({ name: 'mcp__ahub__ping', arguments: {} }), /not enabled/)
    assert.match(emptyGuard({ name: 'list_mcp_resources', arguments: { server: 'ahub' } }), /not enabled/)
    assert.equal(agent._sections.get('mcp-resource-servers').text(), '')
    assert.ok(activeRestriction(agent).filter.deny.includes('list_mcp_resources'))
    for (const cleanup of cleanups) cleanup()
    assert.equal(agent._restrictions.some(record => record.active), false)
    assert.equal(agent._guards.some(record => record.active), false)
    assert.equal(agent._sections.size, 0)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('host guards the configuration route and validates payloads', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workspace-mcp-host-'))
  try {
    const file = join(dir, 'workspace-mcp.json')
    const { ctx, routes } = harness({ servers: [], agents: [] })
    await apply(ctx, { storeFile: file })
    const route = routes.get('/workspace-mcp')
    const body = { workspace: '/work/a', scope: { enabled: ['ahub'] } }

    assert.equal((await callRoute(route, { peer: { principal: { kind: 'user' } } })).status, 403)
    assert.equal((await callRoute(route, { method: 'POST', action: 'write', body, headers: { 'x-workspace-mcp': '0' } })).status, 403)
    assert.equal((await callRoute(route, { method: 'POST', action: 'write', body, headers: { 'content-type': 'text/plain' } })).status, 415)
    assert.equal((await callRoute(route, { method: 'POST', action: 'write', body: { workspace: '/work/a', scope: { enabled: ['bad name'] } } })).status, 400)
    assert.equal((await callRoute(route, { method: 'POST', action: 'write', body: { workspace: '', scope: { enabled: [] } } })).status, 400)
    assert.equal((await callRoute(route, { method: 'POST', action: 'write', body: { workspace: 'relative/path', scope: { enabled: [] } } })).status, 400)
    assert.equal((await callRoute(route, { method: 'POST', action: 'write', body: { workspace: '__proto__', scope: { enabled: [] } } })).status, 400)
    assert.equal((await callRoute(route, { method: 'POST', action: 'write', body: { workspace: '/work/a' } })).status, 400)
    assert.equal((await callRoute(route, { method: 'POST', action: 'write', rawBody: 'not json' })).status, 400)
    assert.equal((await callRoute(route, { method: 'POST', action: 'reset', body: {} })).status, 400)
    assert.equal((await callRoute(route, { method: 'GET', action: 'write' })).status, 405)
    assert.equal((await callRoute(route, { method: 'POST', action: 'read', body: {} })).status, 405)
    assert.equal((await callRoute(route, { action: 'unknown' })).status, 404)

    // Traversal spelling is normalized before it becomes a record key.
    const normalized = await callRoute(route, {
      method: 'POST',
      action: 'write',
      body: { workspace: '/work/../work/a', scope: { enabled: ['ahub'] } },
    })
    assert.equal(normalized.status, 200)
    assert.deepEqual(Object.keys(normalized.json.value.workspaces), ['/work/a'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('host lists real Workspace entities through environments.mainDirectory', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workspace-mcp-host-'))
  try {
    const file = join(dir, 'workspace-mcp.json')
    const agent = makeAgent('a3', 's3')
    const { ctx, routes } = harness({
      toolNames: ['mcp__ahub__ping', 'mcp__yunmou__query'],
      servers: [{ name: 'ahub', configured: true, status: { state: 'connected', toolCount: 1 } }],
      workspaces: [
        { id: 'w1', defaultEnvironmentId: 'env1', title: 'Gamma', createdAt: '', updatedAt: '', sessionIds: [] },
        { id: 'w2', defaultEnvironmentId: 'missing-env', title: 'Legacy', path: '/work/legacy' },
      ],
      environments: [['env1', '/work/gamma']],
      paths: [['a3', '/work/gamma']],
      agents: [agent],
    })
    await apply(ctx, { storeFile: file })
    const route = routes.get('/workspace-mcp')
    const read = await callRoute(route)
    assert.equal(read.status, 200)
    assert.deepEqual(read.json.value.knownWorkspaces, [
      { path: '/work/gamma', title: 'Gamma' },
      { path: '/work/legacy', title: 'Legacy' },
    ])

    const written = await callRoute(route, {
      method: 'POST',
      action: 'write',
      body: { workspace: '/work/gamma', scope: { enabled: ['yunmou'] } },
    })
    assert.equal(written.status, 200)
    assert.ok(activeRestriction(agent).filter.deny.includes('mcp__ahub__ping'))
    assert.equal(activeRestriction(agent).filter.deny.includes('mcp__yunmou__query'), false)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('host applies synchronously without awaiting workingDirectory.ensure', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workspace-mcp-host-'))
  try {
    const file = join(dir, 'workspace-mcp.json')
    const store = createConfigStore({ file })
    await store.setWorkspace('/work/fast', { enabled: [] })
    const agent = makeAgent('a4', 's4')
    const { ctx, routes } = harness({
      toolNames: ['mcp__ahub__ping'],
      servers: [{ name: 'ahub', configured: true, status: { state: 'connected', toolCount: 1 } }],
      paths: [['a4', '/work/fast']],
      agents: [agent],
      ensure: () => new Promise(() => {}),
    })
    await apply(ctx, { storeFile: file })
    assert.ok(activeRestriction(agent).filter.deny.includes('mcp__ahub__ping'))
    const route = routes.get('/workspace-mcp')
    const reset = await callRoute(route, {
      method: 'POST',
      action: 'reset',
      body: { workspace: '/work/fast' },
    })
    assert.equal(reset.status, 200)
    assert.equal(agent._restrictions.some(record => record.active), false)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('host reports a corrupt state file as degraded and preserves a backup', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workspace-mcp-host-'))
  try {
    const file = join(dir, 'workspace-mcp.json')
    await writeFile(file, 'not json', 'utf8')
    const { ctx, routes } = harness({ servers: [], agents: [] })
    await apply(ctx, { storeFile: file })
    const route = routes.get('/workspace-mcp')
    const read = await callRoute(route)
    assert.equal(read.status, 200)
    assert.ok(read.json.value.degraded)
    assert.match(read.json.value.degraded.backupFile, /workspace-mcp\.json\.corrupt-/)
    assert.equal(await readFile(read.json.value.degraded.backupFile, 'utf8'), 'not json')

    const written = await callRoute(route, {
      method: 'POST',
      action: 'write',
      body: { workspace: '/work/a', scope: { enabled: [] } },
    })
    assert.equal(written.status, 200)
    assert.equal(written.json.value.degraded, null)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('host binds a new agent on agent/created and cleans up on disposal', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workspace-mcp-host-'))
  try {
    const file = join(dir, 'workspace-mcp.json')
    const store = createConfigStore({ file })
    await store.setWorkspace('/work/gamma', { enabled: ['yunmou'] })

    const { ctx, listeners } = harness({
      toolNames: TOOLS,
      servers: [{ name: 'ahub', configured: true, status: { state: 'connected', toolCount: 1 } }],
      paths: [['a2', '/work/gamma']],
    })
    await apply(ctx, { storeFile: file })
    const agent = makeAgent('a2', 's2')
    ctx.get('agents').list().push(agent)
    for (const listener of listeners.get('agent/created') ?? []) await listener({ agent })
    await flush()

    const restriction = activeRestriction(agent)
    assert.ok(restriction)
    assert.ok(restriction.filter.deny.includes('mcp__ahub__ping'))
    assert.equal(restriction.filter.deny.includes('mcp__yunmou__query'), false)
    assert.equal(agent._sections.get('mcp:ahub').text(), '')
    assert.equal(agent._sections.get('mcp-resource-servers').text(), resourcePromptText(['yunmou']))

    for (const listener of listeners.get('agent/disposed') ?? []) listener({ agent })
    assert.equal(agent._restrictions.some(record => record.active), false)
    assert.equal(agent._guards.some(record => record.active), false)
    assert.equal(agent._sections.size, 0)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
