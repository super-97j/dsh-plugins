import { useState } from 'react'
import { BookOpen, ChevronLeft, RefreshCw, X } from 'lucide-react'
import { api, type GlossaryProposal, type ProposalConfirmResponse, type ProposalItem } from './api.js'

interface CategoryCount {
  name: string
  count: number
}

interface Draft {
  itemId: string
  term: string
  category: string
  aliases: string
  definition: string
  note: string
  selected: boolean
}

const FALLBACK_CATEGORY = '其他'

const toDraft = (item: ProposalItem, categories: string[]): Draft => ({
  itemId: item.id,
  term: item.term,
  category: categories.includes(item.category) ? item.category : FALLBACK_CATEGORY,
  aliases: (item.aliases ?? []).join('、'),
  definition: item.definition,
  note: item.note ?? '',
  selected: true,
})

interface ReviewProps {
  proposals: GlossaryProposal[]
  capturing: boolean
  error: string
  sourceText: string
  categories: CategoryCount[]
  onRefresh: () => void
  onClose: () => void
  notify: (text: string) => void
}

/** Review view for assistant-proposed candidates. Nothing is written to the dictionary until confirm. */
export function ProposalReview({ proposals, capturing, error, sourceText, categories, onRefresh, onClose, notify }: ReviewProps) {
  const readyItems = proposals.reduce((total, proposal) => total + (proposal.status === 'ready' ? proposal.items.length : 0), 0)
  const analyzing = capturing || proposals.some(proposal => proposal.status === 'analyzing')
  const categoryOptions = categories.length > 0 ? categories.map(category => category.name) : ['游戏开发', FALLBACK_CATEGORY]
  if (!categoryOptions.includes(FALLBACK_CATEGORY)) categoryOptions.push(FALLBACK_CATEGORY)
  return (
    <div className="glossary-review" data-glossary-review="">
      <div className="glossary-review-head">
        <button type="button" className="glossary-btn" onClick={onClose}>
          <ChevronLeft size={14} aria-hidden />返回词典
        </button>
        <strong>待确认词条</strong>
        <span className="glossary-manager-total" role="status" aria-live="polite">{analyzing ? '识别中…' : `${readyItems} 条候选`}</span>
      </div>
      {error && (
        <div className="glossary-banner is-error" role="alert">
          <span>{error}</span>
          <button type="button" className="glossary-link-btn" aria-label="关闭提示" onClick={() => onClose()}>
            <X size={13} aria-hidden />
          </button>
        </div>
      )}

      {capturing && (
        <section className="glossary-proposal-card is-waiting" aria-label="正在发送识别请求" role="status" aria-live="polite">
          <div className="glossary-waiting-line">
            <RefreshCw size={16} className="glossary-spin" aria-hidden />
            <strong>正在把圈选文字交给助手识别…</strong>
          </div>
          <p>助手会挑出值得收录的术语，整理成候选；你确认前不会写进词典。</p>
          {sourceText && (
            <details className="glossary-proposal-source">
              <summary>查看圈选原文（{sourceText.length} 字）</summary>
              <p>{sourceText}</p>
            </details>
          )}
          <div className="glossary-proposal-actions">
            <span className="glossary-form-hint">提交后会进入待确认清单，你可以先返回词典。</span>
            <button type="button" className="glossary-btn" onClick={onClose}>先返回词典</button>
          </div>
        </section>
      )}

      {proposals.map(proposal => (
        <ProposalCard key={proposal.id} proposal={proposal} categoryOptions={categoryOptions} onRefresh={onRefresh} notify={notify} />
      ))}

      {proposals.length === 0 && !capturing && !error && (
        <div className="glossary-empty">
          <BookOpen size={22} aria-hidden />
          <strong>还没有待确认的候选</strong>
          <p>在对话里圈选一段文字，点「收进词典」，助手会挑出候选放在这里。你改好、确认之后才会写进词典。</p>
          <div className="glossary-empty-actions">
            <button type="button" className="glossary-btn primary" onClick={onClose}>返回词典</button>
          </div>
        </div>
      )}
    </div>
  )
}

