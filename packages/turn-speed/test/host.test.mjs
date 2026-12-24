import test from 'node:test'
import assert from 'node:assert/strict'
import {
  TURN_SPEED_KEY,
  apply,
  foldEvent,
  projectView,
  streamFirstTokenTime,
  streamPhaseTimings,
  turnSpeedProjection,
} from '../index.js'

let seq = 0
const ev = (type, data, time) => ({ type, seq: ++seq, time, data })

const stepStart = (turn, step, time) => ev('step/start', { turn, step }, time)
const attempt = (turn, step, stream) => ev('assistant/attempt', { turn, step, stream }, 0)
const message = (turn, step, time, id, outputTokens) => ev('assistant/message', {
  turn,
  step,
  message: { id, role: 'assistant', content: [] },
  stream: [],
  ...(outputTokens === undefined ? {} : { usage: { inputTokens: 10, outputTokens } }),
}, time)

function run(events) {
  let state = turnSpeedProjection.init()
  for (const event of events) state = foldEvent(state, event)
  return { state, view: projectView(state) }
}

test('streamFirstTokenTime: raw deltas skip non-token chunks and empty deltas', () => {
  const stream = [
    { type: 'chunk', time: 100, chunk: { type: 'block-start', index: 0, blockType: 'text' } },
    { type: 'chunk', time: 150, chunk: { type: 'text-delta', index: 0, text: '' } },
    { type: 'chunk', time: 260, chunk: { type: 'text-delta', index: 0, text: 'hi' } },
    { type: 'chunk', time: 300, chunk: { type: 'text-delta', index: 0, text: ' there' } },
  ]
  assert.equal(streamFirstTokenTime(stream), 260)
})

test('streamFirstTokenTime: packed runs add dt gaps and skip empty fragments', () => {
  const stream = [{
    type: 'reasoning-chunks',
    time0: 1000,
    index: 0,
    dt: [100, 50, 25],
    texts: ['', '', 'x', 'y'],
  }]
  assert.equal(streamFirstTokenTime(stream), 1150)

  const tool = [{
    type: 'tool-call-chunks',
    time0: 900,
    index: 1,
    id: 'c1',
    name: 'search',
    dt: [10],
    args: ['{'],
  }]
  assert.equal(streamFirstTokenTime(tool), 900)
})

test('streamPhaseTimings: reasoning and output spans are measured from token timestamps', () => {
  const stream = [
    { type: 'chunk', time: 900, chunk: { type: 'block-start', index: 0, blockType: 'reasoning' } },
    { type: 'chunk', time: 1000, chunk: { type: 'reasoning-delta', index: 0, text: '想' } },
    { type: 'reasoning-chunks', time0: 1100, index: 0, dt: [100], texts: ['一', '想'] },
    { type: 'chunk', time: 1300, chunk: { type: 'block-start', index: 1, blockType: 'text' } },
    { type: 'text-chunks', time0: 1400, index: 1, dt: [50], texts: ['答', '案'] },
    { type: 'chunk', time: 1600, chunk: { type: 'tool-call-delta', index: 2, id: 'c1', name: 'search', argumentsDelta: '' } },
    { type: 'chunk', time: 1700, chunk: { type: 'block-end', index: 2, block: { type: 'tool-call', callId: 'c1', name: 'search', argsRaw: '{}' } } },
  ]
  assert.deepEqual(streamPhaseTimings(stream, 1800), { thinkMs: 200, outputMs: 400 })
  assert.deepEqual(streamPhaseTimings([
    { type: 'reasoning-chunks', time0: 1000, index: 0, dt: [100, 50], texts: ['', 'a', 'b'] },
  ], 1500), { thinkMs: 50, outputMs: null })
  assert.deepEqual(streamPhaseTimings([
    { type: 'text-chunks', time0: 1000, index: 0, dt: [500], texts: ['a', 'b'] },
  ], 1700), { thinkMs: null, outputMs: 700 })
})

test('streamPhaseTimings: alternating phases are summed per contiguous run', () => {
  const stream = [
    { type: 'chunk', time: 1000, chunk: { type: 'reasoning-delta', index: 0, text: 'a' } },
    { type: 'chunk', time: 1200, chunk: { type: 'reasoning-delta', index: 0, text: 'b' } },
    { type: 'chunk', time: 1300, chunk: { type: 'text-delta', index: 1, text: 'x' } },
    { type: 'chunk', time: 1400, chunk: { type: 'text-delta', index: 1, text: 'y' } },
    { type: 'chunk', time: 1500, chunk: { type: 'reasoning-delta', index: 2, text: 'c' } },
    { type: 'chunk', time: 1600, chunk: { type: 'reasoning-delta', index: 2, text: 'd' } },
    { type: 'chunk', time: 1700, chunk: { type: 'text-delta', index: 3, text: 'z' } },
  ]
  assert.deepEqual(streamPhaseTimings(stream, 1800), { thinkMs: 300, outputMs: 200 })
})

