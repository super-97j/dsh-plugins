import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createQuoteStore, filterByScope, isPreformattedQuote, parseQuoteImage, recallReflections, QuoteError } from '../lib/store.js'
import { searchQuotes, searchReflections } from '../lib/context.js'

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

async function freshStore(options = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'loom-quote-test-'))
  let clock = 0
  const store = createQuoteStore({
    dir,
    now: () => new Date(Date.UTC(2026, 0, 1, 0, 0, clock++)).toISOString(),
    ...options,
  })
  return { dir, store }
}

async function expectError(promise, status, pattern) {
  await assert.rejects(promise, error => {
    assert.ok(error instanceof QuoteError, `expected QuoteError, got ${error}`)
    if (status !== undefined) assert.equal(error.status, status)
    if (pattern) assert.match(error.message, pattern)
    return true
  })
}

test('save/list: manual quotes survive a fresh store and duplicates collapse', async () => {
  const { dir, store } = await freshStore()
  try {
    const id = await store.save({ text: '  一句摘录  ' })
    assert.equal(await store.save({ text: '一句摘录' }), id)
    assert.equal((await store.list()).length, 1)
    assert.equal((await store.list())[0].text, '一句摘录')
    const reloaded = createQuoteStore({ dir })
    assert.equal((await reloaded.list())[0].id, id)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('save: selection bookmarks keep message anchors and source text rules', async () => {
  const { dir, store } = await freshStore()
  try {
    const text = 'def f():\n  return 1\n  # keep columns'
    assert.equal(isPreformattedQuote(text), true)
    const id = await store.save({
      text: 'def f():\n  return 1\n  # keep columns   ',
      sessionId: 'session-a', sessionTitle: '  我的   对话  ', messageKey: 'node-1',
      occurrence: 2,
    })
    const [quote] = await store.list()
    assert.equal(quote.id, id)
    assert.equal(quote.text, text)
    assert.equal(quote.sessionTitle, '我的 对话')
    assert.equal(quote.messageKey, 'node-1')
    assert.equal(quote.occurrence, 2)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('save: rejects empty, oversized and invalid input', async () => {
  const { dir, store } = await freshStore()
  try {
    await expectError(store.save({ text: '   ' }), 400, /摘句内容/)
    await expectError(store.save({ text: 'x'.repeat(4001) }), 400, /4,000/)
    await expectError(store.save({ text: 'ok', occurrence: -1 }), 400, /原文位置/)
    await expectError(store.save({ text: 'ok', sessionId: 'x'.repeat(257) }), 400, /会话标识/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('reflect: atomic selection save, edit, cancel and conflict', async () => {
  const { dir, store } = await freshStore()
  try {
    const id = await store.reflect({
      text: '一句原文', reflection: '我的想法', sessionId: 's1', sessionTitle: '来源',
      messageKey: 'node-1', occurrence: 1,
    })
    let [quote] = await store.list()
    assert.equal(quote.reflection, '我的想法')
    assert.equal(quote.occurrence, 1)
    assert.ok(quote.reflectedAt)
    await expectError(store.reflect({
      text: '一句原文', reflection: '另一个想法', sessionId: 's1', messageKey: 'node-1', occurrence: 1,
    }), 409, /已有感悟/)
    await store.reflect({ id, reflection: '改过的想法' })
    ;[quote] = await store.list()
    assert.equal(quote.reflection, '改过的想法')
    await store.reflect({ id, reflection: '' })
    ;[quote] = await store.list()
    assert.equal(quote.reflection, undefined)
    assert.equal(quote.reflectedAt, undefined)
    assert.equal((await store.reflections()).length, 0)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('update: edits text/reflection/importance and preserves sourceText', async () => {
  const { dir, store } = await freshStore()
  try {
    const id = await store.save({ text: '原句', sessionId: 's1', messageKey: 'n1' })
    await store.update({ id, text: '修改后的句子', reflection: '感悟', })
    await store.setImportance(id, 'important')
    let [quote] = await store.list()
    assert.equal(quote.text, '修改后的句子')
    assert.equal(quote.sourceText, '原句')
    assert.equal(quote.reflection, '感悟')
    assert.equal(quote.importance, 'important')
    await store.setImportance(id, null)
    ;[quote] = await store.list()
    assert.equal(quote.importance, undefined)
    await expectError(store.setImportance(id, 'core'), 400, /重要程度/)
    await expectError(store.update({ id: 'missing', text: 'x' }), 404, /不存在/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('images: validated, persisted, served and removed with the quote', async () => {
  const { dir, store } = await freshStore()
  try {
    const id = await store.save({ text: '', image: { name: '图.png', mime: 'image/png', data: PNG } })
    let [quote] = await store.list()
    assert.deepEqual(quote.image, { name: '图.png', mime: 'image/png', size: Buffer.from(PNG, 'base64').length })
    const body = await readFile(join(dir, 'images', id))
    assert.deepEqual(body, Buffer.from(PNG, 'base64'))
    const image = await store.image(id)
    assert.deepEqual(image.body, body)
    assert.equal(image.mime, 'image/png')

    await store.update({ id, text: '加了说明' })
    const other = await store.save({ text: '另一个', image: { name: 'b.png', mime: 'image/png', data: PNG } })
    await store.update({ id, text: '加了说明', image: { name: '新图.png', mime: 'image/png', data: PNG } })
    assert.equal((await store.image(id)).name, '新图.png')
    await store.update({ id, text: '保留文字', removeImage: true })
    const updated = (await store.list()).find(item => item.id === id)
    assert.equal(updated.image, undefined)
    await assert.rejects(stat(join(dir, 'images', id)))
    assert.ok(other)

    await expectError(store.save({ text: 'x', image: { name: 'a.svg', mime: 'image/svg+xml', data: PNG } }), 400, /仅支持/)
    await expectError(store.save({ text: 'x', image: { name: 'a.png', mime: 'image/png', data: 'AAAA' } }), 400, /与格式不符/)
    assert.ok(parseQuoteImage({ name: 'x.png', mime: 'image/png', data: PNG }).body.length > 0)
    await expectError(store.update({ id, text: '' }), 400, /请填写摘句内容/)
    await store.remove(id)
    assert.equal(await store.image(id), null)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('recallReflections: session recency, relevance, importance and clipping', () => {
  const notes = [
    { text: '关于排版的摘录', reflection: '好的排版先解决真实问题', reflectedAt: '2026-01-04T00:00:00.000Z', sessionId: 's1', importance: 'important' },
    { text: '无关的摘录', reflection: '今天天气不错', reflectedAt: '2026-01-03T00:00:00.000Z', sessionId: 'other' },
    { text: '排版系统', reflection: '排版系统需要一致性', reflectedAt: '2026-01-02T00:00:00.000Z', sessionId: 'other' },
    { text: '无关二', reflection: '另一个无关记录', reflectedAt: '2026-01-01T00:00:00.000Z', sessionId: 's1' },
  ]
  const recalled = recallReflections(notes, 's1', '我们怎么改进排版流程')
  assert.equal(recalled.length, 3)
  assert.equal(recalled[0]['来源'], '本次对话')
  assert.equal(recalled[0]['重要程度'], '重要')
  assert.ok(recalled.some(item => item['摘录'] === '排版系统'))
  assert.ok(recalled.every(item => item['摘录'] !== '无关的摘录'))
  const unrelated = recallReflections(notes, 's2', '明天吃什么')
  assert.equal(unrelated.length, 0)
  const clip = recallReflections([
    { text: '长'.repeat(600), reflection: '长'.repeat(900), reflectedAt: '2026-01-01T00:00:00.000Z', sessionId: 's3' },
  ], 's3', '无关的问题')
  assert.equal(clip[0]['摘录'].length, 240)
  assert.equal(clip[0]['本人感悟'].length, 500)
})

test('context views filter, bound to 12 and flag truncation', () => {
  const quotes = Array.from({ length: 20 }, (_, index) => ({
    id: `q${index}`, text: `摘录 ${index} ${'长'.repeat(500)}`, reflection: `感悟 ${index} ${'想'.repeat(1100)}`,
    createdAt: '2026-01-01T00:00:00.000Z', sessionTitle: '访谈', importance: index === 3 ? 'important' : undefined,
  }))
  const found = searchQuotes(quotes, '重要摘句')
  assert.equal(found.length, 1)
  assert.equal(found[0].importance, 'important')
  const all = searchQuotes(quotes, '')
  assert.equal(all.length, 12)
  assert.equal(all[0].text.length, 400)
  assert.equal(all[0].reflection.length, 1000)
  assert.equal(all[0].truncated, true)
  const reflections = searchReflections(quotes.map(quote => ({
    text: quote.text, reflection: quote.reflection, reflectedAt: quote.createdAt, sessionTitle: quote.sessionTitle, importance: quote.importance,
  })), '感悟 3')
  assert.equal(reflections.length, 1)
  assert.equal(reflections[0].importance, 'important')
  assert.equal(typeof reflections[0].reflectedAt, 'string')
})

test('concurrent writes serialize and all persist', async () => {
  const { dir, store } = await freshStore()
  try {
    await Promise.all(Array.from({ length: 12 }, (_, index) => store.save({ text: `并发 ${index}` })))
    assert.equal((await store.list()).length, 12)
    const again = createQuoteStore({ dir })
    assert.equal((await again.list()).length, 12)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('scope settings default to workspace, persist, and reject unknown values', async () => {
  const { dir, store } = await freshStore()
  try {
    assert.deepEqual(await store.settings(), { scope: 'workspace' })
    await store.setScope('global')
    assert.deepEqual(await store.settings(), { scope: 'global' })
    const reloaded = createQuoteStore({ dir })
    assert.deepEqual(await reloaded.settings(), { scope: 'global' })
    await expectError(store.setScope('team'), 400, /范围/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('quotes and reflections keep their workspace and scope filters them', async () => {
  const workspaces = {
    'session-a': { id: 'ws-a', title: '工作区 A' },
    'session-b': { id: 'ws-b', title: '工作区 B' },
  }
  const { dir, store } = await freshStore({
    resolveWorkspace: ({ sessionId, workspaceId }) =>
      workspaces[sessionId] ?? Object.values(workspaces).find(workspace => workspace.id === workspaceId),
  })
  try {
    const a = await store.save({ text: '同句话', sessionId: 'session-a', sessionTitle: '会话 A' })
    const b = await store.save({ text: '同句话', sessionId: 'session-b', sessionTitle: '会话 B' })
    assert.notEqual(a, b)
    await store.reflect({ id: a, reflection: '来自 A 的想法' })
    await store.reflect({ id: b, reflection: '来自 B 的想法' })
    const manualA = await store.save({ text: '手动摘录', workspaceId: 'ws-a' })
    const manualB = await store.save({ text: '手动摘录', workspaceId: 'ws-b' })
    assert.notEqual(manualA, manualB)

    const quotes = await store.list()
    const byId = Object.fromEntries(quotes.map(quote => [quote.id, quote]))
    assert.equal(byId[a].workspaceId, 'ws-a')
    assert.equal(byId[a].workspaceTitle, '工作区 A')
    assert.equal(byId[b].workspaceId, 'ws-b')
    assert.equal(byId[manualA].workspaceId, 'ws-a')
    assert.equal(byId[manualB].workspaceId, 'ws-b')

    assert.equal(filterByScope(quotes, 'workspace', 'ws-a').length, 2)
    assert.equal(filterByScope(quotes, 'workspace', 'ws-b').length, 2)
    assert.equal(filterByScope(quotes, 'global', 'ws-a').length, 4)
    assert.equal(filterByScope(quotes, 'workspace', undefined).length, 0)

    const reflections = await store.reflections()
    assert.equal(reflections[0].workspaceId === 'ws-a' || reflections[0].workspaceId === 'ws-b', true)
    const recalledA = await store.recall('session-a', '想法', { scope: 'workspace', workspaceId: 'ws-a' })
    assert.equal(recalledA.length, 1)
    assert.equal(recalledA[0]['本人感悟'], '来自 A 的想法')
    const recalledB = await store.recall('session-a', '想法', { scope: 'workspace', workspaceId: 'ws-b' })
    assert.equal(recalledB.length, 1)
    assert.equal(recalledB[0]['本人感悟'], '来自 B 的想法')
    const recalledAll = await store.recall('session-a', '想法', { scope: 'global', workspaceId: 'ws-a' })
    assert.equal(recalledAll.length, 2)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('legacy quotes link to the workspace of their source session on read', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'loom-quote-test-'))
  try {
    await writeFile(join(dir, 'quotes.json'), JSON.stringify({
      version: 1,
      quotes: [
        { id: 'q1', text: '旧摘句', createdAt: '2026-01-01T00:00:00.000Z', sessionId: 'session-a', sessionTitle: '旧会话' },
        { id: 'q2', text: '旧手动摘句', createdAt: '2026-01-01T00:00:01.000Z' },
      ],
    }))
    const store = createQuoteStore({
      dir,
      resolveWorkspace: ({ sessionId }) =>
        sessionId === 'session-a' ? { id: 'ws-a', title: '工作区 A' } : undefined,
    })
    const quotes = await store.list()
    const byId = Object.fromEntries(quotes.map(quote => [quote.id, quote]))
    assert.equal(byId.q1.workspaceId, 'ws-a')
    assert.equal(byId.q1.workspaceTitle, '工作区 A')
    assert.equal(byId.q2.workspaceId, undefined)
    assert.deepEqual(await store.settings(), { scope: 'workspace' })
    const saved = JSON.parse(await readFile(join(dir, 'quotes.json'), 'utf8'))
    assert.equal(saved.version, 2)
    assert.equal(saved.quotes.find(quote => quote.id === 'q1').workspaceId, 'ws-a')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
