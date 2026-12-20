/**
 * Host-side session projection: per-turn and whole-session list-price cost
 * (CNY, DeepSeek official price with peak/off-peak; the small built-in table
 * for the other routed models), folded from the committed session log.
 *
 * The browser reads this view through `useProjection` — it never replays the
 * event log itself.
 */
import { costUsdOf, USD_CNY } from './usage.js'

export const SESSION_COST_KEY = 'channelManagerSessionCost'
const STATE_VERSION = 1

/** The smallest schema seat the projection registry needs: it only calls `parse`. */
function schema(parse) {
  return { parse }
}

function record(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : null
}

function nonNegative(value) {
  const number = Number(value)
  return Number.isFinite(number) && number >= 0 ? number : 0
}

function emptyTurn() {
  return { costCny: 0, calls: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, unpriced: 0, models: {} }
}

function emptyState() {
  return { provider: null, model: null, turns: {} }
}

function readModel(value) {
  const cell = record(value)
  if (cell === null) throw new Error('sessionCost: model is not an object')
  return {
    provider: typeof cell.provider === 'string' ? cell.provider : null,
    model: typeof cell.model === 'string' ? cell.model : null,
    costCny: nonNegative(cell.costCny),
    calls: nonNegative(cell.calls),
    input: nonNegative(cell.input),
    output: nonNegative(cell.output),
    cacheRead: nonNegative(cell.cacheRead),
    cacheWrite: nonNegative(cell.cacheWrite),
    unpriced: nonNegative(cell.unpriced),
  }
}

function readTurn(value) {
  const cell = record(value)
  if (cell === null) throw new Error('sessionCost: turn is not an object')
  const source = record(cell.models)
  if (source === null) throw new Error('sessionCost: turn.models is not an object')
  const models = {}
  for (const key of Object.keys(source)) models[key] = readModel(source[key])
  return {
    costCny: nonNegative(cell.costCny),
    calls: nonNegative(cell.calls),
    input: nonNegative(cell.input),
    output: nonNegative(cell.output),
    cacheRead: nonNegative(cell.cacheRead),
    cacheWrite: nonNegative(cell.cacheWrite),
    unpriced: nonNegative(cell.unpriced),
    models,
  }
}

/** Validate a persisted accumulator before it seeds a fold. */
function readState(value) {
  const state = record(value)
  if (state === null) throw new Error('sessionCost: state is not an object')
  const source = record(state.turns)
  if (source === null) throw new Error('sessionCost: state.turns is not an object')
  const turns = {}
  for (const key of Object.keys(source)) turns[key] = readTurn(source[key])
  return {
    provider: typeof state.provider === 'string' ? state.provider : null,
    model: typeof state.model === 'string' ? state.model : null,
    turns,
  }
}

/**
 * Fold one committed session event into the per-turn cost accumulators.
 * Irrelevant events return the same state reference, so downstream work stays
 * quiet.
 */
export function foldEvent(state, event) {
  if (record(event) === null) return state
  if (event.type === 'request/header') {
    const config = record(event.data?.header?.config)
    const provider = typeof config?.provider === 'string' ? config.provider : null
    const model = typeof config?.model === 'string' ? config.model : null
    if (provider === state.provider && model === state.model) return state
    return { ...state, provider, model }
  }
  if (event.type !== 'assistant/message') return state
  const usage = record(event.data?.usage)
  if (usage === null) return state
  const turn = Number(event.data?.turn)
  if (!Number.isFinite(turn)) return state

  const input = nonNegative(usage.inputTokens)
  const output = nonNegative(usage.outputTokens)
  const cacheRead = nonNegative(usage.cacheReadTokens)
  const cacheWrite = nonNegative(usage.cacheWriteTokens)
  const usd = costUsdOf(state.model, Number(event.time), usage)
  const costCny = usd === null ? 0 : usd * USD_CNY
  const unpriced = usd === null ? 1 : 0

  const key = String(turn)
  const previous = state.turns[key] ?? emptyTurn()
  const modelKey = `${state.provider ?? ''}::${state.model ?? ''}`
  const prevModel = previous.models[modelKey] ?? {
    provider: state.provider,
    model: state.model,
    costCny: 0, calls: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, unpriced: 0,
  }
  const nextModel = {
    ...prevModel,
    costCny: prevModel.costCny + costCny,
    calls: prevModel.calls + 1,
    input: prevModel.input + input,
    output: prevModel.output + output,
    cacheRead: prevModel.cacheRead + cacheRead,
    cacheWrite: prevModel.cacheWrite + cacheWrite,
    unpriced: prevModel.unpriced + unpriced,
  }
  const nextTurn = {
    costCny: previous.costCny + costCny,
    calls: previous.calls + 1,
    input: previous.input + input,
    output: previous.output + output,
    cacheRead: previous.cacheRead + cacheRead,
    cacheWrite: previous.cacheWrite + cacheWrite,
    unpriced: previous.unpriced + unpriced,
    models: { ...previous.models, [modelKey]: nextModel },
  }
  return { ...state, turns: { ...state.turns, [key]: nextTurn } }
}

