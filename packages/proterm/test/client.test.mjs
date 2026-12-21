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
