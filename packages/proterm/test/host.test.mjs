import test from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { apply } from '../index.js'

function harness() {
  const routes = new Map()
  const tools = new Map()
  const sections = []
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
    agents: { get(id) { return agents.get(id) } },
    logger: { warn() {} },
  }
  ctx.get = name => name === 'agents' ? ctx.agents : ctx[name]
  return { ctx, routes, tools, sections, agents }
}

async function call(route, payload, { peer = { principal: { kind: 'owner' } }, headers = {} } = {}) {
  const body = payload === undefined ? [] : [Buffer.from(JSON.stringify(payload))]
  const req = Readable.from(body)
  req.method = 'POST'
  req.headers = { 'content-type': 'application/json', 'x-proterm': '1', ...headers }
  const res = {
    status: 0,
    headersSent: false,
    writeHead(status) { this.status = status; this.headersSent = true },
    end(chunk) { this.body = chunk ? Buffer.from(chunk) : Buffer.alloc(0) },
  }
  await route.handler(req, res, peer)
  return { status: res.status, json: res.body.length ? JSON.parse(res.body.toString('utf8')) : null }
}

function personalAgent(overrides = {}) {
  return {
    id: 'session-1',
    session: {
      header: {},
      deriveMessages: () => [
        { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '我们下个版本想把游戏质量提高。' }] },
        { role: 'assistant', content: [{ type: 'text', text: '可以先看看现在最影响体验的是哪一块。' }] },
        { role: 'user', source: { kind: 'proterm-request' }, content: [{ type: 'text', text: '旧的行话请求，不应进入上下文' }] },
      ],
    },
    followups: [],
    followup(message) { this.followups.push(message) },
    ...overrides,
  }
}

test('host route is guarded and reports validation errors', async () => {
  const { ctx, routes, tools, sections } = harness()
  apply(ctx)
  const route = routes.get('/proterm/api')
  assert.ok(route)
  assert.equal(route.auth, 'required')
  assert.deepEqual([...tools.keys()], ['proterm_submit'])
  assert.ok(sections.some(section => section.name === 'proterm-request'))

  const denied = await call(route, { action: 'translate.get', input: { id: 'x' } }, { peer: { principal: { kind: 'user' } } })
  assert.equal(denied.status, 403)
  const forged = await call(route, { action: 'translate.get', input: { id: 'x' } }, { headers: { 'x-proterm': '0' } })
  assert.equal(forged.status, 403)
  const wrongType = await call(route, { action: 'translate.get', input: { id: 'x' } }, { headers: { 'content-type': 'text/plain' } })
  assert.equal(wrongType.status, 403)

  const missingSession = await call(route, { action: 'translate.start', input: { text: '把质量提高' } })
  assert.equal(missingSession.status, 400)
  const noAgent = await call(route, { action: 'translate.start', input: { sessionId: 'missing', text: '把质量提高' } })
  assert.equal(noAgent.status, 409)

  ctx.agents.get = id => id === 'delegated' ? { session: { header: { delegationDepth: 1 } } } : undefined
  const delegated = await call(route, { action: 'translate.start', input: { sessionId: 'delegated', text: '把质量提高' } })
  assert.equal(delegated.status, 403)

  ctx.agents.get = id => id === 'session-1' ? personalAgent() : undefined
  const tooShort = await call(route, { action: 'translate.start', input: { sessionId: 'session-1', text: '嗯' } })
  assert.equal(tooShort.status, 400)
  const tooLong = await call(route, { action: 'translate.start', input: { sessionId: 'session-1', text: '字'.repeat(2001) } })
  assert.equal(tooLong.status, 400)
  assert.match(tooLong.json.error, /2,000/)

  const unknown = await call(route, { action: 'nope' })
  assert.equal(unknown.status, 400)
  const missing = await call(route, { action: 'translate.get', input: { id: 'missing' } })
  assert.equal(missing.status, 404)
})

