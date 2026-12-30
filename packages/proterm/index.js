import { randomUUID } from 'node:crypto'
import { applyGlossaryMatches, buildPrompt, normalizeKnownTerms, normalizeResult, parseJsonObject } from './lib/translate.js'

export const inject = ['webServer', 'tools', 'systemPrompt']

const API_PATH = '/proterm/api'
const MAX_BODY = 128 * 1024
const MAX_TEXT = 2000
const MAX_CONTEXT = 1000
const REQUEST_TTL = 30 * 60 * 1000
const REQUEST_TIMEOUT = 120 * 1000
const MAX_REQUESTS = 60
const TOOL_SUBMIT = 'proterm_submit'

const output = {
  schema: { type: 'string' },
  render: (_, text) => [{ type: 'text', text }],
}

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value)

class ProtermError extends Error {
  constructor(message, status = 400) {
    super(message)
    this.name = 'ProtermError'
    this.status = status
  }
}

function sendJson(res, status, value) {
  const body = Buffer.from(JSON.stringify(value), 'utf8')
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'private, no-store',
  })
  res.end(body)
}

async function readBody(req) {
  const declared = Number(req.headers?.['content-length'] ?? 0)
  if (Number.isFinite(declared) && declared > MAX_BODY) throw new ProtermError('请求内容过大', 413)
  let bytes = 0
  const chunks = []
  for await (const chunk of req) {
    bytes += chunk.length
    if (bytes > MAX_BODY) throw new ProtermError('请求内容过大', 413)
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new ProtermError('请求格式无效', 400)
  }
}

const isOwner = peer => peer?.principal?.kind === 'owner'

const isPersonalAgent = agent => {
  const header = agent?.session?.header
  return !!header && !header.delegationDepth && (!header.origin || header.origin === 'rewind')
}

