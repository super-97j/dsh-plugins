import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

test('client bundle registers the sidebar panel and localized dictionaries', async () => {
  let captured
  globalThis.window = { __ModuleLoader__: { load(entry) { captured = entry } } }
  globalThis.document = {
    createElement: () => ({ setAttribute() {}, textContent: '', remove() {} }),
    head: { appendChild() {} },
  }
  await import('../client.js?test=' + Date.now())
  assert.ok(captured)
  assert.equal(captured.id, 'dsh-channel-manager')

  const React = {
    createElement() {}, Fragment: Symbol('Fragment'),
    useState() {}, useEffect() {}, useMemo() {}, useCallback() {}, useRef() {},
  }
  const plugin = captured.factory(name => {
    assert.equal(name, 'react')
    return React
  })
  const registrations = []
  const dictionaries = {}
  const ctx = {
    effect(fn) { fn() },
    locale: {
      bind: namespace => key => `${namespace}.${key}`,
      register: (namespace, dict) => { dictionaries[namespace] = dict; return () => {} },
    },
    slots: {
      inject(_name, fn) { fn() },
      register(options) { registrations.push(options); return () => {} },
    },
  }
  plugin.apply(ctx)
  assert.deepEqual(plugin.inject, ['slots', 'locale'])
  assert.deepEqual(registrations.map(item => `${item.name}:${item.id || item.key}`), [
    'sidebar.panellist:channel-manager',
    'main:channel-manager',
  ])

  const zh = new Set(Object.keys(dictionaries.channelManager.zh))
  const en = new Set(Object.keys(dictionaries.channelManager.en))
  assert.equal(zh.size, en.size)
  const source = readFileSync(join(root, 'client.js'), 'utf8')
  for (const match of source.matchAll(/\bt\('([^']+)'\)/g)) {
    assert.ok(zh.has(match[1]), `missing zh key: ${match[1]}`)
    assert.ok(en.has(match[1]), `missing en key: ${match[1]}`)
  }
})
