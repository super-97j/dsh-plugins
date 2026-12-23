/**
 * Host half of dsh-turn-speed.
 *
 * Registers the `turnSpeed` session projection: one reading for every completed
 * turn, folded from the committed session log. A turn can contain several model
 * steps (tool calls split it), so the speed is token-weighted:
 *
 *     output tokens over all timed steps / summed decode time
 *
 * where one step's decode time is the same window DSH's own session statistics
 * use: first token delta -> assembled assistant message. First-token waiting and
 * tool time are excluded. The turn's first-token latency is the first-step TTFT.
 */

/** Projection key and the persisted-state generation. */
export const TURN_SPEED_KEY = 'turnSpeed'
const STATE_VERSION = 4

/** A finite non-negative number, or null for anything else. */
function measure(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
}

/** A finite non-negative integer. */
function count(value) {
  const number = measure(value)
  return number === null ? 0 : Math.floor(number)
}

/** A plain record, or null. */
function record(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : null
}

/** The smallest schema seat the projection registry needs: it only calls `parse`. */
function schema(parse) {
  return { parse }
}

/** Whether one stream chunk carries a generated token (same test as DSH's own TTFT). */
export function isTokenDelta(chunk) {
  if (record(chunk) === null) return false
  switch (chunk.type) {
    case 'text-delta':
    case 'reasoning-delta':
      return typeof chunk.text === 'string' && chunk.text !== ''
    case 'tool-call-delta':
      return (typeof chunk.argumentsDelta === 'string' && chunk.argumentsDelta !== '')
        || chunk.name !== undefined
    default:
      return false
  }
}

/** First token time inside one packed delta run, rebuilt from time0 + dt gaps. */
function runFirstTokenTime(run) {
  if (run.type === 'tool-call-chunks' && run.name !== undefined) return run.time0
  const fragments = run.type === 'tool-call-chunks' ? run.args : run.texts
  if (!Array.isArray(fragments) || !Number.isFinite(run.time0)) return undefined
  let time = run.time0
  for (let index = 0; index < fragments.length; index += 1) {
    if (index > 0) time += Number.isFinite(run.dt?.[index - 1]) ? run.dt[index - 1] : 0
    if (typeof fragments[index] === 'string' && fragments[index] !== '') return time
  }
  return undefined
}

/**
 * Epoch ms of the first generated token in one settled `assistant/message`
 * stream, or null when the stream carries none. Mirrors DSH's own
 * `assistantStreamFirstTokenTime` so a turn's figure stays comparable with the
 * host's session statistics.
 */
export function streamFirstTokenTime(stream) {
  if (!Array.isArray(stream)) return null
  for (const entry of stream) {
    if (record(entry) === null) continue
    const time = entry.type === 'chunk'
      ? (Number.isFinite(entry.time) && isTokenDelta(entry.chunk) ? entry.time : undefined)
      : runFirstTokenTime(entry)
    if (time !== undefined && Number.isFinite(time)) return time
  }
  return null
}

/** Provider-reported output tokens of one assistant message, or null. */
function outputTokensOf(usage) {
  const bucket = record(usage)
  if (bucket === null) return null
  return measure(bucket.outputTokens)
}

/** An empty accumulator for one turn. */
function emptyTurn() {
  return {
    steps: 0,
    /** Every provider-reported output token in this turn. */
    tokens: 0,
    /** Output tokens on steps that also recorded a first token. */
    decodeTokens: 0,
    /** first token -> assembled assistant message, summed over those steps. */
    decodeMs: 0,
    /** Whole step span and tokens of every reporting step: the lower-bound fallback. */
    spanTokens: 0,
    spanMs: 0,
    /** Summed first-token latency over the steps that recorded one. */
    ttftSumMs: 0,
    /** Number of steps that recorded a first-token latency. */
    ttftCount: 0,
    /** First recorded step's first-token latency (kept for reference). */
    ttftFirstMs: null,
    /** Per-step first-token latency in ms, keyed by the step number. */
    stepTtfts: {},
    /** `turn/start` timestamp: the round begins when the model starts on the prompt. */
    startTime: null,
    /** `turn/end` timestamp; null while the turn is still running. */
    endTime: null,
  }
}

/** The empty fold state. */
function emptyState() {
  return { turns: {}, openStep: null }
}

