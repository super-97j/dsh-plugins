import { Wand2 } from 'lucide-react'
import { panelStore } from './store.js'

interface SelectionActionProps {
  sessionId: string
  readText: () => string | null
  clearSelection: () => void
  dismiss: () => void
}

/** Secondary action in the conversation selection pill: turn the selected wording into industry language. */
export function ProtermSelectionAction({ sessionId, readText, clearSelection, dismiss }: SelectionActionProps) {
  return (
    <button
      type="button"
      className="proterm-selection-action"
      onMouseDown={event => { event.preventDefault() }}
      onClick={() => {
        const value = readText()
        if (value === null || !value.trim()) { dismiss(); return }
        clearSelection()
        dismiss()
        panelStore.open({ sessionId, seedText: value.trim().slice(0, 2000), autoStart: true })
      }}
    >
      <Wand2 size={14} aria-hidden />
      翻成行话
    </button>
  )
}