test('fallback uses the current conversation, submits through the tool, and cancels cleanly', async () => {
  const { ctx, routes, tools, agents } = harness()
  apply(ctx)
  const route = routes.get('/proterm/api')
  const agent = personalAgent()
  agents.set('session-1', agent)

  const started = await call(route, {
    action: 'translate.start',
    input: {
      sessionId: 'session-1',
      text: '把质量提高',
      scene: '游戏开发',
      context: '面向制作人的版本规划会',
      terms: [{ term: '体验目标', category: '游戏开发', definition: '玩家实际感受到的核心体验方向。', aliases: ['experience goal'] }],
    },
  })
  assert.equal(started.status, 200)
  assert.equal(started.json.mode, 'conversation')
  assert.equal(started.json.status, 'analyzing')
  const requestId = started.json.id
  assert.equal(agent.followups.length, 1)
  const prompt = agent.followups[0].content[0].text
  assert.match(prompt, /request_id/)
  assert.match(prompt, /把质量提高/)
  assert.match(prompt, /游戏开发/)
  assert.match(prompt, /面向制作人的版本规划会/)
  assert.match(prompt, /体验目标/)
  assert.match(prompt, /词典优先/)
  assert.match(prompt, /source/)
  assert.match(prompt, /我们下个版本想把游戏质量提高/)
  assert.ok(!prompt.includes('旧的行话请求'))
  assert.match(prompt, /proterm_submit/)
  assert.equal(agent.followups[0].source.kind, 'proterm-request')

  const analyzing = await call(route, { action: 'translate.get', input: { id: requestId } })
  assert.equal(analyzing.status, 200)
  assert.equal(analyzing.json.status, 'analyzing')

  const submit = tools.get('proterm_submit')
  await assert.rejects(
    () => submit.execute({ request_id: requestId, result: { professional: 'x' } }, { agent: { id: 'other', session: { header: {} } } }),
    /不属于当前对话/,
  )
  await assert.rejects(
    () => submit.execute({ request_id: requestId, result: { professional: 'x' } }, { agent: { id: 'sub', session: { header: { delegationDepth: 1 } } } }),
    /请在个人对话中/,
  )
  await assert.rejects(
    () => submit.execute({ request_id: requestId, result: { diagnosis: '缺专业版' } }, { agent }),
    /缺少专业版/,
  )

  const submitted = JSON.parse(await submit.execute({
    request_id: requestId,
    result: {
      professional: '先定义核心体验目标与质量基线，再锁定帧率稳定性、操作响应延迟和崩溃率等验收指标。',
      diagnosis: '「质量」是一个不可验收的形容词，缺了对象和口径。',
      terms: [
        { term: 'experience goal', why: '把笼统的「质量」落到体验上。', source: 'glossary' },
        { term: '质量基线', plain: '当前版本已经达到的最低质量标准。' },
      ],
      metrics: [{ name: '1% Low FPS', how: '在目标机型上跑关键战斗场景，记录最差 1% 帧的帧率。' }],
      alternatives: [
        { label: '对制作人汇报', text: '下个版本优先提升核心体验的稳定性与一致性。' },
        { label: '对研发团队拆解', text: '先建立性能预算和验收清单，再按模块拆任务。' },
      ],
      question: '你说的质量，最痛的是性能稳定性、玩法手感，还是内容完成度？',
    },
  }, { agent }))
  assert.deepEqual(submitted, { ok: true, id: requestId })

  const ready = await call(route, { action: 'translate.get', input: { id: requestId } })
  assert.equal(ready.json.status, 'ready')
  assert.match(ready.json.result.professional, /体验目标/)
  assert.equal(ready.json.result.terms.length, 2)
  assert.equal(ready.json.result.terms[0].term, '体验目标')
  assert.equal(ready.json.result.terms[0].fromGlossary, true)
  assert.equal(ready.json.result.terms[0].plain, '玩家实际感受到的核心体验方向。')
  assert.equal(ready.json.result.terms[0].glossaryCategory, '游戏开发')
  assert.equal(ready.json.result.terms[1].fromGlossary, false)
  assert.equal(ready.json.result.terms[1].why, '')
  assert.equal(ready.json.result.metrics[0].name, '1% Low FPS')
  assert.equal(ready.json.result.alternatives.length, 2)
  assert.match(ready.json.result.question, /性能稳定性/)

  await assert.rejects(
    () => submit.execute({ request_id: requestId, result: { professional: '再交一次' } }, { agent }),
    /已处理或已取消/,
  )

  const second = await call(route, { action: 'translate.start', input: { sessionId: 'session-1', text: '这个角色太弱了，加强一下', useContext: false } })
  const secondId = second.json.id
  assert.equal(agent.followups.length, 2)
  assert.ok(!agent.followups[1].content[0].text.includes('我们下个版本想把游戏质量提高'))
  agent.inbox = {
    nextTurn: [{ id: agent.followups[1].id, source: { kind: 'proterm-request' }, content: [{ type: 'text', text: `request_id：${secondId}` }] }],
    remove(id) { this.nextTurn = this.nextTurn.filter(message => message.id !== id) },
  }
  const cancelled = await call(route, { action: 'translate.cancel', input: { id: secondId } })
  assert.equal(cancelled.status, 200)
  assert.equal(cancelled.json.status, 'cancelled')
  assert.equal(agent.inbox.nextTurn.length, 0)
  const afterCancel = await call(route, { action: 'translate.get', input: { id: secondId } })
  assert.equal(afterCancel.json.status, 'cancelled')
  await assert.rejects(
    () => submit.execute({ request_id: secondId, result: { professional: '太晚了' } }, { agent }),
    /已处理或已取消/,
  )
})

