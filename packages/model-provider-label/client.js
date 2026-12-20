/**
 * Client half of dsh-model-provider-label.
 *
 * Fills the model selector's inline label slot (`conversation.input.model.label`)
 * with the provider name before the model name:
 *
 *  - Trigger and the model menu's current-value row: provider + model name.
 *  - Third-party providers wear a soft neutral chip; DeepSeek's own routes
 *    (deepseek-account / deepseek-official) stay plain caption text separated
 *    by a middot, so the selector still reads as "provider · model".
 *  - Model option rows already sit under a provider group heading, so there
 *    only the model name (and its catalog badge, if any) is drawn.
 *
 * No settings, no storage, no network: everything shown comes from the slot
 * props the model selector passes in. The host theme tokens keep this aligned
 * in light and dark.
 */
window.__ModuleLoader__.load({
  id: 'dsh-model-provider-label',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const SLOT = 'conversation.input.model.label'
    /** Routes that are DeepSeek's own; everything else is a third-party route. */
    const FIRST_PARTY = new Set(['deepseek-account', 'deepseek-official'])

    const css = [
      '.dsh-mpl{display:inline-flex;align-items:center;gap:5px;min-width:0;max-width:100%;vertical-align:baseline}',
      '.dsh-mpl-provider{flex:none;display:inline-flex;align-items:center;height:18px;padding:0 6px;border-radius:var(--dsw-radius-xs);font-size:11px;line-height:18px;font-weight:500;white-space:nowrap}',
      '.dsh-mpl-provider[data-kind="third-party"]{background:var(--dsw-alias-bg-module-platform);border:1px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-label-secondary)}',
      '.dsh-mpl-provider[data-kind="first-party"]{padding:0;color:var(--dsw-alias-label-caption);font-weight:400}',
      '.dsh-mpl-sep{flex:none;color:var(--dsw-alias-label-caption)}',
      '.dsh-mpl-model{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.dsh-mpl-badge{flex:none;display:inline-flex;align-items:center;height:16px;padding:0 4px;border-radius:var(--dsw-radius-xs);background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-secondary);font-size:10px;line-height:16px;font-weight:600;white-space:nowrap}',
    ].join('')

    /** Resolve a catalog badge's literal or localized text. */
    function badgeText(ctx, text) {
      if (typeof text === 'string') return text
      if (text !== null && typeof text === 'object') {
        try {
          const resolved = ctx?.locale?.resolveText?.(text)
          if (typeof resolved === 'string' && resolved !== '') return resolved
        } catch {
          // fall through to the plain lookup
        }
        const fallback = text.zh ?? text.en ?? ''
        return typeof fallback === 'string' ? fallback : ''
      }
      return ''
    }

    /** The catalog badge (a small neutral tag), matching the host's Tag weight. */
    function renderBadge(ctx, model) {
      const badge = model?.badge
      if (badge === undefined || badge === null) return null
      const label = badgeText(ctx, badge.text)
      if (label === '') return null
      return h('span', { className: 'dsh-mpl-badge', 'data-model-badge': badge.tone ?? 'neutral' }, label)
    }

    /** Build the label component bound to the plugin's locale service. */
    function createModelLabel(ctx) {
      return function ModelLabel(props) {
        const provider = props?.provider
        const model = props?.model
        const placement = props?.placement ?? 'trigger'
        const modelName = typeof model?.name === 'string' ? model.name : ''
        const badge = renderBadge(ctx, model)
        const hasProvider = provider !== null && provider !== undefined && typeof provider.name === 'string' && provider.name !== ''

        // Option rows are listed under a provider heading; repeating the
        // provider there would only crowd the model name.
        if (!hasProvider || placement === 'option') {
          return h('span', { className: 'dsh-mpl' },
            h('span', { className: 'dsh-mpl-model', key: 'model' }, modelName),
            badge,
          )
        }

        const firstParty = FIRST_PARTY.has(provider.id)
        return h('span', { className: 'dsh-mpl' },
          h('span', {
            className: 'dsh-mpl-provider',
            key: 'provider',
            'data-kind': firstParty ? 'first-party' : 'third-party',
            title: provider.name,
          }, provider.name),
          firstParty ? h('span', { className: 'dsh-mpl-sep', key: 'sep', 'aria-hidden': 'true' }, '·') : null,
          h('span', { className: 'dsh-mpl-model', key: 'model' }, modelName),
          badge,
        )
      }
    }

    /** Install the stylesheet for the lifetime of this plugin. */
    function installStyles() {
      if (typeof document === 'undefined') return () => {}
      const tag = document.createElement('style')
      tag.dataset.plugin = 'dsh-model-provider-label'
      tag.textContent = css
      document.head.appendChild(tag)
      return () => { tag.remove() }
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(installStyles, 'model-provider-label: styles')
        const ModelLabel = createModelLabel(ctx)
        ctx.effect(() => ctx.slots.inject(SLOT, () => ctx.slots.register({
          name: SLOT,
        }, ModelLabel)), 'model-provider-label: label')
      },
      /** Pure helpers exposed for tests; the renderer only uses inject/apply. */
      css,
      createModelLabel,
      FIRST_PARTY,
    }
  },
})