function ProposalCard({ proposal, categoryOptions, onRefresh, notify }: { proposal: GlossaryProposal; categoryOptions: string[]; onRefresh: () => void; notify: (text: string) => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [confirmDiscard, setConfirmDiscard] = useState(false)

  async function dismissAll() {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await api('proposal.dismiss', { id: proposal.id })
      notify('已放弃这次候选')
      setConfirmDiscard(false)
      onRefresh()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '放弃失败，请稍后重试')
    } finally {
      setBusy(false)
    }
  }

  if (proposal.status === 'analyzing') {
    return (
      <section className="glossary-proposal-card is-waiting" aria-label="助手正在识别术语" role="status" aria-live="polite">
        <div className="glossary-waiting-line">
          <RefreshCw size={16} className="glossary-spin" aria-hidden />
          <strong>助手正在读这段文字…</strong>
        </div>
        <p>正在挑出值得收录的术语并整理说明，好了会直接出现在这里。</p>
        <details className="glossary-proposal-source">
          <summary>查看圈选原文（{proposal.sourceText.length} 字）</summary>
          <p>{proposal.sourceText}</p>
        </details>
        {confirmDiscard ? (
          <DiscardConfirm busy={busy} onConfirm={() => void dismissAll()} onCancel={() => setConfirmDiscard(false)} />
        ) : (
          <div className="glossary-proposal-actions">
            <span className="glossary-form-hint">最多等两分钟；不想等可以放弃这次。</span>
            <button type="button" className="glossary-btn" disabled={busy} onClick={() => setConfirmDiscard(true)}>放弃本次</button>
          </div>
        )}
        {error && <div className="glossary-form-error" role="alert">{error}</div>}
      </section>
    )
  }

  if (proposal.status === 'error') {
    return (
      <section className="glossary-proposal-card is-waiting" aria-label="识别失败">
        <div className="glossary-waiting-line">
          <X size={16} aria-hidden />
          <strong>这次没识别成</strong>
        </div>
        <p>{proposal.error || '识别失败，请重新圈选文字再试。'}</p>
        {confirmDiscard ? (
          <DiscardConfirm busy={busy} onConfirm={() => void dismissAll()} onCancel={() => setConfirmDiscard(false)} />
        ) : (
          <div className="glossary-proposal-actions">
            <span className="glossary-form-hint">可以重新圈选文字再点一次「收进词典」。</span>
            <button type="button" className="glossary-btn" disabled={busy} onClick={() => setConfirmDiscard(true)}>放弃这次</button>
          </div>
        )}
        {error && <div className="glossary-form-error" role="alert">{error}</div>}
      </section>
    )
  }

  if (proposal.items.length === 0) {
    return (
      <section className="glossary-proposal-card is-waiting" aria-label="没有挑出候选">
        <div className="glossary-waiting-line">
          <BookOpen size={16} aria-hidden />
          <strong>这次没挑出合适的术语</strong>
        </div>
        <p>助手看完了这段文字，但没有找到值得收录的新术语。可以换一段术语更集中的文字再试。</p>
        <details className="glossary-proposal-source">
          <summary>查看圈选原文（{proposal.sourceText.length} 字）</summary>
          <p>{proposal.sourceText}</p>
        </details>
        {confirmDiscard ? (
          <DiscardConfirm busy={busy} onConfirm={() => void dismissAll()} onCancel={() => setConfirmDiscard(false)} />
        ) : (
          <div className="glossary-proposal-actions">
            <span className="glossary-form-hint">这次不会往词典里加任何东西。</span>
            <button type="button" className="glossary-btn" disabled={busy} onClick={() => setConfirmDiscard(true)}>放弃这次</button>
          </div>
        )}
        {error && <div className="glossary-form-error" role="alert">{error}</div>}
      </section>
    )
  }

  return <ProposalEditor proposal={proposal} categoryOptions={categoryOptions} onRefresh={onRefresh} notify={notify} />
}