test('auto scene mode asks the model to confirm the scene and returns it in the result', async () => {
  const { ctx, routes, tools, agents } = harness()
  apply(ctx)
  const route = routes.get('/proterm/api')
  const agent = personalAgent()
  agents.set('session-1', agent)

  const started = await call(route, {
    action: 'translate.start',
    input: { sessionId: 'session-1', text: '接口老超时，优化一下', scene: '技术研发', autoScene: true, useContext: false },
  })
  assert.equal(started.status, 200)
  const prompt = agent.followups[0].content[0].text
  assert.match(prompt, /初步预判的场景/)
  assert.match(prompt, /最终采用的行业\/场景名/)
  assert.match(prompt, /scene/)

  const submit = tools.get('proterm_submit')
  await submit.execute({
    request_id: started.json.id,
    result: { scene: '服务端性能优化', professional: '排查接口超时根因并建立超时预算。' },
  }, { agent })
  const ready = await call(route, { action: 'translate.get', input: { id: started.json.id } })
  assert.equal(ready.json.status, 'ready')
  assert.equal(ready.json.result.scene, '服务端性能优化')

  const manual = await call(route, {
    action: 'translate.start',
    input: { sessionId: 'session-1', text: '把质量提高', scene: '游戏开发', useContext: false },
  })
  assert.ok(!agent.followups.at(-1).content[0].text.includes('初步预判的场景'))
  assert.equal(manual.status, 200)
})

test('an isolated subagent uses the session model and returns structured JSON', async () => {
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
  apply(ctx)
  const route = routes.get('/proterm/api')
  const agent = personalAgent({
    model: { current: () => ({ provider: 'test-provider', model: 'test-model', reasoningEffort: 'high' }) },
  })
  agents.set('session-1', agent)

  const started = await call(route, {
    action: 'translate.start',
    input: { sessionId: 'session-1', text: '让手感好一点', scene: '游戏开发', context: '正在做战斗原型' },
  })
  assert.equal(started.status, 200)
  assert.equal(started.json.mode, 'isolated')
  assert.equal(agent.followups.length, 0)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].provider, 'spawn')
  assert.equal(calls[0].delivery, 'caller')
  assert.equal(calls[0].agentPreset, 'minimal')
  assert.equal(calls[0].parent, agent)
  assert.equal(calls[0].label, '行话翻译')
  assert.equal(calls[0].agentOptions.provider, 'test-provider')
  assert.equal(calls[0].agentOptions.model, 'test-model')
  assert.equal(calls[0].agentOptions.reasoningEffort, 'low')
  assert.equal(calls[0].agentOptions.maxTokens, 4096)
  const prompt = calls[0].prompt[0].text
  assert.match(prompt, /只输出一个 JSON/)
  assert.match(prompt, /词典情况/)
  assert.match(prompt, /让手感好一点/)
  assert.match(prompt, /正在做战斗原型/)
  assert.ok(!prompt.includes('proterm_submit'))

  resolveResult({
    stopReason: 'completed',
    output: [{ type: 'text', text: '```json\n{"professional":"先锁定战斗手感基线，再调输入延迟与命中反馈。","diagnosis":"「手感好一点」没有说清是响应、反馈还是节奏。","terms":[{"term":"输入延迟","plain":"从按下按键到角色响应的时间。","why":"手感问题先排除响应慢。"}],"metrics":[{"name":"输入延迟","how":"在目标设备上测按下到动作出现的帧数。"}],"alternatives":[{"label":"对老板","text":"提升战斗操作的一致性与响应速度。"},{"label":"对研发","text":"建立手感基线与输入延迟预算。"}],"question":"你希望先改响应速度还是命中反馈？"}\n```' }],
  })
  await new Promise(resolve => setTimeout(resolve, 20))
  const ready = await call(route, { action: 'translate.get', input: { id: started.json.id } })
  assert.equal(ready.json.status, 'ready')
  assert.match(ready.json.result.professional, /手感基线/)
  assert.equal(ready.json.result.terms[0].term, '输入延迟')
  assert.equal(ready.json.result.alternatives.length, 2)
  assert.ok(disposed.length >= 1)
})

test('cancelling an isolated translation aborts it and ignores a late result', async () => {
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
  apply(ctx)
  const route = routes.get('/proterm/api')
  const agent = personalAgent()
  agents.set('session-1', agent)

  const started = await call(route, { action: 'translate.start', input: { sessionId: 'session-1', text: '把质量提高' } })
  assert.equal(started.json.mode, 'isolated')
  const cancelled = await call(route, { action: 'translate.cancel', input: { id: started.json.id } })
  assert.equal(cancelled.status, 200)
  assert.equal(signal.aborted, true)
  assert.ok(disposed >= 1)
  resolveResult({
    stopReason: 'completed',
    output: [{ type: 'text', text: '{"professional":"迟到的结果"}' }],
  })
  await new Promise(resolve => setTimeout(resolve, 20))
  const state = await call(route, { action: 'translate.get', input: { id: started.json.id } })
  assert.equal(state.json.status, 'cancelled')
  assert.equal(state.json.result, undefined)
})
