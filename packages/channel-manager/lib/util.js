/** Shared, dependency-free validation and provider-config helpers. */

export class ChannelError extends Error {
  constructor(message, status = 400, code = 'CHANNEL_ERROR') {
    super(message)
    this.name = 'ChannelError'
    this.status = status
    this.code = code
  }
}

export const PROTOCOLS = Object.freeze([
  'openai-completions',
  'openai-responses',
  'anthropic-messages',
  'google-generative-ai',
])

const PROTOCOL_SET = new Set(PROTOCOLS)
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/
const PROVIDER_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{1,63}$/

export const isRecord = value =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

export function truncate(value, max = 300) {
  const text = typeof value === 'string' ? value : String(value ?? '')
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

export function errorMessage(error, fallback = '操作失败') {
  if (error instanceof Error && error.message) return truncate(error.message, 500)
  if (typeof error === 'string' && error.trim()) return truncate(error, 500)
  return fallback
}

/**
 * Strip credentials from anything that may be stored, logged, shown in the
 * UI or returned to an agent. `secrets` carries exact values we already know
 * (for example the provider's current API key); the patterns below are a
 * best-effort net for upstream errors that echo headers or signed URLs.
 */
export function redactSecrets(text, secrets = []) {
  let out = typeof text === 'string' ? text : String(text ?? '')
  for (const secret of Array.isArray(secrets) ? secrets : [secrets]) {
    if (typeof secret !== 'string') continue
    const value = secret.trim()
    if (value.length >= 4) out = out.split(value).join('[REDACTED]')
  }
  out = out
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+\/-]+=*/gi, '$1 [REDACTED]')
    .replace(/\b((?:api[_-]?key|access[_-]?token|authorization|secret|password)["']?\s*[:=]\s*["']?)[^"',\s}&]+/gi, '$1[REDACTED]')
    .replace(/\b(?:sk|pk|rk|ak)-[A-Za-z0-9_-]{8,}\b/g, '[REDACTED]')
    .replace(/([?&](?:api[_-]?key|key|token|access[_-]?token|secret|sig|signature)=)[^&#\s]+/gi, '$1[REDACTED]')
  return out
}

/** A single-line, trimmed label. */
export function cleanLabel(value, max = 120) {
  if (typeof value !== 'string') return ''
  return value.replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, max)
}

export function validateProviderId(raw) {
  const id = typeof raw === 'string' ? raw.trim() : ''
  if (!id) throw new ChannelError('请填写渠道标识（provider key）')
  if (!PROVIDER_ID.test(id)) {
    throw new ChannelError('渠道标识只能包含字母、数字、点、下划线和连字符（2–64 个字符，以字母或数字开头）')
  }
  return id
}

export function validateEnvName(raw) {
  const name = typeof raw === 'string' ? raw.trim() : ''
  if (!name) throw new ChannelError('密钥引用不能为空')
  if (!ENV_NAME.test(name) || name.length > 128) {
    throw new ChannelError('密钥引用必须是合法的环境变量名（字母、数字、下划线，且不以数字开头）')
  }
  return name
}

