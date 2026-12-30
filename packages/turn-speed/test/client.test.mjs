import test from 'node:test'
import assert from 'node:assert/strict'

let definition
globalThis.window = {
  __ModuleLoader__: {
    load(value) { definition = value },
  },
}
await import('../client.js')

const hookStores = {
  badge: { states: [], index: 0 },
  live: { states: [], index: 0 },
}
let activeStore = hookStores.badge

const fakeReact = {
  useRef(initial) {
    return { current: initial }
  },
  useState(initial) {
    const store = activeStore
    const index = store.index++
    if (!(index in store.states)) {
      store.states[index] = typeof initial === 'function' ? initial() : initial
    }
    return [store.states[index], value => {
      store.states[index] = typeof value === 'function' ? value(store.states[index]) : value
    }]
  },
  useEffect() {},
  createElement(type, props, ...children) {
    return { type, props: props ?? {}, children: children.flat(Infinity) }
  },
}

const plugin = definition.factory(name => {
  if (name === 'react') return fakeReact
  throw new Error(`unexpected require: ${name}`)
})

function translate(dict) {
  return (key, params = {}) => (dict[key] ?? key).replace(/\{(\w+)\}/g, (_, name) => String(params[name]))
}

let component
let liveComponent
let ttftComponent
let localeDicts

function render(reading, { dict = localeDicts.zh, turn = 1 } = {}) {
  activeStore = hookStores.badge
  activeStore.index = 0
  const view = reading === null ? null : { turns: { [turn]: reading } }
  return component({
    t: translate(dict),
    turn: { turn },
    seq: 42,
    useProjection(_key, select) { return select(view) },
  })
}

function collectText(node) {
  if (node === null || node === undefined) return ''
  if (typeof node === 'string') return node
  if (Array.isArray(node)) return node.map(collectText).join(' ')
  return node.children.map(collectText).join(' ')
}

test('the client module registers its loader id and both slot entries', () => {
  assert.equal(definition.id, 'dsh-turn-speed')
  assert.deepEqual(plugin.inject, ['slots', 'locale'])

  const slotNames = []
  const registrations = []
  let dictionaries
  const ctx = {
    effect(run) { const dispose = run(); assert.equal(typeof dispose, 'function'); return dispose },
    locale: {
      register(ns, value) {
        dictionaries = { ns, value }
        return () => {}
      },
    },
    slots: {
      inject(name, run) { slotNames.push(name); return run() },
      register(options, value) { registrations.push({ options, component: value }); return () => {} },
    },
  }
  plugin.apply(ctx)
  assert.deepEqual(slotNames, ['conversation.chat.turnTail', 'conversation.composer.dock', 'conversation.composer.dock'])
  assert.equal(registrations.length, 3)
  const tail = registrations.find(entry => entry.options.id === 'turn-speed')
  const live = registrations.find(entry => entry.options.id === 'turn-speed-live')
  const ttft = registrations.find(entry => entry.options.id === 'turn-speed-ttft')
  assert.equal(tail.options.name, 'conversation.chat.turnTail')
  assert.equal(tail.options.locale, 'turnSpeed')
  assert.equal(live.options.name, 'conversation.composer.dock')
  assert.equal(live.options.order, 2)
  assert.equal(live.options.locale, 'turnSpeed')
  assert.equal(ttft.options.name, 'conversation.composer.dock')
  assert.equal(ttft.options.order, 3)
  assert.equal(ttft.options.locale, 'turnSpeed')
  component = tail.component
  liveComponent = live.component
  ttftComponent = ttft.component
  assert.equal(dictionaries.ns, 'turnSpeed')
  assert.equal(typeof dictionaries.value.zh.label, 'string')
  assert.equal(typeof dictionaries.value.en.speed, 'string')
  assert.equal(typeof dictionaries.value.zh['live.title'], 'string')
  localeDicts = dictionaries.value
})

test('screen numbers are formatted consistently', () => {
  assert.equal(plugin.formatSpeed(9.44), '9.4')
  assert.equal(plugin.formatSpeed(9.46), '9.5')
  assert.equal(plugin.formatSpeed(10.2), '10.2')
  assert.equal(plugin.formatSpeed(96.4), '96.4')
  assert.equal(plugin.formatSpeed(132.8), '133')
  assert.equal(plugin.formatCount(1234567), '1,234,567')
  assert.equal(plugin.formatSeconds(500), '0.50')
  assert.equal(plugin.formatSeconds(12800), '12.8')
  assert.equal(plugin.formatTtft(820), '0.82s')
  assert.equal(plugin.formatTtft(12800), '12.8s')
})

const settledReading = {
  tps: 96.4, estimated: false, tokens: 1234, windowMs: 12800,
  outputTokens: 1234, ttftMs: 820, ttftFirstMs: 600, ttftSteps: 2, steps: 2,
  startTime: 1000, endTime: 43000, wallMs: 42000, wallTps: 1234000 / 42000,
}

test('a finished turn headlines the whole-turn model speed (decode time only)', () => {
  activeStore = hookStores.badge
  activeStore.index = 0
  const out = render(settledReading)
  assert.equal(out.props['data-turn-speed'], 'exact')
  assert.match(out.props.className, /dsh-turn-speed-root/)
  const button = out.children[0]
  assert.equal(button.type, 'button')
  assert.equal(button.props['aria-expanded'], false)
  assert.equal(button.props['aria-controls'], 'dsh-turn-speed-details-42')
  assert.match(button.props.title, /本轮均速 96\.4 tok\/s（模型速度）/)
  assert.match(button.props.title, /1,234 计入速度的输出 tokens ÷ 12\.8 秒模型解码时间/)
  assert.match(button.props.title, /整轮用时 42\.0 秒（含首字等待与工具调用，不计入速度）/)
  assert.match(button.props.title, /首字延迟 0\.82 秒/)
  assert.match(button.props.title, /共 2 步/)
  assert.match(button.props.title, /点击展开速度明细/)
  const text = collectText(out)
  assert.match(text, /本轮均速/)
  assert.match(text, /96\.4 tok\/s/)
  assert.equal(out.children[1], null)
})

