/**
 * Workspace MCP — the Host half.
 *
 * DSH mounts MCP servers on the profile/root plane, so every workspace would
 * otherwise see every MCP tool. This plugin keeps the servers connected and
 * applies a per-Agent mask from the workspace's allowlist:
 *
 *  - tools: ctx.tools.restrict({ deny }) removes the tools of disabled servers
 *    from the Agent's schemas and PTC bindings; ctx.tools.guard() enforces the
 *    same allowlist for on-demand tools loaded into the Agent's own scope and
 *    for the shared MCP resource tools' server argument.
 *  - prompt: disabled servers' instruction sections and the shared resource
 *    server list are shadowed on the Agent's own scope.
 *
 * Records live in $DSH_HOME/workspace-mcp.json. A workspace with no record
 * inherits every MCP server; an empty allowlist means no MCP servers.
 */

import { join } from 'node:path'
import {
  RESOURCE_TOOL_SET,
  computeWorkspacePlan,
  disabledServerMessage,
  isRecord,
  isValidServerName,
  matchingServersForMcpTool,
  mcpServerSectionName,
  normalizeWorkspacePath,
  parseScopeInput,
  serverOfMcpTool,
  serversFromConfigRows,
  serversFromTools,
  toolNamesForServer,
  unknownMcpMessage,
} from './lib/core.js'
import { createConfigStore } from './lib/store.js'

const ROUTE = '/workspace-mcp'
const MAX_BODY = 64 * 1024
const PROFILE_CACHE_MS = 1500
const LOADER_RAW_NAME = 'load_tools'

export const inject = ['tools', 'workingDirectory']

function sendJson(res, status, body) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.setHeader('x-content-type-options', 'nosniff')
  res.end(JSON.stringify(body))
}

async function readJson(req) {
  const declared = Number(req.headers?.['content-length'] ?? 0)
  if (Number.isFinite(declared) && declared > MAX_BODY) {
    const error = new Error('request body too large')
    error.statusCode = 413
    throw error
  }
  const chunks = []
  let total = 0
  for await (const chunk of req) {
    total += chunk.length
    if (total > MAX_BODY) {
      const error = new Error('request body too large')
      error.statusCode = 413
      throw error
    }
    chunks.push(chunk)
  }
  if (chunks.length === 0) return {}
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    const error = new Error('invalid JSON body')
    error.statusCode = 400
    throw error
  }
}

