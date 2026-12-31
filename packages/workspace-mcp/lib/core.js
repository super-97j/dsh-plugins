/**
 * Pure rules for workspace-level MCP scoping.
 *
 * A workspace either has no record (inherit every available MCP server) or an
 * explicit allowlist. The allowlist is matched against the MCP servers and
 * tools currently registered in the Host; tools are filtered per Agent with
 * `ctx.tools.restrict()` and `ctx.tools.guard()`.
 */

import { isAbsolute, resolve } from 'node:path'

export const CONFIG_VERSION = 1
export const SERVER_NAME_PATTERN = /^[A-Za-z0-9_-]{1,32}$/
export const LOADER_RAW_NAME = 'load_tools'
export const RESOURCE_TOOLS = Object.freeze([
  'list_mcp_resources',
  'list_mcp_resource_templates',
  'read_mcp_resource',
])
export const RESOURCE_TOOL_SET = new Set(RESOURCE_TOOLS)
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

const RESOURCE_PROMPT_HEADER = '## MCP resource servers\n\n'
const RESOURCE_PROMPT_BODY = 'Use list_mcp_resources, list_mcp_resource_templates, or read_mcp_resource with one of these names as the server argument: '

export function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function isValidServerName(name) {
  return typeof name === 'string' && SERVER_NAME_PATTERN.test(name)
}

/** Normalize an absolute workspace path and refuse prototype-pollution keys. */
export function normalizeWorkspacePath(value) {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (trimmed === '' || trimmed.length > 4096 || FORBIDDEN_KEYS.has(trimmed) || !isAbsolute(trimmed)) return undefined
  const resolved = resolve(trimmed)
  if (FORBIDDEN_KEYS.has(resolved)) return undefined
  return resolved
}

/** Empty persisted state. */
export function emptyState() {
  return { version: CONFIG_VERSION, workspaces: {} }
}

/** Keep only valid, unique server names from an allowlist. */
export function normalizeEnabled(value) {
  if (!Array.isArray(value)) return []
  const seen = new Set()
  const enabled = []
  for (const entry of value) {
    if (!isValidServerName(entry) || seen.has(entry)) continue
    seen.add(entry)
    enabled.push(entry)
  }
  return enabled
}

/** Normalize a persisted state object. Invalid records are dropped rather than treated as "disable all". */
export function normalizeState(raw) {
  const state = emptyState()
  if (!isRecord(raw) || !isRecord(raw.workspaces)) return state
  for (const [path, scope] of Object.entries(raw.workspaces)) {
    const normalizedPath = normalizeWorkspacePath(path)
    if (normalizedPath === undefined || !isRecord(scope) || !Array.isArray(scope.enabled)) continue
    state.workspaces[normalizedPath] = { enabled: normalizeEnabled(scope.enabled) }
  }
  return state
}

/**
 * Validate an allowlist submitted by the UI. Unknown-but-valid server names are
 * preserved so a temporarily disconnected server is re-enabled when it returns.
 */
export function parseScopeInput(input) {
  if (!isRecord(input) || !Array.isArray(input.enabled)) {
    return { ok: false, error: 'scope.enabled must be an array of MCP server names' }
  }
  const seen = new Set()
  const enabled = []
  for (const entry of input.enabled) {
    if (!isValidServerName(entry)) {
      return { ok: false, error: `invalid MCP server name: ${JSON.stringify(entry)}` }
    }
    if (seen.has(entry)) continue
    seen.add(entry)
    enabled.push(entry)
  }
  return { ok: true, value: { enabled } }
}

/** Names of MCP servers extracted from configured entries. */
export function serversFromConfigRows(rows) {
  const names = new Set()
  for (const row of Array.isArray(rows) ? rows : []) {
    const options = row?.entry?.options
    if (!isRecord(options)) continue
    const config = isRecord(options.config)
      ? options.config
      : (isRecord(row?.inherited) ? row.inherited : {})
    if (options.name === '@deepseek-ai/dsh-mcp-client' || options.name === '@deepseek-ai/dsh-mcp-manager/server') {
      if (isValidServerName(config.serverName)) names.add(config.serverName)
    } else if (options.name === '@deepseek-ai/dsh-mcp-manager') {
      if (isRecord(config.servers)) {
        for (const key of Object.keys(config.servers)) {
          if (isValidServerName(key)) names.add(key)
        }
      }
    }
  }
  return [...names]
}

