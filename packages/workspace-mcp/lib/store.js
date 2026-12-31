/**
 * Durable storage for workspace MCP allowlists.
 *
 * Records live in $DSH_HOME/workspace-mcp.json, keyed by canonical workspace
 * path. Absent records mean "inherit all MCP servers"; an explicit record with
 * an empty enabled list means "no MCP servers in this workspace".
 */
import { copyFile, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { emptyState, normalizeState, normalizeWorkspacePath } from './core.js'

export async function readStateFile(file) {
  try {
    const text = await readFile(file, 'utf8')
    return normalizeState(JSON.parse(text))
  } catch (error) {
    if (error?.code === 'ENOENT') return emptyState()
    throw error
  }
}

export async function writeStatePayload(file, payload) {
  await mkdir(dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`
  try {
    await writeFile(temp, payload, 'utf8')
    await rename(temp, file)
  } catch (error) {
    try {
      await unlink(temp)
    } catch {
      // The temporary file may not have been created or may already be renamed.
    }
    throw error
  }
}

function sameRecord(left, right) {
  if (left === undefined || right === undefined) return false
  if (left.enabled.length !== right.enabled.length) return false
  return left.enabled.every((name, index) => name === right.enabled[index])
}

export function createConfigStore({ file, warn = () => {} }) {
  let state = emptyState()
  let loaded = false
  let loadPromise = Promise.resolve()
  let writeChain = Promise.resolve()
  let mutationChain = Promise.resolve()
  let revision = 0
  let degraded = null

  function ensureLoaded() {
    if (loaded) return loadPromise
    loaded = true
    loadPromise = (async () => {
      try {
        state = await readStateFile(file)
      } catch (error) {
        // Preserve the unreadable file before a later save can replace it, and
        // expose the degraded state so the UI can warn instead of silently
        // treating the allowlists as empty.
        let backupFile
        try {
          backupFile = `${file}.corrupt-${Date.now()}`
          await copyFile(file, backupFile)
        } catch {
          backupFile = undefined
        }
        degraded = {
          message: String(error),
          ...(backupFile === undefined ? {} : { backupFile }),
        }
        warn(`load failed: ${String(error)}${backupFile === undefined ? '' : ` (backup: ${backupFile})`}`)
      }
    })()
    return loadPromise
  }

  function persist() {
    const payload = JSON.stringify(state, null, 2) + '\n'
    const run = writeChain.then(() => writeStatePayload(file, payload))
    writeChain = run.catch(() => {})
    return run
  }

  function enqueueMutation(operation) {
    const run = mutationChain.then(async () => {
      await ensureLoaded()
      const previous = structuredClone(state)
      const result = operation(state)
      if (result.changed) {
        try {
          await persist()
          revision += 1
          degraded = null
        } catch (error) {
          state = previous
          throw error
        }
      }
      return revision
    })
    mutationChain = run.catch(() => {})
    return run
  }

  return {
    file,
    get revision() { return revision },
    ensureLoaded,
    getState() { return state },
    async snapshot() {
      await ensureLoaded()
      return {
        state: structuredClone(state),
        revision,
        degraded: degraded === null ? null : { ...degraded },
      }
    },
    setWorkspace(path, scope) {
      const normalized = normalizeWorkspacePath(path)
      if (normalized === undefined) return Promise.reject(new Error('workspace must be an absolute path'))
      return enqueueMutation(draft => {
        const next = { enabled: [...scope.enabled] }
        const existing = Object.hasOwn(draft.workspaces, normalized) ? draft.workspaces[normalized] : undefined
        if (sameRecord(existing, next)) return { changed: false }
        draft.workspaces[normalized] = next
        return { changed: true }
      })
    },
    resetWorkspace(path) {
      const normalized = normalizeWorkspacePath(path)
      if (normalized === undefined) return Promise.reject(new Error('workspace must be an absolute path'))
      return enqueueMutation(draft => {
        if (!Object.hasOwn(draft.workspaces, normalized)) return { changed: false }
        delete draft.workspaces[normalized]
        return { changed: true }
      })
    },
    resetAll() {
      return enqueueMutation(draft => {
        if (Object.keys(draft.workspaces).length === 0) return { changed: false }
        draft.workspaces = {}
        return { changed: true }
      })
    },
  }
}
