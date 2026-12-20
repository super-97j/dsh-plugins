import { createChannelManager } from './lib/service.js'
import { createChannelStore, resolveDataDir } from './lib/store.js'
import { ChannelError, errorMessage, isRecord, redactSecrets, truncate } from './lib/util.js'
import { computeSessionUsages } from './lib/usage.js'
import { sessionCostProjection } from './lib/session-cost.js'

export const inject = ['webServer', 'tools', 'sessionProjections']

const API_PATH = '/channel-manager/api'
const MAX_BODY = 64 * 1024

function sendJson(res, status, payload) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8')
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  })
  res.end(body)
}

async function readBody(req) {
  const declared = Number(req.headers?.['content-length'] ?? 0)
  if (Number.isFinite(declared) && declared > MAX_BODY) {
    throw new ChannelError('请求内容过大', 413)
  }
  let bytes = 0
  const chunks = []
  for await (const chunk of req) {
    bytes += chunk.length
    if (bytes > MAX_BODY) throw new ChannelError('请求内容过大', 413)
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new ChannelError('请求格式无效', 400)
  }
}

const textOutput = {
  schema: { type: 'string' },
  render: (_args, text) => [{ type: 'text', text: typeof text === 'string' ? text : JSON.stringify(text) }],
}

function channelSummary(channel) {
  return {
    id: channel.id,
    name: channel.name,
    source: channel.source,
    managed: channel.managed,
    registered: channel.registered,
    locked: channel.locked,
    models: (Array.isArray(channel.models) ? channel.models : []).map(model => ({
      id: model.id,
      name: model.name,
      ...(model.contextWindow ? { contextWindow: model.contextWindow } : {}),
      ...(model.maxTokens ? { maxTokens: model.maxTokens } : {}),
      ...(model.reasoning?.efforts?.length
        ? {
            reasoningEfforts: model.reasoning.efforts.map(effort => effort.id),
            defaultEffort: model.reasoning.defaultEffort ?? null,
          }
        : {}),
    })),
    modelError: channel.modelError,
    credential: channel.credential,
    api: channel.api,
    baseURL: channel.baseURL,
  }
}

