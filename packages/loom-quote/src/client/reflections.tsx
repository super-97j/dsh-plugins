import {useLayoutEffect,useRef,useState} from 'react'
import {createPortal} from 'react-dom'
import {BookmarkPlus,MessageSquareText} from 'lucide-react'
import type {Quote} from './types.js'
import type {ReflectionMark} from './quote-highlights.js'
import {api,useLoom} from './kit.js'
import {isPreformattedQuote} from './quote-format.js'

export type ReflectionSource=Pick<Quote,'text'|'sessionId'|'sessionTitle'|'messageKey'> & Partial<Quote>
export type ReflectionRequest={source:ReflectionSource;anchor:DOMRect}
// Host bubbles immediately after the last markdown block covered by the quote
// (or after the user bubble). A quote spanning paragraphs must not split them.
// The host is excluded from DSH's text-selection projection.
type InlineHost={host:HTMLDivElement;anchor:Element}
export function ReflectionBubbles({marks,open}:{marks:ReflectionMark[];open:(request:ReflectionRequest)=>void}){
  const marksRef=useRef(marks);marksRef.current=marks
  const registry=useRef(new Map<string,InlineHost>())
  const snapshot=useRef<{item:Quote;host:HTMLDivElement}[]>([])
  const [targets,setTargets]=useState<{item:Quote;host:HTMLDivElement}[]>([])
  const reconcile=()=>{
    const wanted=new Set(marksRef.current.map(mark=>mark.item.id))
    for(const [id,rec] of registry.current)
      if(!wanted.has(id)||!rec.host.isConnected||!rec.anchor.isConnected){rec.host.remove();registry.current.delete(id)}
    const next:{item:Quote;host:HTMLDivElement}[]=[]
    // Multiple reflections can share the same paragraph/block anchor. Place
    // them in a stable chain after their common anchor; each insertion must
    // follow the previous host, otherwise two hosts would keep swapping and
    // re-trigger the observer forever.
    const lastForAnchor=new Map<Element,Element>()
    for(const mark of marksRef.current){
      const origin=mark.range.startContainer
      const start=origin.nodeType===Node.ELEMENT_NODE?origin as Element:origin.parentElement
      const source=start?.closest<HTMLElement>('[data-text-interaction-source]')
      if(!start||!source||!source.isConnected)continue
      let anchor:Element=source
      if(!source.hasAttribute('data-message-bubble')){
        const blockOf=(node:Node):Element|null=>{
          const element=node.nodeType===Node.ELEMENT_NODE?node as Element:node.parentElement
          if(!element)return null
          let block:Element|null=element
          while(block&&block!==source&&block.parentElement!==source)block=block.parentElement
          return block&&block.parentElement===source?block:null
        }
        anchor=blockOf(mark.range.endContainer)??blockOf(mark.range.startContainer)??source
      }
      let rec=registry.current.get(mark.item.id)
      if(!rec||rec.anchor!==anchor){
        rec?.host.remove()
        const host=document.createElement('div')
        host.className='loom-quote-reflection-host'
        host.setAttribute('data-loom-quote','reflection-host')
        host.setAttribute('data-text-interaction-exclude','')
        rec={host,anchor};registry.current.set(mark.item.id,rec)
      }
      const prevHost=lastForAnchor.get(anchor)??anchor
      if(rec.host.previousElementSibling!==prevHost)prevHost.after(rec.host)
      lastForAnchor.set(anchor,rec.host)
      next.push({item:mark.item,host:rec.host})
    }
    const previous=snapshot.current
    if(next.length!==previous.length||next.some((target,i)=>target.host!==previous[i]?.host||target.item!==previous[i]?.item))
      {snapshot.current=next;setTargets(next)}
  }
  useLayoutEffect(()=>{
    reconcile()
    const observer=new MutationObserver(reconcile)
    observer.observe(document.body,{childList:true,subtree:true})
    return ()=>{observer.disconnect();for(const rec of registry.current.values())rec.host.remove();registry.current.clear();snapshot.current=[]}
  },[])
  useLayoutEffect(reconcile,[marks])
  return <>{targets.map(({item,host})=>createPortal(
    <ReflectionBubble item={item} open={open}/>,host,item.id))}</>
}

/** The bubble exposes editing on its body and a separate cancel action in its
 *  header, so removing a reflection never requires opening the editor. */
function ReflectionBubble({item,open}:{item:Quote;open:(request:ReflectionRequest)=>void}){
  const [confirming,setConfirming]=useState(false)
  const [busy,setBusy]=useState(false)
  const [failed,setFailed]=useState(false)
  const reflection=item.reflection??''
  async function cancel(){
    if(busy)return
    if(!confirming){setFailed(false);setConfirming(true);return}
    setBusy(true);setFailed(false)
    try{
      await api('quote.reflect',{id:item.id,reflection:''})
      window.dispatchEvent(new Event('loom-quote:quote-saved'))
    }catch{
      setBusy(false);setConfirming(false);setFailed(true)
    }
  }
  return <div className="loom-quote-reflection-pin" data-reflection-id={item.id}>
    <div className="loom-quote-reflection-head">
      <strong><MessageSquareText size={14} aria-hidden/>我的感悟</strong>
      <button type="button" className="loom-quote-reflection-cancel" disabled={busy} title="取消感悟，保留摘句"
        onClick={()=>void cancel()}>{failed?'取消失败，重试':busy?'正在取消…':confirming?'确认取消感悟':'取消感悟'}</button>
    </div>
    <button type="button" className="loom-quote-reflection-open" title="点击编辑感悟" aria-label={`查看我的感悟，点击编辑：${reflection}`}
      onClick={e=>open({source:item,anchor:(e.currentTarget.closest('.loom-quote-reflection-pin')??e.currentTarget).getBoundingClientRect()})}>
      <span className="loom-quote-reflection-anchor">{item.sourceText??item.text}</span>
      <span className="loom-quote-reflection-body">{reflection}</span>
    </button>
  </div>
}

