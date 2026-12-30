import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const root = new URL('../', import.meta.url)
const read = path => readFile(new URL(path, root), 'utf8')

test('bundle exports a built client with both entry points and localized metadata', async () => {
  const pkg = JSON.parse(await read('package.json'))
  assert.equal(pkg.name, 'dsh-proterm')
  assert.equal(pkg.exports['./client'], './client.js')
  assert.equal(pkg.exports['./icon'], './icon.svg')
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml')
  assert.equal(pkg.dsh.client.immediately, true)

  const client = await read('client.js')
  assert.match(client, /id:'dsh-proterm'/)
  assert.match(client, /shell\.overlay/)
  assert.match(client, /conversation\.input\.left/)
  assert.match(client, /conversation\.chat\.selection-actions/)
  assert.match(client, /proterm-launcher/)
  assert.match(client, /proterm-selection-action/)
  assert.match(client, /proterm-float-btn/)
  assert.match(client, /data-composer-input/)
  assert.match(client, /proterm-fill-draft/)
  assert.match(client, /proterm-auto-hint/)
  assert.match(client, /autoScene/)

  const zh = JSON.parse(await read('locale/zh.json'))
  assert.equal(zh.meta.title, '行话')
  assert.match(zh.meta.description, /翻成行话/)
  const en = JSON.parse(await read('locale/en.json'))
  assert.equal(en.meta.title, 'Proterm')
  assert.ok(en.meta.description.length > 40)

  const icon = await read('icon.svg')
  assert.match(icon, /^<svg /)
  assert.match(icon, /viewBox="0 0 36 36"/)
  assert.ok(Buffer.byteLength(icon) < 256 * 1024)
})

test('detectScene guesses scene from wording and glossary signals', async () => {
  const esbuild = await import('esbuild')
  const os = await import('node:os')
  const path = await import('node:path')
  const { pathToFileURL } = await import('node:url')
  const out = path.join(os.tmpdir(), `proterm-scene-${Date.now()}.mjs`)
  await esbuild.build({
    entryPoints: [new URL('../src/client/scene.ts', import.meta.url).pathname],
    outfile: out,
    bundle: true,
    format: 'esm',
    platform: 'node',
  })
  try {
    const { detectScene } = await import(pathToFileURL(out).href)
    const categories = ['游戏开发', '产品需求', '技术研发', '通用职场']
    assert.equal(detectScene('这个角色手感太差，技能连招也不顺', '', categories, []), '游戏开发')
    assert.equal(detectScene('接口老超时，数据库慢查询压测不过', '', categories, []), '技术研发')
    assert.equal(detectScene('转化率太低，漏斗埋点数据看不清', '', categories, []), '产品需求')
    assert.equal(detectScene('帮我写一份周报，对齐下跨部门排期', '', categories, []), '通用职场')
    assert.equal(detectScene('', '', categories, [], '产品需求'), '产品需求')
    const glossaryTerms = [{ term: '共鸣链', category: '游戏开发', aliases: ['命座'] }]
    assert.equal(detectScene('命座提升怎么设计', '', categories, glossaryTerms), '游戏开发')
  } finally {
    await import('node:fs/promises').then(fs => fs.unlink(out).catch(() => {}))
  }
})
