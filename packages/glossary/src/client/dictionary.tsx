import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { BookOpen, ChevronLeft, FolderCog, GripVertical, Minus, Pencil, Plus, RefreshCw, Search, Trash2, X } from 'lucide-react'
import { api, type GlossaryProposal, type GlossaryResponse, type GlossaryTerm, type ProposalListResponse } from './api.js'
import { capture, useCapture } from './capture.js'
import { ProposalReview } from './proposals.js'
import './dictionary.css'

const EDGE = 8
const PANEL_WIDTH = 400
const FALLBACK_CATEGORY = '其他'
const STORAGE_KEY = 'glossary:float-placement:v1'

type Placement = { x: number; y: number; collapsed: boolean; auto?: boolean }

interface Draft {
  term: string
  category: string
  aliases: string
  definition: string
  note: string
}

const emptyDraft = (category = FALLBACK_CATEGORY): Draft => ({ term: '', category, aliases: '', definition: '', note: '' })

function savedPlacement(): Placement | undefined {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')
    if (raw && Number.isFinite(raw.x) && Number.isFinite(raw.y) && typeof raw.collapsed === 'boolean') {
      return { x: raw.x, y: raw.y, collapsed: raw.collapsed, ...(raw.auto === true ? { auto: true } : {}) }
    }
  } catch { /* storage unavailable: fall back to the default seat */ }
  return undefined
}

/** Default seat: the blank gutter to the left of the centred transcript, as a collapsed pill. */
function defaultPlacement(): Placement {
  const content = document.querySelector<HTMLElement>('[data-conversation-content]')
  if (content) {
    const pane = content.getBoundingClientRect()
    const node = content.querySelector<HTMLElement>('[data-chat-node-key]')
    const column = node?.getBoundingClientRect()
    const gap = column && column.width > 200 ? column.left - pane.left : -1
    if (gap >= 200) {
      const width = Math.min(PANEL_WIDTH, gap - 24)
      return {
        x: Math.round(pane.left + Math.max(12, (gap - width) / 2)),
        y: Math.round(Math.max(EDGE, pane.top + 16)),
        collapsed: true,
        auto: true,
      }
    }
  }
  return {
    x: Math.max(EDGE, window.innerWidth - 24 - 110),
    y: Math.max(EDGE, window.innerHeight - 24 - 40),
    collapsed: true,
    auto: true,
  }
}

function stamp(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString('zh-CN', { year: 'numeric', month: 'numeric', day: 'numeric' })
}