function ProposalEditor({ proposal, categoryOptions, onRefresh, notify }: { proposal: GlossaryProposal; categoryOptions: string[]; onRefresh: () => void; notify: (text: string) => void }) {
  const [items, setItems] = useState<Draft[]>(() => proposal.items.map(item => toDraft(item, categoryOptions)))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [itemErrors, setItemErrors] = useState<Record<string, string>>({})
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const selected = items.filter(item => item.selected)

  function update(itemId: string, patch: Partial<Draft>) {
    setItems(current => current.map(item => item.itemId === itemId ? { ...item, ...patch } : item))
  }

  async function confirm() {
    if (busy) return
    if (selected.length === 0) { setError('请至少勾选一条要收下的候选'); return }
    for (const item of selected) {
      if (!item.term.trim()) { setError('术语或名称不能为空'); return }
      if (!item.definition.trim()) { setError('说明不能为空'); return }
    }
    setBusy(true)
    setError('')
    setItemErrors({})
    try {
      const response = await api<ProposalConfirmResponse>('proposal.confirm', {
        id: proposal.id,
        items: selected.map(item => ({
          itemId: item.itemId,
          term: item.term,
          category: item.category,
          aliases: item.aliases,
          definition: item.definition,
          note: item.note,
        })),
      })
      const failures: Record<string, string> = {}
      for (const failed of response.failed) {
        if (failed.itemId) failures[failed.itemId] = failed.error
      }
      setItemErrors(failures)
      const savedIds = new Set(response.savedIds)
      setItems(current => current.filter(item => !savedIds.has(item.itemId)))
      if (response.saved > 0) notify(`已收下 ${response.saved} 条词条`)
      if (response.failed.length > 0) {
        setError(`有 ${response.failed.length} 条没收下，已标在对应候选下面；改完可以再试。`)
      }
      onRefresh()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '收下失败，请稍后重试')
    } finally {
      setBusy(false)
    }
  }

  async function dismissItem(itemId: string) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const response = await api<{ proposal: GlossaryProposal | null }>('proposal.dismissItem', { id: proposal.id, itemId })
      setItems(response.proposal ? response.proposal.items.map(item => toDraft(item, categoryOptions)) : [])
      onRefresh()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '忽略失败，请稍后重试')
    } finally {
      setBusy(false)
    }
  }

  async function dismissAll() {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await api('proposal.dismiss', { id: proposal.id })
      notify('已放弃这次候选')
      setItems([])
      setConfirmDiscard(false)
      onRefresh()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '放弃失败，请稍后重试')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="glossary-proposal-card" aria-label="待确认候选词条">
      <details className="glossary-proposal-source">
        <summary>圈选原文（{proposal.sourceText.length} 字）· 助手提出 {proposal.items.length} 条候选</summary>
        <p>{proposal.sourceText}</p>
      </details>
      {error && <div className="glossary-form-error" role="alert">{error}</div>}

      <div className="glossary-proposal-items">
        {items.map(item => (
          <article key={item.itemId} className={'glossary-proposal-item' + (item.selected ? '' : ' is-skipped')} data-proposal-item={item.itemId}>
            <div className="glossary-proposal-item-head">
              <label className="glossary-proposal-check">
                <input
                  type="checkbox"
                  checked={item.selected}
                  aria-label={`收下 ${item.term || '这条候选'}`}
                  onChange={event => update(item.itemId, { selected: event.target.checked })}
                />
                <span>收下这条</span>
              </label>
              <button
                type="button"
                className="glossary-link-btn"
                disabled={busy}
                aria-label={`忽略候选 ${item.term}`}
                onClick={() => void dismissItem(item.itemId)}
              >
                <X size={13} aria-hidden />忽略
              </button>
            </div>
            {itemErrors[item.itemId] && <div className="glossary-form-error" role="alert">{itemErrors[item.itemId]}</div>}
            <div className="glossary-proposal-row">
              <label className="glossary-field">
                <span>术语 / 名称</span>
                <input
                  value={item.term}
                  maxLength={100}
                  disabled={busy || !item.selected}
                  onChange={event => update(item.itemId, { term: event.target.value })}
                />
              </label>
              <label className="glossary-field">
                <span>分类</span>
                <select
                  value={item.category}
                  disabled={busy || !item.selected}
                  onChange={event => update(item.itemId, { category: event.target.value })}
                >
                  {categoryOptions.map(name => <option key={name} value={name}>{name}</option>)}
                </select>
              </label>
            </div>
            <label className="glossary-field">
              <span>别名</span>
              <input
                value={item.aliases}
                placeholder="英文名、缩写等，用逗号或顿号分隔"
                disabled={busy || !item.selected}
                onChange={event => update(item.itemId, { aliases: event.target.value })}
              />
            </label>
            <label className="glossary-field">
              <span>说明</span>
              <textarea
                rows={3}
                value={item.definition}
                maxLength={5000}
                disabled={busy || !item.selected}
                onChange={event => update(item.itemId, { definition: event.target.value })}
              />
            </label>
            <label className="glossary-field">
              <span>补充</span>
              <textarea
                rows={2}
                value={item.note}
                maxLength={2000}
                disabled={busy || !item.selected}
                onChange={event => update(item.itemId, { note: event.target.value })}
              />
            </label>
          </article>
        ))}
      </div>

      {confirmDiscard ? (
        <DiscardConfirm busy={busy} onConfirm={() => void dismissAll()} onCancel={() => setConfirmDiscard(false)} />
      ) : (
        <div className="glossary-proposal-actions">
          <span className="glossary-form-hint">已选 {selected.length}/{items.length} 条</span>
          <button type="button" className="glossary-btn" disabled={busy} onClick={() => setConfirmDiscard(true)}>放弃本次</button>
          <button type="button" className="glossary-btn primary" disabled={busy || selected.length === 0} onClick={() => void confirm()}>
            {busy ? '正在收下…' : selected.length === items.length ? `全部收下（${selected.length}）` : `收下已选（${selected.length}）`}
          </button>
        </div>
      )}
    </section>
  )
}

function DiscardConfirm({ busy, onConfirm, onCancel }: { busy: boolean; onConfirm: () => void; onCancel: () => void }) {
  return (
    <div className="glossary-confirm" role="group" aria-label="放弃本次候选">
      <span>放弃这批候选和已经改过的地方？</span>
      <button type="button" className="glossary-btn danger" autoFocus disabled={busy} onClick={onConfirm}>
        {busy ? '正在放弃…' : '确认放弃'}
      </button>
      <button type="button" className="glossary-btn" disabled={busy} onClick={onCancel}>取消</button>
    </div>
  )
}
