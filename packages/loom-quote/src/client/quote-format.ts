/** Saved quotes taken from code blocks or ASCII diagrams must keep their columns. */
export function isPreformattedQuote(text: string): boolean {
  if (!text || !text.includes('\n')) return false
  if (/[┌┐└┘├┤┬┴┼─━│┃↓↑→←]/.test(text)) return true
  if (text.includes('\t')) return true
  const lines = text.split('\n')
  if (lines.filter(line => /^(?: {2,}|\t)/.test(line)).length >= 2) return true
  return /\S {2,}\S/.test(text)
}
