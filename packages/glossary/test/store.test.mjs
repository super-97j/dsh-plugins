import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createGlossaryStore, GlossaryError, parseAliases, FALLBACK_CATEGORY, DEFAULT_CATEGORIES } from '../lib/store.js'

async function withStore(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'glossary-store-'))
  try {
    await fn({ dir, store: createGlossaryStore({ dir }) })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

const sample = (overrides = {}) => ({
  term: '逻辑帧',
  category: '游戏开发',
  definition: '游戏世界按固定时间步推进状态计算的一帧。',
  ...overrides,
})

test('save stores a term with a valid category, aliases and a note', async () => {
  await withStore(async ({ store }) => {
    const id = await store.save({
      term: '  逻辑帧  ',
      category: ' 游戏开发 ',
      aliases: 'logic frame, logic tick、逻辑帧率',
      definition: '  游戏世界按固定时间步推进状态计算的一帧。\n渲染可以插值。  ',
      note: '  与渲染帧区分  ',
    })
    const terms = await store.list()
    assert.equal(terms.length, 1)
    assert.equal(terms[0].id, id)
    assert.equal(terms[0].term, '逻辑帧')
    assert.equal(terms[0].category, '游戏开发')
    assert.deepEqual(terms[0].aliases, ['logic frame', 'logic tick', '逻辑帧率'])
    assert.equal(terms[0].definition, '游戏世界按固定时间步推进状态计算的一帧。\n渲染可以插值。')
    assert.equal(terms[0].note, '与渲染帧区分')
    assert.ok(terms[0].createdAt)
    assert.equal(terms[0].createdAt, terms[0].updatedAt)

    await store.save({ term: 'FPS', definition: '每秒帧数。' })
    const second = (await store.list()).find(term => term.term === 'FPS')
    assert.equal(second.category, FALLBACK_CATEGORY)
    assert.equal(second.aliases, undefined)
    assert.deepEqual(await store.categories(), DEFAULT_CATEGORIES)
  })
})

test('save rejects invalid input and unknown categories', async () => {
  await withStore(async ({ store }) => {
    await assert.rejects(() => store.save({ term: ' ', definition: '说明' }), /请填写术语/)
    await assert.rejects(() => store.save({ term: 'X', definition: '  ' }), /请填写说明/)
    await assert.rejects(() => store.save({ term: 'X'.repeat(101), definition: '说明' }), /最多 100 字/)
    await assert.rejects(() => store.save({ term: 'X', category: '类'.repeat(31), definition: '说明' }), /分类名最多 30 字/)
    await assert.rejects(() => store.save({ term: 'X', category: '游戏', definition: '说明' }), /分类只能从已有分类里选/)
    await assert.rejects(() => store.save({ term: 'X', definition: '说明', aliases: 42 }), /别名必须是文字列表/)
    await assert.rejects(() => store.save({ term: 'X', definition: '说明', aliases: ['a'.repeat(61)] }), /单个别名最多 60 字/)
    await assert.rejects(() => store.save({ term: 'X', definition: '说明', aliases: Array.from({ length: 13 }, (_, i) => `别名${i}`) }), /别名最多 12 个/)
    await assert.rejects(() => store.save(null), /参数无效/)
    assert.equal((await store.list()).length, 0)
  })
})

test('a term is unique across categories regardless of case or width', async () => {
  await withStore(async ({ store }) => {
    await store.save(sample({ term: 'FPS' }))
    await assert.rejects(() => store.save(sample({ term: ' fps ', category: '其他' })), error => {
      assert.ok(error instanceof GlossaryError)
      assert.equal(error.status, 409)
      assert.match(error.message, /已经在「游戏开发」分类里/)
      return true
    })
    assert.equal((await store.list()).length, 1)

    const id = (await store.list())[0].id
    await store.save(sample({ term: '渲染帧', definition: '画面刷新的一帧。' }))
    await assert.rejects(() => store.update({ id, term: '渲染帧' }), /已经在「游戏开发」分类里/)
    await store.update({ id, term: 'FPS' })
    assert.equal((await store.list()).length, 2)
  })
})

test('update changes fields and can clear aliases and the note', async () => {
  await withStore(async ({ store }) => {
    const id = await store.save(sample({ aliases: ['logic frame'], note: '旧补充' }))
    await store.update({
      id,
      term: '逻辑帧率',
      category: '其他',
      aliases: ['logic tick'],
      definition: '新的说明',
      note: '',
    })
    const [term] = await store.list()
    assert.equal(term.term, '逻辑帧率')
    assert.equal(term.category, '其他')
    assert.deepEqual(term.aliases, ['logic tick'])
    assert.equal(term.definition, '新的说明')
    assert.equal(term.note, undefined)

    await store.update({ id, definition: '只改说明' })
    const [after] = await store.list()
    assert.equal(after.definition, '只改说明')
    assert.deepEqual(after.aliases, ['logic tick'])
    assert.equal(after.term, '逻辑帧率')

    await assert.rejects(() => store.update({ id, category: '不存在的分类' }), /分类只能从已有分类里选/)
    await assert.rejects(() => store.update({ id: 'missing', term: 'X' }), /词条不存在/)
  })
})

test('remove deletes only the chosen term', async () => {
  await withStore(async ({ store }) => {
    const first = await store.save(sample())
    await store.save(sample({ term: '渲染帧' }))
    await store.remove(first)
    const terms = await store.list()
    assert.deepEqual(terms.map(term => term.term), ['渲染帧'])
    await assert.rejects(() => store.remove(first), /词条不存在/)
  })
})

test('addCategory inserts before the fallback and persists', async () => {
  await withStore(async ({ store, dir }) => {
    assert.equal(await store.addCategory('引擎'), '引擎')
    assert.deepEqual(await store.categories(), ['游戏开发', '引擎', '其他'])
    await assert.rejects(() => store.addCategory('引擎'), /已经有「引擎」分类了/)
    await assert.rejects(() => store.addCategory('其他'), /保底分类/)
    await assert.rejects(() => store.addCategory('  '), /请填写分类名/)
    const reopened = createGlossaryStore({ dir })
    assert.deepEqual(await reopened.categories(), ['游戏开发', '引擎', '其他'])
  })
})

test('renameCategory renames the category list and every term in it', async () => {
  await withStore(async ({ store }) => {
    await store.addCategory('工具')
    await store.save(sample())
    await store.save(sample({ term: '渲染帧' }))
    await store.save(sample({ term: 'FPS', category: '工具' }))
    const renamed = await store.renameCategory('游戏开发', '游戏设计')
    assert.equal(renamed, 2)
    assert.deepEqual(await store.categories(), ['游戏设计', '工具', '其他'])
    const categories = (await store.list()).map(term => term.category)
    assert.deepEqual(categories, ['游戏设计', '游戏设计', '工具'])

    await assert.rejects(() => store.renameCategory('游戏设计', '工具'), /已经有「工具」分类了/)
    await assert.rejects(() => store.renameCategory('不存在', '新分类'), /分类不存在/)
    await assert.rejects(() => store.renameCategory('游戏设计', '其他'), /不能重命名为「其他」/)
    await assert.rejects(() => store.renameCategory('其他', '新分类'), /「其他」不能重命名/)
    await assert.rejects(() => store.renameCategory('游戏设计', '游戏设计'), /和原来一样/)
    assert.equal((await store.list()).length, 3)
  })
})

test('removeCategory keeps the terms and moves them to 其他', async () => {
  await withStore(async ({ store }) => {
    await store.addCategory('工具')
    await store.save(sample())
    await store.save(sample({ term: '渲染帧' }))
    await store.save(sample({ term: 'FPS', category: '工具' }))
    const moved = await store.removeCategory('游戏开发')
    assert.equal(moved, 2)
    const terms = await store.list()
    assert.equal(terms.length, 3)
    assert.deepEqual(terms.filter(term => term.category === FALLBACK_CATEGORY).map(term => term.term).sort(), ['渲染帧', '逻辑帧'].sort())
    assert.equal(terms.find(term => term.term === 'FPS').category, '工具')
    assert.ok(terms.every(term => term.category !== '游戏开发'))
    assert.deepEqual(await store.categories(), ['工具', '其他'])
    await assert.rejects(() => store.removeCategory('游戏开发'), /分类不存在/)
    await assert.rejects(() => store.removeCategory('其他'), /「其他」不能删除/)
    await store.removeCategory('工具')
    assert.deepEqual(await store.categories(), ['其他'])
  })
})

test('list follows the category order and sorts terms within a category', async () => {
  await withStore(async ({ store }) => {
    await store.addCategory('工具')
    await store.save(sample({ term: 'B', category: '工具' }))
    await store.save(sample({ term: 'A', category: '游戏开发' }))
    await store.save(sample({ term: 'C', category: '其他' }))
    await store.save(sample({ term: 'D', category: '游戏开发' }))
    const terms = await store.list()
    assert.deepEqual(terms.map(term => `${term.category}/${term.term}`), ['游戏开发/A', '游戏开发/D', '工具/B', '其他/C'])
  })
})

test('data survives a new store instance and concurrent writes are serialized', async () => {
  await withStore(async ({ dir, store }) => {
    await store.addCategory('并发')
    await Promise.all(Array.from({ length: 12 }, (_, index) =>
      store.save({ term: `术语${index}`, category: '并发', definition: `第 ${index} 条说明` })))
    const terms = await store.list()
    assert.equal(terms.length, 12)
    const raw = JSON.parse(await readFile(join(dir, 'terms.json'), 'utf8'))
    assert.equal(raw.version, 2)
    assert.deepEqual(raw.categories, ['游戏开发', '并发', '其他'])
    assert.equal(raw.terms.length, 12)

    const reopened = createGlossaryStore({ dir })
    const again = await reopened.list()
    assert.equal(again.length, 12)
    assert.deepEqual(again.map(term => term.id).sort(), terms.map(term => term.id).sort())
  })
})

test('version 1 data migrates game categories to 游戏开发 and the rest to 其他', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'glossary-store-'))
  try {
    const old = {
      version: 1,
      terms: [
        { id: '1', term: 'A', category: '游戏开发', definition: 'a' },
        { id: '2', term: 'B', category: '游戏', definition: 'b' },
        { id: '3', term: 'C', category: '计算机科学', definition: 'c' },
        { id: '4', term: 'D', category: '未分类', definition: 'd' },
      ],
    }
    await writeFile(join(dir, 'terms.json'), JSON.stringify(old))
    const store = createGlossaryStore({ dir })
    const terms = await store.list()
    assert.deepEqual(await store.categories(), ['游戏开发', '其他'])
    assert.deepEqual(Object.fromEntries(terms.map(term => [term.term, term.category])), {
      A: '游戏开发', B: '游戏开发', C: '其他', D: '其他',
    })
    const raw = JSON.parse(await readFile(join(dir, 'terms.json'), 'utf8'))
    assert.equal(raw.version, 2)
    assert.deepEqual(raw.categories, ['游戏开发', '其他'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a malformed store file is reported instead of being overwritten', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'glossary-store-'))
  try {
    await writeFile(join(dir, 'terms.json'), JSON.stringify({ version: 1, terms: [{ term: '缺少编号' }] }))
    const store = createGlossaryStore({ dir })
    await assert.rejects(() => store.list(), /词典存储文件格式异常/)
    await assert.rejects(() => store.save(sample()), /词典存储文件格式异常/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('parseAliases accepts arrays and separators and drops repeats', () => {
  assert.deepEqual(parseAliases(undefined), [])
  assert.deepEqual(parseAliases('a, b，A、c\n'), ['a', 'b', 'c'])
  assert.deepEqual(parseAliases([' FPS ', 'fps', '']), ['FPS'])
  assert.deepEqual(parseAliases(['一', '二']), ['一', '二'])
})
