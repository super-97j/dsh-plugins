import { GlossaryFloat } from './dictionary.js'
import { GlossarySelectionAction } from './selection.js'
import './dictionary.css'

declare const GLOSSARY_CSS: string

export const inject = ['slots']

export function apply(ctx: any) {
  ctx.effect(() => {
    const style = document.createElement('style')
    style.setAttribute('data-glossary', 'style')
    style.textContent = GLOSSARY_CSS
    document.head.appendChild(style)
    return () => style.remove()
  })

  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay',
    id: 'glossary-float',
    order: -46,
  }, function GlossaryOverlay() {
    return <GlossaryFloat />
  }))

  ctx.slots.inject('conversation.chat.selection-actions', () => ctx.slots.register({
    name: 'conversation.chat.selection-actions',
    id: 'glossary-capture',
    order: 20,
  }, function GlossarySelectionEntry(props: any) {
    return <GlossarySelectionAction {...props} />
  }))
}