test('a settled step records its thinking and output durations per step', () => {
  const stream = [
    { type: 'chunk', time: 1200, chunk: { type: 'reasoning-delta', index: 0, text: '想' } },
    { type: 'chunk', time: 1800, chunk: { type: 'reasoning-delta', index: 0, text: '一' } },
    { type: 'chunk', time: 2000, chunk: { type: 'text-delta', index: 1, text: '答' } },
    { type: 'chunk', time: 2200, chunk: { type: 'text-delta', index: 1, text: '案' } },
  ]
  const { state, view } = run([
    stepStart(1, 1, 1000),
    ev('assistant/message', {
      turn: 1,
      step: 1,
      message: { id: 'm1', role: 'assistant', content: [] },
      stream,
      usage: { inputTokens: 1, outputTokens: 50 },
    }, 2500),
  ])
  assert.equal(view.turns['1'].stepTtfts['1'], 200)
  assert.equal(view.turns['1'].stepThinkMs['1'], 600)
  assert.equal(view.turns['1'].stepOutputMs['1'], 500)
  // Per-step phase maps survive persisted-state and wire validation.
  const stateRoundTrip = turnSpeedProjection.stateSchema.parse(JSON.parse(JSON.stringify(state)))
  assert.deepEqual(stateRoundTrip, state)
  const viewRoundTrip = turnSpeedProjection.wire.viewSchema.parse(JSON.parse(JSON.stringify(view)))
  assert.deepEqual(viewRoundTrip, view)
})

test('a single-step turn uses first token -> message as its decode window', () => {
  const { state, view } = run([
    stepStart(1, 1, 1000),
    attempt(1, 1, [{ type: 'chunk', time: 1200, chunk: { type: 'text-delta', index: 0, text: 'A' } }]),
    message(1, 1, 2700, 'm1', 100),
  ])
  const reading = view.turns['1']
  assert.equal(reading.ttftMs, 200)
  assert.equal(reading.windowMs, 1500)
  assert.equal(reading.tokens, 100)
  assert.equal(reading.tps, (100 * 1000) / 1500)
  assert.equal(reading.estimated, false)
  assert.equal(state.openStep, null)
})

test('multi-step turns weight by tokens and exclude the gap between steps', () => {
  const { view } = run([
    stepStart(1, 1, 0),
    attempt(1, 1, [{ type: 'chunk', time: 100, chunk: { type: 'text-delta', index: 0, text: 'a' } }]),
    message(1, 1, 1100, 'm1', 100),
    stepStart(1, 2, 5000),
    attempt(1, 2, [{ type: 'chunk', time: 5300, chunk: { type: 'text-delta', index: 0, text: 'b' } }]),
    message(1, 2, 5800, 'm2', 50),
  ])
  const reading = view.turns['1']
  assert.equal(reading.steps, 2)
  assert.equal(reading.tokens, 150)
  assert.equal(reading.windowMs, 1000 + 500)
  assert.equal(reading.tps, 100)
  // Step one waited 100 ms, step two 300 ms -> the turn's average is 200 ms.
  assert.equal(reading.ttftMs, 200)
  assert.equal(reading.ttftFirstMs, 100)
  assert.equal(reading.ttftSteps, 2)
  assert.deepEqual(reading.stepTtfts, { 1: 100, 2: 300 })
})

test('the first token can come from the settled message stream when no attempt exists', () => {
  const stream = [{
    type: 'reasoning-chunks',
    time0: 200,
    index: 0,
    dt: [100, 100],
    texts: ['', 'a', 'b'],
  }]
  const { state, view } = run([
    stepStart(1, 1, 0),
    ev('assistant/message', {
      turn: 1,
      step: 1,
      message: { id: 'm1', role: 'assistant', content: [] },
      stream,
      usage: { inputTokens: 1, outputTokens: 50 },
    }, 800),
  ])
  assert.equal(streamFirstTokenTime(stream), 300)
  assert.equal(state.openStep, null)
  assert.equal(view.turns['1'].ttftMs, 300)
  assert.equal(view.turns['1'].windowMs, 500)
  assert.equal(view.turns['1'].tps, 100)
})

test('no first token falls back to the whole-step span and is marked estimated', () => {
  const { view } = run([
    stepStart(1, 1, 1000),
    message(1, 1, 3000, 'm1', 10),
  ])
  assert.equal(view.turns['1'].estimated, true)
  assert.equal(view.turns['1'].ttftMs, null)
  assert.equal(view.turns['1'].windowMs, 2000)
  assert.equal(view.turns['1'].tps, 5)
})

test('a step without reported usage contributes time but no tokens', () => {
  const { view } = run([
    stepStart(1, 1, 1000),
    message(1, 1, 2000, 'm1'),
    stepStart(1, 2, 3000),
    attempt(1, 2, [{ type: 'chunk', time: 3100, chunk: { type: 'text-delta', index: 0, text: 'x' } }]),
    message(1, 2, 3600, 'm2', 20),
  ])
  const reading = view.turns['1']
  assert.equal(reading.steps, 2)
  assert.equal(reading.tokens, 20)
  assert.equal(reading.ttftMs, 100)
  assert.equal(reading.windowMs, 500)
  assert.equal(reading.tps, 40)
})

