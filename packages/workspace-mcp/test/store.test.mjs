import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createConfigStore, readStateFile } from '../lib/store.js'

test('store saves, reloads, resets and keeps absent vs empty distinct', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workspace-mcp-store-'))
  try {
    const file = join(dir, 'workspace-mcp.json')
    const first = createConfigStore({ file })
    await first.ensureLoaded()
    assert.deepEqual(await first.snapshot(), { state: { version: 1, workspaces: {} }, revision: 0, degraded: null })

    await first.setWorkspace('/work/a', { enabled: ['ahub', 'yunmou'] })
    await first.setWorkspace('/work/empty', { enabled: [] })
    assert.equal(first.revision, 2)
    await first.setWorkspace('/work/empty', { enabled: [] })
    assert.equal(first.revision, 2)
    await first.setWorkspace('/work/a/', { enabled: ['ahub', 'yunmou'] })
    assert.equal(first.revision, 2)
    assert.equal(await first.resetWorkspace('/work/missing'), 2)
    assert.equal(first.revision, 2)

    const saved = JSON.parse(await readFile(file, 'utf8'))
    assert.deepEqual(saved, {
      version: 1,
      workspaces: {
        '/work/a': { enabled: ['ahub', 'yunmou'] },
        '/work/empty': { enabled: [] },
      },
    })

    const second = createConfigStore({ file })
    await second.ensureLoaded()
    assert.deepEqual(second.getState().workspaces['/work/a'], { enabled: ['ahub', 'yunmou'] })
    assert.deepEqual(second.getState().workspaces['/work/empty'], { enabled: [] })
    assert.equal(Object.hasOwn(second.getState().workspaces, '/work/other'), false)

    await second.resetWorkspace('/work/a')
    assert.equal(Object.hasOwn(second.getState().workspaces, '/work/a'), false)
    assert.equal(Object.hasOwn(second.getState().workspaces, '/work/empty'), true)

    await second.resetAll()
    assert.deepEqual(second.getState().workspaces, {})
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('store tolerates malformed JSON and rolls back failed writes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workspace-mcp-store-'))
  try {
    const corrupt = join(dir, 'corrupt.json')
    await writeFile(corrupt, 'not json', 'utf8')
    const warnings = []
    const store = createConfigStore({ file: corrupt, warn: message => warnings.push(message) })
    await store.ensureLoaded()
    assert.deepEqual(store.getState().workspaces, {})
    assert.equal(warnings.length, 1)
    const snapshot = await store.snapshot()
    assert.ok(snapshot.degraded)
    assert.match(snapshot.degraded.backupFile, /corrupt\.json\.corrupt-/)
    assert.equal(await readFile(snapshot.degraded.backupFile, 'utf8'), 'not json')

    const blocker = join(dir, 'blocker')
    await writeFile(blocker, 'file', 'utf8')
    const broken = createConfigStore({ file: join(blocker, 'state.json') })
    await assert.rejects(() => broken.setWorkspace('/work/a', { enabled: ['ahub'] }))
    assert.deepEqual(broken.getState().workspaces, {})
    assert.equal(broken.revision, 0)
    assert.deepEqual(await readStateFile(join(dir, 'missing.json')), { version: 1, workspaces: {} })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