function cleanText(value, max) {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

/** Recent user/assistant text, only for understanding the situation. Never includes plugin requests. */
function extractHistory(agent) {
  try {
    const messages = agent?.session?.deriveMessages?.()
    if (!Array.isArray(messages)) return []
    const out = []
    let total = 0
    for (let index = messages.length - 1; index >= 0 && out.length < 6 && total < 3600; index--) {
      const message = messages[index]
      if (!message || (message.role !== 'user' && message.role !== 'assistant')) continue
      const sourceKind = message.source?.kind
      if (typeof sourceKind === 'string' && sourceKind.startsWith('proterm')) continue
      const content = Array.isArray(message.content)
        ? message.content.filter(block => block?.type === 'text' && typeof block.text === 'string').map(block => block.text).join('\n').trim()
        : ''
      if (!content) continue
      const piece = content.slice(0, 700)
      out.unshift({ role: message.role, text: piece })
      total += piece.length
    }
    return out
  } catch {
    return []
  }
}

export function apply(ctx, config = {}) {
  const requests = new Map()
  const agentsService = () => ctx.get?.('agents') ?? ctx.agents
  const subagentsService = () => ctx.get?.('subagents') ?? ctx.subagents
  const llmService = () => ctx.get?.('llm') ?? ctx.llm

  function publicRequest(record) {
    return {
      id: record.id,
      status: record.status,
      mode: record.mode,
      ...(record.result ? { result: record.result } : {}),
      ...(record.error ? { error: record.error } : {}),
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    }
  }

  function clearActive(record) {
    const active = record.active
    record.active = undefined
    if (!active) return
    if (active.controller) {
      try { active.controller.abort() } catch {}
      try { active.activation?.dispose?.() } catch {}
    }
    if (active.messageId) {
      const agent = agentsService()?.get?.(record.sessionId)
      const pending = agent?.inbox?.nextTurn
      if (Array.isArray(pending)) {
        for (const message of [...pending]) {
          if (message?.id === active.messageId) {
            try { agent.inbox.remove(message.id) } catch {}
          }
        }
      }
    }
  }

  function settle(record, patch) {
    if (record.status !== 'analyzing') return false
    if (record.timer) {
      clearTimeout(record.timer)
      record.timer = undefined
    }
    record.status = patch.status
    if (patch.result) record.result = patch.result
    if (patch.error) record.error = patch.error
    record.updatedAt = Date.now()
    record.active = undefined
    return true
  }

  function cancelRequest(record) {
    if (record.status !== 'analyzing') return
    clearActive(record)
    settle(record, { status: 'cancelled' })
  }

  function cleanupRequests() {
    const now = Date.now()
    for (const [id, record] of requests) {
      if (now - record.updatedAt > REQUEST_TTL) {
        if (record.status === 'analyzing') cancelRequest(record)
        else if (record.timer) clearTimeout(record.timer)
        requests.delete(id)
      }
    }
    while (requests.size > MAX_REQUESTS) {
      const [id, record] = requests.entries().next().value
      if (record.status === 'analyzing') cancelRequest(record)
      requests.delete(id)
    }
  }

  function armTimeout(record) {
    record.timer = setTimeout(() => {
      if (record.status !== 'analyzing') return
      clearActive(record)
      settle(record, { status: 'error', error: '这次翻译超时了，请再试一次' })
    }, REQUEST_TIMEOUT)
    record.timer.unref?.()
  }

  async function translationAgentOptions(agent) {
    const selection = agent?.model?.current?.()
    const provider = (typeof config.translateProvider === 'string' && config.translateProvider) || selection?.provider
    const model = (typeof config.translateModel === 'string' && config.translateModel) || selection?.model
    if (!provider || !model) return undefined
    let reasoningEffort = typeof config.translateReasoningEffort === 'string' && config.translateReasoningEffort
      ? config.translateReasoningEffort
      : undefined
    if (!reasoningEffort) {
      try {
        const info = await llmService()?.resolveModelInfo?.(provider, model)
        reasoningEffort = info?.reasoning?.efforts?.[0]?.id
      } catch {}
    }
    return {
      provider,
      model,
      maxTokens: 4096,
      ...(reasoningEffort ? { reasoningEffort } : {}),
    }
  }

  async function startSubagent(agent, record, params) {
    const subagents = subagentsService()
    if (!subagents?.startActivation) return false
    const controller = new AbortController()
    let activation
    try {
      const agentOptions = await translationAgentOptions(agent)
      const baseSpec = {
        provider: 'spawn',
        label: '行话翻译',
        prompt: [{ type: 'text', text: buildPrompt(params) }],
        parent: agent,
        signal: controller.signal,
        delivery: 'caller',
        ...(agentOptions ? { agentOptions } : {}),
      }
      const preset = typeof config.translatePreset === 'string' ? config.translatePreset : 'minimal'
      if (preset) {
        try {
          activation = await subagents.startActivation({ ...baseSpec, agentPreset: preset })
        } catch (error) {
          try { ctx.logger?.warn?.('proterm subagent preset failed, retrying without preset', error) } catch {}
        }
      }
      if (!activation) activation = await subagents.startActivation(baseSpec)
    } catch (error) {
      try { ctx.logger?.warn?.('proterm subagent start failed', error) } catch {}
      return false
    }
    if (record.status !== 'analyzing' || controller.signal.aborted) {
      try { await activation.dispose() } catch {}
      return true
    }
    record.mode = 'isolated'
    record.active = { controller, activation }
    ;(async () => {
      try {
        const result = await activation.result
        if (record.status !== 'analyzing' || controller.signal.aborted) return
        if (result?.stopReason && result.stopReason !== 'completed') {
          throw Error('subagent translation did not complete')
        }
        const parsed = parseJsonObject(result?.output)
        if (!parsed) throw Error('subagent translation returned no JSON object')
        const normalized = applyGlossaryMatches(normalizeResult(parsed), record.knownTerms)
        if (record.active?.activation === activation) settle(record, { status: 'ready', result: normalized })
      } catch (error) {
        if (record.status === 'analyzing' && !controller.signal.aborted) {
          settle(record, { status: 'error', error: '这次没翻出来，请再试一次' })
        }
      } finally {
        if (record.active?.activation === activation) record.active = undefined
        try { await activation.dispose() } catch {}
      }
    })()
    return true
  }

  function startFallback(agent, record, params) {
    if (typeof agent?.followup !== 'function') throw Error('current agent cannot accept a follow-up')
    const message = {
      id: randomUUID(),
      content: [{ type: 'text', text: buildPrompt({ ...params, requestId: record.id }) }],
      source: { kind: 'proterm-request', form: 'notice', summary: '把大白话翻成专业表达' },
    }
    agent.followup(message)
    record.mode = 'conversation'
    record.active = { messageId: message.id }
  }

  async function startTranslation(agent, record, params) {
    let isolated = false
    try {
      isolated = await startSubagent(agent, record, params)
    } catch (error) {
      try { ctx.logger?.warn?.('proterm subagent failed', error) } catch {}
    }
    if (record.status !== 'analyzing') return record.mode
    if (isolated) return 'isolated'
    try {
      startFallback(agent, record, params)
    } catch (error) {
      settle(record, { status: 'error', error: '发送翻译请求失败，请稍后重试' })
      throw new ProtermError('发送翻译请求失败，请稍后重试', 502)
    }
    return 'conversation'
  }

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: API_PATH,
    auth: 'required',
    handler: async (req, res, peer) => {
      try {
        if (!isOwner(peer)) return sendJson(res, 403, { error: '行话仅本机用户可用' })
        if (req.method !== 'POST') return sendJson(res, 405, { error: '请使用 POST' })
        if (req.headers?.['x-proterm'] !== '1'
          || !String(req.headers?.['content-type'] ?? '').toLowerCase().startsWith('application/json')) {
          return sendJson(res, 403, { error: '请求校验失败' })
        }
        const payload = await readBody(req)
        if (!isRecord(payload) || typeof payload.action !== 'string') {
          return sendJson(res, 400, { error: '请求格式无效' })
        }
        const input = payload.input === undefined ? {} : payload.input
        if (!isRecord(input)) return sendJson(res, 400, { error: '请求格式无效' })

        let result
        switch (payload.action) {
          case 'translate.start': {
            const sessionId = cleanText(input.sessionId, 128)
            if (!sessionId) throw new ProtermError('缺少当前对话', 400)
            const agent = agentsService()?.get?.(sessionId)
            if (!agent) throw new ProtermError('当前对话还没有运行中的助手，请先打开一个对话再试', 409)
            if (!isPersonalAgent(agent)) throw new ProtermError('请在个人对话里使用行话', 403)
            const rawText = typeof input.text === 'string' ? input.text.trim() : ''
            if (rawText.length < 2) throw new ProtermError('写一句想翻译的话（至少 2 个字）', 400)
            if (rawText.length > MAX_TEXT) throw new ProtermError('一次最多翻 2,000 字', 400)
            const scene = cleanText(input.scene, 40) || '通用职场'
            const autoScene = input.autoScene === true
            const context = cleanText(input.context, MAX_CONTEXT)
            const history = input.useContext === false ? [] : extractHistory(agent)
            const terms = normalizeKnownTerms(input.terms)
            cleanupRequests()
            const id = randomUUID()
            const now = Date.now()
            const record = {
              id,
              sessionId,
              status: 'analyzing',
              mode: 'isolated',
              knownTerms: terms,
              createdAt: now,
              updatedAt: now,
            }
            requests.set(id, record)
            armTimeout(record)
            const mode = await startTranslation(agent, record, {
              text: rawText,
              scene,
              autoScene,
              context,
              terms,
              history,
            })
            result = { id, status: record.status, mode }
            break
          }
          case 'translate.get': {
            const record = requests.get(cleanText(input.id, 128))
            if (!record) throw new ProtermError('这次翻译已过期，请重新翻一次', 404)
            result = publicRequest(record)
            break
          }
          case 'translate.cancel': {
            const record = requests.get(cleanText(input.id, 128))
            if (!record) throw new ProtermError('这次翻译已过期', 404)
            cancelRequest(record)
            result = { ok: true, id: record.id, status: record.status }
            break
          }
          default:
            return sendJson(res, 400, { error: '未知的操作' })
        }
        return sendJson(res, 200, result)
      } catch (error) {
        if (error instanceof ProtermError) return sendJson(res, error.status || 400, { error: error.message })
        try { ctx.logger?.warn?.('proterm request failed', error) } catch {}
        return sendJson(res, 500, { error: '行话服务出错，请稍后重试' })
      }
    },
  }))

  ctx.effect(() => ctx.tools.register({
    name: TOOL_SUBMIT,
    description: '把「行话」翻译请求的结果提交回行话窗。仅在收到带 request_id 的「行话翻译请求」时调用一次；参数为 request_id 和 result（包含 professional、diagnosis、terms、metrics、alternatives、question 的对象）。不要用它处理普通对话。',
    parameters: {
      type: 'object',
      properties: {
        request_id: { type: 'string', description: '翻译请求的编号，来自「行话翻译请求」' },
        result: {
          type: 'object',
          description: '翻译结果对象：professional、diagnosis、terms、metrics、alternatives、question',
          properties: {
            scene: { type: 'string', description: '最终采用的行业/场景名称（自动识别场景时填写）' },
            professional: { type: 'string', description: '最推荐的专业表达，1-3 句' },
            diagnosis: { type: 'string', description: '原话模糊在哪，一句话' },
            terms: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  term: { type: 'string' },
                  plain: { type: 'string' },
                  why: { type: 'string' },
                  source: { type: 'string', enum: ['glossary', 'new'], description: '术语来源：来自用户词典或新发现' },
                },
                required: ['term'],
              },
            },
            metrics: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  name: { type: 'string' },
                  how: { type: 'string' },
                },
                required: ['name'],
              },
            },
            alternatives: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  label: { type: 'string' },
                  text: { type: 'string' },
                },
                required: ['label', 'text'],
              },
            },
            question: { type: 'string' },
          },
          required: ['professional'],
        },
      },
      required: ['request_id', 'result'],
      additionalProperties: false,
    },
    output,
    async execute(args, exec) {
      if (!isRecord(args)) throw Error('参数无效')
      if (!isPersonalAgent(exec?.agent)) throw Error('请在个人对话中提交翻译结果')
      const record = requests.get(typeof args.request_id === 'string' ? args.request_id : '')
      if (!record) throw Error('这次翻译请求已失效，请重新发起')
      if (exec?.agent?.id && record.sessionId !== exec.agent.id) throw Error('这次翻译请求不属于当前对话')
      if (record.status !== 'analyzing') throw Error('这次翻译请求已处理或已取消')
      let normalized
      try {
        normalized = applyGlossaryMatches(normalizeResult(args.result), record.knownTerms)
      } catch (error) {
        throw Error(error instanceof Error ? error.message : '翻译结果格式无效')
      }
      settle(record, { status: 'ready', result: normalized })
      return JSON.stringify({ ok: true, id: record.id })
    },
  }))

  ctx.effect(() => ctx.systemPrompt.section({
    name: 'proterm-request',
    order: 4110,
    interpolate: false,
    text: () => '用户可能用「行话」插件把含糊的大白话翻成专业表达。只有收到带 request_id 的「行话翻译请求」时，才调用 proterm_submit 提交结果，不要自行把普通对话当成请求；提交后只回一句话让用户去行话窗查看。',
  }))

  console.log('[proterm] mounted')
}
