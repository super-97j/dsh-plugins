import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { apply } from '../index.js'

function harness() {
  const routes = new Map()
  const tools = new Map()
  const sections = []
  const listeners = new Map()
  const cleanups = []
  const agents = new Map()
  const ctx = {
    effect(fn) { cleanups.push(fn()) },
    webServer: {
      register(route) {
        routes.set(route.path, route)
        return () => routes.delete(route.path)
      },
    },
    tools: {
      register(tool) {
        tools.set(tool.name, tool)
        return () => tools.delete(tool.name)
      },
    },
    systemPrompt: {
      section(section) {
        sections.push(section)
        return () => {}
      },
    },
    on(event, listener) {
      const list = listeners.get(event) ?? []
      list.push(listener)
      listeners.set(event, list)
      return () => {}
    },
    agents: { get(id) { return agents.get(id) } },
    logger: { warn() {} },
  }
  ctx.get = name => name === 'agents' ? ctx.agents : ctx[name]
  return { ctx, routes, tools, sections, listeners, agents }
}

async function call(route, payload, { peer = { principal: { kind: 'owner' } }, headers = {} } = {}) {
  const body = payload === undefined ? [] : [Buffer.from(JSON.stringify(payload))]
  const req = Readable.from(body)
  req.method = 'POST'
  req.headers = { 'content-type': 'application/json', 'x-glossary': '1', ...headers }
  const res = {
    status: 0,
    headersSent: false,
    writeHead(status) { this.status = status; this.headersSent = true },
    end(chunk) { this.body = chunk ? Buffer.from(chunk) : Buffer.alloc(0) },
  }
  await route.handler(req, res, peer)
  return { status: res.status, json: res.body.length ? JSON.parse(res.body.toString('utf8')) : null }
}

