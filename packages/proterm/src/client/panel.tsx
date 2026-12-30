import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react'
import { createPortal } from 'react-dom'
import {
  AlertCircle,
  BookOpen,
  BookPlus,
  Check,
  ClipboardPaste,
  Copy,
  Lightbulb,
  LoaderCircle,
  RefreshCw,
  Sparkles,
  Target,
  Wand2,
  X,
} from 'lucide-react'
import {
  api,
  getGlossaryData,
  glossarySave,
  type GlossaryTerm,
  type ProtermResult,
  type ProtermTerm,
  type TranslateState,
} from './api.js'
import { panelStore, readComposerDraft } from './store.js'
import { AUTO_SCENE, detectScene } from './scene.js'
import './proterm.css'

const DEFAULT_SCENES = ['游戏开发', '产品需求', '技术研发', '通用职场']
const CUSTOM_SCENE = '自定义'
const FALLBACK_SCENE = '通用职场'
const SETTINGS_KEY = 'proterm:settings:v2'
const LEGACY_SETTINGS_KEY = 'proterm:settings:v1'
const MAX_TEXT = 2000

type Phase = 'idle' | 'loading' | 'done' | 'error'

interface SavedSettings {
  scene: string
  customScene: string
  includeContext: boolean
}

function readSettings(): SavedSettings {
  try {
    const storedV2 = localStorage.getItem(SETTINGS_KEY)
    const raw = JSON.parse(storedV2 ?? localStorage.getItem(LEGACY_SETTINGS_KEY) ?? 'null')
    const rawScene = storedV2 && typeof raw?.scene === 'string' ? raw.scene : ''
    const known = DEFAULT_SCENES.includes(rawScene)
    const custom = typeof raw?.customScene === 'string' ? raw.customScene : ''
    return {
      scene: known || rawScene === CUSTOM_SCENE || rawScene === AUTO_SCENE
        ? rawScene
        : rawScene ? CUSTOM_SCENE : AUTO_SCENE,
      customScene: rawScene && !known && rawScene !== CUSTOM_SCENE && rawScene !== AUTO_SCENE ? rawScene : custom,
      includeContext: raw?.includeContext !== false,
    }
  } catch {
    return { scene: AUTO_SCENE, customScene: '', includeContext: true }
  }
}

function writeSettings(settings: SavedSettings) {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)) } catch { /* storage unavailable: the panel still works */ }
}

function pickKnownTerms(terms: GlossaryTerm[], scene: string, sourceText: string, contextText: string) {
  const haystack = `${sourceText}\n${contextText}`.toLowerCase()
  const direct = terms.filter(entry => [entry.term, ...(entry.aliases ?? [])]
    .some(word => word && haystack.includes(word.toLowerCase())))
  const categoryExists = terms.some(entry => entry.category === scene)
  const byCategory = categoryExists ? terms.filter(entry => entry.category === scene) : []
  const merged: GlossaryTerm[] = []
  const seen = new Set<string>()
  for (const entry of [...direct, ...byCategory]) {
    if (seen.has(entry.id)) continue
    seen.add(entry.id)
    merged.push(entry)
    if (merged.length >= 24) break
  }
  return merged
}

function fallbackCopy(value: string) {
  try {
    const area = document.createElement('textarea')
    area.value = value
    area.setAttribute('readonly', '')
    area.style.position = 'fixed'
    area.style.top = '-1000px'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    const ok = document.execCommand('copy')
    area.remove()
    return ok
  } catch {
    return false
  }
}