test('clicking expands a details panel with whole-turn and decode readings', () => {
  activeStore = hookStores.badge
  activeStore.index = 0
  const before = render(settledReading)
  before.children[0].props.onClick()
  const out = render(settledReading)
  assert.equal(out.children[0].props['aria-expanded'], true)
  const panel = out.children[1]
  assert.equal(panel.props.id, 'dsh-turn-speed-details-42')
  const text = collectText(panel)
  assert.match(text, /计入速度的输出 tokens/)
  assert.match(text, /1,234/)
  assert.match(text, /模型解码时间/)
  assert.match(text, /12\.8 秒/)
  assert.match(text, /整轮用时（含等待与工具）/)
  assert.match(text, /42\.0 秒/)
  assert.match(text, /首字延迟/)
  assert.match(text, /0\.82 秒/)
  assert.match(text, /平均首字延迟/)
  assert.match(text, /第一步首字延迟/)
  assert.match(text, /0\.60 秒/)
  assert.match(text, /模型步数/)
  assert.match(text, /口径：/)
})

test('a reading without a wall clock falls back to the decode average', () => {
  activeStore = hookStores.badge
  activeStore.index = 0
  const out = render({
    tps: 42.4, estimated: true, tokens: 212, windowMs: 5000,
    outputTokens: 250, ttftMs: null, steps: 1,
    startTime: null, endTime: null, wallMs: null, wallTps: null,
  })
  assert.equal(out.props['data-turn-speed'], 'estimated')
  const button = out.children[0]
  assert.match(collectText(button), /≈42\.4 tok\/s/)
  assert.doesNotMatch(button.props.title, /整轮用时/)
  assert.match(button.props.title, /212 计入速度的输出 tokens ÷ 5\.00 秒模型解码时间/)
})

test('no reading, or an unknown turn, renders nothing', () => {
  activeStore = hookStores.badge
  activeStore.index = 0
  assert.equal(render(null), null)
  const other = component({
    t: key => key,
    turn: { turn: 7 },
    seq: 1,
    useProjection: (_k, select) => select({ turns: { 1: settledReading } }),
  })
  assert.equal(other, null)
})

function snapshotFromNodes(nodes) {
  const map = new Map(nodes.map((node, index) => [`n${index}`, node]))
  return {
    order: [...map.keys()],
    nodes: {
      get(key) { return map.get(key) },
      values() { return map.values() },
    },
  }
}

function openTurnLocation(turn = 2, startTime = 10000, stepStartTime = null) {
  return {
    kind: 'step',
    turn: { turn, status: 'open', start: { time: startTime }, steps: [] },
    ...(stepStartTime === null ? {} : { step: { start: { time: stepStartTime } } }),
  }
}

function runningAssistant({ blocks, time = 10000, turn = 2, step = 3, usage, stepStartTime = null }) {
  const data = { status: 'running', turn, step, time, blocks }
  if (usage !== undefined) data.usage = usage
  return { kind: 'assistant-step', data, location: openTurnLocation(turn, 10000, stepStartTime) }
}

function fakeArgs(fields) {
  return {
    keys() { return Object.keys(fields) },
    text(key) { return typeof fields[key] === 'string' ? fields[key] : undefined },
    value(key) { return typeof fields[key] === 'string' ? undefined : fields[key] },
  }
}

function preparingTool({ name = 'search', fields = {}, time = 10000, turn = 2, step = 3 }) {
  return {
    kind: 'tool-call',
    data: {
      root: {
        phase: 'preparing', callId: 'call-1', name, turn, step, time, subCalls: [], args: fakeArgs(fields),
      },
    },
  }
}

const openView = {
  turns: {
    2: {
      tps: null, estimated: false, tokens: 100, windowMs: 1000, outputTokens: 100,
      ttftMs: 800, ttftFirstMs: 800, ttftSteps: 1,
      steps: 1, startTime: 10000, endTime: null, wallMs: null, wallTps: null,
    },
  },
}

test('the live reading is the whole-turn model speed: tokens ÷ model decode time', () => {
  const snapshot = snapshotFromNodes([
    runningAssistant({
      time: 10000,
      blocks: [{ kind: 'text', text: 'hello' }, { kind: 'reasoning', text: '你好' }],
    }),
  ])
  const live = plugin.readLiveReading(snapshot, openView, 12000)
  assert.ok(live !== null)
  assert.equal(live.turn, 2)
  assert.equal(live.step, 3)
  assert.equal(live.streaming, true)
  assert.equal(live.elapsedMs, 2000)
  assert.equal(live.baseTokens, 100)
  assert.equal(live.baseMs, 1000)
  assert.equal(live.baseSteps, 1)
  // round(5 / 3.5 + 2) = 3
  assert.equal(live.liveTokens, 3)
  assert.equal(live.reported, false)
  assert.equal(live.totalTokens, 103)
  assert.equal(live.totalMs, 3000)
  assert.equal(live.tps, (103 * 1000) / 3000)
})

test('between steps the settled model average stays visible, unchanged by tool time', () => {
  // No running assistant-step: e.g. a tool is executing. Tool time is not
  // model decode time, so the settled average stays exactly as it was.
  const snapshot = snapshotFromNodes([{ kind: 'tool-call', data: { root: { phase: 'start' } }, location: openTurnLocation(2) }])
  const live = plugin.readLiveReading(snapshot, openView, 15000)
  assert.ok(live !== null)
  assert.equal(live.streaming, false)
  assert.equal(live.liveTokens, 0)
  assert.equal(live.totalTokens, 100)
  assert.equal(live.elapsedMs, 0)
  assert.equal(live.totalMs, 1000)
  assert.equal(live.tps, (100 * 1000) / 1000)
})