export function ReflectionEditor({request,close}:{request:ReflectionRequest;close:()=>void}){
  const {source,anchor}=request
  const {notify}=useLoom()
  const dialog=useRef<HTMLDialogElement>(null)
  const field=useRef<HTMLTextAreaElement>(null)
  const editing=!!source.id
  const [draft,setDraft]=useState(source.reflection??'')
  const [busy,setBusy]=useState(false),[error,setError]=useState('')
  const [confirm,setConfirm]=useState(false)
  useLayoutEffect(()=>{
    const el=dialog.current!
    el.showModal()
    const focusField=()=>{
      const input=field.current
      if(!input||!el.open)return
      input.focus({preventScroll:true})
      const end=input.value.length
      try{input.setSelectionRange(end,end)}catch{/* selection is best-effort */}
    }
    focusField()
    // showModal may move focus to the dialog after our layout effect in some browsers.
    const focusFrame=requestAnimationFrame(()=>{
      if(document.activeElement===el||document.activeElement===document.body)focusField()
    })
    const position=()=>{
      const w=el.offsetWidth,h=el.offsetHeight
      const top=anchor.bottom+10+h<innerHeight?anchor.bottom+10:anchor.top-h-10
      el.style.left=Math.max(10,Math.min(innerWidth-w-10,anchor.left))+'px'
      el.style.top=Math.max(10,Math.min(innerHeight-h-10,top<10?(innerHeight-h)/2:top))+'px'
    }
    position();const observer=new ResizeObserver(position);observer.observe(el)
    window.addEventListener('resize',position)
    return ()=>{cancelAnimationFrame(focusFrame);observer.disconnect();window.removeEventListener('resize',position);el.close()}
  },[anchor])
  async function save(remove=false){
    const reflection=remove?'':draft.trim()
    if(busy||(editing&&!reflection&&!remove))return
    setBusy(true);setError('')
    try{
      if(editing){
        await api('quote.reflect',{id:source.id!,reflection})
      }else if(reflection){
        if(!source.sessionId||!source.messageKey){setError('请重新选择原文');setBusy(false);return}
        const {sessionId,sessionTitle,messageKey,text,occurrence,workspaceId,workspaceTitle}=source
        await api('quote.reflect',{sessionId,sessionTitle,messageKey,text,occurrence,reflection,...(workspaceId?{workspaceId}:{}),...(workspaceTitle?{workspaceTitle}:{})})
      }else{
        const {sessionId,sessionTitle,messageKey,text,workspaceId,workspaceTitle}=source
        await api('quote.save',{text,sessionId,sessionTitle,messageKey,...(workspaceId?{workspaceId}:{}),...(workspaceTitle?{workspaceTitle}:{})})
      }
      window.dispatchEvent(new Event('loom-quote:quote-saved'))
      notify(editing?(remove?'已删除感悟，保留摘句':'已保存感悟'):(reflection?'已记下摘句和感悟':'已记下摘句'));close()
    }catch(e){setError(e instanceof Error?e.message:'保存失败，请重试');setBusy(false)}
  }
  return <dialog ref={dialog} className="loom-quote-reflection-editor" aria-label={editing?'我的感悟':'记下摘句'}
    onMouseDown={e=>{
      if(editing||busy||e.target!==e.currentTarget)return
      const rect=e.currentTarget.getBoundingClientRect()
      if(e.clientX<rect.left||e.clientX>rect.right||e.clientY<rect.top||e.clientY>rect.bottom)close()
    }}
    onCancel={e=>{e.preventDefault();if(!busy)close()}}>
    <form onSubmit={e=>{e.preventDefault();void save()}}>
      <strong>{editing?<MessageSquareText size={16}/>:<BookmarkPlus size={16}/>}{editing?'我的感悟':'记下'}</strong>
      <blockquote className={isPreformattedQuote(source.sourceText||source.text)?'is-pre':undefined}>{source.sourceText||source.text||'图片摘句'}</blockquote>
      <textarea ref={field} aria-label="感悟内容" placeholder={editing?'读到这里，你想到了什么？':'写下你的感悟；留空就直接记下摘句。'} rows={4} value={draft} disabled={busy}
        onChange={e=>{setDraft(e.target.value);setConfirm(false)}}
        onKeyDown={e=>{
          if(e.key!=='Enter'||e.nativeEvent.isComposing||e.keyCode===229)return
          if(editing){
            if((e.metaKey||e.ctrlKey)&&!e.shiftKey){e.preventDefault();void save()}
          }else if(!e.shiftKey){e.preventDefault();void save()}
        }}/>
      <small>{editing?'仅自己可见。个人助手会在本对话和相关新对话中参考。':'仅自己可见。Enter 直接记下，Shift+Enter 换行；感悟留空就只记摘句。'}</small>
      {error&&<span role="alert">{error}</span>}
      <footer>
        {source.reflection&&<button className="remove" type="button" disabled={busy} onClick={()=>confirm?void save(true):setConfirm(true)}>{confirm?'确认删除感悟':'删除感悟'}</button>}
        <button type="button" disabled={busy} onClick={close}>取消</button>
        <button type="submit" disabled={busy||(editing&&!draft.trim())}>{busy?(editing?'保存中…':'正在记下…'):(editing?'保存感悟':'记下')}</button>
      </footer>
    </form>
  </dialog>
}