function readingOf(accumulator) {
  const models = []
  for (const key of Object.keys(accumulator.models)) {
    const model = accumulator.models[key]
    models.push({
      provider: model.provider ?? '',
      model: model.model ?? '',
      costCny: model.costCny,
      calls: model.calls,
      input: model.input,
      output: model.output,
      cacheRead: model.cacheRead,
      cacheWrite: model.cacheWrite,
      unpriced: model.unpriced,
    })
  }
  return {
    costCny: accumulator.costCny,
    calls: accumulator.calls,
    input: accumulator.input,
    output: accumulator.output,
    cacheRead: accumulator.cacheRead,
    cacheWrite: accumulator.cacheWrite,
    unpriced: accumulator.unpriced,
    models,
  }
}

/** Build the client-facing view: per-turn readings plus the whole-session total. */
export function projectView(state) {
  const turns = {}
  const total = emptyTurn()
  for (const key of Object.keys(state.turns)) {
    const accumulator = state.turns[key]
    turns[key] = readingOf(accumulator)
    total.costCny += accumulator.costCny
    total.calls += accumulator.calls
    total.input += accumulator.input
    total.output += accumulator.output
    total.cacheRead += accumulator.cacheRead
    total.cacheWrite += accumulator.cacheWrite
    total.unpriced += accumulator.unpriced
    for (const modelKey of Object.keys(accumulator.models)) {
      const model = accumulator.models[modelKey]
      const previous = total.models[modelKey] ?? {
        provider: model.provider,
        model: model.model,
        costCny: 0, calls: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, unpriced: 0,
      }
      total.models[modelKey] = {
        ...previous,
        costCny: previous.costCny + model.costCny,
        calls: previous.calls + model.calls,
        input: previous.input + model.input,
        output: previous.output + model.output,
        cacheRead: previous.cacheRead + model.cacheRead,
        cacheWrite: previous.cacheWrite + model.cacheWrite,
        unpriced: previous.unpriced + model.unpriced,
      }
    }
  }
  return { total: readingOf(total), turns }
}

function readReading(value) {
  const cell = record(value)
  if (cell === null) throw new Error('sessionCost: reading is not an object')
  const models = Array.isArray(cell.models) ? cell.models : []
  return {
    costCny: nonNegative(cell.costCny),
    calls: nonNegative(cell.calls),
    input: nonNegative(cell.input),
    output: nonNegative(cell.output),
    cacheRead: nonNegative(cell.cacheRead),
    cacheWrite: nonNegative(cell.cacheWrite),
    unpriced: nonNegative(cell.unpriced),
    models: models.map(item => {
      const model = record(item)
      if (model === null) throw new Error('sessionCost: reading model is not an object')
      return {
        provider: typeof model.provider === 'string' ? model.provider : '',
        model: typeof model.model === 'string' ? model.model : '',
        costCny: nonNegative(model.costCny),
        calls: nonNegative(model.calls),
        input: nonNegative(model.input),
        output: nonNegative(model.output),
        cacheRead: nonNegative(model.cacheRead),
        cacheWrite: nonNegative(model.cacheWrite),
        unpriced: nonNegative(model.unpriced),
      }
    }),
  }
}

/** Validate the outgoing view. */
function readView(value) {
  const view = record(value)
  if (view === null) throw new Error('sessionCost: view is not an object')
  const source = record(view.turns)
  if (source === null) throw new Error('sessionCost: view.turns is not an object')
  const turns = {}
  for (const key of Object.keys(source)) turns[key] = readReading(source[key])
  return { total: readReading(view.total), turns }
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
export const sessionCostProjection = {
  key: SESSION_COST_KEY,
  stateVersion: STATE_VERSION,
  stateSchema: schema(readState),
  init: () => emptyState(),
  apply: foldEvent,
  wire: {
    viewSchema: schema(readView),
    view: viewOf,
  },
}