/** Validate a persisted accumulator before it seeds a fold. */
function readTurn(value) {
  const cell = record(value)
  if (cell === null) throw new Error('turnSpeed: a turn accumulator is not an object')
  const stepTtfts = {}
  const storedStepTtfts = record(cell.stepTtfts)
  if (storedStepTtfts !== null) {
    for (const step of Object.keys(storedStepTtfts)) {
      const ms = measure(storedStepTtfts[step])
      if (ms !== null) stepTtfts[step] = ms
    }
  }
  return {
    steps: count(cell.steps),
    tokens: measure(cell.tokens) ?? 0,
    decodeTokens: measure(cell.decodeTokens) ?? 0,
    decodeMs: measure(cell.decodeMs) ?? 0,
    spanTokens: measure(cell.spanTokens) ?? 0,
    spanMs: measure(cell.spanMs) ?? 0,
    ttftSumMs: measure(cell.ttftSumMs) ?? 0,
    ttftCount: count(cell.ttftCount),
    ttftFirstMs: measure(cell.ttftFirstMs),
    stepTtfts,
    startTime: measure(cell.startTime),
    endTime: measure(cell.endTime),
  }
}

/** Validate persisted projection state. A malformed row is rejected and refolded. */
function readState(value) {
  const state = record(value)
  if (state === null) throw new Error('turnSpeed: state is not an object')
  const source = record(state.turns)
  if (source === null) throw new Error('turnSpeed: state.turns is not an object')
  const turns = {}
  for (const key of Object.keys(source)) turns[key] = readTurn(source[key])
  let openStep = null
  if (state.openStep !== null && state.openStep !== undefined) {
    const step = record(state.openStep)
    if (step === null || !Number.isFinite(step.turn) || !Number.isFinite(step.step)
      || !Number.isFinite(step.startTime)) {
      throw new Error('turnSpeed: openStep is malformed')
    }
    openStep = {
      turn: step.turn,
      step: step.step,
      startTime: step.startTime,
      firstTokenTime: measure(step.firstTokenTime),
    }
  }
  return { turns, openStep }
}

/**
 * Fold one committed session event into the per-turn accumulators.
 * Irrelevant events return the same state reference, so downstream work stays
 * quiet. The step boundary is closed by `assistant/message`, matching the
 * host's own statistics unit.
 */
export function foldEvent(state, event) {
  switch (event.type) {
    case 'turn/start': {
      const key = String(event.data.turn)
      const previous = state.turns[key] ?? emptyTurn()
      if (previous.startTime === event.time) return state
      return { ...state, turns: { ...state.turns, [key]: { ...previous, startTime: event.time } } }
    }
    case 'turn/end': {
      const key = String(event.data.turn)
      const previous = state.turns[key]
      if (previous === undefined || previous.endTime === event.time) return state
      return { ...state, turns: { ...state.turns, [key]: { ...previous, endTime: event.time } } }
    }
    case 'step/start':
      return {
        ...state,
        openStep: {
          turn: event.data.turn,
          step: event.data.step,
          startTime: event.time,
          firstTokenTime: null,
        },
      }
    case 'assistant/attempt': {
      const open = state.openStep
      if (open === null || open.turn !== event.data.turn || open.step !== event.data.step) return state
      if (open.firstTokenTime !== null) return state
      const first = streamFirstTokenTime(event.data.stream)
      if (first === null) return state
      return { ...state, openStep: { ...open, firstTokenTime: first } }
    }
    case 'assistant/message': {
      const open = state.openStep
      if (open === null || open.turn !== event.data.turn || open.step !== event.data.step) return state
      const key = String(event.data.turn)
      const previous = state.turns[key] ?? emptyTurn()
      const tokens = outputTokensOf(event.data.usage)
      const first = open.firstTokenTime ?? streamFirstTokenTime(event.data.stream)
      const stepMs = Math.max(0, event.time - open.startTime)
      const next = {
        ...previous,
        steps: previous.steps + 1,
        tokens: previous.tokens + (tokens ?? 0),
        spanMs: previous.spanMs + stepMs,
        spanTokens: previous.spanTokens + (tokens ?? 0),
      }
      if (first !== null) {
        const ttftMs = Math.max(0, first - open.startTime)
        next.ttftSumMs = previous.ttftSumMs + ttftMs
        next.ttftCount = previous.ttftCount + 1
        next.ttftFirstMs = previous.ttftFirstMs ?? ttftMs
        next.stepTtfts = { ...previous.stepTtfts, [String(open.step)]: ttftMs }
        if (tokens !== null) {
          next.decodeMs = previous.decodeMs + Math.max(0, event.time - first)
          next.decodeTokens = previous.decodeTokens + tokens
        }
      }
      return { ...state, openStep: null, turns: { ...state.turns, [key]: next } }
    }
    default:
      return state
  }
}

