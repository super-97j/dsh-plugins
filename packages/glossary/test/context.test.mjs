import test from 'node:test'
import assert from 'node:assert/strict'
import { lookupTerms, recallTerms } from '../lib/context.js'

const term = (overrides = {}) => ({
  id: overrides.id ?? overrides.term,
  term: '逻辑帧',
  category: '游戏',
  definition: '游戏世界按固定时间步推进状态计算的一帧。',
  createdAt: '2026-12-20T00:00:00.000Z',
  updatedAt: '2026-12-20T00:00:00.000Z',
  ...overrides,
})

const terms = [
  term({ term: '逻辑帧', aliases: ['logic frame', 'logic tick'], note: '与渲染帧区分' }),
  term({ term: '渲染帧', definition: '画面刷新的一帧，受显示器和显卡影响。', aliases: ['render frame'] }),
  term({ term: 'FPS', category: '通用', definition: '每秒帧数（frames per second）。' }),
  term({ term: 'AI', category: '通用', definition: '人工智能；在游戏里常指非玩家角色行为。' }),
]

test('lookup ranks exact terms above aliases, explanations and categories', () => {
  const exact = lookupTerms(terms, { query: '逻辑帧' })
  assert.equal(exact.词条[0].术语, '逻辑帧')
  assert.equal(exact.匹配数, 1)
  assert.equal(exact.词条[0].分类, '游戏')
  assert.deepEqual(exact.词条[0].别名, ['logic frame', 'logic tick'])
  assert.equal(exact.词条[0].补充, '与渲染帧区分')
  assert.equal(exact.词条[0].说明, '游戏世界按固定时间步推进状态计算的一帧。')

  assert.equal(lookupTerms(terms, { query: 'render' }).词条[0].术语, '渲染帧')
  assert.equal(lookupTerms(terms, { query: '每秒帧数' }).词条[0].术语, 'FPS')
  assert.equal(lookupTerms(terms, { query: '通用' }).匹配数, 2)
  assert.equal(lookupTerms(terms, { query: '不存在的东西' }).匹配数, 0)
})

test('lookup filters by category, caps the limit and lists without a query', () => {
  assert.deepEqual(lookupTerms(terms, { category: '通用' }).词条.map(item => item.术语), ['AI', 'FPS'])
  assert.equal(lookupTerms(terms, { category: '全部' }).匹配数, 4)
  assert.equal(lookupTerms(terms, {}).词条.length, 4)
  assert.equal(lookupTerms(terms, { limit: 2 }).词条.length, 2)
  assert.equal(lookupTerms(terms, { limit: 999 }).词条.length, 4)
  assert.equal(lookupTerms(terms, { limit: 0 }).词条.length, 1)
  assert.equal(lookupTerms(terms, { limit: 'many' }).词条.length, 4)
})

test('lookup clips very long explanations', () => {
  const long = lookupTerms([term({ definition: '长'.repeat(2000), note: '注'.repeat(500) })], { query: '逻辑帧' })
  assert.equal(long.词条[0].说明.length, 1500)
  assert.ok(long.词条[0].说明.endsWith('…'))
  assert.equal(long.词条[0].补充.length, 400)
})

test('recall matches CJK terms and aliases inside the question', () => {
  const hits = recallTerms(terms, '老师刚才说逻辑帧和渲染帧要分开看，为什么？')
  assert.deepEqual(hits.map(item => item.术语), ['逻辑帧', '渲染帧'])
  assert.equal(hits[0].更新时间, undefined)
  assert.ok(hits[0].说明.length <= 600)
})

test('recall treats ASCII aliases as whole words only', () => {
  assert.deepEqual(recallTerms(terms, 'he said that the fps counter is wrong').map(item => item.术语), ['FPS'])
  assert.deepEqual(recallTerms(terms, 'said maybe AI is fine').map(item => item.术语), ['AI'])
  assert.deepEqual(recallTerms(terms, 'maintain a faint hope').map(item => item.术语), [])
  assert.deepEqual(recallTerms(terms, '用 render frame 来描述画面').map(item => item.术语), ['渲染帧'])
})

test('recall returns nothing for short or unrelated text and caps at three', () => {
  assert.deepEqual(recallTerms(terms, ''), [])
  assert.deepEqual(recallTerms(terms, '今天天气不错'), [])
  const many = Array.from({ length: 6 }, (_, index) => term({ term: `术语${index}`, definition: '说明' }))
  const question = many.map(item => item.term).join('和')
  assert.equal(recallTerms(many, question).length, 3)
})

test('recall prefers the longer matching name', () => {
  const entries = [
    term({ term: '帧', definition: '一帧' }),
    term({ term: '逻辑帧', definition: '逻辑帧说明' }),
    term({ term: '逻辑', definition: '逻辑说明' }),
  ]
  const recalled = recallTerms(entries, '逻辑帧率是什么')
  assert.equal(recalled[0].术语, '逻辑帧')
  assert.deepEqual(recalled.map(item => item.术语), ['逻辑帧', '逻辑'])
})
