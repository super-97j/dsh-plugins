import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createProposalStore } from '../lib/proposals.js'

async function withStore(fn, options = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'glossary-proposals-'))
  try {
    await fn(createProposalStore({ dir, ...options }), dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test('create validates the source and stores an analyzing batch', async () => {
  await withStore(async (store, dir) => {
    await assert.rejects(() => store.create({ sessionId: '', text: '足够长的一段文字用来识别术语' }), /缺少当前对话/)
    await assert.rejects(() => store.create({ sessionId: 's1', text: '太短' }), /太短/)
    await assert.rejects(() => store.create({ sessionId: 's1', text: '字'.repeat(8001) }), /太长/)
    const created = await store.create({ sessionId: 's1', text: '  逻辑帧是游戏逻辑层的固定步长更新。  ' })
    assert.equal(created.status, 'analyzing')
    assert.equal(created.sourceText, '逻辑帧是游戏逻辑层的固定步长更新。')
    const list = await store.list()
    assert.equal(list.length, 1)
    assert.equal(list[0].id, created.id)
    const raw = JSON.parse(await readFile(join(dir, 'proposals.json'), 'utf8'))
    assert.equal(raw.version, 1)
    assert.equal(raw.proposals.length, 1)
  })
})

test('addItems normalizes candidates, drops duplicates and caps a batch at eight', async () => {
  await withStore(async store => {
    const created = await store.create({ sessionId: 's1', text: '逻辑帧和渲染帧是游戏开发里的两个术语。' })
    const items = [
      { term: '逻辑帧', category: ' 游戏开发 ', aliases: ['logic tick', 'Logic Tick'], definition: '固定步长推进游戏逻辑。', note: '与渲染帧区分' },
      { term: '逻辑帧', definition: '重复的候选' },
      { term: '渲染帧', definition: '把画面画到屏幕上。' },
      { term: '已存在', definition: '词典里已经有这个词。' },
    ]
    const result = await store.addItems(created.id, items, ['已存在'], ['游戏开发', '其他'])
    assert.equal(result.accepted, 2)
    assert.equal(result.skipped, 2)
    assert.equal(result.proposal.status, 'ready')
    assert.equal(result.proposal.items[0].term, '逻辑帧')
    assert.equal(result.proposal.items[0].category, '游戏开发')
    assert.deepEqual(result.proposal.items[0].aliases, ['logic tick'])
    assert.equal(result.proposal.items[0].note, '与渲染帧区分')
    assert.equal(result.proposal.items[1].term, '渲染帧')
    assert.equal(result.proposal.items[1].category, '其他')

    const second = await store.create({ sessionId: 's1', text: '第二段足够长的圈选文字，用来测试候选数量上限。' })
    const many = Array.from({ length: 11 }, (_, index) => ({ term: `术语${index}`, definition: `说明${index}` }))
    const capped = await store.addItems(second.id, many)
    assert.equal(capped.accepted, 8)
    assert.equal(capped.skipped, 3)
    assert.equal(capped.proposal.items.length, 8)
  })
})

test('addItems rejects malformed candidates and a missing batch', async () => {
  await withStore(async store => {
    const created = await store.create({ sessionId: 's1', text: '逻辑帧是游戏逻辑层的固定步长更新。' })
    await assert.rejects(() => store.addItems(created.id, [{ term: '', definition: '说明' }]), /缺少术语/)
    await assert.rejects(() => store.addItems(created.id, [{ term: '逻辑帧' }]), /缺少说明/)
    await assert.rejects(() => store.addItems('missing', []), /已不存在/)
    const still = await store.get(created.id)
    assert.equal(still.status, 'analyzing')
  })
})

test('fail marks a batch as error and removeItems drops empty batches', async () => {
  await withStore(async store => {
    const created = await store.create({ sessionId: 's1', text: '逻辑帧是游戏逻辑层的固定步长更新。' })
    const failed = await store.fail(created.id, '助手没有响应')
    assert.equal(failed.status, 'error')
    assert.equal(failed.error, '助手没有响应')
    await assert.rejects(() => store.addItems(created.id, [{ term: '逻辑帧', definition: '说明' }]), /已失效/)

    const second = await store.create({ sessionId: 's1', text: '渲染帧负责把游戏画面画出来，和逻辑帧不同。' })
    await store.addItems(second.id, [{ term: '渲染帧', definition: '把画面画到屏幕上。' }])
    const one = await store.get(second.id)
    const afterDismiss = await store.removeItem(second.id, one.items[0].id)
    assert.equal(afterDismiss, null)
    assert.ok(!(await store.list()).some(proposal => proposal.id === second.id))
  })
})

test('remove deletes one batch and data survives a new store instance', async () => {
  await withStore(async (store, dir) => {
    const first = await store.create({ sessionId: 's1', text: '逻辑帧是游戏逻辑层的固定步长更新。' })
    const second = await store.create({ sessionId: 's2', text: '渲染帧负责把游戏画面画出来，和逻辑帧不同。' })
    await store.addItems(second.id, [{ term: '渲染帧', definition: '把画面画到屏幕上。' }])
    assert.equal(await store.remove(first.id), first.id)
    const reopened = createProposalStore({ dir })
    const list = await reopened.list()
    assert.equal(list.length, 1)
    assert.equal(list[0].id, second.id)
    assert.equal(list[0].items[0].term, '渲染帧')
  })
})

test('list marks an analyzing batch as timed out after two minutes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'glossary-proposals-'))
  try {
    let current = Date.parse('2026-12-20T12:00:00.000Z')
    const store = createProposalStore({ dir, now: () => new Date(current).toISOString() })
    const created = await store.create({ sessionId: 's1', text: '逻辑帧是游戏逻辑层的固定步长更新。' })
    assert.equal((await store.list())[0].status, 'analyzing')
    current += 2 * 60 * 1000 + 1
    const list = await store.list()
    assert.equal(list[0].status, 'error')
    assert.match(list[0].error, /没有及时返回候选/)
    assert.equal(list[0].id, created.id)
    await assert.rejects(() => store.addItems(created.id, [{ term: '逻辑帧', definition: '说明' }]), /已失效/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a malformed proposals file is reported instead of being overwritten', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'glossary-proposals-'))
  try {
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'proposals.json'), '{"version":1,"proposals":"nope"}')
    const store = createProposalStore({ dir })
    await assert.rejects(() => store.list(), /词典候选文件格式异常/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