export function deriveEnvName(provider) {
  const slug = String(provider || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
  return `CHM_${slug || 'CUSTOM'}_API_KEY`
}

export function validateProtocol(raw) {
  const api = typeof raw === 'string' ? raw.trim() : ''
  if (!PROTOCOL_SET.has(api)) {
    throw new ChannelError(`不支持的 API 协议：${api || '（空）'}`)
  }
  return api
}

export function validateBaseURL(raw) {
  const text = typeof raw === 'string' ? raw.trim() : ''
  if (!text) throw new ChannelError('Base URL 不能为空')
  let url
  try {
    url = new URL(text)
  } catch {
    throw new ChannelError('Base URL 必须是合法的 http(s) 地址')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new ChannelError('Base URL 必须以 http:// 或 https:// 开头')
  }
  return text.replace(/\/+$/, '')
}

/** Validate an API key before it reaches the credential store. Never log or echo it. */
export function validateKeyValue(raw) {
  if (typeof raw !== 'string') throw new ChannelError('API Key 必须是文本')
  const value = raw.trim()
  if (!value) throw new ChannelError('API Key 不能为空')
  if (value.length > 8192) throw new ChannelError('API Key 太长')
  if (/[\u0000-\u001f\u007f]/.test(value)) {
    throw new ChannelError('API Key 不能包含换行或控制字符')
  }
  return value
}

/** Detect inert loader expressions (`!!js`) recursively. */
export function containsExpression(value, depth = 0) {
  if (depth > 8) return false
  if (Array.isArray(value)) return value.some(item => containsExpression(item, depth + 1))
  if (!isRecord(value)) return false
  if (typeof value.__jsExpr === 'string') return true
  return Object.values(value).some(item => containsExpression(item, depth + 1))
}

function parsePositiveInt(value, label) {
  if (value === null || value === undefined || value === '') return null
  const number = typeof value === 'number' ? value : Number(value)
  if (!Number.isInteger(number) || number < 1) {
    throw new ChannelError(`${label} 必须是正整数`)
  }
  return number
}

/**
 * Normalize the model list edited in the dialog. Each model is an object;
 * strings are accepted for tool callers.
 */
export function normalizeModelsInput(input) {
  if (!Array.isArray(input) || input.length === 0) {
    throw new ChannelError('至少填写一个模型')
  }
  const models = []
  const seen = new Set()
  input.forEach((item, index) => {
    const raw = typeof item === 'string' ? { id: item } : item
    if (!isRecord(raw)) throw new ChannelError(`第 ${index + 1} 个模型格式无效`)
    const id = typeof raw.id === 'string' ? raw.id.trim() : ''
    if (!id) throw new ChannelError(`第 ${index + 1} 个模型缺少 ID`)
    if (/[\u0000-\u001f\u007f]/.test(id) || id.length > 200) {
      throw new ChannelError(`模型 ID 无效：${truncate(id, 60)}`)
    }
    if (seen.has(id)) throw new ChannelError(`模型 ID 重复：${id}`)
    seen.add(id)
    models.push({
      id,
      name: cleanLabel(raw.name, 120) || id,
      contextWindow: parsePositiveInt(raw.contextWindow, `模型 ${id} 的上下文窗口`),
      maxTokens: parsePositiveInt(raw.maxTokens, `模型 ${id} 的最大输出`),
    })
  })
  return models
}

/**
 * Merge a dialog/tool submission into one existing pi-ai provider profile.
 * Unknown provider fields (retryPolicy, compat, headers, …) and per-model
 * fields (input, reasoningEfforts, compat, …) are preserved.
 */
export function buildNextProvider(existing, input, { create = false } = {}) {
  const prev = isRecord(existing) ? existing : {}
  if (containsExpression(prev)) {
    throw new ChannelError('该渠道的配置包含 !!js 表达式，请直接在 cordis.patch.yml 中修改', 409)
  }
  const next = { ...prev }

  if (input.displayName !== undefined) {
    const displayName = cleanLabel(input.displayName, 120)
    if (displayName) next.displayName = displayName
    else delete next.displayName
  }

  if (input.api !== undefined) {
    const api = typeof input.api === 'string' ? input.api.trim() : ''
    if (api) next.api = validateProtocol(api)
    else if (create) throw new ChannelError('请选择 API 协议')
    else delete next.api
  } else if (create) {
    throw new ChannelError('请选择 API 协议')
  }

  if (input.baseURL !== undefined) {
    const baseURL = typeof input.baseURL === 'string' ? input.baseURL.trim() : ''
    if (baseURL) next.baseURL = validateBaseURL(baseURL)
    else if (create) throw new ChannelError('请填写 Base URL')
    else delete next.baseURL
  } else if (create) {
    throw new ChannelError('请填写 Base URL')
  }

  if (input.apiKeyEnv !== undefined) {
    const apiKeyEnv = typeof input.apiKeyEnv === 'string' ? input.apiKeyEnv.trim() : ''
    if (apiKeyEnv) next.apiKeyEnv = validateEnvName(apiKeyEnv)
    else delete next.apiKeyEnv
  }

  if (input.models !== undefined) {
    const normalized = normalizeModelsInput(input.models)
    if (create && normalized.length === 0) throw new ChannelError('至少填写一个模型')
    const previousModels = Array.isArray(prev.models) ? prev.models : []
    const byId = new Map(previousModels.filter(isRecord).map(model => [model.id, model]))
    next.models = normalized.map(model => {
      const base = byId.get(model.id)
      const merged = base && isRecord(base) ? { ...base, id: model.id } : { id: model.id }
      if (model.name) merged.name = model.name
      else if (merged.name === undefined) merged.name = model.id
      if (model.contextWindow !== null) merged.contextWindow = model.contextWindow
      else delete merged.contextWindow
      if (model.maxTokens !== null) merged.maxTokens = model.maxTokens
      else delete merged.maxTokens
      return merged
    })
  } else if (create) {
    throw new ChannelError('至少填写一个模型')
  } else if (Array.isArray(next.models)) {
    // Keep existing models untouched.
  }

  return next
}

/** Convert a stored config model list into the client-facing model shape. */
export function modelsFromConfig(rawModels) {
  if (!Array.isArray(rawModels)) return []
  const models = []
  for (const raw of rawModels) {
    if (!isRecord(raw) || typeof raw.id !== 'string' || !raw.id) continue
    const model = {
      id: raw.id,
      name: typeof raw.name === 'string' && raw.name.trim() ? raw.name : raw.id,
    }
    if (Number.isInteger(raw.contextWindow) && raw.contextWindow > 0) model.contextWindow = raw.contextWindow
    if (Number.isInteger(raw.maxTokens) && raw.maxTokens > 0) model.maxTokens = raw.maxTokens
    if (isRecord(raw.reasoningEfforts)) {
      const efforts = Object.entries(raw.reasoningEfforts)
        .filter(([id]) => typeof id === 'string' && id)
        .map(([id, value]) => ({ id, name: typeof value === 'string' && value ? value : id }))
      if (efforts.length > 0) {
        const defaultEffort = efforts.find(effort => effort.id === 'off')?.id
        model.reasoning = {
          efforts,
          ...(defaultEffort ? { defaultEffort } : {}),
        }
      }
    }
    models.push(model)
  }
  return models
}

export function formatContextWindow(value) {
  if (!Number.isFinite(value) || value <= 0) return ''
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(value % 1_000_000 === 0 ? 0 : 1)}M`
  if (value >= 1_000) return `${(value / 1_000).toFixed(value % 1_000 === 0 ? 0 : 1)}K`
  return String(value)
}