test('the turn number can come from the host projection alone', () => {
  const snapshot = snapshotFromNodes([{ kind: 'user', data: {} }])
  const live = plugin.readLiveReading(snapshot, openView, 12000)
  assert.ok(live !== null)
  assert.equal(live.turn, 2)
  assert.equal(live.elapsedMs, 0)
  assert.equal(live.tps, (100 * 1000) / 1000)
})

test('a provider-reported usage chunk is preferred over the character estimate', () => {
  const snapshot = snapshotFromNodes([
    runningAssistant({ time: 10000, blocks: [{ kind: 'text', text: 'hello' }], usage: { outputTokens: 41 } }),
  ])
  const live = plugin.readLiveReading(snapshot, openView, 12000)
  assert.equal(live.liveTokens, 41)
  assert.equal(live.reported, true)
  assert.equal(live.totalTokens, 141)
  assert.equal(live.totalMs, 3000)
  assert.equal(live.tps, (141 * 1000) / 3000)
})

test('streaming tool-call arguments count toward the turn', () => {
  const snapshot = snapshotFromNodes([
    preparingTool({ name: 'search', fields: { q: 'hello' }, time: 10000 }),
  ])
  const live = plugin.readLiveReading(snapshot, openView, 12000)
  assert.ok(live !== null)
  // 'search' (6) + 'q' (1) + 'hello' (5) = 12 ASCII -> round(12 / 3.5) = 3
  assert.equal(live.liveTokens, 3)
  assert.equal(live.reported, false)
  assert.equal(live.totalTokens, 103)
  // A dispatched tool is not model generation: the live number stays for the
  // whole turn but adds no tokens and no decode time.
  const dispatched = snapshotFromNodes([{
    kind: 'tool-call',
    data: { root: { ...snapshot.nodes.get('n0').data.root, phase: 'start', argsRaw: '{"q":"hello"}' } },
  }])
  const waiting = plugin.readLiveReading(dispatched, openView, 12000)
  assert.equal(waiting.streaming, false)
  assert.equal(waiting.liveTokens, 0)
  assert.equal(waiting.totalTokens, 100)
  assert.equal(waiting.totalMs, 1000)
})

test('text and tool-call arguments of one step add up; a settled step is not counted twice', () => {
  const snapshot = snapshotFromNodes([
    {
      kind: 'assistant-step',
      data: {
        status: 'running', turn: 2, step: 3, time: 10000,
        blocks: [{ kind: 'text', text: 'hi' }, { kind: 'tool-call', name: 'search', argsRaw: '' }],
      },
    },
    preparingTool({ name: 'x', fields: { a: 'bc' }, time: 10000 }),
  ])
  const live = plugin.readLiveReading(snapshot, openView, 12000)
  // 'hi' (2) + 'x' (1) + 'a' (1) + 'bc' (2) = 6 ASCII -> round(6 / 3.5) = 2
  assert.equal(live.chars, 6)
  assert.equal(live.liveTokens, 2)
  assert.equal(live.totalTokens, 102)

  const settledSnapshot = snapshotFromNodes([
    { kind: 'assistant-step', data: { status: 'settled', turn: 2, step: 3, time: 10000, blocks: [] } },
    preparingTool({ name: 'search', fields: { q: 'hello' }, time: 10000 }),
  ])
  const settledLive = plugin.readLiveReading(settledSnapshot, openView, 12000)
  assert.equal(settledLive.streaming, false)
  assert.equal(settledLive.liveTokens, 0)
  assert.equal(settledLive.totalTokens, 100)
  assert.equal(settledLive.totalMs, 1000)
})

test('no open turn or no tokens yet yields no live reading', () => {
  assert.equal(plugin.readLiveReading(snapshotFromNodes([]), null, 12000), null)
  const emptyView = { turns: { 2: { ...openView.turns['2'], tokens: 0, windowMs: 0, outputTokens: 0, steps: 0 } } }
  assert.equal(plugin.readLiveReading(snapshotFromNodes([{ kind: 'user', data: {} }]), emptyView, 12000), null)
})

const waitingView = {
  turns: openView.turns,
  openStep: { turn: 2, step: 4, startTime: 12000, firstTokenTime: null },
}

test('the waiting TTFT is timed from the request start until the first token arrives', () => {
  const noTokens = snapshotFromNodes([{ kind: 'user', data: {} }])
  assert.deepEqual(plugin.readWaitingTtft(noTokens, waitingView, 13500), {
    turn: 2, step: 4, startTime: 12000, elapsedMs: 1500,
  })
  // As soon as the step streams its first token, the stopwatch hands over to
  // the ordinary live speed chip.
  const streaming = snapshotFromNodes([
    runningAssistant({ turn: 2, step: 4, time: 13500, blocks: [{ kind: 'reasoning', text: '嗯' }] }),
  ])
  assert.equal(plugin.readWaitingTtft(streaming, waitingView, 13600), null)
  // A view without the in-flight step, or no view at all, has nothing to count.
  assert.equal(plugin.readWaitingTtft(noTokens, openView, 13500), null)
  assert.equal(plugin.readWaitingTtft(noTokens, null, 13500), null)
})

test('the waiting TTFT can come from the snapshot turn location without the Host openStep', () => {
  const turnNode = {
    kind: 'turn-process',
    data: {},
    location: {
      kind: 'turn',
      turn: {
        turn: 2,
        status: 'open',
        start: { time: 12000 },
        steps: [{ turn: 2, step: 4, start: { type: 'step/start', time: 12000 }, status: 'open' }],
      },
    },
  }
  const snapshot = snapshotFromNodes([turnNode])
  assert.deepEqual(plugin.readWaitingTtft(snapshot, openView, 13500), {
    turn: 2, step: 4, startTime: 12000, elapsedMs: 1500,
  })
  // Once that step streams its first token the stopwatch stops.
  const withToken = snapshotFromNodes([
    turnNode,
    runningAssistant({ turn: 2, step: 4, time: 13500, blocks: [{ kind: 'reasoning', text: '嗯' }] }),
  ])
  assert.equal(plugin.readWaitingTtft(withToken, openView, 13500), null)
})