test('turn boundaries record the wall clock; unrelated events are ignored', () => {
  const initial = turnSpeedProjection.init()
  assert.equal(foldEvent(initial, message(1, 1, 100, 'm1', 10)), initial)
  assert.equal(foldEvent(initial, ev('turn/end', { turn: 1, reason: { kind: 'completed' } }, 100)), initial)

  const opened = foldEvent(initial, ev('turn/start', { turn: 1 }, 1000))
  assert.equal(opened.turns['1'].startTime, 1000)
  assert.equal(opened.turns['1'].endTime, null)
  const ended = foldEvent(opened, ev('turn/end', { turn: 1, reason: { kind: 'completed' } }, 5000))
  assert.equal(ended.turns['1'].endTime, 5000)
  assert.equal(foldEvent(ended, ev('turn/end', { turn: 1, reason: { kind: 'completed' } }, 5000)), ended)

  const open = foldEvent(initial, stepStart(1, 1, 0))
  assert.equal(foldEvent(open, message(1, 2, 100, 'm1', 10)), open)
})

test('the whole-turn average divides all output tokens by the turn wall time', () => {
  const { view } = run([
    ev('turn/start', { turn: 1 }, 1000),
    stepStart(1, 1, 1100),
    attempt(1, 1, [{ type: 'chunk', time: 1300, chunk: { type: 'text-delta', index: 0, text: 'A' } }]),
    message(1, 1, 2800, 'm1', 100),
    ev('turn/end', { turn: 1, reason: { kind: 'completed' } }, 5200),
  ])
  const reading = view.turns['1']
  assert.equal(reading.startTime, 1000)
  assert.equal(reading.endTime, 5200)
  assert.equal(reading.wallMs, 4200)
  assert.equal(reading.wallTps, (100 * 1000) / 4200)
  assert.equal(reading.tps, (100 * 1000) / 1500)
})

test('an open turn exposes its start time before any step settles', () => {
  const { view } = run([
    ev('turn/start', { turn: 3 }, 9000),
    stepStart(3, 1, 9100),
  ])
  assert.equal(view.turns['3'].startTime, 9000)
  assert.equal(view.turns['3'].endTime, null)
  assert.equal(view.turns['3'].wallTps, null)
  assert.equal(view.turns['3'].steps, 0)
  // The step in flight is exposed too, so the client can start timing its
  // TTFT from the request start before the first token arrives.
  assert.deepEqual(view.openStep, { turn: 3, step: 1, startTime: 9100, firstTokenTime: null })
})

test('the open step clears from the view once its assistant message settles', () => {
  const { view } = run([
    ev('turn/start', { turn: 3 }, 9000),
    stepStart(3, 1, 9100),
    message(3, 1, 12000, 'm1', 100),
  ])
  assert.equal(view.openStep, null)
  assert.equal(view.turns['3'].steps, 1)
})

test('the persisted state and outgoing view round-trip through their schema seats', () => {
  const { state, view } = run([
    ev('turn/start', { turn: 1 }, 900),
    stepStart(1, 1, 1000),
    attempt(1, 1, [{ type: 'chunk', time: 1200, chunk: { type: 'text-delta', index: 0, text: 'A' } }]),
    message(1, 1, 2700, 'm1', 100),
    ev('turn/end', { turn: 1, reason: { kind: 'completed' } }, 3200),
  ])
  const roundTripped = turnSpeedProjection.stateSchema.parse(JSON.parse(JSON.stringify(state)))
  assert.deepEqual(roundTripped, state)
  const wire = turnSpeedProjection.wire.viewSchema.parse(JSON.parse(JSON.stringify(view)))
  assert.deepEqual(wire, view)
  assert.equal(view.turns['1'].wallMs, 2300)
  assert.equal(view.turns['1'].wallTps, (100 * 1000) / 2300)
  assert.deepEqual(view.turns['1'].stepTtfts, { 1: 200 })
  assert.throws(() => turnSpeedProjection.stateSchema.parse({ turns: null }))
  assert.equal(turnSpeedProjection.key, TURN_SPEED_KEY)

  // A persisted accumulator from before per-step TTFT existed still parses.
  const legacyState = JSON.parse(JSON.stringify(state))
  delete legacyState.turns['1'].stepTtfts
  delete legacyState.turns['1'].stepThinkMs
  delete legacyState.turns['1'].stepOutputMs
  const parsedLegacy = turnSpeedProjection.stateSchema.parse(legacyState).turns['1']
  assert.deepEqual(parsedLegacy.stepTtfts, {})
  assert.deepEqual(parsedLegacy.stepThinkMs, {})
  assert.deepEqual(parsedLegacy.stepOutputMs, {})
})

test('apply registers the projection on the sessionProjections service', () => {
  let registered
  apply({
    sessionProjections: {
      register(definition) { registered = definition },
    },
  })
  assert.equal(registered.key, 'turnSpeed')
  assert.equal(registered.stateVersion, 5)
  assert.equal(typeof registered.apply, 'function')
  assert.equal(typeof registered.wire.view, 'function')
})
