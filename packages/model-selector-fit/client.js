/**
 * Client half of dsh-model-selector-fit.
 *
 * The composer's model trigger is capped at 360px by the host stylesheet and
 * its reasoning-effort label has `flex-shrink: 1000`, so a long provider chip
 * plus model name truncates the name and pushes the selected effort out of
 * sight. This module only adds CSS: the trigger may grow to fit its content
 * (up to a comfortable cap) and the effort label stops shrinking first.
 * The host's own control-row measurement still collapses the seat to its icon
 * when the row genuinely cannot hold the text.
 */
window.__ModuleLoader__.load({
  id: 'dsh-model-selector-fit',
  factory() {
    const MODEL_SLOT = '[data-slot="conversation.input.model"]'
    const TRIGGER = `${MODEL_SLOT} button:has(> span [data-slot="conversation.input.model.label"])`

    const css = [
      `/* Let the model trigger grow enough to show the full model name and the selected reasoning effort. */`,
      `${TRIGGER}{max-width:560px}`,
      `/* The effort label is the selected level, not spare room: never let it be ellipsized first. */`,
      `${TRIGGER} > [class*="triggerEffort"]{flex-shrink:0}`,
    ].join('\n')

    /** Put the stylesheet in the document while this plugin is active. */
    function installStyles() {
      if (typeof document === 'undefined') return () => {}
      const tag = document.createElement('style')
      tag.dataset.plugin = 'dsh-model-selector-fit'
      tag.textContent = css
      document.head.appendChild(tag)
      return () => { tag.remove() }
    }

    return {
      inject: [],
      apply(ctx) {
        ctx.effect(installStyles, 'model-selector-fit: styles')
      },
      css,
    }
  },
})
