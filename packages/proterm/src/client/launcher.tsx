import { Wand2 } from 'lucide-react'
import { panelStore } from './store.js'

interface LauncherProps {
  sessionId: string
}

/** Compact control in the composer toolbar. Opens the same panel used by the selection action. */
export function ProtermLauncher({ sessionId }: LauncherProps) {
  return (
    <button
      type="button"
      className="proterm-launcher"
      aria-label="打开行话：把大白话翻成专业表达"
      aria-haspopup="dialog"
      title="行话：把大白话翻成专业表达"
      onClick={() => panelStore.open({ sessionId })}
    >
      <Wand2 size={14} aria-hidden />
      <span>行话</span>
    </button>
  )
}
