import test from 'node:test'
import assert from 'node:assert/strict'

let definition
globalThis.window = {
  __ModuleLoader__: {
    load(value) { definition = value },
  },
}
await import('../client.js')

test('the client module registers its loader id', () => {
  assert.equal(definition.id, 'dsh-model-selector-fit')
})

test('the stylesheet widens the model trigger and stops the effort label shrinking', () => {
  const plugin = definition.factory()
  assert.match(plugin.css, /max-width:560px/)
  assert.match(plugin.css, /data-slot="conversation\.input\.model"/)
  assert.match(plugin.css, /conversation\.input\.model\.label/)
  assert.match(plugin.css, /triggerEffort/)
  assert.match(plugin.css, /flex-shrink:0/)
})

test('apply installs one style tag and the effect disposer removes it', () => {
  const plugin = definition.factory()
  const head = {
    children: [],
    appendChild(node) { this.children.push(node) },
  }
  globalThis.document = {
    createElement() {
      return { dataset: {}, textContent: '', remove() { head.children = head.children.filter(n => n !== this) } }
    },
    head,
  }
  try {
    let disposer
    const ctx = {
      effect(run) { disposer = run(); return disposer },
    }
    plugin.apply(ctx)
    assert.equal(head.children.length, 1)
    const tag = head.children[0]
    assert.equal(tag.dataset.plugin, 'dsh-model-selector-fit')
    assert.match(tag.textContent, /max-width:560px/)
    disposer()
    assert.equal(head.children.length, 0)
  } finally {
    delete globalThis.document
  }
})
