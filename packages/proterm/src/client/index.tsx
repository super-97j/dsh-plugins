import { ProtermLauncher } from './launcher.js'
import { ProtermPanel } from './panel.js'
import { ProtermSelectionAction } from './selection.js'
import { ProtermFloatingSelection } from './floating-selection.js'
import './proterm.css'

declare const PROTERM_CSS: string

export const inject = ['slots']

export function apply(ctx: any) {
  ctx.effect(() => {
    const style = document.createElement('style')
    style.setAttribute('data-proterm', 'style')
    style.textContent = PROTERM_CSS
    document.head.appendChild(style)
    return () => style.remove()
  })

  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay',
    id: 'proterm-panel',
    order: 60,
  }, function ProtermOverlay() {
    return (
      <>
        <ProtermFloatingSelection />
        <ProtermPanel />
      </>
    )
  }))

  ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
    name: 'conversation.input.left',
    id: 'proterm-launcher',
    order: 30,
  }, function ProtermLauncherEntry(props: any) {
    return <ProtermLauncher sessionId={props.sessionId} useInput={props.useInput} />
  }))

  ctx.slots.inject('conversation.chat.selection-actions', () => ctx.slots.register({
    name: 'conversation.chat.selection-actions',
    id: 'proterm-selection',
    order: 30,
  }, function ProtermSelectionEntry(props: any) {
    return <ProtermSelectionAction {...props} sessionId={props.sessionId} />
  }))
}
