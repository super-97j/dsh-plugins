import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

let loaded
globalThis.window = {
  __ModuleLoader__: {
    load(definition) { loaded = definition },
  },
}
await import('../client.js')

const reactStub = {
  createElement(...args) { return { args } },
  Fragment: 'Fragment',
  useEffect() {},
  useMemo(fn) { return fn() },
  useRef() { return { current: null } },
  useState(value) { return [value, () => {}] },
  useCallback(fn) { return fn },
}

const plugin = loaded.factory(() => reactStub)

test('client registers the settings section, workspace menu and dialog', () => {
  assert.equal(loaded.id, 'dsh-workspace-mcp')
  assert.deepEqual(plugin.inject, ['slots', 'locale', 'contextMenus', 'layout'])
  const slots = []
  const menus = []
  const dictionaries = []
  const ctx = {
    effect(fn) { return fn() },
    layout: { toggleSidebar() {} },
    locale: {
      register(ns, dictionariesByLocale) { dictionaries.push([ns, dictionariesByLocale]); return () => {} },
      bind() { return key => key },
    },
    slots: {
      inject(_owner, callback) { return callback() },
      register(options, component) { slots.push({ options, component }); return () => {} },
    },
    contextMenus: {
      register(options) { menus.push(options); return () => {} },
    },
  }
  plugin.apply(ctx)
  assert.equal(dictionaries[0][0], 'workspace-mcp')
  assert.deepEqual(slots.map(entry => entry.options.name), ['settings.section', 'contextMenu.icon', 'shell.overlay'])
  assert.equal(slots[0].options.id, 'workspace-mcp')
  assert.equal(menus.length, 1)
  assert.equal(menus[0].id, 'workspace-mcp.configure')
  assert.equal(menus[0].target, 'workspace')
  assert.ok(menus[0].order < 300, 'menu entry should appear before Delete')
})

test('runtime dictionaries match locale files and manifest exports all resources', async () => {
  const en = JSON.parse(await readFile(new URL('../locale/en.json', import.meta.url), 'utf8'))
  const zh = JSON.parse(await readFile(new URL('../locale/zh.json', import.meta.url), 'utf8'))
  assert.deepEqual(Object.keys(en).sort(), Object.keys(zh).sort())
  const { meta: enMeta, ...enRuntime } = en
  const { meta: zhMeta, ...zhRuntime } = zh
  assert.deepEqual(plugin.__locales.en, enRuntime)
  assert.deepEqual(plugin.__locales.zh, zhRuntime)
  assert.equal(enMeta.title, 'Workspace MCP')
  assert.equal(zhMeta.title, '工作区 MCP')
  assert.equal(typeof enMeta.description, 'string')
  assert.equal(typeof zhMeta.description, 'string')

  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
  assert.equal(pkg.name, 'dsh-workspace-mcp')
  assert.equal(pkg.exports['.'], './index.js')
  assert.equal(pkg.exports['./client'], './client.js')
  assert.equal(pkg.exports['./icon'], './icon.svg')
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml')
  assert.equal(pkg.dsh.client.platform, 'web')
  for (const file of ['index.js', 'client.js', 'cordis.patch.yml', 'icon.svg', 'README.md']) {
    assert.ok(pkg.files.includes(file) || file === 'README.md', file)
  }
  const patch = await readFile(new URL('../cordis.patch.yml', import.meta.url), 'utf8')
  assert.match(patch, /id: workspace-mcp/)
  assert.match(patch, /name: 'dsh-workspace-mcp'/)
  const icon = await readFile(new URL('../icon.svg', import.meta.url), 'utf8')
  assert.match(icon, /^<svg /)
  assert.match(icon, /viewBox="0 0 36 36"/)
  assert.equal(/<script|<style|on[a-z]+=/i.test(icon), false)
})

test('client styles reference only installed theme tokens and no Harness client imports', async () => {
  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  const tokens = [...new Set(source.match(/--dsw-alias-[a-z0-9-]+/g) ?? [])].sort()
  const installed = [
    '--dsw-alias-bg-base',
    '--dsw-alias-bg-layer-1',
    '--dsw-alias-bg-layer-2',
    '--dsw-alias-bg-overlay',
    '--dsw-alias-border-l1',
    '--dsw-alias-border-l2',
    '--dsw-alias-brand-primary',
    '--dsw-alias-label-primary',
    '--dsw-alias-label-secondary',
    '--dsw-alias-state-error-primary',
    '--dsw-alias-state-idle-primary',
    '--dsw-alias-state-success-primary',
    '--dsw-alias-state-warn-primary',
    '--dsw-specific-sidebar-fill',
  ]
  assert.deepEqual(tokens.filter(token => !installed.includes(token)), [])
  assert.equal(source.includes("require('@deepseek-ai/"), false)
})