/** One accumulator becomes the display-facing reading. */
function readingOf(accumulator) {
  let tps = null
  let estimated = false
  let tokens = 0
  let windowMs = null
  if (accumulator.decodeMs > 0 && accumulator.decodeTokens > 0) {
    tokens = accumulator.decodeTokens
    windowMs = accumulator.decodeMs
    tps = (accumulator.decodeTokens * 1000) / accumulator.decodeMs
  } else if (accumulator.spanMs > 0 && accumulator.spanTokens > 0) {
    tokens = accumulator.spanTokens
    windowMs = accumulator.spanMs
    tps = (accumulator.spanTokens * 1000) / accumulator.spanMs
    estimated = true
  }
  // Whole-turn wall clock: from the turn's start to its end. This is the
  // "you sent a message, the assistant finished its reply" span, including
  // first-token wait and tool execution — the speed a user actually feels.
  const wallMs = accumulator.startTime !== null && accumulator.endTime !== null
    ? Math.max(0, accumulator.endTime - accumulator.startTime)
    : null
  const wallTps = wallMs !== null && wallMs > 0 && accumulator.tokens > 0
    ? (accumulator.tokens * 1000) / wallMs
    : null
  return {
    tps,
    estimated,
    tokens,
    windowMs,
    outputTokens: accumulator.tokens,
    // Average first-token latency across this turn's steps that recorded one.
    ttftMs: accumulator.ttftCount > 0 ? accumulator.ttftSumMs / accumulator.ttftCount : null,
    ttftFirstMs: accumulator.ttftFirstMs,
    ttftSteps: accumulator.ttftCount,
    stepTtfts: { ...accumulator.stepTtfts },
    steps: accumulator.steps,
    startTime: accumulator.startTime,
    endTime: accumulator.endTime,
    wallMs,
    wallTps,
  }
}

/** Build the client-facing view: one reading per turn number. */
export function projectView(state) {
  const turns = {}
  for (const key of Object.keys(state.turns)) {
    const accumulator = state.turns[key]
    turns[key] = readingOf(accumulator)
  }
  return { turns }
}

/** Validate the outgoing view. */
function readView(value) {
  const view = record(value)
  if (view === null) throw new Error('turnSpeed: view is not an object')
  const source = record(view.turns)
  if (source === null) throw new Error('turnSpeed: view.turns is not an object')
  const turns = {}
  for (const key of Object.keys(source)) {
    const item = record(source[key])
    if (item === null) throw new Error('turnSpeed: a turn reading is not an object')
    const stepTtfts = {}
    const storedStepTtfts = record(item.stepTtfts)
    if (storedStepTtfts !== null) {
      for (const step of Object.keys(storedStepTtfts)) {
        const ms = measure(storedStepTtfts[step])
        if (ms !== null) stepTtfts[step] = ms
      }
    }
    turns[key] = {
      tps: measure(item.tps),
      estimated: item.estimated === true,
      tokens: measure(item.tokens) ?? 0,
      windowMs: measure(item.windowMs),
      outputTokens: measure(item.outputTokens) ?? 0,
      ttftMs: measure(item.ttftMs),
      ttftFirstMs: measure(item.ttftFirstMs),
      ttftSteps: count(item.ttftSteps),
      stepTtfts,
      steps: count(item.steps),
      startTime: measure(item.startTime),
      endTime: measure(item.endTime),
      wallMs: measure(item.wallMs),
      wallTps: measure(item.wallTps),
    }
  }
  return { turns }
}

/** View memo: the same state object yields the same reference for stable comparisons. */
const views = new WeakMap()
function viewOf(state) {
  let view = views.get(state)
  if (view === undefined) {
    view = projectView(state)
    views.set(state, view)
  }
  return view
}

/** The session projection unit registered by this bundle. */
export const turnSpeedProjection = {
  key: TURN_SPEED_KEY,
  stateVersion: STATE_VERSION,
  stateSchema: schema(readState),
  init: () => emptyState(),
  apply: foldEvent,
  wire: {
    viewSchema: schema(readView),
    view: viewOf,
  },
}

export const inject = ['sessionProjections']

/** Register the per-turn speed projection. */
export function apply(ctx) {
  ctx.sessionProjections.register(turnSpeedProjection)
}