function fullStamp(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleString('zh-CN', { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

/** A frame-wide floating dictionary: collapsed pill → draggable panel with categories, search and an inline editor. */
export function GlossaryFloat() {
  const captureState = useCapture()
  const [layout, setLayout] = useState<Placement>(() => savedPlacement() ?? defaultPlacement())
  const { x: anchorX, y: anchorY, collapsed } = layout
  const [viewport, setViewport] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }))
  const [size, setSize] = useState({ w: 360, h: 40 })
  const [dragging, setDragging] = useState(false)
  const panelRef = useRef<HTMLDivElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const drag = useRef<{ pointer: number; px: number; py: number; ox: number; oy: number } | null>(null)

  const [terms, setTerms] = useState<GlossaryTerm[]>()
  const [categoryNames, setCategoryNames] = useState<string[]>([])
  const [offline, setOffline] = useState(false)
  const [actionError, setActionError] = useState('')
  const [notice, setNotice] = useState('')
  const noticeTimer = useRef<number>()
  const [query, setQuery] = useState('')
  const [activeCategory, setActiveCategory] = useState('全部')
  const [managing, setManaging] = useState(false)
  const [renaming, setRenaming] = useState<{ from: string; value: string }>()
  const [deletingCategory, setDeletingCategory] = useState<string>()
  const [newCategory, setNewCategory] = useState('')
  const [categoryBusy, setCategoryBusy] = useState(false)
  const [formOpen, setFormOpen] = useState(false)
  const [editingId, setEditingId] = useState<string>()
  const [draft, setDraft] = useState<Draft>(() => emptyDraft())
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)
  const [deletingTerm, setDeletingTerm] = useState<string>()
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [proposals, setProposals] = useState<GlossaryProposal[]>([])
  const [proposalError, setProposalError] = useState('')
  const termInput = useRef<HTMLInputElement>(null)
  const pillRef = useRef<HTMLButtonElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const addButtonRef = useRef<HTMLButtonElement>(null)
  const formReturnFocus = useRef<HTMLElement | null>(null)
  const pendingTermFocus = useRef<string | 'search' | undefined>(undefined)
  const previousCollapsed = useRef(collapsed)
  const generation = useRef(0)
  const proposalGeneration = useRef(0)
  const lastCaptureNotice = useRef<number>()

  const notify = useCallback((text: string) => {
    setNotice(text)
    window.clearTimeout(noticeTimer.current)
    noticeTimer.current = window.setTimeout(() => setNotice(''), 2600)
  }, [])

  const closeReview = useCallback(() => {
    capture.closeReview()
    window.setTimeout(() => searchRef.current?.focus(), 80)
  }, [])

  const load = useCallback(async () => {
    const version = ++generation.current
    try {
      const data = await api<GlossaryResponse>('term.list')
      if (generation.current !== version) return
      setTerms(current => current && JSON.stringify(current) === JSON.stringify(data.terms) ? current : data.terms)
      if (Array.isArray(data.categories)) {
        const nextCategories = data.categories
        setCategoryNames(current => current.length === nextCategories.length
          && current.every((name, index) => name === nextCategories[index]) ? current : nextCategories)
      }
      setOffline(false)
    } catch {
      if (generation.current === version) setOffline(true)
    }
  }, [])

  const loadProposals = useCallback(async () => {
    const version = ++proposalGeneration.current
    try {
      const data = await api<ProposalListResponse>('proposal.list')
      if (proposalGeneration.current !== version) return
      setProposals(current => JSON.stringify(current) === JSON.stringify(data.proposals) ? current : data.proposals)
      setProposalError('')
    } catch (error) {
      if (proposalGeneration.current === version) {
        setProposalError(error instanceof Error ? error.message : '读取待确认词条失败')
      }
    }
  }, [])

  useEffect(() => {
    void load()
    void loadProposals()
    const refresh = () => { void load(); void loadProposals() }
    const visible = () => { if (!document.hidden) refresh() }
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', visible)
    return () => {
      generation.current++
      proposalGeneration.current++
      window.clearTimeout(noticeTimer.current)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [load, loadProposals])

  // Refresh whenever the panel is opened, so entries saved by the assistant show up.
  useEffect(() => {
    if (!collapsed) {
      void load()
      void loadProposals()
    }
  }, [collapsed, load, loadProposals])

  useEffect(() => {
    if (!captureState.reviewOpen) return
    setLayout(current => current.collapsed ? { ...current, collapsed: false } : current)
    const timer = window.setTimeout(() => {
      const target = panelRef.current?.querySelector<HTMLElement>('[data-glossary-review] button')
      target?.focus({ preventScroll: true })
    }, 80)
    return () => window.clearTimeout(timer)
  }, [captureState.reviewOpen])

  useEffect(() => {
    if (!captureState.notice || captureState.notice.seq === lastCaptureNotice.current) return
    lastCaptureNotice.current = captureState.notice.seq
    notify(captureState.notice.text)
  }, [captureState.notice, notify])

  const hasAnalyzingProposal = proposals.some(proposal => proposal.status === 'analyzing')
  useEffect(() => {
    if (!captureState.reviewOpen && !captureState.capturing && !hasAnalyzingProposal) return
    void loadProposals()
    const timer = window.setInterval(() => { void loadProposals() }, 1400)
    return () => window.clearInterval(timer)
  }, [captureState.reviewOpen, captureState.capturing, hasAnalyzingProposal, loadProposals])

  useEffect(() => {
    let frame: number | undefined
    const sync = () => {
      if (frame !== undefined) return
      frame = window.requestAnimationFrame(() => {
        frame = undefined
        setViewport({ w: window.innerWidth, h: window.innerHeight })
        setLayout(current => {
          if (!current.auto) return current
          const next = defaultPlacement()
          return next.x === current.x && next.y === current.y ? current : { ...next, collapsed: current.collapsed, auto: true }
        })
      })
    }
    const content = document.querySelector<HTMLElement>('[data-conversation-content]')
    const observer = content ? new ResizeObserver(sync) : undefined
    observer?.observe(content!)
    window.addEventListener('resize', sync)
    const timer = window.setTimeout(sync, 300)
    sync()
    return () => {
      if (frame !== undefined) window.cancelAnimationFrame(frame)
      window.clearTimeout(timer)
      observer?.disconnect()
      window.removeEventListener('resize', sync)
    }
  }, [])

  useEffect(() => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(layout)) } catch { /* private mode: the window still works for this visit */ }
  }, [layout])

  useLayoutEffect(() => {
    const element = panelRef.current
    if (!element) return
    const measure = () => {
      const w = element.offsetWidth
      const h = element.offsetHeight
      setSize(current => current.w === w && current.h === h ? current : { w, h })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!formOpen) return
    bodyRef.current?.scrollTo({ top: 0 })
    termInput.current?.focus()
  }, [formOpen, editingId])

  useEffect(() => {
    if (previousCollapsed.current === collapsed) return
    previousCollapsed.current = collapsed
    if (collapsed) pillRef.current?.focus({ preventScroll: true })
    else searchRef.current?.focus({ preventScroll: true })
  }, [collapsed])

  useEffect(() => {
    if (formOpen) return
    const target = formReturnFocus.current
    formReturnFocus.current = null
    if (!target) return
    if (target.isConnected) target.focus()
    else addButtonRef.current?.focus()
  }, [formOpen])

  useEffect(() => {
    if (deletingTerm !== undefined) return
    const pending = pendingTermFocus.current
    if (pending === undefined) return
    pendingTermFocus.current = undefined
    if (pending === 'search') {
      searchRef.current?.focus()
      return
    }
    const target = panelRef.current?.querySelector<HTMLElement>(`[data-term-id="${pending}"] [data-glossary-action="delete"]`)
    target?.focus()
  }, [deletingTerm, terms])

  useEffect(() => {
    if (!managing) return
    bodyRef.current?.scrollTo({ top: 0 })
  }, [managing])

  const maxX = Math.max(EDGE, viewport.w - size.w - EDGE)
  const maxY = Math.max(EDGE, viewport.h - size.h - EDGE)
  const x = Math.min(Math.max(EDGE, anchorX), maxX)
  const y = Math.min(Math.max(EDGE, anchorY), maxY)

  function beginDrag(event: ReactPointerEvent<HTMLElement>) {
    if (event.button !== 0) return
    event.preventDefault()
    drag.current = { pointer: event.pointerId, px: event.clientX, py: event.clientY, ox: x, oy: y }
    try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* capture is best-effort */ }
    setDragging(true)
  }
  function moveDrag(event: ReactPointerEvent<HTMLElement>) {
    const current = drag.current
    if (!current || current.pointer !== event.pointerId) return
    const nx = Math.min(Math.max(EDGE, current.ox + event.clientX - current.px), Math.max(EDGE, window.innerWidth - size.w - EDGE))
    const ny = Math.min(Math.max(EDGE, current.oy + event.clientY - current.py), Math.max(EDGE, window.innerHeight - size.h - EDGE))
    setLayout(previous => previous.x === nx && previous.y === ny ? previous : { ...previous, x: nx, y: ny, auto: false })
  }
  function endDrag(event: ReactPointerEvent<HTMLElement>) {
    const current = drag.current
    if (!current || current.pointer !== event.pointerId) return
    drag.current = null
    setDragging(false)
    try { event.currentTarget.releasePointerCapture(event.pointerId) } catch { /* already released */ }
  }

  const categories = useMemo(() => {
    const counts = new Map<string, number>()
    for (const name of categoryNames) counts.set(name, 0)
    for (const term of terms ?? []) counts.set(term.category, (counts.get(term.category) ?? 0) + 1)
    const names = categoryNames.length > 0 ? categoryNames : [...counts.keys()]
    return names.map(name => ({ name, count: counts.get(name) ?? 0 }))
  }, [terms, categoryNames])
  const total = terms?.length ?? 0
  const pendingCount = proposals.reduce((sum, proposal) => sum + (proposal.status === 'ready' ? proposal.items.length : 0), 0)
  const analyzingCount = proposals.filter(proposal => proposal.status === 'analyzing').length + (captureState.capturing ? 1 : 0)
  const errorCount = proposals.filter(proposal => proposal.status === 'error').length
  const bannerParts = [
    ...(pendingCount > 0 ? [`待确认 ${pendingCount} 条候选`] : []),
    ...(analyzingCount > 0 ? [`识别中 ${analyzingCount} 批`] : []),
    ...(errorCount > 0 ? [`${errorCount} 批识别未成功`] : []),
  ]
  const bannerHint = pendingCount > 0
    ? '助手已经挑好，等你改完或勾选后才入库。'
    : analyzingCount > 0
      ? '助手挑好候选后会放在这里，你可以先去忙别的。'
      : '这次没识别成，可以打开看看再重新圈选。'

  useEffect(() => {
    if (activeCategory !== '全部' && terms && !categories.some(category => category.name === activeCategory)) {
      setActiveCategory('全部')
    }
  }, [terms, categories, activeCategory])

  const needle = query.trim().normalize('NFKC').toLowerCase()
  const shown = useMemo(() => (terms ?? []).filter(term => {
    if (activeCategory !== '全部' && term.category !== activeCategory) return false
    if (!needle) return true
    const haystack = [term.term, term.category, term.aliases?.join(' ') ?? '', term.definition, term.note ?? '']
      .join('\n').normalize('NFKC').toLowerCase()
    return haystack.includes(needle)
  }), [terms, activeCategory, needle])

  const grouped = activeCategory === '全部' && !needle
  const groups = useMemo(() => {
    const map = new Map<string, GlossaryTerm[]>()
    for (const term of shown) {
      const list = map.get(term.category)
      if (list) list.push(term)
      else map.set(term.category, [term])
    }
    return [...map.entries()].map(([name, items]) => ({ name, items }))
  }, [shown])

  function expand() {
    setLayout(current => ({ ...current, collapsed: false }))
  }
  function collapse() {
    setLayout(current => ({ ...current, collapsed: true }))
  }
  function selectCategory(name: string) {
    setActiveCategory(name)
    setManaging(false)
    setRenaming(undefined)
    setDeletingCategory(undefined)
    setActionError('')
  }
  function openAdd() {
    capture.closeReview()
    formReturnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setEditingId(undefined)
    const initialCategory = activeCategory !== '全部' && categoryNames.includes(activeCategory) ? activeCategory : FALLBACK_CATEGORY
    setDraft(emptyDraft(initialCategory))
    setFormError('')
    setFormOpen(true)
    setManaging(false)
    setDeletingTerm(undefined)
    setActionError('')
  }
  function openEdit(term: GlossaryTerm) {
    formReturnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setEditingId(term.id)
    setDraft({
      term: term.term,
      category: categoryNames.includes(term.category) ? term.category : FALLBACK_CATEGORY,
      aliases: (term.aliases ?? []).join('、'),
      definition: term.definition,
      note: term.note ?? '',
    })
    setFormError('')
    setFormOpen(true)
    setManaging(false)
    setDeletingTerm(undefined)
    setActionError('')
  }
  function closeForm() {
    if (saving) return
    setFormOpen(false)
    setEditingId(undefined)
    setFormError('')
  }
  function toggleManaging() {
    capture.closeReview()
    setManaging(current => !current)
    setRenaming(undefined)
    setDeletingCategory(undefined)
    if (formOpen) formReturnFocus.current = null
    setFormOpen(false)
    setEditingId(undefined)
    setActionError('')
  }

  async function saveForm() {
    if (saving) return
    const term = draft.term.trim()
    const definition = draft.definition.trim()
    if (!term) { setFormError('请填写术语或名称'); termInput.current?.focus(); return }
    if (!definition) { setFormError('请填写说明'); return }
    const aliases = draft.aliases.split(/[,，、;；\n]/).map(part => part.trim()).filter(Boolean)
    const input = { term, category: draft.category.trim(), aliases, definition, note: draft.note.trim() }
    const editing = editingId
    setSaving(true)
    setFormError('')
    try {
      const data = editing
        ? await api<GlossaryResponse>('term.update', { id: editing, ...input })
        : await api<GlossaryResponse>('term.save', input)
      setTerms(data.terms)
      if (Array.isArray(data.categories)) setCategoryNames(data.categories)
      setOffline(false)
      setFormOpen(false)
      setEditingId(undefined)
      notify(editing ? '已保存修改' : `已记下「${term}」`)
    } catch (error) {
      setFormError(error instanceof Error ? error.message : '保存失败，请稍后重试')
    } finally {
      setSaving(false)
    }
  }

  async function removeTerm(id: string) {
    if (deleteBusy) return
    setDeleteBusy(true)
    setActionError('')
    try {
      const data = await api<GlossaryResponse>('term.delete', { id })
      setTerms(data.terms)
      if (Array.isArray(data.categories)) setCategoryNames(data.categories)
      pendingTermFocus.current = 'search'
      setDeletingTerm(undefined)
      notify('已删除词条')
    } catch (error) {
      setActionError(error instanceof Error ? error.message : '删除失败，请稍后重试')
    } finally {
      setDeleteBusy(false)
    }
  }

  async function addCategory() {
    if (categoryBusy) return
    const name = newCategory.trim()
    if (!name) { setActionError('请填写新分类名'); return }
    setCategoryBusy(true)
    setActionError('')
    try {
      const data = await api<GlossaryResponse & { category: string }>('category.add', { name })
      setTerms(data.terms)
      if (Array.isArray(data.categories)) setCategoryNames(data.categories)
      setNewCategory('')
      notify(`已添加分类「${data.category}」`)
    } catch (error) {
      setActionError(error instanceof Error ? error.message : '添加分类失败，请稍后重试')
    } finally {
      setCategoryBusy(false)
    }
  }

  async function renameCategory() {
    if (!renaming || categoryBusy) return
    const from = renaming.from
    const to = renaming.value.trim()
    if (!to) { setActionError('请填写新的分类名'); return }
    if (to === from) { setRenaming(undefined); return }
    setCategoryBusy(true)
    setActionError('')
    try {
      const data = await api<GlossaryResponse & { renamed: number }>('category.rename', { from, to })
      setTerms(data.terms)
      if (Array.isArray(data.categories)) setCategoryNames(data.categories)
      setRenaming(undefined)
      setActiveCategory('全部')
      notify(`已重命名为「${to}」`)
    } catch (error) {
      setActionError(error instanceof Error ? error.message : '重命名失败，请稍后重试')
    } finally {
      setCategoryBusy(false)
    }
  }

  async function removeCategory(name: string) {
    if (categoryBusy) return
    setCategoryBusy(true)
    setActionError('')
    try {
      const data = await api<GlossaryResponse & { moved: number }>('category.delete', { name })
      setTerms(data.terms)
      if (Array.isArray(data.categories)) setCategoryNames(data.categories)
      setDeletingCategory(undefined)
      setActiveCategory('全部')
      notify(`已删除分类，${data.moved} 个词条移到「${FALLBACK_CATEGORY}」`)
    } catch (error) {
      setActionError(error instanceof Error ? error.message : '删除分类失败，请稍后重试')
    } finally {
      setCategoryBusy(false)
    }
  }

  function onPanelKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'Escape') return
    if (formOpen) { event.stopPropagation(); closeForm(); return }
    if (deletingTerm) { event.stopPropagation(); pendingTermFocus.current = deletingTerm; setDeletingTerm(undefined); return }
    if (renaming || deletingCategory) {
      event.stopPropagation()
      setRenaming(undefined)
      setDeletingCategory(undefined)
      return
    }
    if (managing) { event.stopPropagation(); toggleManaging() }
  }

  const renderCard = (item: GlossaryTerm, showCategory: boolean) => (
    <TermCard
      key={item.id}
      item={item}
      showCategory={showCategory}
      editing={formOpen && editingId === item.id}
      confirming={deletingTerm === item.id}
      busy={deleteBusy}
      onEdit={openEdit}
      onAskDelete={() => { pendingTermFocus.current = item.id; setDeletingTerm(item.id); setActionError('') }}
      onCancelDelete={() => { pendingTermFocus.current = item.id; setDeletingTerm(undefined) }}
      onDelete={removeTerm}
    />
  )

  const customCategories = categories.filter(category => category.name !== FALLBACK_CATEGORY)
  const searchPlaceholder = activeCategory === '全部' ? '搜索术语、别名或说明…' : `在「${activeCategory}」里搜索…`

  return (
    <div
      ref={panelRef}
      className={'glossary-float' + (collapsed ? ' is-collapsed' : '') + (notice ? ' has-toast' : '')}
      style={{ left: x, top: y }}
      data-glossary="float"
      data-collapsed={collapsed || undefined}
      data-dragging={dragging || undefined}
      role="region"
      aria-label="词典"
      onKeyDown={onPanelKeyDown}
    >
      <div className="glossary-pill-wrap">
          <span
            className="glossary-drag glossary-handle"
            title="拖动位置"
            aria-hidden="true"
            onPointerDown={beginDrag}
            onPointerMove={moveDrag}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
          >
            <GripVertical size={14} />
          </span>
          <button
            ref={pillRef}
            type="button"
            className="glossary-pill"
            aria-label={`展开词典（${total} 个词条）`}
            title="展开词典"
            aria-expanded={false}
            onClick={expand}
          >
            <BookOpen size={14} aria-hidden />
            <span>词典</span>
            <span className="glossary-count">{total}</span>
          </button>
      </div>
      <div className="glossary-panel">
          <header
            className="glossary-head glossary-drag"
            onPointerDown={event => {
              if ((event.target as HTMLElement).closest('button')) return
              beginDrag(event)
            }}
            onPointerMove={moveDrag}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
          >
            <GripVertical size={16} className="glossary-grip" aria-hidden />
            <h2 className="glossary-title">
              <BookOpen size={15} aria-hidden />
              词典
              <span className="glossary-badge">{total}</span>
            </h2>
            <button ref={addButtonRef} type="button" className="glossary-icon-btn" aria-label="新增词条" title="新增词条" onClick={openAdd}>
              <Plus size={17} />
            </button>
            <button type="button" className="glossary-icon-btn" aria-label="收起词典" title="收起词典" onClick={collapse}>
              <Minus size={16} />
            </button>
          </header>

          {!captureState.reviewOpen && (
            <div className="glossary-toolbar">
              <label className="glossary-search">
                <Search size={15} aria-hidden />
                <input
                  ref={searchRef}
                  aria-label="搜索词条"
                  placeholder={searchPlaceholder}
                  value={query}
                  onChange={event => setQuery(event.target.value)}
                />
              </label>
              {query && (
                <button type="button" className="glossary-icon-btn" aria-label="清除搜索" title="清除搜索" onClick={() => setQuery('')}>
                  <X size={14} />
                </button>
              )}
            </div>
          )}

          {terms !== undefined && total > 0 && !managing && !captureState.reviewOpen && (
            <div className="glossary-chips">
              <div className="glossary-chip-scroll" role="group" aria-label="按分类筛选">
                <button
                  type="button"
                  className={'glossary-chip' + (activeCategory === '全部' ? ' is-active' : '')}
                  aria-pressed={activeCategory === '全部'}
                  onClick={() => selectCategory('全部')}
                >
                  全部<span>{total}</span>
                </button>
                {categories.map(category => (
                  <button
                    key={category.name}
                    type="button"
                    className={'glossary-chip' + (activeCategory === category.name ? ' is-active' : '')}
                    aria-pressed={activeCategory === category.name}
                    onClick={() => selectCategory(category.name)}
                  >
                    {category.name}<span>{category.count}</span>
                  </button>
                ))}
              </div>
              <button
                type="button"
                className="glossary-icon-btn glossary-manage-btn"
                aria-label="管理分类"
                title="管理分类"
                onClick={toggleManaging}
              >
                <FolderCog size={16} />
              </button>
            </div>
          )}

          <div className="glossary-body" ref={bodyRef}>
            {offline && terms !== undefined && (
              <div className="glossary-banner" role="status">
                <span>暂时无法更新，显示上次内容</span>
                <button type="button" className="glossary-link-btn" onClick={() => void load()}>
                  <RefreshCw size={13} aria-hidden />重新加载
                </button>
              </div>
            )}
            {actionError && (
              <div className="glossary-banner is-error" role="alert">
                <span>{actionError}</span>
                <button type="button" className="glossary-link-btn" aria-label="关闭提示" onClick={() => setActionError('')}>
                  <X size={13} aria-hidden />
                </button>
              </div>
            )}

            {bannerParts.length > 0 && !captureState.reviewOpen && !managing && (
              <button type="button" className="glossary-pending-banner" onClick={() => capture.openReview()}>
                <span>
                  <strong>{bannerParts.join(' · ')}</strong>
                  <small>{bannerHint}</small>
                </span>
                <span>{pendingCount > 0 ? '去确认' : '查看'}</span>
              </button>
            )}

            {captureState.reviewOpen ? (
              <ProposalReview
                proposals={proposals}
                capturing={captureState.capturing}
                error={captureState.error || proposalError}
                sourceText={captureState.sourceText}
                categories={categories}
                onRefresh={() => { void load(); void loadProposals() }}
                onClose={closeReview}
                notify={notify}
              />
            ) : managing && terms !== undefined ? (
              <div className="glossary-manager">
                <div className="glossary-manager-head">
                  <button type="button" className="glossary-btn" onClick={toggleManaging}>
                    <ChevronLeft size={14} aria-hidden />返回词典
                  </button>
                  <strong>管理分类</strong>
                  <span className="glossary-manager-total">{categories.length} 个分类</span>
                </div>
                <form
                  className="glossary-add-category"
                  onSubmit={event => { event.preventDefault(); void addCategory() }}
                >
                  <input
                    aria-label="新增分类名称"
                    value={newCategory}
                    maxLength={30}
                    placeholder="新增分类名称，例如：引擎"
                    disabled={categoryBusy}
                    onChange={event => setNewCategory(event.target.value)}
                  />
                  <button type="submit" className="glossary-btn primary" disabled={categoryBusy || !newCategory.trim()}>
                    {categoryBusy ? '…' : '新增分类'}
                  </button>
                </form>
                {customCategories.length === 0 ? (
                  <p className="glossary-hint">还没有自定义分类，目前只有保底分类「{FALLBACK_CATEGORY}」。</p>
                ) : (
                  <ul className="glossary-manager-list">
                    {customCategories.map(category => (
                      <li key={category.name} className="glossary-manager-row">
                        {renaming?.from === category.name ? (
                          <form
                            className="glossary-rename"
                            onSubmit={event => { event.preventDefault(); void renameCategory() }}
                          >
                            <input
                              aria-label={`重命名分类 ${category.name}`}
                              value={renaming.value}
                              maxLength={30}
                              autoFocus
                              onChange={event => setRenaming({ from: category.name, value: event.target.value })}
                            />
                            <button type="submit" className="glossary-btn primary" disabled={categoryBusy || !renaming.value.trim()}>
                              {categoryBusy ? '…' : '保存'}
                            </button>
                            <button type="button" className="glossary-btn" disabled={categoryBusy} onClick={() => setRenaming(undefined)}>
                              取消
                            </button>
                          </form>
                        ) : deletingCategory === category.name ? (
                          <div className="glossary-confirm" role="group" aria-label={`删除分类 ${category.name}`}>
                            <span>删除「{category.name}」？{category.count} 个词条会移到「{FALLBACK_CATEGORY}」</span>
                            <button type="button" className="glossary-btn danger" autoFocus disabled={categoryBusy} onClick={() => void removeCategory(category.name)}>
                              {categoryBusy ? '正在删除…' : '删除分类'}
                            </button>
                            <button type="button" className="glossary-btn" disabled={categoryBusy} onClick={() => setDeletingCategory(undefined)}>
                              取消
                            </button>
                          </div>
                        ) : (
                          <>
                            <span className="glossary-manager-name">
                              {category.name}<span className="glossary-manager-count">{category.count}</span>
                            </span>
                            <div className="glossary-card-actions">
                              <button
                                type="button"
                                className="glossary-icon-btn"
                                aria-label={`重命名分类 ${category.name}`}
                                title="重命名分类"
                                onClick={() => { setRenaming({ from: category.name, value: category.name }); setDeletingCategory(undefined); setActionError('') }}
                              >
                                <Pencil size={14} />
                              </button>
                              <button
                                type="button"
                                className="glossary-icon-btn danger"
                                aria-label={`删除分类 ${category.name}`}
                                title="删除分类"
                                onClick={() => { setDeletingCategory(category.name); setRenaming(undefined); setActionError('') }}
                              >
                                <Trash2 size={14} />
                              </button>
                            </div>
                          </>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
                <p className="glossary-hint">词条和助手识别只能从这些已有分类里选；拿不准就用「{FALLBACK_CATEGORY}」。「{FALLBACK_CATEGORY}」是保底分类，不能重命名或删除；删除其他分类时，里面的词条会移到「{FALLBACK_CATEGORY}」。</p>
              </div>
            ) : (
              <>
                {formOpen && (
                  <form
                    className="glossary-form"
                    onSubmit={event => { event.preventDefault(); void saveForm() }}
                    onKeyDown={event => {
                      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                        event.preventDefault()
                        void saveForm()
                      }
                    }}
                    noValidate
                  >
                    <div className="glossary-form-head">
                      <strong>{editingId ? '编辑词条' : '新增词条'}</strong>
                      <button type="button" className="glossary-icon-btn" aria-label="关闭表单" title="取消" onClick={closeForm} disabled={saving}>
                        <X size={15} />
                      </button>
                    </div>
                    {formError && <div className="glossary-form-error" role="alert">{formError}</div>}
                    <label className="glossary-field">
                      <span>术语 / 名称<em>必填</em></span>
                      <input
                        ref={termInput}
                        value={draft.term}
                        maxLength={100}
                        placeholder="例如：逻辑帧"
                        autoComplete="off"
                        onChange={event => setDraft({ ...draft, term: event.target.value })}
                      />
                    </label>
                    <label className="glossary-field">
                      <span>分类</span>
                      <select
                        value={draft.category}
                        onChange={event => setDraft({ ...draft, category: event.target.value })}
                      >
                        {categories.map(category => (
                          <option key={category.name} value={category.name}>{category.name}</option>
                        ))}
                      </select>
                    </label>
                    <label className="glossary-field">
                      <span>别名<em>选填</em></span>
                      <input
                        value={draft.aliases}
                        placeholder="英文名、缩写等，用逗号或顿号分隔"
                        autoComplete="off"
                        onChange={event => setDraft({ ...draft, aliases: event.target.value })}
                      />
                    </label>
                    <label className="glossary-field">
                      <span>说明<em>必填</em></span>
                      <textarea
                        rows={4}
                        value={draft.definition}
                        maxLength={5000}
                        placeholder="用自己的话解释这个术语是什么、怎么用…"
                        onChange={event => setDraft({ ...draft, definition: event.target.value })}
                      />
                    </label>
                    <label className="glossary-field">
                      <span>补充<em>选填</em></span>
                      <textarea
                        rows={2}
                        value={draft.note}
                        maxLength={2000}
                        placeholder="例子、出处、容易混淆的地方…"
                        onChange={event => setDraft({ ...draft, note: event.target.value })}
                      />
                    </label>
                    <div className="glossary-form-actions">
                      <span className="glossary-form-hint">⌘/Ctrl + Enter 保存</span>
                      <button type="button" className="glossary-btn" onClick={closeForm} disabled={saving}>取消</button>
                      <button type="submit" className="glossary-btn primary" disabled={saving}>
                        {saving ? '正在保存…' : '保存词条'}
                      </button>
                    </div>
                  </form>
                )}

                {terms === undefined ? (
                  offline ? (
                    <div className="glossary-empty">
                      <RefreshCw size={20} aria-hidden />
                      <strong>暂时读不到词典</strong>
                      <p>词条服务没有响应，稍后再试一次。</p>
                      <div className="glossary-empty-actions">
                        <button type="button" className="glossary-btn primary" onClick={() => void load()}>重新加载</button>
                      </div>
                    </div>
                  ) : (
                    <div className="glossary-loading" role="status">正在读取词典…</div>
                  )
                ) : total === 0 ? (
                  formOpen ? null : (
                    <div className="glossary-empty">
                      <BookOpen size={22} aria-hidden />
                      <strong>还没有词条</strong>
                      <p>把遇到的行业术语和名称记在这里：术语、分类、说明，一眼能查。</p>
                      <div className="glossary-empty-actions">
                        <button type="button" className="glossary-btn primary" onClick={openAdd}>
                          <Plus size={14} aria-hidden />记下第一个术语
                        </button>
                      </div>
                    </div>
                  )
                ) : shown.length === 0 ? (
                  <div className="glossary-empty">
                    <Search size={20} aria-hidden />
                    <strong>没有找到匹配的词条</strong>
                    <p>{needle ? `没有找到和「${query.trim()}」匹配的词条。` : '这个分类里还没有词条。'}</p>
                    <div className="glossary-empty-actions">
                      {needle && <button type="button" className="glossary-btn" onClick={() => setQuery('')}>清除搜索</button>}
                      {activeCategory !== '全部' && <button type="button" className="glossary-btn" onClick={() => selectCategory('全部')}>查看全部词条</button>}
                    </div>
                  </div>
                ) : grouped ? (
                  groups.map(group => (
                    <section key={group.name} className="glossary-group" aria-label={group.name}>
                      <h3 className="glossary-group-title">{group.name}<span>{group.items.length}</span></h3>
                      {group.items.map(item => renderCard(item, false))}
                    </section>
                  ))
                ) : (
                  <div className="glossary-list">{shown.map(item => renderCard(item, true))}</div>
                )}
              </>
            )}
          </div>

          {notice && <div className="glossary-toast" role="status">{notice}</div>}
      </div>
    </div>
  )
}

interface TermCardProps {
  item: GlossaryTerm
  showCategory: boolean
  editing: boolean
  confirming: boolean
  busy: boolean
  onEdit: (item: GlossaryTerm) => void
  onAskDelete: () => void
  onCancelDelete: () => void
  onDelete: (id: string) => void
}

function TermCard({ item, showCategory, editing, confirming, busy, onEdit, onAskDelete, onCancelDelete, onDelete }: TermCardProps) {
  return (
    <article className={'glossary-card' + (editing ? ' is-editing' : '')} data-term-id={item.id}>
      <div className="glossary-card-head">
        <h3 className="glossary-term">{item.term}</h3>
        {showCategory && <span className="glossary-cat-tag">{item.category}</span>}
      </div>
      {item.aliases && item.aliases.length > 0 && (
        <p className="glossary-aliases"><span>又名</span>{item.aliases.join(' · ')}</p>
      )}
      <p className="glossary-def">{item.definition}</p>
      {item.note && (
        <div className="glossary-note-block">
          <strong>补充</strong>
          <p>{item.note}</p>
        </div>
      )}
      {confirming ? (
        <div className="glossary-confirm" role="group" aria-label={`删除词条 ${item.term}`}>
          <span>删除「{item.term}」？</span>
          <button type="button" className="glossary-btn danger" autoFocus disabled={busy} onClick={() => onDelete(item.id)}>
            {busy ? '正在删除…' : '删除'}
          </button>
          <button type="button" className="glossary-btn" disabled={busy} onClick={onCancelDelete}>取消</button>
        </div>
      ) : (
        <div className="glossary-card-foot">
          <time dateTime={item.updatedAt} title={`更新于 ${fullStamp(item.updatedAt)}`}>更新于 {stamp(item.updatedAt)}</time>
          <div className="glossary-card-actions">
            <button
              type="button"
              className="glossary-icon-btn"
              aria-label={`编辑 ${item.term}`}
              title="编辑词条"
              onClick={() => onEdit(item)}
            >
              <Pencil size={14} />
            </button>
            <button
              type="button"
              className="glossary-icon-btn danger"
              data-glossary-action="delete"
              aria-label={`删除 ${item.term}`}
              title="删除词条"
              onClick={onAskDelete}
            >
              <Trash2 size={14} />
            </button>
          </div>
        </div>
      )}
    </article>
  )
}
