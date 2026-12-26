/**
 * Read the start time of every loaded turn from the current Chat snapshot.
 *
 * `ChatSnapshot.legacy` was removed; the timeline keeps the same information
 * on each TurnLocation's `turn/start` event.
 *
 * @param {{ timeline?: { turns?: Map<number, { turn?: number, start?: { time?: number } }> } } | null} snapshot
 * @returns {Map<number, number>}
 */
export function turnStartsFromSnapshot(snapshot) {
  const starts = new Map()
  const turns = snapshot?.timeline?.turns
  if (turns === null || turns === undefined || typeof turns.entries !== 'function') return starts
  for (const [key, turn] of turns.entries()) {
    const start = turn?.start?.time
    if (typeof start !== 'number' || !Number.isFinite(start)) continue
    const number = typeof turn?.turn === 'number' && Number.isFinite(turn.turn) ? turn.turn : key
    if (typeof number === 'number' && Number.isFinite(number)) starts.set(number, start)
  }
  return starts
}