test('an explicit Host openStep null never falls back to a stale snapshot step', () => {
  // The step from the turn location is still open only because tool execution
  // happens before its step/end; the Host already settled its assistant message.
  const turnNode = {
    kind: 'turn-process',
    data: {},
    location: {
      kind: 'turn',
      turn: {
        turn: 2,
        status: 'open',
        start: { time: 12000 },
        steps: [{ turn: 2, step: 4, start: { type: 'step/start', time: 12000 }, status: 'open' }],
      },
    },
  }
  const snapshot = snapshotFromNodes([turnNode])
  const noWaitView = { turns: openView.turns, openStep: null }
  assert.equal(plugin.readWaitingTtft(snapshot, noWaitView, 19500), null)
  const { doc, rows } = makeWaitDom()
  plugin.syncWaitingTtft(doc, snapshot, noWaitView, translate(localeDicts.zh), 19500)
  assert.equal(rows.length, 0)
})

test('the snapshot fallback skips a step that already owns assistant or tool nodes', () => {
  const turnNode = {
    kind: 'turn-process',
    data: {},
    location: {
      kind: 'turn',
      turn: {
        turn: 2,
        status: 'open',
        start: { time: 10000 },
        steps: [
          { turn: 2, step: 3, start: { type: 'step/start', time: 10500 }, end: { type: 'step/end', time: 11500 }, status: 'closed' },
          { turn: 2, step: 4, start: { type: 'step/start', time: 12000 }, status: 'open' },
        ],
      },
    },
  }
  // A settled assistant node for the same open step (tool execution gap).
  const settledAssistant = {
    kind: 'assistant-step',
    data: { status: 'settled', turn: 2, step: 4, time: 13500, blocks: [{ kind: 'reasoning', text: '嗯' }] },
    location: turnNode.location,
  }
  assert.equal(plugin.readWaitingTtft(snapshotFromNodes([turnNode, settledAssistant]), openView, 19500), null)
  // A tool node belonging to that step.
  const toolNode = {
    kind: 'tool-call',
    data: { root: { turn: 2, step: 4, phase: 'start', time: 13500 } },
    location: turnNode.location,
  }
  assert.equal(plugin.readWaitingTtft(snapshotFromNodes([turnNode, toolNode]), openView, 19500), null)
  // Assistant output from an earlier step must not hide the current waiting step.
  const previousAssistant = {
    kind: 'assistant-step',
    data: { status: 'settled', turn: 2, step: 3, time: 11500, blocks: [] },
    location: turnNode.location,
  }
  assert.deepEqual(plugin.readWaitingTtft(snapshotFromNodes([turnNode, previousAssistant]), openView, 13500), {
    turn: 2, step: 4, startTime: 12000, elapsedMs: 1500,
  })
})

test('the waiting stopwatch restarts only for a genuinely new request and the think row shows the actual TTFT', () => {
  const settledTurn = {
    kind: 'turn-process',
    data: {},
    location: {
      kind: 'turn',
      turn: {
        turn: 2,
        status: 'open',
        start: { time: 10000 },
        steps: [{ turn: 2, step: 4, start: { type: 'step/start', time: 10000 }, status: 'open' }],
      },
    },
  }
  const settledAssistant = {
    kind: 'assistant-step',
    data: { status: 'settled', turn: 2, step: 4, time: 18000, blocks: [{ kind: 'reasoning', text: '嗯' }] },
    location: settledTurn.location,
  }
  const toolGapSnapshot = snapshotFromNodes([settledTurn, settledAssistant])
  // Host says no request is in flight while tools run: no misleading 7-8s stopwatch.
  assert.equal(plugin.readWaitingTtft(toolGapSnapshot, { turns: openView.turns, openStep: null }, 20500), null)

  // The next step starts at 20000; its own wait is what the stopwatch shows.
  const nextView = { turns: openView.turns, openStep: { turn: 2, step: 5, startTime: 20000, firstTokenTime: null } }
  const noTokens = snapshotFromNodes([{ kind: 'user', data: {} }])
  assert.deepEqual(plugin.readWaitingTtft(noTokens, nextView, 20400), {
    turn: 2, step: 5, startTime: 20000, elapsedMs: 400,
  })
  // First token at 22500: the stopwatch leaves and the think row reports 2.50s, not 0.
  const streaming = snapshotFromNodes([
    runningAssistant({ turn: 2, step: 5, time: 22500, stepStartTime: 20000, blocks: [{ kind: 'reasoning', text: '嗯' }] }),
  ])
  assert.equal(plugin.readWaitingTtft(streaming, nextView, 22600), null)
  assert.equal(plugin.ttftOfAssistantNode(streaming.nodes.get('n0'), { turns: {} }), 2500)
})

function makeWaitDom() {
  const rows = []
  const content = {}
  const host = {
    children: [content],
    hasAttribute() { return false },
    querySelector(selector) {
      return selector === '[class*="runningContent"]' ? content : null
    },
    insertBefore(el, ref) {
      const at = this.children.indexOf(ref)
      this.children.splice(at < 0 ? this.children.length : at, 0, el)
      el.parentNode = this
      el.nextSibling = ref
      if (!rows.includes(el)) rows.push(el)
      return el
    },
  }
  content.parentNode = host
  content.nextSibling = null
  const doc = {
    querySelectorAll(selector) {
      if (selector === '[data-chat-running]') return [host]
      if (selector === '[data-turn-speed-ttft-wait-row]') return rows.filter(row => row.parentNode === host)
      return []
    },
    createElement() {
      return {
        className: '', textContent: '', title: '', attrs: {}, parentNode: null, nextSibling: null,
        setAttribute(key, value) { this.attrs[key] = value },
        getAttribute(key) { return this.attrs[key] ?? null },
        remove() {
          if (this.parentNode !== null && this.parentNode !== undefined) {
            const at = this.parentNode.children.indexOf(this)
            if (at >= 0) this.parentNode.children.splice(at, 1)
          }
          const at = rows.indexOf(this)
          if (at >= 0) rows.splice(at, 1)
          this.parentNode = null
          this.nextSibling = null
        },
      }
    },
  }
  return { doc, rows, host, content }
}