/** The frame-wide 行话 panel. It stays mounted while closed so a running translation can finish. */
export function ProtermPanel() {
  const panel = panelStore.use()
  const [initial] = useState(readSettings)
  const [text, setText] = useState('')
  const [scene, setScene] = useState(initial.scene)
  const [customScene, setCustomScene] = useState(initial.customScene)
  const [includeContext, setIncludeContext] = useState(initial.includeContext)
  const [context, setContext] = useState('')
  const [phase, setPhase] = useState<Phase>('idle')
  const [result, setResult] = useState<ProtermResult>()
  const [resultMeta, setResultMeta] = useState<{ knownCount: number; scene: string }>()
  const [error, setError] = useState('')
  const [requestId, setRequestId] = useState<string>()
  const [glossaryTerms, setGlossaryTerms] = useState<GlossaryTerm[]>([])
  const [glossaryCategories, setGlossaryCategories] = useState<string[]>([])
  const [glossaryReady, setGlossaryReady] = useState(false)
  const [glossaryOk, setGlossaryOk] = useState(false)
  const [savingTerm, setSavingTerm] = useState<string>()
  const [toast, setToast] = useState('')
  const [composerDraft, setComposerDraft] = useState('')

  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const customRef = useRef<HTMLInputElement>(null)
  const lastNonce = useRef(0)
  const wasOpen = useRef(false)
  const returnFocus = useRef<HTMLElement | null>(null)
  const activeRequest = useRef<string>()
  const requestMeta = useRef({ knownCount: 0, scene: '' })
  const toastTimer = useRef<number>()

  const notify = useCallback((message: string) => {
    setToast(message)
    window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(''), 2600)
  }, [])

  useEffect(() => () => { window.clearTimeout(toastTimer.current) }, [])

  useEffect(() => {
    writeSettings({ scene, customScene, includeContext })
  }, [scene, customScene, includeContext])

  const sceneOptions = useMemo(() => {
    const names = [...DEFAULT_SCENES]
    for (const name of glossaryCategories) {
      if (name && name !== '其他' && !names.includes(name)) names.push(name)
    }
    return names
  }, [glossaryCategories])

  const detectedScene = useMemo(
    () => detectScene(text, context, sceneOptions, glossaryTerms, FALLBACK_SCENE),
    [text, context, sceneOptions, glossaryTerms],
  )
  const isAutoScene = scene === AUTO_SCENE
  const effectiveScene = isAutoScene
    ? detectedScene
    : scene === CUSTOM_SCENE ? (customScene.trim() || FALLBACK_SCENE) : scene

  // Refresh the optional private glossary whenever the panel opens.
  useEffect(() => {
    if (!panel.open) return
    let alive = true
    void getGlossaryData().then(data => {
      if (!alive) return
      setGlossaryReady(true)
      if (data) {
        setGlossaryOk(true)
        setGlossaryTerms(data.terms)
        setGlossaryCategories(data.categories)
      } else {
        setGlossaryOk(false)
      }
    }).catch(() => {
      if (!alive) return
      setGlossaryReady(true)
      setGlossaryOk(false)
    })
    return () => { alive = false }
  }, [panel.open, panel.nonce])

  // Focus on open and restore the previously focused control on close.
  useEffect(() => {
    if (panel.open && !wasOpen.current) {
      wasOpen.current = true
      returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
      const timer = window.setTimeout(() => textareaRef.current?.focus({ preventScroll: true }), 40)
      return () => window.clearTimeout(timer)
    }
    if (!panel.open && wasOpen.current) {
      wasOpen.current = false
      const target = returnFocus.current
      returnFocus.current = null
      window.setTimeout(() => {
        if (target?.isConnected) target.focus({ preventScroll: true })
      }, 20)
    }
  }, [panel.open])

  // Track the live composer draft while open so it can be pulled in on demand.
  useEffect(() => {
    if (!panel.open) return
    const refresh = () => setComposerDraft(readComposerDraft().trim())
    refresh()
    const timer = window.setInterval(refresh, 500)
    return () => window.clearInterval(timer)
  }, [panel.open])

  // A launcher or selection action may prefill the panel (and optionally start immediately).
  useEffect(() => {
    if (!panel.open || panel.nonce === lastNonce.current) return
    lastNonce.current = panel.nonce
    if (panel.seedText === undefined) return
    setText(panel.seedText)
    if (phase === 'error') { setPhase('idle'); setError('') }
    if (panel.autoStart) {
      const source = panel.seedText
      const autoDetected = scene === AUTO_SCENE
        ? detectScene(source, context, sceneOptions, glossaryTerms, FALLBACK_SCENE)
        : (scene === CUSTOM_SCENE ? (customScene.trim() || FALLBACK_SCENE) : scene)
      void runTranslate({ text: source, scene: autoDetected, autoScene: scene === AUTO_SCENE })
    }
  }, [panel.open, panel.nonce])

  // Poll one in-flight request until it settles.
  useEffect(() => {
    if (!requestId || phase !== 'loading') return
    let cancelled = false
    let timer: number | undefined
    const poll = async () => {
      try {
        const data = await api<TranslateState>('translate.get', { id: requestId })
        if (cancelled) return
        if (data.status === 'ready' && data.result) {
          activeRequest.current = undefined
          setResult(data.result)
          setResultMeta({ ...requestMeta.current })
          setPhase('done')
          setRequestId(undefined)
          return
        }
        if (data.status === 'error') {
          activeRequest.current = undefined
          setError(data.error || '这次没翻出来，请再试一次')
          setPhase('error')
          setRequestId(undefined)
          return
        }
        if (data.status === 'cancelled') {
          activeRequest.current = undefined
          setPhase('idle')
          setRequestId(undefined)
          return
        }
        timer = window.setTimeout(poll, 700)
      } catch (pollError) {
        if (cancelled) return
        activeRequest.current = undefined
        setError(pollError instanceof Error ? pollError.message : '读取翻译结果失败')
        setPhase('error')
        setRequestId(undefined)
      }
    }
    timer = window.setTimeout(poll, 450)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [requestId, phase])

  async function runTranslate(overrides: { text?: string; scene?: string; autoScene?: boolean } = {}) {
    const sourceText = (overrides.text ?? text).trim()
    const autoScene = overrides.autoScene ?? isAutoScene
    const targetScene = overrides.scene ?? (autoScene ? detectScene(sourceText, context, sceneOptions, glossaryTerms, FALLBACK_SCENE) : effectiveScene)
    if (sourceText.length < 2) {
      setError('先写一句想翻译的话（至少 2 个字）')
      setPhase('error')
      textareaRef.current?.focus()
      return
    }
    if (sourceText.length > MAX_TEXT) {
      setError('一次最多翻 2,000 字')
      setPhase('error')
      return
    }
    if (!panel.sessionId) {
      setError('当前没有打开的对话，请先打开一个对话再试')
      setPhase('error')
      return
    }
    const previous = activeRequest.current
    activeRequest.current = undefined
    setRequestId(undefined)
    if (previous) {
      try { await api('translate.cancel', { id: previous }) } catch { /* the old request may already be gone */ }
    }
    setPhase('loading')
    setError('')
    setResult(undefined)

    let data: { terms: GlossaryTerm[]; categories: string[] } | null = null
    try { data = await getGlossaryData() } catch { data = null }
    setGlossaryReady(true)
    if (data) {
      setGlossaryOk(true)
      setGlossaryTerms(data.terms)
      setGlossaryCategories(data.categories)
    } else {
      setGlossaryOk(false)
    }
    const known = pickKnownTerms(data?.terms ?? [], targetScene, sourceText, context)
    requestMeta.current = { knownCount: known.length, scene: targetScene }
    try {
      const started = await api<TranslateState>('translate.start', {
        sessionId: panel.sessionId,
        text: sourceText,
        scene: targetScene,
        autoScene,
        context: context.trim(),
        useContext: includeContext,
        terms: known.map(entry => ({
          term: entry.term,
          category: entry.category,
          definition: entry.definition,
          aliases: entry.aliases ?? [],
        })),
      })
      if (started.status === 'ready' && started.result) {
        setResult(started.result)
        setResultMeta({ ...requestMeta.current })
        setPhase('done')
        return
      }
      if (started.status === 'error') {
        setError(started.error || '这次没翻出来，请再试一次')
        setPhase('error')
        return
      }
      activeRequest.current = started.id
      setRequestId(started.id)
    } catch (startError) {
      setError(startError instanceof Error ? startError.message : '这次没翻出来，请再试一次')
      setPhase('error')
    }
  }

  async function cancelActive() {
    const id = activeRequest.current ?? requestId
    activeRequest.current = undefined
    setRequestId(undefined)
    setPhase('idle')
    setError('')
    if (id) {
      try { await api('translate.cancel', { id }) } catch { /* already settled */ }
    }
  }

  function resetDraft() {
    if (phase === 'loading') void cancelActive()
    setText('')
    setResult(undefined)
    setError('')
    setPhase('idle')
    window.setTimeout(() => textareaRef.current?.focus({ preventScroll: true }), 20)
  }

  async function copyText(value: string, label = '已复制') {
    let ok = true
    try {
      await navigator.clipboard.writeText(value)
    } catch {
      ok = fallbackCopy(value)
    }
    notify(ok ? label : '复制失败，请手动选择文字复制')
  }

  const termExists = (term: string) => glossaryTerms.some(entry => entry.term.trim().toLowerCase() === term.trim().toLowerCase())

  async function saveTerm(item: ProtermTerm) {
    if (savingTerm) return
    setSavingTerm(item.term)
    try {
      const category = glossaryCategories.includes(effectiveScene)
        ? effectiveScene
        : glossaryCategories.includes('其他') ? '其他' : undefined
      const definition = `${item.plain}${item.why ? ` 用在这里：${item.why}` : ''}`.trim()
      const data = await glossarySave({
        term: item.term,
        definition: definition || item.why || item.term,
        ...(category ? { category } : {}),
        note: `来自「行话」翻译：${text.trim().slice(0, 120)}`,
      })
      if (Array.isArray(data.terms)) setGlossaryTerms(data.terms)
      if (Array.isArray(data.categories)) setGlossaryCategories(data.categories)
      notify(`已收进词典「${item.term}」`)
    } catch (saveError) {
      notify(saveError instanceof Error ? saveError.message : '收进词典失败，请稍后重试')
    } finally {
      setSavingTerm(undefined)
    }
  }

  function selectScene(name: string) {
    setScene(name)
    if (name === CUSTOM_SCENE) window.setTimeout(() => customRef.current?.focus(), 30)
  }

  function onPanelKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
    event.stopPropagation()
    panelStore.close()
  }

  if (!panel.open) return null

  return createPortal(
    <>
      <div className="proterm-backdrop" onMouseDown={() => panelStore.close()} aria-hidden="true" />
      <div
        className="proterm-panel"
        role="dialog"
        aria-modal="false"
        aria-labelledby="proterm-title"
        data-proterm="panel"
        onKeyDown={onPanelKeyDown}
      >
        <header className="proterm-head">
          <div className="proterm-brand">
            <span className="proterm-brand-icon" aria-hidden="true"><Wand2 size={16} /></span>
            <div>
              <h2 id="proterm-title">行话</h2>
              <p>把大白话，翻成能落地的专业表达</p>
            </div>
          </div>
          <button type="button" className="proterm-close" aria-label="关闭行话" title="关闭（Esc）" onClick={() => panelStore.close()}>
            <X size={17} />
          </button>
        </header>

        <div className="proterm-body">
          <div className="proterm-input-card">
            <div className="proterm-label-row">
              <label className="proterm-label" htmlFor="proterm-text">你想怎么说？</label>
              {composerDraft && composerDraft !== text.trim() && (
                <button
                  type="button"
                  className="proterm-fill-draft"
                  title="把底部输入框里的当前内容填进来"
                  onClick={() => {
                    setText(composerDraft.slice(0, MAX_TEXT))
                    if (phase === 'error') { setPhase('idle'); setError('') }
                    textareaRef.current?.focus({ preventScroll: true })
                  }}
                >
                  <ClipboardPaste size={12} aria-hidden />
                  填入输入框
                </button>
              )}
            </div>
            <textarea
              id="proterm-text"
              ref={textareaRef}
              className="proterm-textarea"
              value={text}
              onChange={event => {
                setText(event.target.value)
                if (phase === 'error') { setPhase('idle'); setError('') }
              }}
              onKeyDown={event => {
                if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                  event.preventDefault()
                  void runTranslate()
                }
              }}
              maxLength={MAX_TEXT}
              rows={3}
              placeholder="比如：把质量提高 / 这个角色太弱了，加强一下 / 让手感好一点"
              spellCheck={false}
            />
            <div className="proterm-input-meta">
              <span>越像你平时说话越好</span>
              <span>{text.length} / {MAX_TEXT}</span>
            </div>

            <div className="proterm-field">
              <span className="proterm-field-label">场景</span>
              <div className="proterm-field-main">
                <div className="proterm-chips" role="group" aria-label="选择场景">
                  <button
                    type="button"
                    className={'proterm-chip' + (isAutoScene ? ' is-active' : '')}
                    aria-pressed={isAutoScene}
                    onClick={() => selectScene(AUTO_SCENE)}
                  >
                    自动
                  </button>
                  {sceneOptions.map(name => (
                    <button
                      key={name}
                      type="button"
                      className={'proterm-chip' + (scene === name ? ' is-active' : isAutoScene && detectedScene === name && text.trim() ? ' is-suggested' : '')}
                      aria-pressed={scene === name}
                      onClick={() => selectScene(name)}
                    >
                      {name}
                    </button>
                  ))}
                  <button
                    type="button"
                    className={'proterm-chip' + (scene === CUSTOM_SCENE ? ' is-active' : '')}
                    aria-pressed={scene === CUSTOM_SCENE}
                    onClick={() => selectScene(CUSTOM_SCENE)}
                  >
                    自定义
                  </button>
                </div>
                {isAutoScene && (
                  <span className="proterm-auto-hint">
                    {text.trim()
                      ? `本地预判「${detectedScene}」，翻译时会结合上下文由模型最终校准`
                      : '输入原话后自动判断场景，也可以点上方场景手动指定'}
                  </span>
                )}
              </div>
            </div>
            {scene === CUSTOM_SCENE && (
              <input
                ref={customRef}
                className="proterm-input"
                value={customScene}
                onChange={event => setCustomScene(event.target.value)}
                maxLength={40}
                placeholder="比如：独立游戏发行 / 直播运营 / 高校课程"
                aria-label="自定义场景"
              />
            )}

            <div className="proterm-field proterm-context-row">
              <label className="proterm-check">
                <input
                  type="checkbox"
                  checked={includeContext}
                  onChange={event => setIncludeContext(event.target.checked)}
                />
                <span>结合当前对话</span>
              </label>
              <span className="proterm-hint">只读最近几条消息，用来理解场景</span>
            </div>

            <input
              className="proterm-input"
              value={context}
              onChange={event => setContext(event.target.value)}
              maxLength={1000}
              placeholder="补充背景（选填）：对谁说的？项目阶段？有什么约束？"
              aria-label="补充背景"
            />

            <button
              type="button"
              className="proterm-primary"
              disabled={phase === 'loading' || text.trim().length < 2}
              onClick={() => void runTranslate()}
            >
              {phase === 'loading'
                ? <><LoaderCircle size={15} className="proterm-spin" aria-hidden /> 正在翻…</>
                : <><Sparkles size={15} aria-hidden /> 翻成行话</>}
            </button>
          </div>

          {phase === 'loading' && (
            <div className="proterm-loading" role="status" aria-live="polite">
              <div className="proterm-loading-head">
                <span><LoaderCircle size={14} className="proterm-spin" aria-hidden /> 正在拆原话、找术语、定验收口径…</span>
                <button type="button" className="proterm-link" onClick={() => void cancelActive()}>取消</button>
              </div>
              <div className="proterm-skeleton" aria-hidden="true">
                <span /><span /><span />
              </div>
            </div>
          )}

          {phase === 'error' && (
            <div className="proterm-error" role="alert">
              <AlertCircle size={16} aria-hidden />
              <span>{error || '这次没翻出来，请再试一次'}</span>
              <button type="button" className="proterm-link" onClick={() => void runTranslate()}>再试一次</button>
            </div>
          )}

          {phase === 'done' && result && (
            <div className="proterm-result" aria-live="polite">
              <section className="proterm-main-card" aria-label="专业版">
                <div className="proterm-card-head">
                  <span className="proterm-eyebrow"><Sparkles size={13} aria-hidden /> 专业版 · {result.scene || resultMeta?.scene || effectiveScene}</span>
                  <div className="proterm-card-actions">
                    <button type="button" className="proterm-icon-text-btn" onClick={() => void copyText(result.professional, '已复制专业版')}>
                      <Copy size={13} aria-hidden /> 复制
                    </button>
                    <button type="button" className="proterm-icon-btn" aria-label="按当前设置再翻一次" title="再翻一次" onClick={() => void runTranslate()}>
                      <RefreshCw size={13} />
                    </button>
                  </div>
                </div>
                <p className="proterm-main-text">{result.professional}</p>
                {result.diagnosis && (
                  <div className="proterm-diagnosis">
                    <Lightbulb size={14} aria-hidden />
                    <span><strong>原话卡在哪：</strong>{result.diagnosis}</span>
                  </div>
                )}
              </section>

              {result.terms.length > 0 && (
                <section className="proterm-section">
                  <div className="proterm-section-head">
                    <h3>用到的术语</h3>
                    {glossaryReady && glossaryOk && <span className="proterm-section-hint">优先用词典，缺的再补</span>}
                  </div>
                  {(() => {
                    const reused = result.terms.filter(item => item.fromGlossary).length
                    const fresh = result.terms.length - reused
                    const knownCount = resultMeta?.knownCount ?? 0
                    const glossaryMissing = glossaryReady && !glossaryOk
                    return (
                      <div className="proterm-term-summary">
                        <BookOpen size={13} aria-hidden />
                        <span>
                          {glossaryMissing
                            ? `这次没有连接词典，新发现 ${fresh} 个`
                            : knownCount > 0
                              ? `参考词典 ${knownCount} 个词条，复用 ${reused} 个${fresh > 0 ? `，新发现 ${fresh} 个` : '，没有另造新词'}`
                              : `这次没从词典里找到合适词条，新发现 ${fresh} 个`}
                        </span>
                      </div>
                    )
                  })()}
                  <ul className="proterm-terms">
                    {result.terms.map((item, index) => (
                      <li key={`${item.term}-${index}`} className="proterm-term">
                        <div className="proterm-term-head">
                          <span className="proterm-term-name">{item.term}</span>
                          {item.fromGlossary
                            ? (
                              <span className="proterm-term-badge is-glossary">
                                <BookOpen size={12} aria-hidden />
                                来自词典{item.glossaryCategory ? ` · ${item.glossaryCategory}` : ''}
                              </span>
                            )
                            : termExists(item.term)
                              ? <span className="proterm-term-badge is-saved"><Check size={12} aria-hidden /> 已收进词典</span>
                              : (
                                <span className="proterm-term-actions">
                                  <span className="proterm-term-badge is-new">新发现</span>
                                  {glossaryReady && glossaryOk && (
                                    <button
                                      type="button"
                                      className="proterm-save-term"
                                      disabled={savingTerm === item.term}
                                      onClick={() => void saveTerm(item)}
                                    >
                                      <BookPlus size={13} aria-hidden />
                                      {savingTerm === item.term ? '保存中…' : '收进词典'}
                                    </button>
                                  )}
                                </span>
                              )}
                        </div>
                        {item.plain && <p className="proterm-term-plain">{item.plain}</p>}
                        {item.why && <p className="proterm-term-why">为什么用在这里：{item.why}</p>}
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {result.metrics.length > 0 && (
                <section className="proterm-section">
                  <div className="proterm-section-head">
                    <h3><Target size={14} aria-hidden /> 怎么落地、怎么验收</h3>
                  </div>
                  <ul className="proterm-metrics">
                    {result.metrics.map((item, index) => (
                      <li key={`${item.name}-${index}`} className="proterm-metric">
                        <span className="proterm-metric-dot" aria-hidden="true" />
                        <div>
                          <strong>{item.name}</strong>
                          {item.how && <p>{item.how}</p>}
                        </div>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {result.alternatives.length > 0 && (
                <section className="proterm-section">
                  <div className="proterm-section-head">
                    <h3>换个对象说</h3>
                  </div>
                  <div className="proterm-alts">
                    {result.alternatives.map((item, index) => (
                      <div key={`${item.label}-${index}`} className="proterm-alt">
                        <div className="proterm-alt-head">
                          <span>{item.label}</span>
                          <button type="button" className="proterm-icon-btn" aria-label={`复制「${item.label}」`} title="复制这一版" onClick={() => void copyText(item.text, '已复制这一版')}>
                            <Copy size={12} />
                          </button>
                        </div>
                        <p>{item.text}</p>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {result.question && (
                <div className="proterm-question">
                  <span className="proterm-q-mark" aria-hidden="true">?</span>
                  <div>
                    <strong>还差一个关键信息</strong>
                    <p>{result.question}</p>
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="proterm-footnote">
            <span>行话只负责把话说清，不替代项目事实和验证。</span>
            {(text || result) && <button type="button" className="proterm-link" onClick={resetDraft}>换一句</button>}
          </div>
        </div>

        {toast && <div className="proterm-toast" role="status">{toast}</div>}
      </div>
    </>,
    document.body,
  )
}