/** Server names visible in public MCP tool names (`mcp__<server>__<tool>`). */
export function serversFromTools(toolNames) {
  const names = new Set()
  for (const name of Array.isArray(toolNames) ? toolNames : []) {
    if (typeof name !== 'string' || !name.startsWith('mcp__')) continue
    const rest = name.slice('mcp__'.length)
    const cut = rest.indexOf('__')
    if (cut <= 0) continue
    const server = rest.slice(0, cut)
    if (isValidServerName(server)) names.add(server)
  }
  return [...names]
}

/** Resolve the MCP server that owns one public tool name. */
export function serverOfMcpTool(name, knownServers = []) {
  if (typeof name !== 'string' || !name.startsWith('mcp__')) return undefined
  const known = [...new Set((knownServers ?? []).filter(isValidServerName))]
    .sort((a, b) => b.length - a.length)
  for (const server of known) {
    if (name.startsWith(`mcp__${server}__`)) return server
  }
  const rest = name.slice('mcp__'.length)
  const cut = rest.indexOf('__')
  if (cut <= 0) return undefined
  const candidate = rest.slice(0, cut)
  return isValidServerName(candidate) ? candidate : undefined
}

/** All known servers whose namespace matches one public tool name, or its parsed fallback. */
export function matchingServersForMcpTool(name, knownServers = []) {
  if (typeof name !== 'string' || !name.startsWith('mcp__')) return []
  const matches = [...new Set((knownServers ?? []).filter(isValidServerName))]
    .filter(server => name.startsWith(`mcp__${server}__`))
    .sort()
  if (matches.length > 0) return matches
  const parsed = serverOfMcpTool(name, [])
  return parsed === undefined ? [] : [parsed]
}

/** Every tool name owned by one server. */
export function toolNamesForServer(toolNames, server) {
  if (!isValidServerName(server)) return []
  const prefix = `mcp__${server}__`
  return [...new Set((toolNames ?? []).filter(name => typeof name === 'string' && name.startsWith(prefix)))].sort()
}

/** Exact prompt section text used by mcp-resources, for a filtered server list. */
export function resourcePromptText(servers) {
  const names = [...new Set((servers ?? []).filter(isValidServerName))].sort()
  if (names.length === 0) return ''
  return RESOURCE_PROMPT_HEADER + RESOURCE_PROMPT_BODY + JSON.stringify(names) + '.'
}

export function mcpServerSectionName(server) {
  return `mcp:${server}`
}

export function disabledServerMessage(server) {
  return `MCP server "${server}" is not enabled in this workspace.`
}

export function unknownMcpMessage() {
  return 'MCP tools are not enabled in this workspace.'
}

/**
 * Compute the effective MCP scope for one workspace.
 *
 * @param {object} input
 * @param {{ enabled: string[] } | undefined | null} input.record - persisted record; absent means inherit all.
 * @param {string[]} input.servers - available MCP server names.
 * @param {string[]} input.toolNames - currently registered tool names.
 */
export function computeWorkspacePlan({ record, servers, toolNames }) {
  const knownServers = [...new Set((servers ?? []).filter(isValidServerName))].sort()
  const names = [...new Set((toolNames ?? []).filter(name => typeof name === 'string'))].sort()

  if (record === undefined || record === null) {
    return {
      mode: 'inherit',
      allowServers: null,
      knownServers,
      effectiveServers: knownServers,
      disabledServers: [],
      deniedTools: [],
      resourceToolsHidden: false,
      resourcePrompt: '',
    }
  }

  const allowed = normalizeEnabled(record.enabled)
  const allow = new Set(allowed)
  const effectiveServers = knownServers.filter(server => allow.has(server))
  const disabledServers = knownServers.filter(server => !allow.has(server))
  const denied = new Set()

  for (const server of disabledServers) {
    denied.add(`mcp__${server}__${LOADER_RAW_NAME}`)
    for (const name of toolNamesForServer(names, server)) denied.add(name)
  }
  for (const name of names) {
    if (!name.startsWith('mcp__')) continue
    const owner = serverOfMcpTool(name, knownServers)
    if (owner !== undefined && !allow.has(owner)) denied.add(name)
  }

  const resourceToolsHidden = effectiveServers.length === 0
  if (resourceToolsHidden) {
    for (const name of RESOURCE_TOOLS) denied.add(name)
  }
  denied.delete('run_code')

  return {
    mode: 'custom',
    allowServers: [...allow].sort(),
    knownServers,
    effectiveServers,
    disabledServers,
    deniedTools: [...denied].sort(),
    resourceToolsHidden,
    resourcePrompt: resourcePromptText(effectiveServers),
  }
}