test('the waiting TTFT takes its own row just before the running line', () => {
  const { doc, rows, host, content } = makeWaitDom()
  const noTokens = snapshotFromNodes([{ kind: 'user', data: {} }])
  const dict = translate(localeDicts.zh)
  plugin.syncWaitingTtft(doc, noTokens, waitingView, dict, 13500)
  assert.equal(rows.length, 1)
  assert.equal(host.children[0], rows[0])
  assert.equal(host.children[1], content)
  assert.equal(rows[0].className, 'dsh-turn-speed-ttft-wait-row')
  assert.equal(rows[0].attrs['data-turn-speed-ttft-wait-row'], '')
  assert.equal(rows[0].textContent, 'TTFT 1.50s…')
  assert.match(rows[0].title, /从发起请求到收到第一个 token/)
  // Ticks in place (the same row object) without re-inserting.
  plugin.syncWaitingTtft(doc, noTokens, waitingView, dict, 14500)
  assert.equal(rows.length, 1)
  assert.equal(host.children[0], rows[0])
  assert.equal(rows[0].textContent, 'TTFT 2.50s…')
  // The first token arrives: the placeholder leaves the flow.
  const streaming = snapshotFromNodes([
    runningAssistant({ turn: 2, step: 4, time: 13500, blocks: [{ kind: 'reasoning', text: '嗯' }] }),
  ])
  plugin.syncWaitingTtft(doc, streaming, waitingView, dict, 15500)
  assert.equal(rows.length, 0)
  assert.equal(host.children.length, 1)
  // No running host means nothing to anchor the row to.
  const gone = makeWaitDom()
  gone.doc.querySelectorAll = selector => selector === '[data-turn-speed-ttft-wait-row]' ? gone.rows : []
  plugin.syncWaitingTtft(gone.doc, noTokens, waitingView, dict, 13500)
  assert.equal(gone.rows.length, 0)
})

function liveProps(snapshot, view, { running = true, anchor } = {}) {
  if (anchor !== undefined) hookStores.live.states[1] = anchor
  return {
    t: translate(localeDicts.zh),
    useProjection: (_key, select) => select(view),
    useChat: select => select(snapshot),
    useSession: select => select({ running }),
    useDocumentPortal: () => 'portal',
  }
}

test('the live entry portals a fixed chip just after the running indicator', () => {
  const snapshot = snapshotFromNodes([
    runningAssistant({
      time: 10000,
      blocks: [{ kind: 'text', text: 'hello' }, { kind: 'reasoning', text: '你好' }],
    }),
  ])
  const originalNow = Date.now
  Date.now = () => 12000
  try {
    activeStore = hookStores.live
    activeStore.index = 0
    hookStores.live.states = []
    const out = liveComponent(liveProps(snapshot, openView, { anchor: { left: 520, top: 310 } }))
    assert.equal(out.type, 'portal')
    const wrap = out.children[0]
    assert.equal(wrap.props.className, 'dsh-turn-speed-live-wrap')
    assert.equal(wrap.props.style.left, '520px')
    assert.equal(wrap.props.style.top, '310px')
    const chip = wrap.children[0]
    assert.equal(chip.type, 'button')
    assert.equal(chip.props.className, 'dsh-turn-speed-live')
    assert.equal(chip.props['data-turn-speed-live'], 'estimated')
    assert.equal(chip.props['aria-expanded'], false)
    assert.equal(chip.props['aria-controls'], 'dsh-turn-speed-live-details-2')
    assert.match(chip.props.title, /本轮实时均速 ≈34\.3 tok\/s/)
    assert.match(chip.props.title, /≈103 输出 tokens ÷ 3\.00 秒模型解码时间/)
    assert.match(chip.props.title, /已结算 1 步：100 tokens/)
    assert.match(chip.props.title, /正在生成 ≈3 tokens/)
    assert.match(chip.props.title, /点击展开实时速度明细/)
    assert.match(collectText(chip), /≈34\.3 tok\/s/)
    assert.equal(wrap.children[1], null)
  } finally {
    Date.now = originalNow
  }
})

test('clicking the live chip expands its live details panel, and clicking again folds it', () => {
  const snapshot = snapshotFromNodes([
    runningAssistant({
      time: 10000,
      stepStartTime: 8000,
      blocks: [{ kind: 'text', text: 'hello' }, { kind: 'reasoning', text: '你好' }],
    }),
  ])
  const originalNow = Date.now
  Date.now = () => 12000
  try {
    activeStore = hookStores.live
    activeStore.index = 0
    hookStores.live.states = []
    const first = liveComponent(liveProps(snapshot, openView, { anchor: { left: 520, top: 310 } }))
    first.children[0].children[0].props.onClick()
    activeStore.index = 0
    const open = liveComponent(liveProps(snapshot, openView))
    const openWrap = open.children[0]
    const openChip = openWrap.children[0]
    assert.equal(openChip.props['aria-expanded'], true)
    assert.match(openChip.props.title, /点击收起实时速度明细/)
    const panel = openWrap.children[1]
    assert.equal(panel.props.id, 'dsh-turn-speed-live-details-2')
    assert.equal(panel.props.style.left, '520px')
    assert.equal(panel.props.style.top, '324px')
    const text = collectText(panel)
    assert.match(text, /本轮已计入的输出 tokens/)
    assert.match(text, /103/)
    assert.match(text, /模型解码时间（本轮累计）/)
    assert.match(text, /3\.00 秒/)
    assert.match(text, /平均首字延迟/)
    assert.match(text, /1\.40 秒/)
    assert.match(text, /第一步首字延迟/)
    assert.match(text, /0\.80 秒/)
    assert.match(text, /已结算步骤/)
    assert.match(text, /1 步 · 100 tokens · 1\.00 秒/)
    assert.match(text, /正在生成的步骤/)
    assert.match(text, /≈3 tokens · 2\.00 秒/)
    assert.match(text, /模型步数（本轮）/)
    assert.match(text, /口径：/)

    openChip.props.onClick()
    activeStore.index = 0
    const closed = liveComponent(liveProps(snapshot, openView))
    assert.equal(closed.children[0].children[0].props['aria-expanded'], false)
    assert.equal(closed.children[0].children[1], null)
  } finally {
    Date.now = originalNow
  }
})

