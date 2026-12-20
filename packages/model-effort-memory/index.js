/**
 * Per-model reasoning-effort memory.
 *
 * The composer normally sends a model's catalog default effort when the user
 * switches models. This plugin remembers the effort the user explicitly chose
 * for each provider/model route and replays it when that route is selected
 * again, so "the level I picked last time for this model" sticks.
 *
 * It wraps the Host's `sessionController.selectModel` entry point — every
 * model switch from the composer seat or the /model popup goes through it.
 * A selection for the same route as the session's current one is an explicit
 * effort choice and is recorded; a selection for a different route is a model
 * switch and replays the remembered effort. Memory lives in a small JSON file
 * under `$DSH_HOME/storages`, so it survives restarts (a browser origin does
 * not: the desktop page port changes on every launch).
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

export const inject = ['sessionController', 'llm']

const VERSION = 1
const ORIGINAL = Symbol.for('cordis.original')

/** The memory key of one provider/model route. */
export function routeKey(provider, model) {
  return `${provider}/${model}`
}

/** Path of the JSON memory file for this DSH home. */
export function storeFile() {
  const home = typeof process.env.DSH_HOME === 'string' && process.env.DSH_HOME.length > 0
    ? process.env.DSH_HOME
    : join(homedir(), '.dsh')
  return join(home, 'storages', 'model-effort-memory.json')
}

function emptyStore() {
  return { version: VERSION, efforts: {} }
}

function normalize(raw) {
  if (raw === null || typeof raw !== 'object' || raw.efforts === null || typeof raw.efforts !== 'object') {
    return emptyStore()
  }
  const efforts = {}
  for (const [key, value] of Object.entries(raw.efforts)) {
    if (typeof value === 'string' && value.length > 0) efforts[key] = value
  }
  return { version: VERSION, efforts }
}

/** Read the memory file; an absent or malformed file is an empty memory. */
export function loadStore(file) {
  try {
    if (!existsSync(file)) return emptyStore()
    return normalize(JSON.parse(readFileSync(file, 'utf8')))
  } catch {
    return emptyStore()
  }
}

/** Persist the memory atomically (temp file + rename). */
export function saveStore(file, store) {
  mkdirSync(dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.tmp`
  writeFileSync(temp, `${JSON.stringify(store, null, 2)}\n`, 'utf8')
  renameSync(temp, file)
}

/**
 * Decide the effort of one selection request.
 *
 * @param store - current memory.
 * @param request - the selection the client sent (`provider`, `model`, optional `reasoningEffort`).
 * @param current - the session's current selection (route + effort), or null when unknown.
 * @param supported - effort ids the target model offers; undefined when unknown.
 * @returns the request to submit and the memory after this decision.
 */
export function decideEffort(store, request, current, supported) {
  const key = routeKey(request.provider, request.model)
  const sameRoute = current !== null && current !== undefined
    && current.provider === request.provider && current.model === request.model

  if (sameRoute) {
    // Same route: the user picked an effort for the model they are already on.
    const effort = request.reasoningEffort
    const efforts = { ...store.efforts }
    if (typeof effort === 'string' && effort.length > 0) {
      if (efforts[key] === effort) return { request, store }
      efforts[key] = effort
    } else if (Object.prototype.hasOwnProperty.call(efforts, key)) {
      delete efforts[key]
    } else {
      return { request, store }
    }
    return { request, store: { version: VERSION, efforts } }
  }

  // Different route: a model switch. Replay what this model was last given,
  // provided the model still offers that effort.
  const remembered = store.efforts[key]
  if (typeof remembered === 'string' && remembered.length > 0
    && (supported === undefined || supported.includes(remembered))) {
    return { request: { ...request, reasoningEffort: remembered }, store }
  }
  return { request, store }
}

/**
 * Install the selectModel wrapper.
 *
 * @param ctx - Host plugin context carrying `sessionController` and `llm`.
 */
export function apply(ctx) {
  const controller = ctx.sessionController
  if (controller === undefined || controller === null) return
  // The gateway calls methods on a context-bound view of the service; patch
  // the real service instance underneath so the view resolves the wrapper.
  const service = controller[ORIGINAL] ?? controller
  if (typeof service.selectModel !== 'function') return

  const file = storeFile()
  let store = loadStore(file)
  try {
    if (!existsSync(file)) saveStore(file, store)
  } catch (error) {
    ctx.logger?.warn?.(`model-effort-memory: could not create ${file}: ${String(error)}`)
  }

  const original = service.selectModel
  const ownDescriptor = Object.prototype.hasOwnProperty.call(service, 'selectModel')
    ? Object.getOwnPropertyDescriptor(service, 'selectModel')
    : undefined

  async function adjusted(request) {
    let current = null
    try {
      const found = await service.resolveAgent(request.sessionId)
      if (found !== null && typeof found === 'object' && 'agent' in found) {
        const model = found.agent?.model
        if (model !== undefined && typeof model.current === 'function') {
          const value = model.current()
          if (value !== null && typeof value === 'object') current = value
        }
      }
    } catch {
      // Unknown session: leave the decision to the original handler.
    }
    let supported
    try {
      const info = await ctx.llm.resolveModelInfo(request.provider, request.model)
      supported = info?.reasoning?.efforts?.map(effort => effort.id)
    } catch {
      // No catalog metadata: trust the request as sent.
    }
    const decision = decideEffort(store, request, current, supported)
    if (decision.store !== store) {
      store = decision.store
      try {
        saveStore(file, store)
      } catch (error) {
        ctx.logger?.warn?.(`model-effort-memory: could not save ${file}: ${String(error)}`)
      }
    }
    return decision.request
  }

  const wrapped = async function (request) {
    let next = request
    try {
      next = await adjusted(request)
    } catch (error) {
      ctx.logger?.warn?.(`model-effort-memory: leaving the selection unchanged: ${String(error)}`)
    }
    return original.call(this, next)
  }

  ctx.effect(() => {
    Object.defineProperty(service, 'selectModel', {
      value: wrapped,
      configurable: true,
      writable: true,
      enumerable: false,
    })
    return () => {
      if (ownDescriptor !== undefined) Object.defineProperty(service, 'selectModel', ownDescriptor)
      else delete service.selectModel
    }
  }, 'model-effort-memory: selectModel wrapper')
}
