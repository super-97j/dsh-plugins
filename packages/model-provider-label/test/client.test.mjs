import test from 'node:test'
import assert from 'node:assert/strict'

let definition
globalThis.window = {
  __ModuleLoader__: {
    load(value) { definition = value },
  },
}
await import('../client.js')

const fakeReact = {
  createElement(type, props, ...children) {
    return { type, props: props ?? {}, children: children.flat(Infinity) }
  },
}

const plugin = definition.factory(name => {
  if (name === 'react') return fakeReact
  throw new Error(`unexpected require: ${name}`)
})

const locale = {
  resolveText(text) {
    if (typeof text === 'string') return text
    return text?.zh ?? ''
  },
}

const render = plugin.createModelLabel({ locale })

function collectText(node) {
  if (node === null || node === undefined) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  return (node.children ?? []).filter(c => c !== null && c !== undefined).map(collectText).join(' ')
}

function find(node, predicate) {
  if (node === null || typeof node !== 'object') return null
  if (predicate(node)) return node
  for (const child of node.children ?? []) {
    const hit = find(child, predicate)
    if (hit !== null) return hit
  }
  return null
}

const ollama = { id: 'ollama', name: 'Ollama Cloud' }
const model = { id: 'deepseek-v4.1-flash:1214-cloud', name: 'DeepSeek V4.1 Flash 1214 (Ollama)' }

test('the client module registers its loader id', () => {
  assert.equal(definition.id, 'dsh-model-provider-label')
})

test('trigger shows a third-party chip before the full model name', () => {
  const out = render({ provider: ollama, model, placement: 'trigger', selected: true })
  assert.equal(out.type, 'span')
  assert.equal(out.props.className, 'dsh-mpl')
  const chip = find(out, n => n.props.className === 'dsh-mpl-provider')
  assert.equal(chip.props['data-kind'], 'third-party')
  assert.equal(collectText(chip), 'Ollama Cloud')
  assert.equal(chip.props.title, 'Ollama Cloud')
  const name = find(out, n => n.props.className === 'dsh-mpl-model')
  assert.equal(collectText(name), 'DeepSeek V4.1 Flash 1214 (Ollama)')
  // Third-party chips separate themselves; no middot is rendered.
  assert.equal(find(out, n => n.props.className === 'dsh-mpl-sep'), null)
})

test('official DeepSeek routes stay plain caption text separated by a middot', () => {
  const out = render({
    provider: { id: 'deepseek-account', name: 'DeepSeek Account' },
    model: { id: 'deepseek-flash', name: 'DeepSeek-V4.1-Flash' },
    placement: 'menu',
  })
  const provider = find(out, n => n.props.className === 'dsh-mpl-provider')
  assert.equal(provider.props['data-kind'], 'first-party')
  assert.equal(collectText(provider), 'DeepSeek Account')
  const sep = find(out, n => n.props.className === 'dsh-mpl-sep')
  assert.equal(collectText(sep), '·')
  assert.equal(collectText(out).replace(/\s+/g, ' ').trim(), 'DeepSeek Account · DeepSeek-V4.1-Flash')
})

test('option rows carry only the model name under their provider heading', () => {
  const out = render({ provider: ollama, model, placement: 'option' })
  assert.equal(find(out, n => n.props.className === 'dsh-mpl-provider'), null)
  assert.equal(collectText(out), 'DeepSeek V4.1 Flash 1214 (Ollama)')
})

test('a missing provider still renders the model name', () => {
  const out = render({ model, placement: 'trigger' })
  assert.equal(find(out, n => n.props.className === 'dsh-mpl-provider'), null)
  assert.equal(collectText(out), 'DeepSeek V4.1 Flash 1214 (Ollama)')
})

test('a catalog badge is appended and its localized text resolved', () => {
  const out = render({
    provider: ollama,
    model: { ...model, badge: { tone: 'new', text: { zh: '新', en: 'New' } } },
    placement: 'trigger',
  })
  const badge = find(out, n => n.props.className === 'dsh-mpl-badge')
  assert.equal(collectText(badge), '新')
  assert.equal(badge.props['data-model-badge'], 'new')
  // Option rows keep the badge too.
  const option = render({ provider: ollama, model: { ...model, badge: { tone: 'new', text: 'NEW' } }, placement: 'option' })
  assert.equal(collectText(find(option, n => n.props.className === 'dsh-mpl-badge')), 'NEW')
})

test('the stylesheet uses theme tokens and a neutral third-party chip', () => {
  assert.match(plugin.css, /--dsw-alias-bg-module-platform/)
  assert.match(plugin.css, /--dsw-alias-label-secondary/)
  assert.match(plugin.css, /data-kind="third-party"/)
  // No hard-coded accent colour (unlike the red outline it replaces).
  assert.doesNotMatch(plugin.css, /#[0-9a-f]{3,6}/i)
})

test('apply registers the inline model label slot and removes both effects on dispose', () => {
  const head = { children: [], appendChild(node) { this.children.push(node) } }
  globalThis.document = {
    createElement() { return { dataset: {}, textContent: '', remove() { head.children = head.children.filter(n => n !== this) } } },
    head,
  }
  try {
    const disposers = []
    const registrations = []
    const ctx = {
      locale,
      effect(run) { const d = run(); if (typeof d === 'function') disposers.push(d); return d },
      slots: {
        inject(_key, fn) { fn(); return () => {} },
        register(options, component) { registrations.push({ options, component }); return () => {} },
      },
    }
    plugin.apply(ctx)
    assert.equal(head.children.length, 1)
    assert.equal(head.children[0].dataset.plugin, 'dsh-model-provider-label')
    assert.equal(registrations.length, 1)
    assert.equal(registrations[0].options.name, 'conversation.input.model.label')
    assert.equal(typeof registrations[0].component, 'function')
    for (const d of disposers) d()
    assert.equal(head.children.length, 0)
  } finally {
    delete globalThis.document
  }
})