test('the live reading carries TTFT: settled average plus the streaming step', () => {
  const snapshot = snapshotFromNodes([
    runningAssistant({ time: 10000, stepStartTime: 8000, blocks: [{ kind: 'text', text: 'hello' }] }),
  ])
  const live = plugin.readLiveReading(snapshot, openView, 12000)
  assert.equal(live.ttftSteps, 2)
  assert.equal(live.ttftMs, 1400)
  assert.equal(live.ttftFirstMs, 800)

  // A snapshot without the step's location cannot time the streaming step:
  // the settled average from the host projection is still shown.
  const noLocation = snapshotFromNodes([
    runningAssistant({ time: 10000, blocks: [{ kind: 'text', text: 'hello' }] }),
  ])
  const withoutStepStart = plugin.readLiveReading(noLocation, openView, 12000)
  assert.equal(withoutStepStart.ttftSteps, 1)
  assert.equal(withoutStepStart.ttftMs, 800)
  assert.equal(withoutStepStart.ttftFirstMs, 800)

  // A tool-call-only streaming step claims no visible first token.
  const argsOnly = snapshotFromNodes([preparingTool({ fields: { q: 'hello' }, time: 9000 })])
  const noStreamingTtft = plugin.readLiveReading(argsOnly, openView, 12000)
  assert.equal(noStreamingTtft.ttftSteps, 1)
  assert.equal(noStreamingTtft.ttftMs, 800)
})

test('the live details panel stays in the viewport and opens upwards near the bottom', () => {
  const snapshot = snapshotFromNodes([
    runningAssistant({
      time: 10000,
      blocks: [{ kind: 'text', text: 'hello' }, { kind: 'reasoning', text: '你好' }],
    }),
  ])
  const originalNow = Date.now
  const originalWidth = globalThis.window.innerWidth
  const originalHeight = globalThis.window.innerHeight
  Date.now = () => 12000
  try {
    globalThis.window.innerWidth = 800
    globalThis.window.innerHeight = 700
    activeStore = hookStores.live
    activeStore.index = 0
    hookStores.live.states = []
    const first = liveComponent(liveProps(snapshot, openView, { anchor: { left: 520, top: 310 } }))
    first.children[0].children[0].props.onClick()
    activeStore.index = 0
    const out = liveComponent(liveProps(snapshot, openView))
    const panel = out.children[0].children[1]
    assert.equal(panel.props.style.left, '348px')
    assert.equal(panel.props.style.top, '324px')
    assert.equal(panel.props.style.transform, undefined)

    globalThis.window.innerHeight = 400
    activeStore.index = 0
    const nearBottom = liveComponent(liveProps(snapshot, openView))
    const above = nearBottom.children[0].children[1]
    assert.equal(above.props.style.left, '348px')
    assert.equal(above.props.style.top, '298px')
    assert.equal(above.props.style.transform, 'translateY(-100%)')
  } finally {
    Date.now = originalNow
    if (originalWidth === undefined) delete globalThis.window.innerWidth
    else globalThis.window.innerWidth = originalWidth
    if (originalHeight === undefined) delete globalThis.window.innerHeight
    else globalThis.window.innerHeight = originalHeight
  }
})

test('the live entry hides when the session is not running or the indicator is missing', () => {
  const snapshot = snapshotFromNodes([
    runningAssistant({ time: 10000, blocks: [{ kind: 'text', text: 'hello' }] }),
  ])
  const originalNow = Date.now
  Date.now = () => 12000
  try {
    activeStore = hookStores.live
    activeStore.index = 0
    hookStores.live.states = []
    assert.equal(liveComponent(liveProps(snapshot, openView, { running: false, anchor: { left: 520, top: 310 } })), null)
    activeStore.index = 0
    hookStores.live.states[1] = null
    assert.equal(liveComponent(liveProps(snapshot, openView)), null)
  } finally {
    Date.now = originalNow
  }
})

test('ttftOfAssistantNode reads the settled per-step map and the running step latency', () => {
  const settled = {
    kind: 'assistant-step',
    data: { status: 'settled', turn: 2, step: 3, time: 12000, blocks: [{ kind: 'reasoning', text: '嗯' }] },
    location: openTurnLocation(2, 10000, 8000),
  }
  const view = { turns: { 2: { stepTtfts: { 3: 820 } } } }
  assert.equal(plugin.ttftOfAssistantNode(settled, view), 820)
  // A settled row's `time` is the message assembly time, not a first token:
  // without the host map there is nothing honest to show.
  assert.equal(plugin.ttftOfAssistantNode(settled, openView), null)

  const running = runningAssistant({
    time: 10820,
    stepStartTime: 10000,
    blocks: [{ kind: 'reasoning', text: '嗯' }],
  })
  const observed = new Map()
  assert.equal(plugin.ttftOfAssistantNode(running, openView, observed), 820)
  // The live reading bridges the moment a step settles before the Host's
  // per-step map arrives (e.g. a hot-reloaded client against an older Host).
  assert.equal(plugin.ttftOfAssistantNode(settled, openView, observed), 820)
  assert.equal(plugin.ttftOfAssistantNode(settled, openView, new Map()), null)
  assert.equal(plugin.ttftOfAssistantNode(
    runningAssistant({ time: 10820, blocks: [{ kind: 'reasoning', text: '嗯' }] }),
    openView,
  ), null)
  assert.equal(plugin.ttftOfAssistantNode({ kind: 'user', data: {} }, view), null)
})

