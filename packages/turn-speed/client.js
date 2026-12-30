/**
 * Client half of dsh-turn-speed.
 *
 * Adds a compact "turn average: NN.N tok/s" readout after each finished
 * assistant reply, in the turn tail above its action row. Being in turnTail
 * keeps it visible while browsing history (the action row itself is hidden
 * until hover on earlier turns). The figure comes from the Host's `turnSpeed`
 * projection; the browser never folds events.
 */
window.__ModuleLoader__.load({
  id: 'dsh-turn-speed',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const NS = 'turnSpeed'
    const SLOT = 'conversation.chat.turnTail'
    const LIVE_SLOT = 'conversation.composer.dock'
    const LIVE_REFRESH_MS = 500
    // While a request is waiting for its first token the readout is a
    // stopwatch: it has to follow the wall clock closely enough that the last
    // value shown before the token arrives is the real TTFT, not a reading up
    // to half a second old.
    const WAITING_REFRESH_MS = 50

    const zh = {
      label: '本轮均速',
      speed: '{value} tok/s',
      'tip.headline': '本轮均速 {value} tok/s（模型速度）',
      'tip.breakdown': '{tokens} 计入速度的输出 tokens ÷ {seconds} 秒模型解码时间',
      'tip.wall': '整轮用时 {seconds} 秒（含首字等待与工具调用，不计入速度）',
      'tip.ttft': '平均首字延迟 {seconds} 秒（{steps} 步）',
      'ttft.prefix': 'TTFT {value}',
      'ttft.title': '本次模型连接的首字耗时（TTFT）：{value}。从发起请求到收到第一个 token。',
      'think.prefix': '思考 {value}',
      'think.title': '本次思考实际耗时：{value}。从第一个思考 token 到最后一个思考 token。',
      'output.prefix': '输出 {value}',
      'output.title': '本次输出实际耗时：{value}。从输出阶段的第一个 token 到消息完成。',
      'timing.separator': ' · ',
      'tip.steps': '共 {steps} 步',
      'tip.expand': '点击展开速度明细',
      'tip.collapse': '点击收起速度明细',
      'details.tokens': '计入速度的输出 tokens',
      'details.outputAll': '本轮上报输出 tokens',
      'details.window.decode': '模型解码时间',
      'details.window.span': '整步耗时（据此估算，速度为下界）',
      'details.wall': '整轮用时（含等待与工具）',
      'details.ttft': '平均首字延迟',
      'details.ttftFirst': '第一步首字延迟',
      'details.steps': '模型步数',
      'unit.seconds': '{value} 秒',
      'note.exact': '口径：本轮所有步骤计入速度的输出 tokens ÷ 模型解码时间（每步首字 → 消息完成），不含首字等待与工具调用。',
      'note.estimated': '未记录到首字时刻，改用整步耗时估算；算出的速度是下界，不含工具调用。',
      'live.label': '本轮实时',
      'live.title': '本轮实时均速 ≈{value} tok/s',
      'live.elapsed': '≈{tokens} 输出 tokens ÷ {seconds} 秒模型解码时间',
      'live.elapsedReported': '{tokens} 输出 tokens ÷ {seconds} 秒模型解码时间',
      'live.settled': '已结算 {steps} 步：{tokens} tokens',
      'live.streaming': '正在生成 ≈{tokens} tokens',
      'live.note': '整轮累计的模型速度：本轮所有步骤计入速度的输出 tokens ÷ 模型解码时间（首字 → 消息完成），不含首字等待与工具调用。每 0.5 秒刷新；正在生成的步骤按已输出字符估算，结算后以提供商上报的 tokens 为准。',
      'live.expand': '点击展开实时速度明细',
      'live.collapse': '点击收起实时速度明细',
      'ttft.waiting': 'TTFT {value}…',
      'ttft.waitingTitle': '首字延迟计时中：从发起请求到收到第一个 token，已等待 {value}。',
      'live.details.tokens': '本轮已计入的输出 tokens',
      'live.details.decode': '模型解码时间（本轮累计）',
      'live.details.settled': '已结算步骤',
      'live.details.settledValue': '{steps} 步 · {tokens} tokens · {seconds} 秒',
      'live.details.streaming': '正在生成的步骤',
      'live.details.streamingValueReported': '{tokens} tokens · {seconds} 秒',
      'live.details.streamingValueEstimated': '≈{tokens} tokens · {seconds} 秒',
      'live.details.steps': '模型步数（本轮）',
      'live.details.note': '口径：本轮已计入的输出 tokens ÷ 模型解码时间，不含首字等待与工具调用。正在生成的一步按已输出字符估算 tokens，结算后以提供商上报为准。',
    }
    const en = {
      label: 'Turn average',
      speed: '{value} tok/s',
      'tip.headline': 'Turn average {value} tok/s (model speed)',
      'tip.breakdown': '{tokens} counted output tokens ÷ {seconds} s model decode time',
      'tip.wall': 'Turn time {seconds} s (includes first-token wait and tool calls; not part of the speed)',
      'tip.ttft': 'Average first-token latency {seconds} s ({steps} steps)',
      'ttft.prefix': 'TTFT {value}',
      'ttft.title': 'First-token latency of this model connection (TTFT): {value} (request start to first token).',
      'think.prefix': 'Thinking {value}',
      'think.title': 'Actual thinking time: {value} (first to last reasoning token).',
      'output.prefix': 'Output {value}',
      'output.title': 'Actual output time: {value} (first output token of the output phase to the completed message).',
      'timing.separator': ' · ',
      'tip.steps': '{steps} steps',
      'tip.expand': 'Click to show the speed details',
      'tip.collapse': 'Click to hide the speed details',
      'details.tokens': 'Output tokens counted in the speed',
      'details.outputAll': 'Total reported output tokens this turn',
      'details.window.decode': 'Model decode time',
      'details.window.span': 'Whole-step time (speed is a lower bound)',
      'details.wall': 'Turn time (incl. waits and tools)',
      'details.ttft': 'Average first-token latency',
      'details.ttftFirst': 'First step first-token latency',
      'details.steps': 'Model steps',
      'unit.seconds': '{value} s',
      'note.exact': 'Basis: counted output tokens of all steps this turn ÷ model decode time (first token → completed message per step); first-token wait and tool calls are excluded.',
      'note.estimated': 'No first-token time was recorded, so whole-step time is used; the speed is a lower bound and excludes tool time.',
      'live.label': 'Live turn',
      'live.title': 'Live turn average ≈{value} tok/s',
      'live.elapsed': '≈{tokens} output tokens ÷ {seconds} s model decode time',
      'live.elapsedReported': '{tokens} output tokens ÷ {seconds} s model decode time',
      'live.settled': '{steps} settled steps: {tokens} tokens',
      'live.streaming': '≈{tokens} tokens streaming',
      'live.note': 'Whole-turn cumulative model speed: counted output tokens of all steps ÷ model decode time (first token → completed message), excluding first-token wait and tool calls. Refreshes every 0.5 s; the streaming step is estimated from emitted characters and replaced by the provider-reported tokens when it settles.',
      'live.expand': 'Click to show the live speed details',
      'live.collapse': 'Click to hide the live speed details',
      'ttft.waiting': 'TTFT {value}…',
      'ttft.waitingTitle': 'First-token latency in progress: time since the request was sent until the first token arrives ({value} elapsed).',
      'live.details.tokens': 'Counted output tokens so far',
      'live.details.decode': 'Model decode time (turn so far)',
      'live.details.settled': 'Settled steps',
      'live.details.settledValue': '{steps} steps · {tokens} tokens · {seconds} s',
      'live.details.streaming': 'Streaming step',
      'live.details.streamingValueReported': '{tokens} tokens · {seconds} s',
      'live.details.streamingValueEstimated': '≈{tokens} tokens · {seconds} s',
      'live.details.steps': 'Model steps (turn so far)',
      'live.details.note': 'Basis: counted output tokens so far ÷ model decode time, excluding first-token waits and tool calls. The streaming step is estimated from emitted characters and replaced by provider-reported tokens when it settles.',
    }

    const css = [
      '.dsh-turn-speed-root{display:flex;flex-direction:column;align-items:flex-start;gap:8px;min-width:0;max-width:100%}',
      '.dsh-turn-speed-trigger{display:inline-flex;align-items:center;gap:4px;height:calc(28px + var(--dsh-content-font-delta,0px));min-width:0;padding:4px 6px;border:none;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-tertiary);font-family:inherit;font-size:calc(var(--dsh-content-font-size-secondary,13px) - 1px);line-height:calc(24px + var(--dsh-content-font-delta,0px));font-variant-numeric:tabular-nums;white-space:nowrap;cursor:pointer}',
      '@media (hover: hover){.dsh-turn-speed-trigger:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary)}}',
      '.dsh-turn-speed-trigger:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}',
      '@media (prefers-reduced-motion: reduce){.dsh-turn-speed-trigger .dsh-turn-speed-chevron{transition:none}}',
      '.dsh-turn-speed-trigger svg{width:calc(15px + var(--dsh-content-font-delta,0px));height:calc(15px + var(--dsh-content-font-delta,0px));flex:none}',
      '.dsh-turn-speed-trigger .dsh-turn-speed-chevron{width:12px;height:12px;opacity:.75;transition:transform 120ms ease}',
      '.dsh-turn-speed-trigger[aria-expanded="true"] .dsh-turn-speed-chevron{transform:rotate(180deg)}',
      '.dsh-turn-speed-value{color:var(--dsw-alias-label-secondary)}',
      '.dsh-turn-speed-details{box-sizing:border-box;display:flex;flex-direction:column;gap:8px;max-width:min(440px,100%);padding:12px 14px;border:0.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);font-family:var(--dsw-font-family);font-size:12px;line-height:18px}',
      '.dsh-turn-speed-grid{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:4px 16px;margin:0}',
      '.dsh-turn-speed-grid dt{color:var(--dsw-alias-label-tertiary)}',
      '.dsh-turn-speed-grid dd{margin:0;text-align:right;font-variant-numeric:tabular-nums}',
      '.dsh-turn-speed-note{margin:0;color:var(--dsw-alias-label-tertiary);overflow-wrap:anywhere}',
      '.dsh-turn-speed-live-wrap{position:fixed;z-index:60;width:0;height:0}',
      '.dsh-turn-speed-live{position:absolute;left:0;top:0;display:inline-flex;align-items:center;gap:5px;margin:0;padding:0;border:none;background:transparent;color:var(--dsw-alias-label-deep-diving,var(--dsw-alias-label-secondary));font-family:inherit;font-size:calc(var(--dsh-content-font-size,14px) - 2px);line-height:calc(22px + var(--dsh-content-font-delta,0px));font-variant-numeric:tabular-nums;white-space:nowrap;transform:translateY(-50%);cursor:pointer}',
      '@media (hover: hover){.dsh-turn-speed-live:hover{background:var(--dsw-alias-interactive-bg-hover);border-radius:var(--dsw-radius-sm)}}',
      '.dsh-turn-speed-live:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}',
      '.dsh-turn-speed-ttft-wait-row{display:block;margin:0 0 6px;padding:0;color:var(--dsw-alias-label-deep-diving,#4176e6);font-family:var(--dsw-font-family);font-size:var(--dsh-content-font-size-secondary,13px);line-height:calc(24px + var(--dsh-content-font-delta,0px));font-variant-numeric:tabular-nums;white-space:nowrap}',
      '.dsh-turn-speed-live svg{width:14px;height:14px;flex:none}',
      '.dsh-turn-speed-live .dsh-turn-speed-chevron{width:12px;height:12px;opacity:.75;transition:transform 120ms ease}',
      '.dsh-turn-speed-live[aria-expanded="true"] .dsh-turn-speed-chevron{transform:rotate(180deg)}',
      '@media (prefers-reduced-motion: reduce){.dsh-turn-speed-live .dsh-turn-speed-chevron{transition:none}}',
      '.dsh-turn-speed-live-value{opacity:.92}',
      '.dsh-turn-speed-live-details{position:fixed;z-index:3;width:max-content;max-width:min(440px,calc(100vw - 24px));max-height:min(70vh,520px);overflow:auto;font-size:12px;font-weight:400;line-height:18px}',
      '[data-variant="think"] [data-disclosure-header][data-turn-speed-ttft]::before{content:attr(data-turn-speed-ttft);flex:none;margin-right:6px;color:var(--dsw-alias-label-deep-diving,#4176e6);font-family:var(--dsw-font-family);font-size:var(--dsh-content-font-size-secondary,13px);line-height:calc(24px + var(--dsh-content-font-delta,0px));font-variant-numeric:tabular-nums;white-space:nowrap}',
      '[data-turn-speed-output]::before{content:attr(data-turn-speed-output);display:block;margin:0 0 4px;color:var(--dsw-alias-label-deep-diving,#4176e6);font-family:var(--dsw-font-family);font-size:var(--dsh-content-font-size-secondary,13px);line-height:calc(20px + var(--dsh-content-font-delta-secondary,0px));font-variant-numeric:tabular-nums;white-space:nowrap}',
    ].join('')

    /** One decimal below 100 tok/s, whole tokens from there on. */
    function formatSpeed(value) {
      const clamped = Math.max(0, value)
      if (clamped >= 100) return String(Math.round(clamped))
      return (Math.round(clamped * 10) / 10).toFixed(1)
    }

    /** Integer token count with thousands separators. */
    function formatCount(value) {
      return String(Math.round(Math.max(0, value))).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
    }

    /** Seconds from milliseconds, keeping a useful precision at both ends. */
    function formatSeconds(ms) {
      const seconds = Math.max(0, ms) / 1000
      return seconds >= 10 ? seconds.toFixed(1) : seconds.toFixed(2)
    }

    /** Compact duration readout, e.g. 0.82s. */
    function formatTtft(ms) {
      return formatSeconds(ms) + 's'
    }

    /** Our own small gauge glyph; it inherits the trigger's theme colour. */
    function GaugeIcon() {
      return h('svg', {
        viewBox: '0 0 16 16',
        fill: 'none',
        'aria-hidden': 'true',
        focusable: 'false',
      },
        h('path', {
          d: 'M2.7 10.6a5.3 5.3 0 0 1 10.6 0',
          stroke: 'currentColor',
          strokeWidth: 1.25,
          strokeLinecap: 'round',
        }),
        h('path', {
          d: 'M8 10.6 10.5 6.8',
          stroke: 'currentColor',
          strokeWidth: 1.3,
          strokeLinecap: 'round',
        }),
        h('circle', { cx: 8, cy: 10.6, r: 1.1, fill: 'currentColor' }),
      )
    }

    /** Disclosure chevron for the details panel. */
    function ChevronIcon() {
      return h('svg', {
        className: 'dsh-turn-speed-chevron',
        viewBox: '0 0 16 16',
        fill: 'none',
        'aria-hidden': 'true',
        focusable: 'false',
      }, h('path', {
        d: 'M4 6l4 4 4-4',
        stroke: 'currentColor',
        strokeWidth: 1.3,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      }))
    }

    const selectView = value => value ?? null

    /**
     * Visit every Chat view node in one snapshot. The store is an iterable in
     * the current layout and `order` + `get()` also exists; handle both rather
     * than depending on one private representation.
     */
    function visitChatNodes(snapshot, visit) {
      if (snapshot === null || typeof snapshot !== 'object') return
      const nodes = snapshot.nodes
      if (nodes === null || nodes === undefined) return
      if (Array.isArray(snapshot.order) && typeof nodes.get === 'function') {
        for (let index = 0; index < snapshot.order.length; index += 1) {
          const node = nodes.get(snapshot.order[index])
          if (node !== undefined) visit(node)
        }
        return
      }
      if (typeof nodes.values !== 'function') return
      const values = nodes.values()
      if (values === null || values === undefined) return
      if (typeof values[Symbol.iterator] === 'function') {
        for (const node of values) visit(node)
      } else if (Array.isArray(values)) {
        for (let index = 0; index < values.length; index += 1) visit(values[index])
      }
    }

    /** Add one string's character counts (ASCII vs. wide) to an accumulator. */
    function addTextCounts(counts, text) {
      if (typeof text !== 'string' || text === '') return
      for (const character of text) {
        counts.chars += 1
        if (character.codePointAt(0) < 0x80) counts.ascii += 1
        else counts.wide += 1
      }
    }

    /**
     * Count visible text and reasoning blocks only. Tool-call blocks in the
     * assistant step do not carry their streamed arguments (DSH leaves
     * `argsRaw` empty until the block closes), so those come from the
     * streaming `tool-call` nodes instead.
     */
    function countVisibleChars(blocks) {
      if (!Array.isArray(blocks)) return null
      const counts = { chars: 0, ascii: 0, wide: 0 }
      for (const block of blocks) {
        if (block === null || typeof block !== 'object') continue
        if (block.kind === 'text' || block.kind === 'reasoning') addTextCounts(counts, block.text)
      }
      return counts.chars === 0 ? null : counts
    }

    /** Whether a running step has visible text or reasoning content yet. */
    function hasVisibleTextBlocks(blocks) {
      if (!Array.isArray(blocks)) return false
      for (const block of blocks) {
        if (block === null || typeof block !== 'object') continue
        if ((block.kind === 'text' || block.kind === 'reasoning')
          && typeof block.text === 'string' && block.text.trim() !== '') return true
      }
      return false
    }

    /**
     * Count characters a streaming argument view has exposed so far.
     * `PartialArguments` reads top-level fields lazily: string fields yield
     * their decoded streaming prefix through `text(key)`, while a nested
     * completed value yields through `value(key)`. Keys themselves are
     * counted too; JSON punctuation is ignored (a negligible omission).
     */
    function countArgumentChars(args) {
      if (args === null || typeof args !== 'object' || typeof args.keys !== 'function') return null
      const counts = { chars: 0, ascii: 0, wide: 0 }
      let keys
      try {
        keys = args.keys()
      } catch (_error) {
        return null
      }
      if (!Array.isArray(keys)) return null
      for (const key of keys) {
        addTextCounts(counts, key)
        let text
        if (typeof args.text === 'function') {
          try { text = args.text(key) } catch (_error) { text = undefined }
        }
        if (typeof text === 'string') {
          addTextCounts(counts, text)
          continue
        }
        let value
        if (typeof args.value === 'function') {
          try { value = args.value(key) } catch (_error) { value = undefined }
        }
        if (value !== undefined) {
          try {
            const serialized = JSON.stringify(value)
            if (typeof serialized === 'string') addTextCounts(counts, serialized)
          } catch (_error) {
            // A value that cannot be serialized simply contributes no estimate.
          }
        }
      }
      return counts.chars === 0 ? null : counts
    }

    /**
     * Aggregate the step currently emitting output. Two live node kinds can
     * carry it: a running `assistant-step` (text/reasoning blocks), and a
     * `tool-call` node in `phase: 'preparing'` while the model streams its
     * arguments. They can coexist for one step, so both feed one by-(turn,
     * step) accumulator and the earliest observed time anchors the step.
     *
     * A tool-call node is ignored once its step has a settled assistant-step
     * (the host projection already counts that step, so counting its
     * arguments again would double-count). A dispatched tool (`phase: 'start'`)
     * is not generation and contributes nothing.
     */
    /** `step/start` time of the step a Chat snapshot node belongs to, if known. */
    function stepStartTimeOf(node) {
      const location = node !== null && typeof node === 'object' ? node.location : undefined
      if (location === null || location === undefined || location.kind !== 'step') return null
      const step = location.step
      const start = step !== null && typeof step === 'object' ? step.start : undefined
      const time = start !== null && typeof start === 'object' ? start.time : undefined
      return typeof time === 'number' && Number.isFinite(time) && time > 0 ? time : null
    }

    function readStreamingStep(snapshot) {
      if (snapshot === null || typeof snapshot !== 'object') return null
      const settled = new Set()
      visitChatNodes(snapshot, node => {
        if (node === null || typeof node !== 'object' || node.kind !== 'assistant-step') return
        const data = node.data
        if (data === null || typeof data !== 'object') return
        if (data.status !== 'running' && typeof data.turn === 'number' && typeof data.step === 'number') {
          settled.add(String(data.turn) + ':' + String(data.step))
        }
      })

      const steps = new Map()
      const addSource = (turn, step, time, counts, reportedTokens, stepStart, visibleTime, tokenTime) => {
        const key = String(turn) + ':' + String(step)
        let entry = steps.get(key)
        if (entry === undefined) {
          entry = {
            turn,
            step,
            startTime: null,
            stepStartTime: null,
            firstVisibleTime: null,
            firstTokenTime: null,
            chars: 0,
            ascii: 0,
            wide: 0,
            reportedTokens: null,
          }
          steps.set(key, entry)
        }
        if (typeof time === 'number' && Number.isFinite(time) && time > 0) {
          entry.startTime = entry.startTime === null ? time : Math.min(entry.startTime, time)
        }
        if (typeof stepStart === 'number' && Number.isFinite(stepStart)) {
          entry.stepStartTime = entry.stepStartTime === null ? stepStart : Math.min(entry.stepStartTime, stepStart)
        }
        if (typeof visibleTime === 'number' && Number.isFinite(visibleTime) && visibleTime > 0) {
          entry.firstVisibleTime = entry.firstVisibleTime === null
            ? visibleTime
            : Math.min(entry.firstVisibleTime, visibleTime)
        }
        if (typeof tokenTime === 'number' && Number.isFinite(tokenTime) && tokenTime > 0) {
          entry.firstTokenTime = entry.firstTokenTime === null
            ? tokenTime
            : Math.min(entry.firstTokenTime, tokenTime)
        }
        if (counts !== null) {
          entry.chars += counts.chars
          entry.ascii += counts.ascii
          entry.wide += counts.wide
        }
        if (reportedTokens !== null) entry.reportedTokens = reportedTokens
      }

      visitChatNodes(snapshot, node => {
        if (node === null || typeof node !== 'object') return
        if (node.kind === 'assistant-step') {
          const data = node.data
          if (data === null || typeof data !== 'object' || data.status !== 'running') return
          if (typeof data.turn !== 'number' || typeof data.step !== 'number') return
          const counts = countVisibleChars(data.blocks)
          const reported = reportedOutputTokens(data.usage)
          if (counts === null && reported === null) return
          // With visible text or reasoning, data.time is the first visible
          // chunk's time (the running step's first token). A step whose only
          // content is tool-call arguments has no visible time: it still feeds
          // the token estimate, but its first token comes from the preparing
          // tool-call node below — before any visible text exists data.time is
          // only the step/start fallback and must not be read as a token time.
          const visibleTime = counts === null ? null : data.time
          addSource(
            data.turn,
            data.step,
            visibleTime,
            counts,
            reported,
            stepStartTimeOf(node),
            visibleTime,
            visibleTime,
          )
          return
        }
        if (node.kind !== 'tool-call' || node.data === null || typeof node.data !== 'object') return
        const root = node.data.root
        if (root === null || typeof root !== 'object' || root.phase !== 'preparing') return
        if (typeof root.turn !== 'number' || typeof root.step !== 'number') return
        if (settled.has(String(root.turn) + ':' + String(root.step))) return
        const counts = countArgumentChars(root.args) ?? { chars: 0, ascii: 0, wide: 0 }
        addTextCounts(counts, typeof root.name === 'string' ? root.name : '')
        if (counts.chars === 0) return
        // root.time is the timestamp of the first tool-call delta that opened
        // this call — the same first token the Host's TTFT is measured from.
        addSource(root.turn, root.step, root.time, counts, null, stepStartTimeOf(node), null, root.time)
      })

      let best = null
      for (const entry of steps.values()) {
        if (entry.startTime === null) continue
        if (entry.chars === 0 && entry.reportedTokens === null) continue
        if (best === null || entry.turn > best.turn
          || (entry.turn === best.turn && entry.step > best.step)) {
          best = entry
        }
      }
      return best
    }

    /**
     * Approximate tokens for text that has not settled yet. A stream carries
     * characters, not token ids; the model is a rough character-density
     * average (ASCII ≈ 3.5 chars per token, a wide character ≈ one token).
     */
    function estimateStreamTokens(counts) {
      return Math.max(1, Math.round(counts.ascii / 3.5 + counts.wide))
    }

    /** Provider-reported output tokens of a live usage chunk, when one arrived. */
    function reportedOutputTokens(usage) {
      if (usage === null || typeof usage !== 'object') return null
      const value = usage.outputTokens
      return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
    }

    /**
     * The turn currently open in the loaded Chat snapshot: its number and the
     * `turn/start` time the running clock also uses. The location is read
     * from the Chat node that owns the open turn.
     */
    function findOpenTurn(snapshot) {
      let found = null
      visitChatNodes(snapshot, node => {
        const location = node !== null && typeof node === 'object' ? node.location : undefined
        if (location === undefined || location === null) return
        if (location.kind !== 'turn' && location.kind !== 'step') return
        const turn = location.turn
        if (turn === undefined || turn === null || turn.status !== 'open'
          || typeof turn.turn !== 'number') return
        const startTime = turn.start !== undefined && turn.start !== null
          && typeof turn.start.time === 'number' ? turn.start.time : null
        if (found === null || turn.turn > found.turn) found = { turn: turn.turn, startTime }
      })
      return found
    }

    /**
     * The real-time whole-turn model speed: the output tokens counted across
     * this turn's steps so far ÷ their summed model decode time (first token →
     * completed message). First-token wait and tool execution are excluded —
     * this is the model's throughput, not the wall-clock rate.
     *
     * Settled steps come from the host projection (`tokens` / `windowMs`); the
     * streaming step adds its own tokens over the time since its first output.
     * Between steps (tool running, waiting for the next token) the streaming
     * step adds nothing, so the settled average stays visible unchanged. The
     * number accumulates for the whole turn rather than resetting per call.
     */
    function readLiveReading(snapshot, view, now) {
      const streaming = readStreamingStep(snapshot)
      const openTurn = findOpenTurn(snapshot)
      let turnNumber = streaming !== null
        ? streaming.turn
        : openTurn !== null ? openTurn.turn : null
      if (turnNumber === null && view !== null && view !== undefined && view.turns !== undefined) {
        // Fallback when the loaded window no longer carries the open Turn's
        // location: the latest turn the projection has not seen end.
        for (const key of Object.keys(view.turns)) {
          const candidate = view.turns[key]
          if (candidate === null || candidate === undefined) continue
          if (candidate.endTime !== null && candidate.endTime !== undefined) continue
          const number = Number(key)
          if (Number.isFinite(number) && (turnNumber === null || number > turnNumber)) turnNumber = number
        }
      }
      if (turnNumber === null) return null
      const reading = view !== null && view !== undefined && view.turns !== undefined
        ? view.turns[String(turnNumber)]
        : undefined
      const baseTokens = reading !== undefined && reading !== null
        && typeof reading.tokens === 'number' && Number.isFinite(reading.tokens)
        ? reading.tokens : 0
      const baseMs = reading !== undefined && reading !== null
        && typeof reading.windowMs === 'number' && Number.isFinite(reading.windowMs)
        ? reading.windowMs : 0
      const baseSteps = reading !== undefined && reading !== null
        && typeof reading.steps === 'number' && Number.isFinite(reading.steps)
        ? reading.steps : 0
      const baseTtftMs = reading !== undefined && reading !== null
        && typeof reading.ttftMs === 'number' && Number.isFinite(reading.ttftMs)
        ? reading.ttftMs : null
      const baseTtftSteps = reading !== undefined && reading !== null
        && typeof reading.ttftSteps === 'number' && Number.isFinite(reading.ttftSteps)
        ? reading.ttftSteps : 0
      const baseTtftFirstMs = reading !== undefined && reading !== null
        && typeof reading.ttftFirstMs === 'number' && Number.isFinite(reading.ttftFirstMs)
        ? reading.ttftFirstMs : null

      let liveTokens = 0
      let reported = false
      let chars = 0
      let elapsedMs = 0
      let stepTtftMs = null
      if (streaming !== null) {
        if (streaming.reportedTokens !== null) {
          liveTokens = streaming.reportedTokens
          reported = true
        } else {
          liveTokens = estimateStreamTokens(streaming)
        }
        chars = streaming.chars
        // The streaming step's decode window: from its earliest output to now.
        elapsedMs = Math.max(0, now - streaming.startTime)
        // The same first-token instant the Host settles on: the earliest token
        // delta (visible text/reasoning, or a tool-call name/argument), timed
        // from this step's step/start. A failed attempt's first token survives
        // an in-step retry in the Host's tally, so its recorded instant wins
        // whenever the open step already carries one.
        const open = view !== null && view !== undefined ? view.openStep : undefined
        const hostFirst = open !== null && open !== undefined && typeof open === 'object'
          && open.turn === streaming.turn && open.step === streaming.step
          && validMs(open.firstTokenTime) ? open.firstTokenTime : null
        const stepStart = streaming.stepStartTime !== null
          ? streaming.stepStartTime
          : (hostFirst !== null && open !== null && open !== undefined && validMs(open.startTime) ? open.startTime : null)
        const firstToken = hostFirst !== null ? hostFirst : streaming.firstTokenTime
        if (firstToken !== null && stepStart !== null) {
          stepTtftMs = Math.max(0, firstToken - stepStart)
        }
      }
      let ttftSumMs = 0
      let ttftCount = 0
      if (baseTtftMs !== null && baseTtftSteps > 0) {
        ttftSumMs = baseTtftMs * baseTtftSteps
        ttftCount = baseTtftSteps
      }
      if (stepTtftMs !== null) {
        ttftSumMs += stepTtftMs
        ttftCount += 1
      }
      const ttftMs = ttftCount > 0 ? ttftSumMs / ttftCount : null
      const ttftFirstMs = baseTtftSteps > 0
        ? baseTtftFirstMs
        : stepTtftMs
      const totalTokens = baseTokens + liveTokens
      const totalMs = baseMs + elapsedMs
      if (!(totalMs > 0) || !(totalTokens > 0)) return null
      return {
        turn: turnNumber,
        step: streaming === null ? null : streaming.step,
        streaming: streaming !== null,
        elapsedMs,
        baseTokens,
        baseMs,
        baseSteps,
        liveTokens,
        reported,
        chars,
        totalTokens,
        totalMs,
        tps: (totalTokens * 1000) / totalMs,
        ttftMs,
        ttftSteps: ttftCount,
        ttftFirstMs,
      }
    }

    /**
     * The open step from the Chat snapshot's Turn location (turn.steps carries
     * the step/start events). Used only when the Host projection does not
     * carry `openStep` at all — e.g. a hot-reloaded client against an older
     * Host. A step that already owns an Assistant or Tool node is past the
     * first-token wait (or is executing a tool), so it is never reported as
     * waiting: its step/start can be many seconds old by then.
     */
    function openStepFromSnapshot(snapshot) {
      if (snapshot === null || typeof snapshot !== 'object') return null
      const answered = new Set()
      visitChatNodes(snapshot, node => {
        if (node === null || typeof node !== 'object') return
        if (node.kind === 'assistant-step') {
          const data = node.data
          if (data !== null && typeof data === 'object'
            && typeof data.turn === 'number' && typeof data.step === 'number') {
            answered.add(String(data.turn) + ':' + String(data.step))
          }
          return
        }
        if (node.kind === 'tool-call') {
          const root = node.data !== null && typeof node.data === 'object' ? node.data.root : null
          if (root !== null && root !== undefined && typeof root === 'object'
            && typeof root.turn === 'number' && typeof root.step === 'number') {
            answered.add(String(root.turn) + ':' + String(root.step))
          }
        }
      })
      let best = null
      visitChatNodes(snapshot, node => {
        if (node === null || typeof node !== 'object') return
        const location = node.location
        if (location === null || location === undefined) return
        if (location.kind !== 'turn' && location.kind !== 'step') return
        const turn = location.turn
        if (turn === null || turn === undefined || typeof turn !== 'object') return
        if (typeof turn.turn !== 'number' || !Number.isFinite(turn.turn) || turn.status !== 'open') return
        const steps = Array.isArray(turn.steps) ? turn.steps : []
        const step = steps.length > 0 ? steps[steps.length - 1] : null
        if (step === null || typeof step !== 'object' || step.status !== 'open') return
        if (typeof step.step !== 'number' || !Number.isFinite(step.step)) return
        if (answered.has(String(turn.turn) + ':' + String(step.step))) return
        const start = step.start
        if (start === null || typeof start !== 'object') return
        const startTime = start.time
        if (typeof startTime !== 'number' || !Number.isFinite(startTime) || startTime <= 0) return
        if (best === null || turn.turn > best.turn || (turn.turn === best.turn && step.step > best.step)) {
          best = { turn: turn.turn, step: step.step, startTime }
        }
      })
      return best
    }

    /**
     * TTFT stopwatch for the request in flight: from the step/start the Host
     * records (request sent) to now, while the Chat snapshot still has no
     * token for that step. Once the first token arrives `readStreamingStep`
     * resolves the step and the ordinary live speed chip takes over.
     *
     * The Host projection's `openStep` is authoritative whenever the view
     * carries the field: an explicit `null` means no request is waiting for
     * its first token (for example while a tool call runs between steps).
     * Only a view from an older Host that lacks the field entirely falls back
     * to the Chat snapshot's open step.
     */
    function readWaitingTtft(snapshot, view, now) {
      const hasHostOpenStep = view !== null && view !== undefined
        && typeof view === 'object' && Object.prototype.hasOwnProperty.call(view, 'openStep')
      const open = hasHostOpenStep ? view.openStep : openStepFromSnapshot(snapshot)
      if (open === null || open === undefined || typeof open !== 'object') return null
      if (typeof open.turn !== 'number' || !Number.isFinite(open.turn)
        || typeof open.step !== 'number' || !Number.isFinite(open.step)
        || typeof open.startTime !== 'number' || !Number.isFinite(open.startTime)
        || open.startTime <= 0) return null
      const streaming = readStreamingStep(snapshot)
      if (streaming !== null && streaming.turn === open.turn && streaming.step === open.step) return null
      // A failed attempt may already have recorded the first token (the Host
      // keeps it across an in-step retry). The stopwatch only covers the time
      // before that instant, so it stays hidden once the Host knows it.
      if (validMs(open.firstTokenTime)) return null
      const current = typeof now === 'number' && Number.isFinite(now) ? now : open.startTime
      return {
        turn: open.turn,
        step: open.step,
        startTime: open.startTime,
        elapsedMs: Math.max(0, current - open.startTime),
      }
    }

    /**
     * First-token latency of the model request behind one assistant-step row.
     * Settled steps use the Host's per-step map. A running step has no settled
     * entry yet, so its first visible output time minus its step/start time
     * gives the same reading while the reasoning row is appearing.
     */
    function ttftOfAssistantNode(node, view, observed) {
      if (node === null || node === undefined || typeof node !== 'object'
        || node.kind !== 'assistant-step') return null
      const data = node.data
      if (data === null || data === undefined || typeof data !== 'object') return null
      const turn = data.turn
      const step = data.step
      if (typeof turn !== 'number' || !Number.isFinite(turn)
        || typeof step !== 'number' || !Number.isFinite(step)) return null
      const reading = view !== null && view !== undefined && view.turns !== undefined
        ? view.turns[String(turn)]
        : undefined
      const stored = reading !== undefined && reading !== null
        && reading.stepTtfts !== undefined && reading.stepTtfts !== null
        ? reading.stepTtfts[String(step)]
        : undefined
      if (typeof stored === 'number' && Number.isFinite(stored) && stored >= 0) return stored
      const cacheKey = String(turn) + ':' + String(step)
      if (data.status !== 'running') {
        const cached = observed !== null && observed !== undefined ? observed.get(cacheKey) : undefined
        return typeof cached === 'number' && Number.isFinite(cached) && cached >= 0 ? cached : null
      }
      const location = node.location
      const start = location !== null && location !== undefined && location.kind === 'step'
        && location.step !== null && typeof location.step === 'object'
        && location.step.start !== null && typeof location.step.start === 'object'
        ? location.step.start.time
        : undefined
      const open = view !== null && view !== undefined ? view.openStep : undefined
      // A failed attempt's first token survives an in-step retry in the Host's
      // tally; the chat snapshot restarts its own clock at the retry, so read
      // the Host's recorded instant whenever it has one.
      if (open !== null && open !== undefined && typeof open === 'object'
        && open.turn === turn && open.step === step && validMs(open.firstTokenTime)) {
        const from = typeof start === 'number' && Number.isFinite(start) && start > 0
          ? start
          : (validMs(open.startTime) ? open.startTime : null)
        if (from === null) return null
        const running = Math.max(0, open.firstTokenTime - from)
        if (observed !== null && observed !== undefined && typeof observed.set === 'function') {
          observed.set(cacheKey, running)
        }
        return running
      }
      if (typeof start !== 'number' || !Number.isFinite(start) || start <= 0) return null
      // `data.time` is the first visible token only once the step has visible
      // text or reasoning; before that it is the step/start fallback. A step
      // that starts with tool-call arguments has no visible token at all.
      if (!hasVisibleTextBlocks(data.blocks)) return null
      const firstVisible = data.time
      if (typeof firstVisible !== 'number' || !Number.isFinite(firstVisible) || firstVisible < start) return null
      const running = firstVisible - start
      if (observed !== null && observed !== undefined && typeof observed.set === 'function') {
        observed.set(cacheKey, running)
      }
      return running
    }

    function validMs(value) {
      return typeof value === 'number' && Number.isFinite(value) && value >= 0
    }

    /**
     * All timings for one assistant step: TTFT, actual reasoning-token span,
     * and actual output phase span (output token -> completed message).
     * Settled steps read the Host maps. A running step uses its snapshot's
     * first-visible time and a per-step observation record to time the live
     * phases; the settled Host values replace them.
     */
    function timingsOfAssistantNode(node, view, observed, observedPhases, now) {
      const ttftMs = ttftOfAssistantNode(node, view, observed)
      const empty = { ttftMs, thinkMs: null, outputMs: null }
      if (node === null || node === undefined || typeof node !== 'object'
        || node.kind !== 'assistant-step') return empty
      const data = node.data
      if (data === null || data === undefined || typeof data !== 'object') return empty
      const turn = data.turn
      const step = data.step
      if (typeof turn !== 'number' || !Number.isFinite(turn)
        || typeof step !== 'number' || !Number.isFinite(step)) return empty
      const reading = view !== null && view !== undefined && view.turns !== undefined
        ? view.turns[String(turn)]
        : undefined
      const stepKey = String(step)
      const storedThink = reading !== undefined && reading !== null
        && reading.stepThinkMs !== undefined && reading.stepThinkMs !== null
        ? reading.stepThinkMs[stepKey]
        : undefined
      const storedOutput = reading !== undefined && reading !== null
        && reading.stepOutputMs !== undefined && reading.stepOutputMs !== null
        ? reading.stepOutputMs[stepKey]
        : undefined
      let thinkMs = validMs(storedThink) ? storedThink : null
      let outputMs = validMs(storedOutput) ? storedOutput : null
      const cacheKey = String(turn) + ':' + stepKey
      const phases = observedPhases !== null && observedPhases !== undefined
        && typeof observedPhases.get === 'function'
        ? observedPhases.get(cacheKey)
        : undefined
      if (data.status !== 'running') {
        if (thinkMs === null && phases !== null && phases !== undefined && validMs(phases.thinkMs)) {
          thinkMs = phases.thinkMs
        }
        if (outputMs === null && phases !== null && phases !== undefined && validMs(phases.outputMs)) {
          outputMs = phases.outputMs
        }
        return { ttftMs, thinkMs, outputMs }
      }
      const blocks = Array.isArray(data.blocks) ? data.blocks : []
      const firstVisible = blocks.find(block => block !== null && typeof block === 'object'
        && (block.kind === 'reasoning' || block.kind === 'text')
        && typeof block.text === 'string' && block.text.trim() !== '')
      const hasReason = blocks.some(block => block !== null && typeof block === 'object'
        && block.kind === 'reasoning' && typeof block.text === 'string' && block.text.trim() !== '')
      const hasOutput = blocks.some(block => block !== null && typeof block === 'object'
        && ((block.kind === 'text' && typeof block.text === 'string' && block.text.trim() !== '')
          || block.kind === 'tool-call'))
      const live = phases !== null && phases !== undefined && typeof phases === 'object' ? phases : {}
      if (observedPhases !== null && observedPhases !== undefined && typeof observedPhases.set === 'function') {
        observedPhases.set(cacheKey, live)
      }
      const current = validMs(now) ? now : 0
      if (hasReason && !validMs(live.thinkStart)) {
        live.thinkStart = firstVisible !== undefined && firstVisible.kind === 'reasoning'
          && typeof data.time === 'number' && Number.isFinite(data.time)
          ? data.time
          : current
      }
      if (hasOutput && !validMs(live.outputStart)) {
        live.outputStart = !hasReason && typeof data.time === 'number' && Number.isFinite(data.time)
          ? data.time
          : current
        if (hasReason && validMs(live.thinkStart) && !validMs(live.thinkEnd)) {
          live.thinkEnd = current
          live.thinkMs = Math.max(0, live.thinkEnd - live.thinkStart)
        }
      }
      if (hasReason && validMs(live.thinkStart)) {
        if (validMs(live.thinkEnd)) thinkMs = Math.max(0, live.thinkEnd - live.thinkStart)
        else if (current > live.thinkStart) thinkMs = current - live.thinkStart
      }
      if (hasOutput && validMs(live.outputStart) && current >= live.outputStart) {
        outputMs = current - live.outputStart
        live.outputMs = outputMs
      }
      return { ttftMs, thinkMs, outputMs }
    }

    /**
     * Write the timing label onto each visible reasoning row as data attributes:
     * CSS renders "TTFT … · 思考 …" before the leading icon and the "思考"
     * title, without injecting or replacing React-owned child nodes.
     */
    function syncReasoningTtft(doc, snapshot, view, t, observed, observedPhases, now) {
      if (doc === null || doc === undefined || typeof doc !== 'object'
        || typeof doc.querySelectorAll !== 'function') return 0
      const roots = doc.querySelectorAll('[data-variant="think"]')
      if (roots === null || roots === undefined) return 0
      const nodes = snapshot !== null && snapshot !== undefined && typeof snapshot === 'object'
        ? snapshot.nodes
        : undefined
      let shown = 0
      for (const root of roots) {
        if (root === null || root === undefined || typeof root !== 'object') continue
        const holder = typeof root.closest === 'function' ? root.closest('[data-chat-node-key]') : null
        const key = holder !== null && holder !== undefined && typeof holder.getAttribute === 'function'
          ? holder.getAttribute('data-chat-node-key')
          : null
        const node = key !== null && key !== undefined && nodes !== null && nodes !== undefined
          && typeof nodes.get === 'function'
          ? nodes.get(key)
          : undefined
        const timings = timingsOfAssistantNode(node, view, observed, observedPhases, now)
        const header = typeof root.querySelector === 'function'
          ? root.querySelector('[data-disclosure-header]')
          : null
        const labelParts = []
        const titleParts = []
        if (validMs(timings.ttftMs)) {
          const value = formatTtft(timings.ttftMs)
          labelParts.push(t('ttft.prefix', { value }))
          titleParts.push(t('ttft.title', { value }))
        }
        if (validMs(timings.thinkMs)) {
          const value = formatTtft(timings.thinkMs)
          labelParts.push(t('think.prefix', { value }))
          titleParts.push(t('think.title', { value }))
        }
        if (labelParts.length === 0 || header === null || header === undefined) {
          if (typeof root.removeAttribute === 'function') root.removeAttribute('data-turn-speed-ttft')
          if (header !== null && header !== undefined && typeof header.removeAttribute === 'function') {
            header.removeAttribute('data-turn-speed-ttft')
            header.removeAttribute('title')
          }
          continue
        }
        const label = labelParts.join(t('timing.separator'))
        if (typeof root.setAttribute === 'function') {
          root.setAttribute('data-turn-speed-ttft', label)
        }
        if (typeof header.setAttribute === 'function') {
          header.setAttribute('data-turn-speed-ttft', label)
          header.setAttribute('title', titleParts.join('\n'))
        }
        shown += 1
      }
      return shown
    }

    function clearOutputTiming(root) {
      if (root === null || root === undefined || typeof root !== 'object') return
      if (typeof root.removeAttribute === 'function') {
        root.removeAttribute('data-turn-speed-output')
        root.removeAttribute('title')
      }
    }

    /**
     * Write the actual output-phase duration onto the first response Markdown
     * block of each assistant step. CSS renders it as a blue line before the
     * response text. Reasoning-body Markdown lives inside `[data-variant=think]`
     * and is deliberately skipped.
     */
    function syncOutputTiming(doc, snapshot, view, t, observed, observedPhases, now) {
      if (doc === null || doc === undefined || typeof doc !== 'object'
        || typeof doc.querySelectorAll !== 'function') return 0
      const seats = doc.querySelectorAll('[data-chat-node-key][data-chat-flow-kind="assistant-step"]')
      if (seats === null || seats === undefined) return 0
      const nodes = snapshot !== null && snapshot !== undefined && typeof snapshot === 'object'
        ? snapshot.nodes
        : undefined
      let shown = 0
      for (const seat of seats) {
        if (seat === null || seat === undefined || typeof seat !== 'object'
          || typeof seat.getAttribute !== 'function' || typeof seat.querySelectorAll !== 'function') continue
        const key = seat.getAttribute('data-chat-node-key')
        const node = key !== null && key !== undefined && nodes !== null && nodes !== undefined
          && typeof nodes.get === 'function'
          ? nodes.get(key)
          : undefined
        const timings = timingsOfAssistantNode(node, view, observed, observedPhases, now)
        const roots = seat.querySelectorAll('[class*="markdown"]')
        if (roots === null || roots === undefined) continue
        let chosen = null
        for (const root of roots) {
          if (root === null || root === undefined || typeof root.closest !== 'function') continue
          if (root.closest('[data-chat-node-key]') !== seat) continue
          if (root.closest('[data-variant="think"]') !== null) continue
          const parent = root.parentElement
          if (parent !== null && parent !== undefined && typeof parent.closest === 'function'
            && parent.closest('[class*="markdown"]') !== null) continue
          if (chosen === null) chosen = root
          else clearOutputTiming(root)
        }
        if (chosen === null) continue
        if (!validMs(timings.outputMs) || typeof chosen.setAttribute !== 'function') {
          clearOutputTiming(chosen)
          continue
        }
        const value = formatTtft(timings.outputMs)
        chosen.setAttribute('data-turn-speed-output', t('output.prefix', { value }))
        chosen.setAttribute('title', t('output.title', { value }))
        shown += 1
      }
      return shown
    }

    /**
     * The TTFT stopwatch shown while a request is in flight. Unlike the
     * absolutely-positioned speed chip, this row is inserted into the chat
     * flow just before the running indicator — the place where the reasoning
     * row will appear — so it takes its own line and never covers the
     * content above it.
     */
    function syncWaitingTtft(doc, snapshot, view, t, now) {
      if (doc === null || doc === undefined || typeof doc.querySelectorAll !== 'function') return null
      const waiting = readWaitingTtft(snapshot, view, now)
      const hosts = doc.querySelectorAll('[data-chat-running]')
      let host = null
      if (hosts !== null && hosts !== undefined) {
        for (const candidate of hosts) {
          if (candidate === null || candidate === undefined) continue
          if (typeof candidate.hasAttribute === 'function' && candidate.hasAttribute('data-holding')) continue
          host = candidate
          break
        }
      }
      const existing = doc.querySelectorAll('[data-turn-speed-ttft-wait-row]')
      const content = waiting !== null && host !== null && typeof host.querySelector === 'function'
        ? host.querySelector('[class*="runningContent"]')
        : null
      const anchorNode = content !== null && content !== undefined && content.parentNode === host ? content : null
      if (waiting === null || host === null || (anchorNode === null && typeof host.insertBefore !== 'function')) {
        if (existing !== null && existing !== undefined) {
          for (const row of existing) {
            if (row !== null && row !== undefined && typeof row.remove === 'function') row.remove()
          }
        }
        return null
      }
      let row = null
      if (existing !== null && existing !== undefined) {
        for (const candidate of existing) {
          if (candidate === null || candidate === undefined) continue
          if (candidate.parentNode === host) row = candidate
          else if (typeof candidate.remove === 'function') candidate.remove()
        }
      }
      if (row === null) {
        if (typeof doc.createElement !== 'function') return null
        row = doc.createElement('div')
        row.className = 'dsh-turn-speed-ttft-wait-row'
        if (typeof row.setAttribute === 'function') row.setAttribute('data-turn-speed-ttft-wait-row', '')
        if (anchorNode !== null) host.insertBefore(row, anchorNode)
        else if (typeof host.appendChild === 'function') host.appendChild(row)
        else return null
      } else if (anchorNode !== null && row.nextSibling !== anchorNode) {
        host.insertBefore(row, anchorNode)
      }
      const value = formatTtft(waiting.elapsedMs)
      const text = t('ttft.waiting', { value })
      if (row.textContent !== text) row.textContent = text
      const title = t('ttft.waitingTitle', { value })
      if (row.title !== title) row.title = title
      if (typeof row.getAttribute === 'function' && row.getAttribute('aria-label') !== title
        && typeof row.setAttribute === 'function') row.setAttribute('aria-label', title)
      return row
    }

    /**
     * Ambient entry that labels every reasoning row with its step's TTFT and
     * thinking duration, and each visible response with its output duration.
     * It renders null in the composer dock; effects keep the DOM attributes in
     * sync with the Chat snapshot, Host projection, live clock, and any rows
     * that appear later (opening a folded process, pagination).
     */
    function ReasoningTtft(props) {
      const t = typeof props.t === 'function' ? props.t : key => key
      const useProjection = typeof props.useProjection === 'function' ? props.useProjection : null
      const view = useProjection === null ? null : useProjection('turnSpeed', selectView)
      const snapshot = typeof props.useChat === 'function' ? props.useChat(value => value) : null
      const running = typeof props.useSession === 'function'
        ? props.useSession(session => session.running)
        : false
      const observed = React.useRef === undefined ? null : React.useRef(new Map())
      const observedPhases = React.useRef === undefined ? null : React.useRef(new Map())
      const observedSession = React.useRef === undefined ? null : React.useRef(null)
      if (observed !== null && observedSession !== null && observedSession.current !== (props.sessionId ?? null)) {
        observed.current.clear()
        if (observedPhases !== null) observedPhases.current.clear()
        observedSession.current = props.sessionId ?? null
      }
      const observedMap = observed === null ? null : observed.current
      const observedPhasesMap = observedPhases === null ? null : observedPhases.current
      const [now, setNow] = React.useState(() => Date.now())
      const latest = React.useRef === undefined ? null : React.useRef(null)
      if (latest !== null) {
        latest.current = {
          snapshot,
          view,
          t,
          observed: observedMap,
          observedPhases: observedPhasesMap,
          now,
        }
      }
      const waitingNow = readWaitingTtft(snapshot, view, now)
      const waitingKey = waitingNow === null
        ? ''
        : String(waitingNow.turn) + ':' + String(waitingNow.step) + ':' + String(waitingNow.startTime)
      // Start the stopwatch at 0.00s the moment the request starts, instead
      // of waiting up to half a second for the next clock tick.
      React.useEffect(() => {
        if (waitingKey === '') return undefined
        setNow(Date.now())
        return undefined
      }, [waitingKey])

      React.useEffect(() => {
        if (!running) return undefined
        setNow(Date.now())
        const timer = window.setInterval(() => setNow(Date.now()), waitingKey === '' ? LIVE_REFRESH_MS : WAITING_REFRESH_MS)
        return () => window.clearInterval(timer)
      }, [running, waitingKey === ''])

      React.useEffect(() => {
        const doc = typeof document === 'undefined' ? null : document
        syncReasoningTtft(doc, snapshot, view, t, observedMap, observedPhasesMap, now)
        syncOutputTiming(doc, snapshot, view, t, observedMap, observedPhasesMap, now)
        syncWaitingTtft(doc, snapshot, view, t, now)
      }, [snapshot, view, t, now])

      React.useEffect(() => {
        if (typeof document === 'undefined' || typeof MutationObserver !== 'function') return undefined
        let scheduled = false
        const run = () => {
          scheduled = false
          const current = latest === null
            ? {
              snapshot,
              view,
              t,
              observed: observedMap,
              observedPhases: observedPhasesMap,
              now,
            }
            : latest.current
          if (current !== null && current !== undefined) {
            syncReasoningTtft(document, current.snapshot, current.view, current.t,
              current.observed, current.observedPhases, current.now)
            syncOutputTiming(document, current.snapshot, current.view, current.t,
              current.observed, current.observedPhases, current.now)
            syncWaitingTtft(document, current.snapshot, current.view, current.t, current.now)
          }
        }
        const observer = new MutationObserver(() => {
          if (scheduled) return
          scheduled = true
          Promise.resolve().then(run)
        })
        if (document.body !== null && document.body !== undefined) {
          observer.observe(document.body, { childList: true, subtree: true })
        }
        run()
        return () => {
          observer.disconnect()
          const roots = document.querySelectorAll('[data-variant="think"]')
          if (roots !== null && roots !== undefined) {
            for (const root of roots) {
              if (root !== null && root !== undefined && typeof root.removeAttribute === 'function') {
                root.removeAttribute('data-turn-speed-ttft')
              }
              const header = root !== null && root !== undefined && typeof root.querySelector === 'function'
                ? root.querySelector('[data-disclosure-header]')
                : null
              if (header !== null && header !== undefined && typeof header.removeAttribute === 'function') {
                header.removeAttribute('data-turn-speed-ttft')
                header.removeAttribute('title')
              }
            }
          }
          const outputs = document.querySelectorAll('[data-turn-speed-output]')
          if (outputs !== null && outputs !== undefined) {
            for (const root of outputs) clearOutputTiming(root)
          }
          const waitingRows = document.querySelectorAll('[data-turn-speed-ttft-wait-row]')
          if (waitingRows !== null && waitingRows !== undefined) {
            for (const row of waitingRows) {
              if (row !== null && row !== undefined && typeof row.remove === 'function') row.remove()
            }
          }
        }
      }, [])

      return null
    }

    /**
     * Slot entry: one per completed turn. Reads `turnSpeed.turns[turn]` from
     * the host projection and shows the model speed for the whole turn —
     * counted output tokens ÷ summed model decode time — plus an expandable
     * breakdown. A turn without any token report renders nothing.
     */
    function TurnSpeedBadge(props) {
      const [open, setOpen] = React.useState(false)
      const t = typeof props.t === 'function' ? props.t : key => key
      const useProjection = typeof props.useProjection === 'function' ? props.useProjection : null
      const view = useProjection === null ? null : useProjection('turnSpeed', selectView)
      const turn = props.turn
      const turnNumber = turn !== null && typeof turn === 'object' && typeof turn.turn === 'number'
        ? turn.turn
        : null
      if (view === null || view === undefined || turnNumber === null) return null
      const reading = view.turns[String(turnNumber)]
      if (reading === undefined || reading === null) return null

      const tps = typeof reading.tps === 'number' && Number.isFinite(reading.tps)
        ? reading.tps : null
      if (tps === null) return null
      const speed = formatSpeed(tps)
      const display = (reading.estimated ? '≈' : '') + t('speed', { value: speed })
      const seconds = formatSeconds(reading.windowMs ?? 0)
      const hasWall = typeof reading.wallMs === 'number' && Number.isFinite(reading.wallMs)

      const rows = [
        h('dt', { key: 'tokens-label' }, t('details.tokens')),
        h('dd', { key: 'tokens-value' }, formatCount(reading.tokens)),
      ]
      if (reading.outputTokens > reading.tokens) {
        rows.push(
          h('dt', { key: 'all-label' }, t('details.outputAll')),
          h('dd', { key: 'all-value' }, formatCount(reading.outputTokens)),
        )
      }
      rows.push(
        h('dt', { key: 'window-label' }, t(reading.estimated ? 'details.window.span' : 'details.window.decode')),
        h('dd', { key: 'window-value' }, t('unit.seconds', { value: seconds })),
      )
      if (hasWall) {
        rows.push(
          h('dt', { key: 'wall-label' }, t('details.wall')),
          h('dd', { key: 'wall-value' }, t('unit.seconds', { value: formatSeconds(reading.wallMs) })),
        )
      }
      if (reading.ttftMs !== null && reading.ttftMs !== undefined) {
        rows.push(
          h('dt', { key: 'ttft-label' }, t('details.ttft')),
          h('dd', { key: 'ttft-value' }, t('unit.seconds', { value: formatSeconds(reading.ttftMs) })),
        )
      }
      if (typeof reading.ttftSteps === 'number' && reading.ttftSteps > 1
        && reading.ttftFirstMs !== null && reading.ttftFirstMs !== undefined) {
        rows.push(
          h('dt', { key: 'ttft-first-label' }, t('details.ttftFirst')),
          h('dd', { key: 'ttft-first-value' }, t('unit.seconds', { value: formatSeconds(reading.ttftFirstMs) })),
        )
      }
      rows.push(
        h('dt', { key: 'steps-label' }, t('details.steps')),
        h('dd', { key: 'steps-value' }, String(reading.steps)),
      )

      const tip = [
        t('tip.headline', { value: speed }),
        t('tip.breakdown', { tokens: formatCount(reading.tokens), seconds }),
        ...(hasWall ? [t('tip.wall', { seconds: formatSeconds(reading.wallMs) })] : []),
        ...(reading.ttftMs === null || reading.ttftMs === undefined
          ? []
          : [t('tip.ttft', {
            seconds: formatSeconds(reading.ttftMs),
            steps: typeof reading.ttftSteps === 'number' ? reading.ttftSteps : reading.steps,
          })]),
        t('tip.steps', { steps: reading.steps }),
        open ? t('tip.collapse') : t('tip.expand'),
      ].join('\n')

      const panelId = 'dsh-turn-speed-details-' + String(props.seq)
      return h('div', { className: 'dsh-turn-speed-root', 'data-turn-speed': reading.estimated ? 'estimated' : 'exact' },
        h('button', {
          type: 'button',
          className: 'dsh-turn-speed-trigger',
          title: tip,
          'aria-expanded': open,
          'aria-controls': panelId,
          onClick: () => setOpen(value => !value),
        },
          h(GaugeIcon, { key: 'icon' }),
          h('span', { className: 'dsh-turn-speed-label', key: 'label' }, t('label')),
          h('span', { className: 'dsh-turn-speed-value', key: 'value' }, display),
          h(ChevronIcon, { key: 'chevron' }),
        ),
        open
          ? h('div', { id: panelId, className: 'dsh-turn-speed-details' },
            h('dl', { className: 'dsh-turn-speed-grid' }, rows),
            h('p', { className: 'dsh-turn-speed-note' },
              t(reading.estimated ? 'note.estimated' : 'note.exact')),
          )
          : null,
      )
    }

    /**
     * Find the running indicator ("深度求索中，用时 24秒 …") and the right edge
     * of its text so the live chip can sit just after it, on the same line.
     * The chip is fixed-positioned and does not take part in the flow.
     */
    function measureRunningAnchor() {
      if (typeof document === 'undefined') return null
      const candidates = document.querySelectorAll('[data-chat-running]')
      for (const running of candidates) {
        if (running.hasAttribute('data-holding')) continue
        const content = running.querySelector('[class*="runningContent"]')
          ?? running.lastElementChild ?? running
        const box = content.getBoundingClientRect()
        if (box.width === 0 && box.height === 0) continue
        if (typeof window !== 'undefined' && typeof window.innerHeight === 'number'
          && (box.bottom < 0 || box.top > window.innerHeight)) return null
        return { left: Math.round(box.right + 10), top: Math.round(box.top + box.height / 2) }
      }
      return null
    }

    /** Whether two anchor measurements point at the same spot. */
    function sameAnchor(a, b) {
      if (a === null || b === null) return a === b
      return a.left === b.left && a.top === b.top
    }

    /**
     * Ambient entry (registered in the composer dock so it receives the
     * session-scoped hooks; it renders nothing in the dock itself). Its one
     * visible element is portalled to the document body and fixed beside the
     * running indicator, e.g. "深度求索中，用时 24秒 …  ≈41.7 tok/s". It stays
     * for the whole turn — across text, tool-call arguments, and the gaps
     * between steps — and disappears when the turn ends.
     */
    function LiveTurnSpeed(props) {
      const t = typeof props.t === 'function' ? props.t : key => key
      const useProjection = typeof props.useProjection === 'function' ? props.useProjection : null
      const view = useProjection === null ? null : useProjection('turnSpeed', selectView)
      const snapshot = typeof props.useChat === 'function' ? props.useChat(value => value) : null
      const running = typeof props.useSession === 'function'
        ? props.useSession(session => session.running)
        : false
      const Portal = typeof props.useDocumentPortal === 'function' ? props.useDocumentPortal() : null
      const [now, setNow] = React.useState(() => Date.now())
      const [anchor, setAnchor] = React.useState(null)
      const [open, setOpen] = React.useState(false)

      React.useEffect(() => {
        if (!running) {
          setOpen(false)
          return undefined
        }
        let frame = 0
        const measure = () => {
          const next = measureRunningAnchor()
          setAnchor(prev => (sameAnchor(prev, next) ? prev : next))
        }
        // The running line moves while the reply streams (new lines above it,
        // a growing duration, a reflow). Measuring only on scroll/resize or
        // every half second leaves the fixed-position chip at its previous
        // line for a moment. Follow it on every animation frame instead;
        // equal anchors reuse the previous object so React bails out.
        const follow = () => {
          measure()
          frame = window.requestAnimationFrame(follow)
        }
        measure()
        frame = window.requestAnimationFrame(follow)
        const timer = window.setInterval(() => setNow(Date.now()), LIVE_REFRESH_MS)
        return () => {
          window.clearInterval(timer)
          if (frame !== 0) window.cancelAnimationFrame(frame)
        }
      }, [running])

      if (!running || Portal === null) return null
      const live = readLiveReading(snapshot, view, now)
      if (live === null || anchor === null) return null
      const speed = formatSpeed(live.tps)
      const exactTokens = live.reported || live.liveTokens === 0
      const tipLines = [
        t('live.title', { value: speed }),
        t(exactTokens ? 'live.elapsedReported' : 'live.elapsed', {
          tokens: formatCount(live.totalTokens),
          seconds: formatSeconds(live.totalMs),
        }),
      ]
      if (live.baseSteps > 0) {
        tipLines.push(t('live.settled', { steps: live.baseSteps, tokens: formatCount(live.baseTokens) }))
      }
      if (live.streaming && live.liveTokens > 0) {
        tipLines.push(t('live.streaming', { tokens: formatCount(live.liveTokens) }))
      }
      tipLines.push(t('live.note'))
      tipLines.push(open ? t('live.collapse') : t('live.expand'))
      const tip = tipLines.join('\n')

      const rows = [
        h('dt', { key: 'live-tokens-label' }, t('live.details.tokens')),
        h('dd', { key: 'live-tokens-value' }, formatCount(live.totalTokens)),
        h('dt', { key: 'live-decode-label' }, t('live.details.decode')),
        h('dd', { key: 'live-decode-value' }, t('unit.seconds', { value: formatSeconds(live.totalMs) })),
      ]
      if (live.ttftMs !== null && live.ttftMs !== undefined) {
        rows.push(
          h('dt', { key: 'live-ttft-label' }, t('details.ttft')),
          h('dd', { key: 'live-ttft-value' }, t('unit.seconds', { value: formatSeconds(live.ttftMs) })),
        )
      }
      if (typeof live.ttftSteps === 'number' && live.ttftSteps > 1
        && live.ttftFirstMs !== null && live.ttftFirstMs !== undefined) {
        rows.push(
          h('dt', { key: 'live-ttft-first-label' }, t('details.ttftFirst')),
          h('dd', { key: 'live-ttft-first-value' }, t('unit.seconds', { value: formatSeconds(live.ttftFirstMs) })),
        )
      }
      if (live.baseSteps > 0) {
        rows.push(
          h('dt', { key: 'live-settled-label' }, t('live.details.settled')),
          h('dd', { key: 'live-settled-value' }, t('live.details.settledValue', {
            steps: live.baseSteps,
            tokens: formatCount(live.baseTokens),
            seconds: formatSeconds(live.baseMs),
          })),
        )
      }
      if (live.streaming && live.liveTokens > 0) {
        rows.push(
          h('dt', { key: 'live-streaming-label' }, t('live.details.streaming')),
          h('dd', { key: 'live-streaming-value' }, t(
            live.reported ? 'live.details.streamingValueReported' : 'live.details.streamingValueEstimated',
            {
              tokens: formatCount(live.liveTokens),
              seconds: formatSeconds(live.elapsedMs),
            },
          )),
        )
      }
      rows.push(
        h('dt', { key: 'live-steps-label' }, t('live.details.steps')),
        h('dd', { key: 'live-steps-value' }, String(live.baseSteps + (live.streaming ? 1 : 0))),
      )

      const panelId = 'dsh-turn-speed-live-details-' + String(live.turn)
      // Keep the panel inside the viewport when the chip sits near its right edge.
      let panelLeft = anchor.left
      if (typeof window !== 'undefined' && typeof window.innerWidth === 'number' && window.innerWidth > 0) {
        const maxPanelWidth = Math.min(440, window.innerWidth - 24)
        panelLeft = Math.max(8, Math.min(anchor.left, window.innerWidth - maxPanelWidth - 12))
      }
      // The running line usually sits just above the composer, so there is no
      // room below it. Open the panel upwards there (it would both fall off
      // the viewport bottom and sit under the composer seat); a line near the
      // top of the viewport keeps the panel below the chip.
      const viewportHeight = typeof window !== 'undefined' && typeof window.innerHeight === 'number'
        ? window.innerHeight
        : 0
      const openUp = viewportHeight > 0 && anchor.top > viewportHeight - 240
      const panelStyle = openUp
        ? { left: panelLeft + 'px', top: anchor.top - 12 + 'px', transform: 'translateY(-100%)' }
        : { left: panelLeft + 'px', top: anchor.top + 14 + 'px' }

      return h(Portal, { key: 'turn-speed-live' },
        h('div', {
          className: 'dsh-turn-speed-live-wrap',
          style: { left: anchor.left + 'px', top: anchor.top + 'px' },
        },
          h('button', {
            type: 'button',
            className: 'dsh-turn-speed-live',
            title: tip,
            'aria-label': tip.replace(/\n/g, '; '),
            'aria-expanded': open,
            'aria-controls': panelId,
            'data-turn-speed-live': live.reported ? 'reported' : live.streaming ? 'estimated' : 'settled',
            onClick: () => setOpen(value => !value),
          },
            h(GaugeIcon, { key: 'icon' }),
            h('span', { className: 'dsh-turn-speed-live-value', key: 'value' }, '≈' + t('speed', { value: speed })),
            h(ChevronIcon, { key: 'chevron' }),
          ),
          open
            ? h('div', {
              id: panelId,
              className: 'dsh-turn-speed-details dsh-turn-speed-live-details',
              style: panelStyle,
            },
              h('dl', { className: 'dsh-turn-speed-grid' }, rows),
              h('p', { className: 'dsh-turn-speed-note' }, t('live.details.note')),
            )
            : null,
        ),
      )
    }

    /** Put the stylesheet in the document while this plugin is active. */
    function installStyles() {
      if (typeof document === 'undefined') return () => {}
      const tag = document.createElement('style')
      tag.dataset.plugin = 'dsh-turn-speed'
      tag.textContent = css
      document.head.appendChild(tag)
      return () => { tag.remove() }
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(installStyles, 'turn-speed: styles')
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'turn-speed: dictionaries')
        ctx.effect(() => ctx.slots.inject(SLOT, () => ctx.slots.register({
          name: SLOT,
          id: 'turn-speed',
          order: 100,
          locale: NS,
        }, TurnSpeedBadge)), 'turn-speed: readout')
        ctx.effect(() => ctx.slots.inject(LIVE_SLOT, () => ctx.slots.register({
          name: LIVE_SLOT,
          id: 'turn-speed-live',
          order: 2,
          locale: NS,
        }, LiveTurnSpeed)), 'turn-speed: live readout')
        ctx.effect(() => ctx.slots.inject(LIVE_SLOT, () => ctx.slots.register({
          name: LIVE_SLOT,
          id: 'turn-speed-ttft',
          order: 3,
          locale: NS,
        }, ReasoningTtft)), 'turn-speed: reasoning timings')
      },
      /** Pure helpers exposed for tests; the renderer only uses inject/apply. */
      formatSpeed,
      formatCount,
      formatSeconds,
      formatTtft,
      LIVE_REFRESH_MS,
      WAITING_REFRESH_MS,
      readLiveReading,
      readWaitingTtft,
      openStepFromSnapshot,
      ttftOfAssistantNode,
      timingsOfAssistantNode,
      syncReasoningTtft,
      syncOutputTiming,
      syncWaitingTtft,
      measureRunningAnchor,
      sameAnchor,
    }
  },
})