export async function apply(ctx, config = {}) {
  const rawHome = (process.env.DSH_HOME ?? '').trim()
  const dshHome = rawHome !== '' ? rawHome : join(process.env.HOME ?? '.', '.dsh')
  const storeFile = typeof config?.storeFile === 'string' && config.storeFile.trim() !== ''
    ? config.storeFile
    : join(dshHome, 'workspace-mcp.json')
  const warn = message => ctx.logger?.warn?.(`workspace-mcp: ${message}`)
  const store = createConfigStore({ file: storeFile, warn })
  await store.ensureLoaded()

  let disposed = false
  /** agentId → binding entry */
  const bindings = new Map()
  let profileCache = { at: 0, names: [] }

  function invalidateDiscovery() {
    profileCache = { at: 0, names: [] }
  }

  function profileServerNames(force = false) {
    const now = Date.now()
    if (!force && profileCache.at !== 0 && now - profileCache.at < PROFILE_CACHE_MS) {
      return profileCache.names
    }
    let names = []
    const editor = ctx.get('configEditor')
    if (editor?.configuration !== undefined) {
      try {
        names = serversFromConfigRows(editor.configuration())
      } catch (error) {
        warn(`could not read profile MCP entries: ${String(error)}`)
      }
    }
    profileCache = { at: now, names }
    return names
  }

  /**
   * Collect currently registered tool names. Public getAll() lists every entry
   * under a native root but only run_code under a PTC root; reading the scoped
   * registration tables is the fallback that also sees PTC bindings. Only the
   * global layer and this Agent's scope chain are read, never another Agent's
   * on-demand tools.
   */
  function registeredToolNames(agent) {
    const names = new Set()
    const addDefinitions = definitions => {
      if (definitions === undefined || definitions === null) return
      for (const definition of definitions) {
        if (typeof definition?.name === 'string') names.add(definition.name)
      }
    }
    try {
      addDefinitions(ctx.tools.getAll?.(agent))
    } catch {
      // No root is selected yet; the registration tables below still know the names.
    }
    if (agent !== undefined) {
      try {
        addDefinitions(ctx.tools.getAll?.())
      } catch {
        // The root may not be selected or may be unavailable.
      }
    }
    const layers = ctx.tools?.layers
    const addLayer = layer => {
      if (layer === undefined || layer === null) return
      try {
        for (const name of layer.tools?.keys?.() ?? []) names.add(name)
      } catch {
        // A private table with a different shape is skipped; public getAll remains.
      }
      try {
        for (const source of layer.includes?.values?.() ?? []) {
          try {
            addDefinitions(source.getAll?.(agent))
          } catch {
            // An inclusion that cannot answer for this scope contributes nothing here.
          }
        }
      } catch {
        // Same defensive fallback for inclusions.
      }
    }
    addLayer(layers?.global)
    try {
      const scopedLayers = typeof layers?.chainLayers === 'function'
        ? layers.chainLayers(agent)
        : (agent === undefined ? [] : [layers?.peek?.(agent)].filter(Boolean))
      for (const layer of scopedLayers) addLayer(layer)
    } catch {
      // Defensive: private scoped-layer access is optional.
    }
    return names
  }

  function discoverServers(toolNames, { force = false } = {}) {
    const byName = new Map()
    const manager = ctx.get('mcpManager')
    if (manager?.list !== undefined) {
      try {
        for (const server of manager.list()) {
          const name = server?.name
          if (!isValidServerName(name)) continue
          const status = server?.status ?? {}
          if (status.state === 'disabled' || status.state === 'closed') continue
          if (status.state === 'failed' && status.reason === 'cleanup') continue
          byName.set(name, {
            name,
            source: 'manager',
            status: typeof status.state === 'string' ? status.state : 'unknown',
            ...(typeof status.toolCount === 'number' ? { toolCount: status.toolCount } : {}),
          })
        }
      } catch (error) {
        warn(`could not list managed MCP servers: ${String(error)}`)
      }
    }
    for (const name of profileServerNames(force)) {
      if (!byName.has(name)) byName.set(name, { name, source: 'profile', status: 'configured' })
    }
    const knownNames = new Set(byName.keys())
    for (const name of serversFromTools(toolNames)) {
      if (byName.has(name)) continue
      // A server name may itself contain "__"; do not invent a shorter ghost server.
      if ([...knownNames].some(existing => existing.startsWith(`${name}__`))) continue
      byName.set(name, { name, source: 'profile', status: 'configured' })
      knownNames.add(name)
    }
    for (const info of byName.values()) {
      if (typeof info.toolCount === 'number') continue
      info.toolCount = toolNamesForServer(toolNames, info.name)
        .filter(name => name !== `mcp__${info.name}__${LOADER_RAW_NAME}`).length
    }
    return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name))
  }

  function knownWorkspaces() {
    const registry = ctx.get('workspaceRegistry')
    if (registry?.list === undefined) return []
    try {
      const rows = registry.list()
      const seen = new Set()
      const workspaces = []
      for (const workspace of Array.isArray(rows) ? rows : []) {
        let path
        try {
          if (workspace?.defaultEnvironmentId !== undefined
            && typeof registry.environments?.mainDirectory === 'function') {
            path = registry.environments.mainDirectory(workspace.defaultEnvironmentId)
          }
        } catch {
          // An environment that disappeared falls back to the legacy path shape.
        }
        if (typeof path !== 'string' || path === '') path = workspace?.path
        path = normalizeWorkspacePath(path)
        if (path === undefined || seen.has(path)) continue
        seen.add(path)
        workspaces.push({
          path,
          title: typeof workspace?.title === 'string' && workspace.title !== '' ? workspace.title : path,
        })
      }
      return workspaces
    } catch (error) {
      warn(`could not list workspaces: ${String(error)}`)
      return []
    }
  }

  async function snapshot() {
    const { state, revision, degraded } = await store.snapshot()
    const toolNames = [...registeredToolNames(undefined)].sort()
    const servers = discoverServers(toolNames, { force: true })
    return {
      storeFile,
      revision,
      degraded,
      workspaces: state.workspaces,
      configured: Object.keys(state.workspaces).sort(),
      knownWorkspaces: knownWorkspaces(),
      servers,
    }
  }

  // ── Per-Agent binding ────────────────────────────────────────────────────

  function cleanupBinding(entry) {
    if (entry.cleaned) return
    entry.cleaned = true
    entry.disposed = true
    entry.generation += 1
    try {
      entry.teardown?.()
    } catch (error) {
      warn(`teardown failed for ${entry.agent?.id}: ${String(error)}`)
    }
    entry.teardown = undefined
    bindings.delete(entry.id)
  }

  function guardExecution(exec, entry) {
    const current = entry.current
    if (current.mode !== 'custom' || current.allowServers === null) return undefined
    const name = exec?.name
    if (typeof name !== 'string') return undefined
    if (RESOURCE_TOOL_SET.has(name)) {
      const server = isRecord(exec.arguments) ? exec.arguments.server : undefined
      if (typeof server !== 'string' || server === '') return undefined
      return current.allowServers.has(server) ? undefined : disabledServerMessage(server)
    }
    if (!name.startsWith('mcp__')) return undefined
    const servers = matchingServersForMcpTool(name, current.knownServers)
    if (servers.length === 0) return unknownMcpMessage()
    for (const server of servers) {
      if (!current.allowServers.has(server)) return disabledServerMessage(server)
    }
    return undefined
  }

  function applyPlan(entry, plan, resourceToolsPresent) {
    const { agent } = entry
    const disposers = []
    if (plan.deniedTools.length > 0) {
      try {
        disposers.push(agent.ctx.tools.restrict({ deny: plan.deniedTools }))
      } catch (error) {
        warn(`could not restrict tools for ${agent.id}: ${String(error)}`)
      }
    }
    try {
      disposers.push(agent.ctx.tools.guard(exec => guardExecution(exec, entry)))
    } catch (error) {
      warn(`could not guard MCP calls for ${agent.id}: ${String(error)}`)
    }

    let systemPrompt
    try {
      // get() returns a service proxy bound to agent.ctx, without requiring the plugin to inject systemPrompt.
      systemPrompt = typeof agent.ctx.get === 'function'
        ? agent.ctx.get('systemPrompt')
        : agent.ctx.systemPrompt
    } catch {
      systemPrompt = undefined
    }
    if (systemPrompt?.section !== undefined && typeof systemPrompt.getSectionOrder === 'function') {
      let order
      try {
        order = systemPrompt.getSectionOrder('MCP_SERVERS')
      } catch {
        order = undefined
      }
      if (order !== undefined) {
        for (const server of plan.disabledServers) {
          try {
            disposers.push(systemPrompt.section({
              name: mcpServerSectionName(server),
              order,
              interpolate: false,
              text: () => '',
            }))
          } catch (error) {
            warn(`could not shadow instructions for MCP server "${server}": ${String(error)}`)
          }
        }
        if (resourceToolsPresent) {
          try {
            const promptText = plan.resourcePrompt
            disposers.push(systemPrompt.section({
              name: 'mcp-resource-servers',
              order,
              interpolate: false,
              text: () => promptText,
            }))
          } catch (error) {
            warn(`could not filter MCP resource server list: ${String(error)}`)
          }
        }
      }
    }

    return () => {
      for (const dispose of disposers.reverse()) {
        try {
          dispose?.()
        } catch (error) {
          warn(`teardown step failed: ${String(error)}`)
        }
      }
    }
  }

  /**
   * Apply one Agent's current scope synchronously. The scope path comes from
   * the committed working-directory projection, so no filesystem I/O sits
   * between a configuration change (or directory change) and the mask swap.
   */
  function syncBinding(entry) {
    if (entry.disposed || entry.cleaned) return
    const generation = entry.generation
    const { agent } = entry
    let workspacePath
    try {
      workspacePath = ctx.workingDirectory.get(agent.session)
    } catch {
      workspacePath = undefined
    }
    if (typeof workspacePath !== 'string' || workspacePath === '') {
      try {
        workspacePath = ctx.workingDirectory.defaultDirectory
      } catch {
        workspacePath = undefined
      }
    }
    workspacePath = normalizeWorkspacePath(workspacePath)
    if (workspacePath === undefined) return
    const state = store.getState()
    const record = Object.hasOwn(state.workspaces, workspacePath) ? state.workspaces[workspacePath] : undefined
    const toolNames = [...registeredToolNames(agent)].sort()
    const servers = discoverServers(toolNames).map(server => server.name).sort()
    const plan = computeWorkspacePlan({ record, servers, toolNames })
    const signature = JSON.stringify({
      workspacePath,
      mode: plan.mode,
      allowServers: plan.allowServers,
      servers,
      deniedTools: plan.deniedTools,
      resourceToolsHidden: plan.resourceToolsHidden,
    })
    if (signature === entry.signature) return
    if (entry.disposed || entry.cleaned || entry.generation !== generation) return

    try {
      entry.teardown?.()
    } catch (error) {
      warn(`old teardown failed for ${agent.id}: ${String(error)}`)
    }
    entry.teardown = undefined
    entry.signature = signature
    entry.path = workspacePath
    entry.current = {
      mode: plan.mode,
      allowServers: plan.allowServers === null ? null : new Set(plan.allowServers),
      knownServers: servers,
      workspacePath,
    }
    if (plan.mode === 'inherit') return
    const resourceToolsPresent = ctx.get('mcpResources') !== undefined
      || toolNames.some(name => RESOURCE_TOOL_SET.has(name))
    entry.teardown = applyPlan(entry, plan, resourceToolsPresent)
  }

  function bindAgent(agent) {
    if (disposed || agent === undefined || agent === null) return undefined
    const existing = bindings.get(agent.id)
    if (existing !== undefined) return existing

    const entry = {
      agent,
      id: agent.id,
      disposed: false,
      cleaned: false,
      generation: 0,
      path: undefined,
      signature: '',
      teardown: undefined,
      effectDispose: undefined,
      current: { mode: 'inherit', allowServers: null, knownServers: [], workspacePath: '' },
      sync: undefined,
      dispose: undefined,
    }
    entry.sync = () => {
      if (entry.disposed || entry.cleaned) return
      try {
        syncBinding(entry)
      } catch (error) {
        warn(`could not apply MCP scope to ${agent.id}: ${String(error)}`)
      }
    }
    entry.dispose = () => {
      cleanupBinding(entry)
      try {
        entry.effectDispose?.()
      } catch {
        // The Agent context may already be disposed.
      }
      entry.effectDispose = undefined
    }
    bindings.set(agent.id, entry)

    try {
      entry.effectDispose = agent.ctx.effect(() => () => {
        cleanupBinding(entry)
      }, 'workspace-mcp: per-agent scope')
    } catch {
      bindings.delete(agent.id)
      return undefined
    }
    entry.sync()
    return entry
  }

  function syncAll() {
    for (const entry of [...bindings.values()]) entry.sync()
  }

  let resyncScheduled = false
  function scheduleSyncAll() {
    if (disposed || resyncScheduled) return
    resyncScheduled = true
    Promise.resolve().then(() => {
      resyncScheduled = false
      if (!disposed) syncAll()
    })
  }

  // Unloading the plugin lifts every Agent-scoped mask it installed.
  ctx.effect(() => () => {
    disposed = true
    for (const entry of [...bindings.values()]) entry.dispose?.()
    bindings.clear()
  }, 'workspace-mcp: agent bindings')

  ctx.on('agent/created', ({ agent }) => { bindAgent(agent) })

  // Safety net for Agents that existed before this plugin loaded or whose
  // scope changed without an observed event. Assembly runs before pre-step,
  // so the synchronous triggers below normally have the mask ready already.
  ctx.on('agent/pre-step', (payload, next) => {
    const entry = bindAgent(payload?.agent)
    if (entry !== undefined) entry.sync()
    return next()
  })

  ctx.on('agent/disposed', ({ agent }) => {
    if (agent === undefined) return
    bindings.get(agent.id)?.dispose?.()
  })

  // workspace-root/change commits the current directory; re-bind synchronously
  // before the next assembly can run.
  ctx.on('session/event', (session, event) => {
    if (event?.type !== 'workspace-root/change') return
    for (const entry of bindings.values()) {
      if (entry.agent?.session === session) entry.sync()
    }
  })

  // MCP servers may register their tools after this plugin loads, and on-demand
  // tools may appear in an Agent's own scope. Coalesce to a microtask so the
  // registry is not re-entered during its own mutation.
  ctx.on('tools/change', () => { scheduleSyncAll() })
  ctx.on('app-boot/config-reload', () => {
    invalidateDiscovery()
    scheduleSyncAll()
  })

  // ── Configuration route ──────────────────────────────────────────────────

  ctx.inject(['webServer'], inner => {
    inner.effect(() => inner.webServer.register({
      kind: 'prefix',
      path: ROUTE,
      auth: 'required',
      handler: async (req, res, peer) => {
        try {
          if (peer?.principal?.kind !== 'owner') {
            sendJson(res, 403, { ok: false, error: 'forbidden' })
            return
          }
          const url = new URL(req.url ?? '/', 'http://localhost')
          const action = url.pathname.slice(ROUTE.length).replace(/^\//, '') || 'read'

          if (action === 'read') {
            if (req.method !== 'GET' && req.method !== 'HEAD') {
              sendJson(res, 405, { ok: false, error: 'GET required' })
              return
            }
            sendJson(res, 200, { ok: true, value: await snapshot() })
            return
          }

          if (action === 'write' || action === 'reset') {
            if (req.method !== 'POST') {
              sendJson(res, 405, { ok: false, error: 'POST required' })
              return
            }
            if (req.headers?.['x-workspace-mcp'] !== '1') {
              sendJson(res, 403, { ok: false, error: 'missing workspace-mcp request header' })
              return
            }
            if (!String(req.headers?.['content-type'] ?? '').toLowerCase().startsWith('application/json')) {
              sendJson(res, 415, { ok: false, error: 'application/json required' })
              return
            }
            const payload = await readJson(req)
            if (action === 'write') {
              const workspace = normalizeWorkspacePath(payload?.workspace)
              if (workspace === undefined) {
                sendJson(res, 400, { ok: false, error: 'workspace must be an absolute path' })
                return
              }
              const parsed = parseScopeInput(payload?.scope)
              if (!parsed.ok) {
                sendJson(res, 400, { ok: false, error: parsed.error })
                return
              }
              await store.setWorkspace(workspace, parsed.value)
            } else {
              const rawWorkspace = typeof payload?.workspace === 'string' ? payload.workspace.trim() : ''
              if (rawWorkspace === '') {
                if (payload?.all === true) await store.resetAll()
                else {
                  sendJson(res, 400, { ok: false, error: 'workspace is required' })
                  return
                }
              } else {
                const workspace = normalizeWorkspacePath(rawWorkspace)
                if (workspace === undefined) {
                  sendJson(res, 400, { ok: false, error: 'workspace must be an absolute path' })
                  return
                }
                await store.resetWorkspace(workspace)
              }
            }
            invalidateDiscovery()
            syncAll()
            sendJson(res, 200, { ok: true, value: await snapshot() })
            return
          }

          sendJson(res, 404, { ok: false, error: `unknown action ${action}` })
        } catch (error) {
          const status = typeof error?.statusCode === 'number' ? error.statusCode : 500
          sendJson(res, status, { ok: false, error: error instanceof Error ? error.message : String(error) })
        }
      },
    }), 'workspace-mcp: configuration route')
  })

  // Apply to Agents that already exist when the plugin loads.
  const agents = ctx.get('agents')
  if (agents?.list !== undefined) {
    try {
      const live = agents.list()
      for (const agent of Array.isArray(live) ? live : []) bindAgent(agent)
    } catch (error) {
      warn(`could not enumerate live agents: ${String(error)}`)
    }
  }
}

export { ROUTE as WORKSPACE_MCP_ROUTE }