test('the waiting TTFT readout keeps the wall clock precision and refreshes finely', () => {
  const noTokens = snapshotFromNodes([{ kind: 'user', data: {} }])
  // The value is not quantised to whole ticks: whatever moment it is read at
  // formats to the real elapsed time.
  assert.equal(plugin.formatTtft(plugin.readWaitingTtft(noTokens, waitingView, 12437).elapsedMs), '0.44s')
  assert.equal(plugin.formatTtft(plugin.readWaitingTtft(noTokens, waitingView, 13990).elapsedMs), '1.99s')
  // The stopwatch ticks far more often than the half-second speed chip, so the
  // last value shown before the first token arrives is the real TTFT.
  assert.ok(plugin.WAITING_REFRESH_MS <= 50)
  assert.ok(plugin.WAITING_REFRESH_MS < plugin.LIVE_REFRESH_MS)
})

test('a tool-call-only running step takes its first token time from the tool-call node', () => {
  const tool = preparingTool({ name: 'search', fields: { q: 'hello' }, time: 9000 })
  tool.location = openTurnLocation(2, 8000, 8000)
  const live = plugin.readLiveReading(snapshotFromNodes([tool]), openView, 12000)
  assert.equal(live.streaming, true)
  // (settled 800 ms + this step's 9000 - 8000) / 2 steps
  assert.equal(live.ttftSteps, 2)
  assert.equal(live.ttftMs, 900)
  assert.equal(live.ttftFirstMs, 800)

  // Before the first token exists, a running assistant node has no visible
  // text; its time is the step/start fallback and must not read as TTFT 0.
  const noVisible = runningAssistant({
    time: 8000,
    stepStartTime: 8000,
    blocks: [{ kind: 'tool-call', name: 'search', argsRaw: '' }],
  })
  assert.equal(plugin.ttftOfAssistantNode(noVisible, openView), null)
})

test('a retried step keeps the first token time the Host recorded', () => {
  // A failed attempt produced a token at 8400 ms; the retry restarted the
  // snapshot at 10000 ms, while the Host's TTFT still counts from 8000 ms to
  // the first token of the step (8400 ms).
  const retryView = {
    turns: openView.turns,
    openStep: { turn: 2, step: 3, startTime: 8000, firstTokenTime: 8400 },
  }
  const afterRetry = runningAssistant({
    time: 10000,
    stepStartTime: 8000,
    blocks: [{ kind: 'reasoning', text: '重新开始' }],
  })
  assert.equal(plugin.ttftOfAssistantNode(afterRetry, retryView), 400)
  const live = plugin.readLiveReading(snapshotFromNodes([afterRetry]), retryView, 12000)
  assert.equal(live.ttftSteps, 2)
  assert.equal(live.ttftMs, 600)
  assert.equal(live.ttftFirstMs, 800)
  // The stopwatch must not restart while the retry waits for its next token:
  // the Host already knows this step's first token.
  const waiting = snapshotFromNodes([{ kind: 'user', data: {} }])
  assert.equal(plugin.readWaitingTtft(waiting, retryView, 12000), null)
})

test('timingsOfAssistantNode reads settled think/output durations and live phase spans', () => {
  const settled = {
    kind: 'assistant-step',
    data: { status: 'settled', turn: 2, step: 3, time: 12000, blocks: [{ kind: 'reasoning', text: '嗯' }] },
    location: openTurnLocation(2, 10000, 8000),
  }
  const view = {
    turns: {
      2: { stepTtfts: { 3: 820 }, stepThinkMs: { 3: 600 }, stepOutputMs: { 3: 500 } },
    },
  }
  assert.deepEqual(plugin.timingsOfAssistantNode(settled, view, null, null, 20000), {
    ttftMs: 820, thinkMs: 600, outputMs: 500,
  })

  // Live: step/start 9000, first visible token 10000.
  const phases = new Map()
  const reasonOnly = runningAssistant({
    time: 10000,
    stepStartTime: 9000,
    blocks: [{ kind: 'reasoning', text: '嗯' }],
  })
  let live = plugin.timingsOfAssistantNode(reasonOnly, { turns: {} }, null, phases, 11000)
  assert.equal(live.ttftMs, 1000)
  assert.equal(live.thinkMs, 1000)
  assert.equal(live.outputMs, null)

  const both = runningAssistant({
    time: 10000,
    stepStartTime: 9000,
    blocks: [{ kind: 'reasoning', text: '嗯' }, { kind: 'text', text: '好' }],
  })
  live = plugin.timingsOfAssistantNode(both, { turns: {} }, null, phases, 12000)
  assert.equal(live.thinkMs, 2000)
  assert.equal(live.outputMs, 0)
  live = plugin.timingsOfAssistantNode(both, { turns: {} }, null, phases, 13000)
  assert.equal(live.thinkMs, 2000)
  assert.equal(live.outputMs, 1000)

  // Once settled, the live observation bridges an older Host projection.
  assert.deepEqual(plugin.timingsOfAssistantNode(settled, { turns: {} }, null, phases, 14000), {
    ttftMs: null, thinkMs: 2000, outputMs: 1000,
  })
})