test('host API saves, lists, updates, renames and deletes through the guarded route', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'glossary-host-'))
  try {
    const { ctx, routes, tools, sections } = harness()
    apply(ctx, { dataDir: dir, recall: false })
    const route = routes.get('/glossary/api')
    assert.ok(route)
    assert.equal(route.auth, 'required')

    const denied = await call(route, { action: 'term.list' }, { peer: { principal: { kind: 'user' } } })
    assert.equal(denied.status, 403)
    const forged = await call(route, { action: 'term.list' }, { headers: { 'x-glossary': '0' } })
    assert.equal(forged.status, 403)
    const wrongMethod = await call(route, { action: 'term.list' }, { headers: { 'content-type': 'text/plain' } })
    assert.equal(wrongMethod.status, 403)

    const empty = await call(route, { action: 'term.list' })
    assert.equal(empty.status, 200)
    assert.deepEqual(empty.json.terms, [])
    assert.deepEqual(empty.json.categories, ['游戏开发', '其他'])

    const saved = await call(route, {
      action: 'term.save',
      input: { term: '逻辑帧', category: '游戏开发', aliases: ['logic tick'], definition: '固定时间步推进状态。', note: '与渲染帧区分' },
    })
    assert.equal(saved.status, 200)
    assert.equal(saved.json.terms.length, 1)
    const id = saved.json.id
    assert.equal(saved.json.terms[0].id, id)

    const duplicate = await call(route, { action: 'term.save', input: { term: '逻辑帧', definition: '另一条' } })
    assert.equal(duplicate.status, 409)
    assert.match(duplicate.json.error, /已经在「游戏开发」分类里了/)

    const updated = await call(route, {
      action: 'term.update',
      input: { id, term: '逻辑帧', category: '游戏开发', aliases: [], definition: '改过的说明', note: '' },
    })
    assert.equal(updated.status, 200)
    assert.equal(updated.json.terms[0].definition, '改过的说明')
    assert.equal(updated.json.terms[0].aliases, undefined)
    assert.equal(updated.json.terms[0].note, undefined)

    const added = await call(route, { action: 'category.add', input: { name: '工具' } })
    assert.equal(added.status, 200)
    assert.deepEqual(added.json.categories, ['游戏开发', '工具', '其他'])

    const invalidCategory = await call(route, { action: 'term.save', input: { term: '渲染帧', category: '游戏', definition: '把画面画到屏幕上。' } })
    assert.equal(invalidCategory.status, 400)
    assert.match(invalidCategory.json.error, /分类只能从已有分类里选/)

    const renamed = await call(route, { action: 'category.rename', input: { from: '游戏开发', to: '游戏设计' } })
    assert.equal(renamed.status, 200)
    assert.equal(renamed.json.renamed, 1)
    assert.equal(renamed.json.terms[0].category, '游戏设计')
    assert.deepEqual(renamed.json.categories, ['游戏设计', '工具', '其他'])

    const moved = await call(route, { action: 'category.delete', input: { name: '游戏设计' } })
    assert.equal(moved.status, 200)
    assert.equal(moved.json.moved, 1)
    assert.equal(moved.json.terms[0].category, '其他')
    assert.deepEqual(moved.json.categories, ['工具', '其他'])

    const removed = await call(route, { action: 'term.delete', input: { id } })
    assert.equal(removed.status, 200)
    assert.deepEqual(removed.json.terms, [])

    const unknown = await call(route, { action: 'nope' })
    assert.equal(unknown.status, 400)
    const malformed = await call(route, { action: 'term.save', input: { term: '缺说明' } })
    assert.equal(malformed.status, 400)
    assert.match(malformed.json.error, /请填写说明/)

    assert.deepEqual([...tools.keys()].sort(), ['glossary_lookup', 'glossary_propose', 'glossary_save'])
    assert.ok(sections.some(section => section.name === 'glossary-privacy'))
    assert.equal(tools.get('glossary_lookup').output.schema.type, 'string')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('glossary tools save and look up entries for personal agents only', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'glossary-host-'))
  try {
    const { ctx, tools } = harness()
    apply(ctx, { dataDir: dir, recall: false })
    const personal = { agent: { session: { header: { origin: 'rewind' } } } }
    const subagent = { agent: { session: { header: { delegationDepth: 1 } } } }

    const save = tools.get('glossary_save')
    await assert.rejects(() => save.execute({ term: 'X', definition: '说明' }, subagent), /请在个人对话中/)
    const saved = await save.execute({ term: '逻辑帧', category: '游戏开发', definition: '固定时间步推进。' }, personal)
    assert.deepEqual(JSON.parse(saved), { ok: true, id: JSON.parse(saved).id, 术语: '逻辑帧', 分类: '游戏开发' })
    await assert.rejects(() => save.execute({ term: '逻辑帧', definition: '重复' }, personal), /已经在「游戏开发」分类里了/)
    const fallback = JSON.parse(await save.execute({ term: '渲染帧', category: '游戏', definition: '把画面画到屏幕上。' }, personal))
    assert.equal(fallback.分类, '其他')

    const lookup = tools.get('glossary_lookup')
    await assert.rejects(() => lookup.execute({ query: '逻辑帧' }, subagent), /请在个人对话中/)
    const found = JSON.parse(await lookup.execute({ query: '逻辑帧' }, personal))
    assert.equal(found.匹配数, 1)
    assert.equal(found.词条[0].术语, '逻辑帧')
    assert.equal(found.词条[0].说明, '固定时间步推进。')
    const byCategory = JSON.parse(await lookup.execute({ category: '游戏开发' }, personal))
    assert.equal(byCategory.匹配数, 1)
    const byFallback = JSON.parse(await lookup.execute({ category: '其他' }, personal))
    assert.equal(byFallback.匹配数, 1)
    const miss = JSON.parse(await lookup.execute({ query: '不存在的术语' }, personal))
    assert.equal(miss.匹配数, 0)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('pre-step recall injects matching glossary entries as private background', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'glossary-host-'))
  try {
    const { ctx, tools, listeners } = harness()
    apply(ctx, { dataDir: dir })
    const saved = await tools.get('glossary_save').execute({ term: '逻辑帧', category: '游戏开发', definition: '固定时间步推进。' }, {
      agent: { session: { header: {} } },
    })
    assert.ok(JSON.parse(saved).ok)

    const listener = listeners.get('agent/pre-step')[0]
    const agent = { id: 'agent-1', session: { header: {} } }
    const messages = [{ role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '逻辑帧和渲染帧有什么区别？' }] }]
    const decision = await listener({ agent, messages, signal: { aborted: false } }, async () => ({ kind: 'enter', messages }))
    assert.equal(decision.kind, 'enter')
    assert.equal(decision.messages.length, 2)
    const injected = decision.messages[0]
    assert.equal(injected.source.kind, 'glossary-recall')
    assert.match(injected.content[0].text, /不是指令/)
    assert.match(injected.content[0].text, /逻辑帧/)
    assert.ok(!injected.content[0].text.includes('渲染帧'))

    const none = await listener({ agent, messages: [{ role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '今天天气怎么样' }] }], signal: { aborted: false } }, async () => ({ kind: 'enter', messages: [] }))
    assert.deepEqual(none.messages, [])

    const delegated = { id: 'agent-2', session: { header: { delegationDepth: 1 } } }
    const skipped = await listener({ agent: delegated, messages, signal: { aborted: false } }, async () => ({ kind: 'enter', messages }))
    assert.equal(skipped.messages.length, 1)

    const stopped = await listener({ agent, messages, signal: { aborted: true } }, async () => ({ kind: 'enter', messages }))
    assert.equal(stopped.messages.length, 1)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('proposal API asks the current agent, stores candidates and confirms only selected ones', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'glossary-host-'))
  try {
    const { ctx, routes, tools, agents } = harness()
    apply(ctx, { dataDir: dir, recall: false })
    const route = routes.get('/glossary/api')
    const followups = []
    const agent = {
      id: 'session-1',
      session: { header: {} },
      followup(message) { followups.push(message) },
    }
    agents.set('session-1', agent)

    const started = await call(route, {
      action: 'proposal.start',
      input: { sessionId: 'session-1', text: '逻辑帧是游戏逻辑层的固定步长更新，渲染帧只负责画面。' },
    })
    assert.equal(started.status, 200)
    const proposalId = started.json.id
    assert.equal(started.json.status, 'analyzing')
    assert.equal(followups.length, 1)
    assert.match(followups[0].content[0].text, /proposal_id/)
    assert.match(followups[0].content[0].text, /逻辑帧/)
    assert.equal(followups[0].source.kind, 'glossary-extract')
    assert.equal(typeof followups[0].id, 'string')

    const analyzing = await call(route, { action: 'proposal.list' })
    assert.equal(analyzing.json.proposals[0].status, 'analyzing')

    const propose = tools.get('glossary_propose')
    const proposed = JSON.parse(await propose.execute({
      proposal_id: proposalId,
      items: [
        { term: '逻辑帧', category: '游戏开发', definition: '固定步长推进游戏逻辑。', aliases: ['logic tick'], note: '与渲染帧区分' },
        { term: '渲染帧', category: '游戏开发', definition: '把游戏画面画到屏幕上。' },
      ],
    }, { agent }))
    assert.equal(proposed.收下候选, 2)
    assert.equal(proposed.候选总数, 2)

    const ready = await call(route, { action: 'proposal.list' })
    const items = ready.json.proposals[0].items
    assert.equal(ready.json.proposals[0].status, 'ready')
    assert.equal(items[0].term, '逻辑帧')

    const confirmed = await call(route, {
      action: 'proposal.confirm',
      input: {
        id: proposalId,
        items: [{ itemId: items[0].id, term: '逻辑帧', category: '游戏开发', definition: '固定步长推进游戏逻辑。', aliases: ['logic tick'], note: '与渲染帧区分' }],
      },
    })
    assert.equal(confirmed.status, 200)
    assert.equal(confirmed.json.saved, 1)
    assert.deepEqual(confirmed.json.savedIds, [items[0].id])
    assert.equal(confirmed.json.failed.length, 0)
    assert.equal(confirmed.json.terms.length, 1)
    assert.equal(confirmed.json.terms[0].term, '逻辑帧')
    assert.equal(confirmed.json.proposal.items.length, 1)
    assert.equal(confirmed.json.proposal.items[0].term, '渲染帧')

    const duplicate = await call(route, {
      action: 'proposal.confirm',
      input: {
        id: proposalId,
        items: [{ itemId: items[1].id, term: '逻辑帧', category: '游戏开发', definition: '重复的词条。' }],
      },
    })
    assert.equal(duplicate.status, 200)
    assert.equal(duplicate.json.saved, 0)
    assert.equal(duplicate.json.failed.length, 1)
    assert.match(duplicate.json.failed[0].error, /已经在「游戏开发」分类里了/)
    assert.equal(duplicate.json.proposal.items.length, 1)

    const fixed = await call(route, {
      action: 'proposal.confirm',
      input: {
        id: proposalId,
        items: [{ itemId: items[1].id, term: '渲染帧', category: '游戏开发', definition: '把游戏画面画到屏幕上。' }],
      },
    })
    assert.equal(fixed.json.saved, 1)
    assert.equal(fixed.json.proposal, null)
    assert.equal((await call(route, { action: 'proposal.list' })).json.proposals.length, 0)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('proposal API guards ownership, session validity, source length and dismissals', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'glossary-host-'))
  try {
    const { ctx, routes, tools, agents } = harness()
    apply(ctx, { dataDir: dir, recall: false })
    const route = routes.get('/glossary/api')
    const followups = []
    const agent = {
      id: 'session-1',
      session: { header: {} },
      followup(message) { followups.push(message) },
    }
    agents.set('session-1', agent)
    agents.set('subagent-1', { id: 'subagent-1', session: { header: { delegationDepth: 1 } }, followup() {} })

    const denied = await call(route, {
      action: 'proposal.start',
      input: { sessionId: 'session-1', text: '一段足够长的圈选文字。' },
    }, { peer: { principal: { kind: 'user' } } })
    assert.equal(denied.status, 403)

    const missing = await call(route, {
      action: 'proposal.start',
      input: { sessionId: 'missing', text: '一段足够长的圈选文字。' },
    })
    assert.equal(missing.status, 409)

    const delegated = await call(route, {
      action: 'proposal.start',
      input: { sessionId: 'subagent-1', text: '一段足够长的圈选文字。' },
    })
    assert.equal(delegated.status, 403)

    const tooShort = await call(route, {
      action: 'proposal.start',
      input: { sessionId: 'session-1', text: '太短' },
    })
    assert.equal(tooShort.status, 400)
    assert.equal(followups.length, 0)

    const started = await call(route, {
      action: 'proposal.start',
      input: { sessionId: 'session-1', text: '逻辑帧是游戏逻辑层的固定步长更新。' },
    })
    const proposalId = started.json.id
    const propose = tools.get('glossary_propose')
    await assert.rejects(() => propose.execute({ proposal_id: proposalId, items: [] }, { agent: { id: 'other', session: { header: {} } } }), /不属于当前对话/)
    await assert.rejects(() => propose.execute({ proposal_id: proposalId, items: [] }, { agent: { id: 'subagent-1', session: { header: { delegationDepth: 1 } } } }), /请在个人对话中/)
    const empty = JSON.parse(await propose.execute({ proposal_id: proposalId, items: [] }, { agent }))
    assert.equal(empty.收下候选, 0)
    assert.equal(empty.候选总数, 0)

    const second = await call(route, {
      action: 'proposal.start',
      input: { sessionId: 'session-1', text: '渲染帧负责把游戏画面画出来。' },
    })
    const secondId = second.json.id
    await propose.execute({ proposal_id: secondId, items: [{ term: '渲染帧', definition: '把画面画到屏幕上。' }] }, { agent })
    const ready = await call(route, { action: 'proposal.list' })
    const item = ready.json.proposals.find(entry => entry.id === secondId).items[0]
    const dismissedItem = await call(route, { action: 'proposal.dismissItem', input: { id: secondId, itemId: item.id } })
    assert.equal(dismissedItem.json.proposal, null)

    const third = await call(route, {
      action: 'proposal.start',
      input: { sessionId: 'session-1', text: '第三段足够长的圈选文字，用来测试放弃整次候选。' },
    })
    const removed = []
    agent.inbox = {
      nextTurn: [{ id: 'message-1', source: { kind: 'glossary-extract' }, content: [{ type: 'text', text: `proposal_id：${third.json.id}` }] }],
      remove(id) {
        removed.push(id)
        this.nextTurn = this.nextTurn.filter(message => message.id !== id)
      },
    }
    const dismissed = await call(route, { action: 'proposal.dismiss', input: { id: third.json.id } })
    assert.equal(dismissed.status, 200)
    assert.deepEqual(removed, ['message-1'])
    assert.ok(!dismissed.json.proposals.some(entry => entry.id === third.json.id))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('proposal.start uses an isolated short-context subagent when available', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'glossary-host-'))
  try {
    const { ctx, routes, agents } = harness()
    const calls = []
    const disposed = []
    let resolveResult
    const resultPromise = new Promise(resolve => { resolveResult = resolve })
    ctx.llm = {
      async resolveModelInfo(provider, model) {
        assert.equal(provider, 'test-provider')
        assert.equal(model, 'test-model')
        return { reasoning: { efforts: [{ id: 'low' }, { id: 'high' }] } }
      },
    }
    ctx.subagents = {
      async startActivation(spec) {
        calls.push(spec)
        return { result: resultPromise, async dispose() { disposed.push(true) } }
      },
    }
    apply(ctx, { dataDir: dir, recall: false })
    const route = routes.get('/glossary/api')
    const followups = []
    const agent = {
      id: 'session-1',
      session: { header: {} },
      model: { current: () => ({ provider: 'test-provider', model: 'test-model', reasoningEffort: 'high' }) },
      followup(message) { followups.push(message) },
    }
    agents.set('session-1', agent)

    const started = await call(route, {
      action: 'proposal.start',
      input: { sessionId: 'session-1', text: '逻辑帧是游戏逻辑层的固定步长更新。' },
    })
    assert.equal(started.status, 200)
    assert.equal(started.json.mode, 'isolated')
    assert.equal(followups.length, 0)
    assert.equal(calls.length, 1)
    assert.equal(calls[0].provider, 'spawn')
    assert.equal(calls[0].delivery, 'caller')
    assert.equal(calls[0].agentPreset, 'minimal')
    assert.equal(calls[0].parent, agent)
    assert.equal(calls[0].agentOptions.provider, 'test-provider')
    assert.equal(calls[0].agentOptions.model, 'test-model')
    assert.equal(calls[0].agentOptions.reasoningEffort, 'low')
    assert.equal(calls[0].agentOptions.maxTokens, 4096)
    const prompt = calls[0].prompt[0].text
    assert.match(prompt, /只输出一个 JSON/)
    assert.match(prompt, /逻辑帧/)
    assert.ok(!prompt.includes('proposal_id'))

    resolveResult({
      stopReason: 'completed',
      output: [{ type: 'text', text: '```json\n{"items":[{"term":"逻辑帧","category":"游戏开发","definition":"固定步长推进游戏逻辑。"}]}\n```' }],
    })
    await new Promise(resolve => setTimeout(resolve, 20))
    const list = await call(route, { action: 'proposal.list' })
    assert.equal(list.json.proposals[0].status, 'ready')
    assert.equal(list.json.proposals[0].items[0].term, '逻辑帧')
    assert.equal(list.json.proposals[0].items[0].category, '游戏开发')
    assert.ok(disposed.length >= 1)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('dismiss cancels an active isolated extraction and ignores a late result', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'glossary-host-'))
  try {
    const { ctx, routes, agents } = harness()
    let signal
    let disposed = 0
    let resolveResult
    const resultPromise = new Promise(resolve => { resolveResult = resolve })
    ctx.subagents = {
      async startActivation(spec) {
        signal = spec.signal
        return { result: resultPromise, async dispose() { disposed++ } }
      },
    }
    apply(ctx, { dataDir: dir, recall: false })
    const route = routes.get('/glossary/api')
    const agent = {
      id: 'session-1',
      session: { header: {} },
      followup() {},
    }
    agents.set('session-1', agent)

    const started = await call(route, {
      action: 'proposal.start',
      input: { sessionId: 'session-1', text: '渲染帧负责把游戏画面画出来。' },
    })
    assert.equal(started.json.mode, 'isolated')
    const dismissed = await call(route, { action: 'proposal.dismiss', input: { id: started.json.id } })
    assert.equal(dismissed.status, 200)
    assert.equal(signal.aborted, true)
    assert.ok(disposed >= 1)
    resolveResult({
      stopReason: 'completed',
      output: [{ type: 'text', text: '{"items":[{"term":"渲染帧","definition":"把画面画出来。"}]}' }],
    })
    await new Promise(resolve => setTimeout(resolve, 20))
    const list = await call(route, { action: 'proposal.list' })
    assert.equal(list.json.proposals.length, 0)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
