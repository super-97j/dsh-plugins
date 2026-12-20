import { BookOpen } from 'lucide-react'
import { capture } from './capture.js'

interface SelectionActionProps {
  sessionId: string
  readText: () => string | null
  clearSelection: () => void
  dismiss: () => void
}

/** Secondary action inside the conversation selection pill: send the selected text to the dictionary. */
export function GlossarySelectionAction({ sessionId, readText, clearSelection, dismiss }: SelectionActionProps) {
  return (
    <button
      type="button"
      className="glossary-selection-action"
      onMouseDown={event => { event.preventDefault() }}
      onClick={() => {
        const text = readText()
        if (text === null || !text.trim()) { dismiss(); return }
        clearSelection()
        dismiss()
        void capture.start(sessionId, text)
      }}
    >
      <BookOpen size={14} aria-hidden />
      收进词典
    </button>
  )
}