test('syncReasoningTtft labels each visible thinking header and clears stale labels', () => {
  const attrs = {}
  const header = {
    attrs,
    setAttribute(name, value) { attrs[name] = value },
    removeAttribute(name) { delete attrs[name] },
  }
  const root = {
    attrs: {},
    closest(selector) {
      return selector === '[data-chat-node-key]' ? { getAttribute: () => 'key-1' } : null
    },
    querySelector(selector) {
      return selector === '[data-disclosure-header]' ? header : null
    },
    setAttribute(name, value) { this.attrs[name] = value },
    removeAttribute(name) { delete this.attrs[name] },
  }
  const doc = {
    querySelectorAll(selector) { return selector === '[data-variant="think"]' ? [root] : [] },
  }
  const settled = {
    kind: 'assistant-step',
    data: { status: 'settled', turn: 2, step: 3, time: 12000, blocks: [{ kind: 'reasoning', text: '嗯' }] },
    location: openTurnLocation(2, 10000),
  }
  const snapshot = { nodes: { get: key => (key === 'key-1' ? settled : undefined) } }
  const view = { turns: { 2: { stepTtfts: { 3: 820 }, stepThinkMs: { 3: 600 } } } }
  assert.equal(plugin.syncReasoningTtft(doc, snapshot, view, translate(localeDicts.zh)), 1)
  assert.equal(root.attrs['data-turn-speed-ttft'], 'TTFT 0.82s · 思考 0.60s')
  assert.equal(header.attrs['data-turn-speed-ttft'], 'TTFT 0.82s · 思考 0.60s')
  assert.match(attrs.title, /本次模型连接的首字耗时/)
  assert.match(attrs.title, /本次思考实际耗时/)

  const missing = { nodes: { get: () => undefined } }
  assert.equal(plugin.syncReasoningTtft(doc, missing, view, translate(localeDicts.zh)), 0)
  assert.equal(root.attrs['data-turn-speed-ttft'], undefined)
  assert.equal(header.attrs['data-turn-speed-ttft'], undefined)
  assert.equal(attrs.title, undefined)
})

test('syncOutputTiming labels the first response Markdown block and skips reasoning bodies', () => {
  const attrs = {}
  let seat
  const outputRoot = {
    attrs,
    parentElement: { closest: () => null },
    closest(selector) {
      if (selector === '[data-chat-node-key]') return seat
      if (selector === '[data-variant="think"]') return null
      return null
    },
    setAttribute(name, value) { attrs[name] = value },
    removeAttribute(name) { delete attrs[name] },
  }
  const reasoningAttrs = {}
  const reasoningRoot = {
    attrs: reasoningAttrs,
    closest(selector) {
      if (selector === '[data-chat-node-key]') return seat
      if (selector === '[data-variant="think"]') return {}
      return null
    },
    setAttribute(name, value) { reasoningAttrs[name] = value },
    removeAttribute(name) { delete reasoningAttrs[name] },
  }
  seat = {
    getAttribute(name) { return name === 'data-chat-node-key' ? 'key-1' : null },
    querySelectorAll(selector) {
      return selector === '[class*="markdown"]' ? [outputRoot, reasoningRoot] : []
    },
  }
  const doc = {
    querySelectorAll(selector) {
      return selector === '[data-chat-node-key][data-chat-flow-kind="assistant-step"]' ? [seat] : []
    },
  }
  const settled = {
    kind: 'assistant-step',
    data: { status: 'settled', turn: 2, step: 3, time: 12000, blocks: [{ kind: 'text', text: '答案' }] },
    location: openTurnLocation(2, 10000),
  }
  const snapshot = { nodes: { get: key => (key === 'key-1' ? settled : undefined) } }
  const view = { turns: { 2: { stepTtfts: { 3: 820 }, stepOutputMs: { 3: 500 } } } }
  assert.equal(plugin.syncOutputTiming(doc, snapshot, view, translate(localeDicts.zh), null, null, 0), 1)
  assert.equal(outputRoot.attrs['data-turn-speed-output'], '输出 0.50s')
  assert.match(attrs.title, /本次输出实际耗时/)
  assert.equal(reasoningRoot.attrs['data-turn-speed-output'], undefined)

  assert.equal(plugin.syncOutputTiming(doc, snapshot, { turns: {} }, translate(localeDicts.zh), null, null, 0), 0)
  assert.equal(outputRoot.attrs['data-turn-speed-output'], undefined)
  assert.equal(attrs.title, undefined)
})

test('the TTFT entry mounts silently and renders nothing in the dock', () => {
  const snapshot = snapshotFromNodes([])
  assert.equal(ttftComponent(liveProps(snapshot, openView)), null)
})

test('measureRunningAnchor finds the visible running indicator and returns its text end', () => {
  const originalDocument = globalThis.document
  const box = { left: 10, right: 410, top: 600, bottom: 628, width: 400, height: 28 }
  const content = { getBoundingClientRect: () => box }
  const hidden = { hasAttribute: name => name === 'data-holding' }
  const visible = {
    hasAttribute: () => false,
    querySelector: selector => selector === '[class*="runningContent"]' ? content : null,
    lastElementChild: content,
  }
  globalThis.document = { querySelectorAll: selector => selector === '[data-chat-running]' ? [hidden, visible] : [] }
  try {
    assert.deepEqual(plugin.measureRunningAnchor(), { left: 420, top: 614 })
    globalThis.document = { querySelectorAll: () => [] }
    assert.equal(plugin.measureRunningAnchor(), null)
  } finally {
    if (originalDocument === undefined) delete globalThis.document
    else globalThis.document = originalDocument
  }
})

test('sameAnchor keeps the previous anchor object when a frame leaves the chip in place', () => {
  const pos = { left: 420, top: 614 }
  assert.equal(plugin.sameAnchor(null, null), true)
  assert.equal(plugin.sameAnchor(pos, { left: 420, top: 614 }), true)
  assert.equal(plugin.sameAnchor(pos, { left: 420, top: 615 }), false)
  assert.equal(plugin.sameAnchor(pos, null), false)
})