export function apply(ctx, config = {}) {
  const store = createChannelStore({ dir: resolveDataDir(config) })
  const manager = createChannelManager(ctx, { store, config })

  // Per-turn / per-session list-price cost for the conversation view.
  ctx.sessionProjections.register(sessionCostProjection)

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: API_PATH,
    auth: 'required',
    handler: async (req, res, peer) => {
      let submittedKey = ''
      try {
        if (peer?.principal?.kind !== 'owner') {
          return sendJson(res, 403, { ok: false, error: '渠道管家仅本机用户可用' })
        }
        if (req.method !== 'POST') {
          return sendJson(res, 405, { ok: false, error: '请使用 POST' })
        }
        if (req.headers?.['x-channel-manager'] !== '1'
          || !String(req.headers?.['content-type'] ?? '').toLowerCase().startsWith('application/json')) {
          return sendJson(res, 403, { ok: false, error: '请求校验失败' })
        }
        const payload = await readBody(req)
        if (!isRecord(payload) || typeof payload.action !== 'string') {
          return sendJson(res, 400, { ok: false, error: '请求格式无效' })
        }
        const input = payload.input === undefined ? {} : payload.input
        if (!isRecord(input)) {
          return sendJson(res, 400, { ok: false, error: '请求格式无效' })
        }
        if (typeof input.key === 'string' && input.key.trim()) submittedKey = input.key
        let result
        switch (payload.action) {
          case 'state':
            result = await manager.state({ freshUsage: input.fresh === true })
            break
          case 'usage': {
            const usage = await manager.usage({ fresh: input.fresh === true })
            let plans = {}
            try {
              plans = (await store.read()).plans || {}
            } catch {
              plans = {}
            }
            const names = {}
            const order = []
            try {
              const current = await manager.state({ freshUsage: false })
              for (const channel of current.channels || []) {
                names[channel.id] = channel.name
                order.push(channel.id)
              }
            } catch {
              // names are only labels; provider ids work as a fallback
            }
            let balance = null
            try {
              balance = await manager.accountBalance()
            } catch {
              balance = null
            }
            result = { usage, plans, names, order, balance }
            break
          }
          case 'sessionCosts': {
            const ids = Array.isArray(input.sessionIds)
              ? input.sessionIds.filter(id => typeof id === 'string' && id.length > 0 && id.length <= 512).slice(0, 200)
              : []
            result = { costs: computeSessionUsages(ids) }
            break
          }
          case 'savePlan':
            result = await manager.savePlan(input)
            break
          case 'clearPlan':
            result = await manager.clearPlan(input)
            break
          case 'quotas':
            result = await manager.quotas({ force: input.force === true })
            break
          case 'saveManualQuota':
            result = await manager.saveManualQuota(input)
            break
          case 'clearManualQuota':
            result = await manager.clearManualQuota(input)
            break
          case 'setOrder':
            result = await manager.setOrder(input)
            break
          case 'setDefault':
            result = await manager.setDefault(input)
            break
          case 'saveChannel':
            result = await manager.saveChannel(input)
            break
          case 'deleteChannel':
            result = await manager.deleteChannel(input)
            break
          case 'setKey':
            result = await manager.setKey(input)
            break
          case 'clearKey':
            result = await manager.clearKey(input)
            break
          case 'test':
            result = await manager.testChannel(input)
            break
          default:
            return sendJson(res, 400, { ok: false, error: '未知的操作' })
        }
        return sendJson(res, 200, { ok: true, result })
      } catch (error) {
        const knownSecrets = submittedKey ? [submittedKey] : []
        if (error instanceof ChannelError) {
          return sendJson(res, error.status || 400, {
            ok: false,
            error: redactSecrets(error.message, knownSecrets),
            code: error.code,
          })
        }
        const safeMessage = redactSecrets(errorMessage(error, '渠道服务出错，请稍后重试'), knownSecrets)
        try {
          ctx.logger?.warn?.('channel-manager request failed', truncate(safeMessage, 400))
        } catch {}
        return sendJson(res, 500, { ok: false, error: safeMessage })
      }
    },
  }), 'channel-manager: http api')

  ctx.effect(() => ctx.tools.register({
    name: 'channels_status',
    description: '查看 DeepSeek Harness 里所有模型渠道（路由）的当前状态：渠道名、可用模型与思考等级、是否已注册、密钥是否已配置（只含脱敏信息，不含密钥值）、当前默认模型、最近一次测速结果与各渠道剩余额度（MiniMax、OpenCode Go、DeepSeek 官方余额/账户钱包，其余渠道可能没有自动额度数据）。用户问「我的渠道/模型/默认模型/哪个渠道快/剩余额度」时可用。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    output: textOutput,
    async execute() {
      const current = await manager.state()
      let quotaSnapshot = null
      try { quotaSnapshot = await manager.quotas() } catch { quotaSnapshot = null }
      return JSON.stringify({
        default: current.default,
        channels: current.channels.map(channelSummary),
        tests: current.tests,
        plans: current.plans ?? {},
        usage: current.usage ?? null,
        quotas: quotaSnapshot ? {
          at: quotaSnapshot.at,
          quotas: Object.values(quotaSnapshot.quotas),
        } : null,
        meta: { llmAvailable: current.meta.llmAvailable, configEditable: current.meta.configEditable, testTimeoutMs: current.meta.testTimeoutMs },
      })
    },
  }), 'channel-manager: status tool')

  ctx.effect(() => ctx.tools.register({
    name: 'channels_manage',
    description: '管理 DSH 的模型渠道。action=test 对指定渠道+模型做一次极短的流式测速（会计少量实际用量）；action=set_default 切换默认模型（可选 reasoningEffort）；action=save_channel 新增或编辑 llm-pi-ai 自定义渠道（channel 为对象：mode=create|edit, provider, displayName, api, baseURL, apiKeyEnv, models:[{id,name,contextWindow,maxTokens}]）；action=delete_channel 删除自定义渠道；action=refresh_quotas 重新查询各渠道剩余额度；action=save_manual_quota 为没有自动额度查询的渠道记录手动额度快照（quota 对象：remaining, total?, unit?, resetsAt?, note?）；action=clear_manual_quota 清除手动额度记录；action=reorder_channels 自定义渠道列表顺序（order 为完整的渠道 id 数组）。写操作仅在用户明确要求时执行；本工具不能设置或清除密钥，密钥只能在「渠道」面板操作。',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['test', 'set_default', 'save_channel', 'delete_channel', 'refresh_quotas', 'save_manual_quota', 'clear_manual_quota', 'reorder_channels', 'save_plan', 'clear_plan'],
          description: '要执行的操作。',
        },
        provider: { type: 'string', description: '渠道（provider）标识；save_channel 时可由 channel.provider 提供。' },
        model: { type: 'string', description: 'test / set_default 使用的模型 ID。' },
        reasoningEffort: { type: 'string', description: '可选思考等级，如 low / medium / high / xhigh / max；留空则使用模型默认。' },
        channel: {
          type: 'object',
          description: 'save_channel 的渠道定义：{mode:"create"|"edit", provider, displayName, api, baseURL, apiKeyEnv, models:[{id,name,contextWindow,maxTokens}]}。不要包含 API Key。',
          additionalProperties: true,
        },
        plan: {
          type: 'object',
          description: 'save_plan 的会员套餐：{tier, fee, currency:"USD"|"CNY", allowance?}。fee 是月费；allowance 是每月额度（选填，用于把原价折算成会员价）。',
          additionalProperties: true,
        },
        quota: {
          type: 'object',
          description: 'save_manual_quota 的手动额度快照：{remaining:number, total?:number, unit?:"Credits"|"CNY"|"USD"|"requests"|"tokens", resetsAt?:"YYYY-MM-DD", note?:string}。',
          additionalProperties: true,
        },
        order: {
          type: 'array',
          items: { type: 'string' },
          description: 'reorder_channels 的渠道顺序：按期望顺序排列的 provider id 数组（未列出的渠道会追加到末尾）。',
        },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: textOutput,
    async execute(args) {
      if (!isRecord(args) || typeof args.action !== 'string') throw new Error('请求格式无效')
      switch (args.action) {
        case 'test': {
          const result = await manager.testChannel({
            provider: args.provider,
            model: args.model,
            ...(typeof args.reasoningEffort === 'string' ? { reasoningEffort: args.reasoningEffort } : {}),
          })
          return JSON.stringify({ test: result.test, default: result.state.default })
        }
        case 'set_default': {
          const result = await manager.setDefault({
            provider: args.provider,
            model: args.model,
            ...(typeof args.reasoningEffort === 'string' ? { reasoningEffort: args.reasoningEffort } : {}),
          })
          return JSON.stringify({ default: result.state.default })
        }
        case 'save_channel': {
          if (!isRecord(args.channel)) throw new Error('save_channel 需要 channel 对象')
          const channel = { ...args.channel }
          delete channel.key
          if (!channel.provider && typeof args.provider === 'string') channel.provider = args.provider
          const result = await manager.saveChannel(channel, { allowKey: false })
          return JSON.stringify({
            saved: channel.provider,
            default: result.state.default,
            channel: channelSummary(result.state.channels.find(item => item.id === channel.provider) ?? {}),
            ...(result.warning ? { warning: result.warning } : {}),
          })
        }
        case 'delete_channel': {
          const provider = typeof args.provider === 'string' && args.provider
            ? args.provider
            : isRecord(args.channel) ? args.channel.provider : undefined
          const result = await manager.deleteChannel({ provider })
          return JSON.stringify({ deleted: provider, default: result.state.default })
        }
        case 'refresh_quotas': {
          const snapshot = await manager.quotas({ force: true })
          return JSON.stringify({ at: snapshot.at, quotas: Object.values(snapshot.quotas) })
        }
        case 'save_manual_quota': {
          const quota = isRecord(args.quota) ? args.quota : {}
          const provider = typeof args.provider === 'string' && args.provider ? args.provider : undefined
          const result = await manager.saveManualQuota({ provider, ...quota })
          return JSON.stringify({ provider: result.provider, manual: result.manual })
        }
        case 'clear_manual_quota': {
          const result = await manager.clearManualQuota({ provider: args.provider })
          return JSON.stringify({ provider: result.provider, manual: null })
        }
        case 'reorder_channels': {
          const result = await manager.setOrder({ order: args.order })
          return JSON.stringify({ order: result.order })
        }
        case 'save_plan': {
          const plan = isRecord(args.plan) ? args.plan : {}
          const result = await manager.savePlan({ provider: args.provider, ...plan })
          return JSON.stringify({ provider: result.provider, plan: result.plan })
        }
        case 'clear_plan': {
          const result = await manager.clearPlan({ provider: args.provider })
          return JSON.stringify({ provider: result.provider, plan: null })
        }
        default:
          throw new Error('未知的操作')
      }
    },
  }), 'channel-manager: manage tool')
}
