import {useCallback,useEffect,useLayoutEffect,useRef,useState,type PointerEvent as ReactPointerEvent} from 'react'
import {ArrowUpRight,ChevronLeft,ChevronRight,Copy,Folder,Globe,GripVertical,ImagePlus,Maximize2,Minimize2,Minus,Pencil,Quote as QuoteIcon,RefreshCw,Search,Star,Trash2,X} from 'lucide-react'
import {createPortal} from 'react-dom'
import type {Quote,QuoteImportance,QuoteScope} from './types.js'
import {ReflectionEditor,type ReflectionRequest} from './reflections.js'
import {isPreformattedQuote} from './quote-format.js'
import {api,base,useLoom} from './kit.js'
import './quote.css'

const EDGE=8
type Placement={x:number;y:number;collapsed:boolean;auto?:boolean}
export interface QuoteWorkspace{sessionId?:string;workspaceId?:string;workspaceTitle?:string;workspacePath?:string}

function savedPlacement(key:string):Placement|undefined{
  try{
    const raw=JSON.parse(localStorage.getItem(key)??'null')
    if(raw&&Number.isFinite(raw.x)&&Number.isFinite(raw.y)&&typeof raw.collapsed==='boolean')
      return {x:raw.x,y:raw.y,collapsed:raw.collapsed,...(raw.auto===true?{auto:true}:{})}
  }catch{/* storage unavailable: fall back to the default corner */}
  return undefined
}

/** Default seat: the blank gutter on the left of the centered transcript column. */
function leftBlankPlacement():Placement{
  const width=Math.min(400,Math.max(260,window.innerWidth-24))
  const content=document.querySelector<HTMLElement>('[data-conversation-content]')
  if(content){
    const pane=content.getBoundingClientRect()
    const node=content.querySelector<HTMLElement>('[data-chat-node-key]')
    const column=node?.getBoundingClientRect()
    const gap=column&&column.width>200?column.left-pane.left:-1
    if(gap>=width+24){
      return {
        x:Math.round(pane.left+Math.max(12,(gap-width)/2)),
        y:Math.round(Math.max(EDGE,pane.top+16)),
        collapsed:false,
        auto:true,
      }
    }
  }
  // No room to the left of the transcript (narrow window or a docked side panel).
  return {
    x:Math.max(EDGE,window.innerWidth-24-128),
    y:Math.max(EDGE,window.innerHeight-24-40),
    collapsed:false,
    auto:true,
  }
}

function legacyCopy(text:string){
  const area=document.createElement('textarea')
  area.value=text;area.setAttribute('readonly','')
  area.style.position='fixed';area.style.top='0';area.style.left='0';area.style.opacity='0'
  document.body.appendChild(area);area.select()
  const ok=document.execCommand('copy')
  document.body.removeChild(area)
  if(!ok)throw Error('copy failed')
}

function stamp(value:string){
  const date=new Date(value)
  if(Number.isNaN(date.getTime()))return ''
  return date.toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})
}

const QUOTE_IMAGE_TYPES=['image/png','image/jpeg','image/webp','image/gif']
const QUOTE_IMAGE_MAX=5*1024*1024
interface PreviewItem{id:string;image?:string;alt?:string;text:string;source?:string;createdAt?:string;reflection?:string;importance?:QuoteImportance}
const fileBase64=(file:File)=>new Promise<string>((resolve,reject)=>{
  const reader=new FileReader()
  reader.onload=()=>{
    const raw=String(reader.result??'')
    resolve(raw.slice(raw.indexOf(',')+1))
  }
  reader.onerror=()=>reject(Error('读取图片失败'))
  reader.readAsDataURL(file)
})

/** A frame-wide floating window: drag to move, collapse to a pill, expand to browse. */
export function QuoteFloat({reflection,workspace:workspaceStore}:{
  reflection:{use:()=>ReflectionRequest|undefined;set:(value:ReflectionRequest|undefined)=>void}
  workspace:{use:()=>QuoteWorkspace}
}){
  const request=reflection.use()
  const workspace=workspaceStore.use()
  const {notify,openSession}=useLoom()
  const storageKey='loom-quote:quote-float-placement:v2'
  const [layout,setLayout]=useState<Placement>(()=>{
    const saved=savedPlacement(storageKey)
    if(saved)return saved.auto?{...leftBlankPlacement(),collapsed:saved.collapsed,auto:true}:saved
    return leftBlankPlacement()
  })
  const {x:anchorX,y:anchorY,collapsed}=layout
  const [viewport,setViewport]=useState(()=>({w:window.innerWidth,h:window.innerHeight}))
  const [size,setSize]=useState({w:360,h:44})
  const [dragging,setDragging]=useState(false)
  const [flash,setFlash]=useState(false)
  const panelRef=useRef<HTMLDivElement>(null)
  const drag=useRef<{pointer:number;px:number;py:number;ox:number;oy:number}|null>(null)

  const [items,setItems]=useState<Quote[]>()
  const [scope,setScope]=useState<QuoteScope>('workspace')
  const [scopeBusy,setScopeBusy]=useState(false)
  const scopeBusyRef=useRef(false)
  const [query,setQuery]=useState('')
  const [favoritesOnly,setFavoritesOnly]=useState(false)
  const [error,setError]=useState('')
  const [offline,setOffline]=useState(false)
  const [deleteMenu,setDeleteMenu]=useState<string>()
  const [reflectionBusy,setReflectionBusy]=useState<string>()
  const [busy,setBusy]=useState(false)
  const [draft,setDraft]=useState('')
  const [adding,setAdding]=useState(false)
  const [photo,setPhoto]=useState<{file:File;url:string}>()
  const fileInput=useRef<HTMLInputElement>(null)
  const [editing,setEditing]=useState<string>()
  const [editText,setEditText]=useState('')
  const [editReflection,setEditReflection]=useState('')
  const [editPhoto,setEditPhoto]=useState<{file:File;url:string}>()
  const [editRemoveImage,setEditRemoveImage]=useState(false)
  const [editBusy,setEditBusy]=useState(false)
  const [importanceBusy,setImportanceBusy]=useState<string>()
  const [preview,setPreview]=useState<{items:PreviewItem[];index:number;zoomed?:boolean}>()
  const editFileInput=useRef<HTMLInputElement>(null)
  const generation=useRef(0)

  const load=useCallback(async()=>{
    const version=++generation.current
    try{
      const data=await api<{quotes:Quote[];settings?:{scope?:QuoteScope}}>('quote.list')
      if(generation.current!==version)return
      setItems(current=>current&&JSON.stringify(current)===JSON.stringify(data.quotes)?current:data.quotes)
      if(!scopeBusyRef.current&&(data.settings?.scope==='workspace'||data.settings?.scope==='global'))setScope(data.settings.scope)
      setOffline(false);setError('')
    }catch{
      if(generation.current===version)setOffline(true)
    }
  },[])

  async function changeScope(next:QuoteScope){
    if(scopeBusy||next===scope)return
    const previous=scope
    scopeBusyRef.current=true
    setScopeBusy(true)
    setScope(next)
    try{
      const data=await api<{settings?:{scope?:QuoteScope}}>('settings.set',{scope:next})
      const saved=data.settings?.scope
      if(saved==='workspace'||saved==='global')setScope(saved)
    }catch(e){
      setScope(previous)
      notify(e instanceof Error?e.message:'范围保存失败，请稍后重试')
    }finally{
      scopeBusyRef.current=false
      setScopeBusy(false)
    }
  }

  useEffect(()=>{
    void load()
    const refresh=()=>{void load()}
    const visible=()=>{if(!document.hidden)refresh()}
    let timer:number|undefined
    const saved=()=>{refresh();setFlash(true);window.clearTimeout(timer);timer=window.setTimeout(()=>setFlash(false),1300)}
    window.addEventListener('loom-quote:refresh',refresh)
    window.addEventListener('loom-quote:changed',refresh)
    window.addEventListener('loom-quote:quote-saved',saved)
    document.addEventListener('visibilitychange',visible)
    return ()=>{
      generation.current++
      window.clearTimeout(timer)
      window.removeEventListener('loom-quote:refresh',refresh)
      window.removeEventListener('loom-quote:changed',refresh)
      window.removeEventListener('loom-quote:quote-saved',saved)
      document.removeEventListener('visibilitychange',visible)
    }
  },[load])

  useEffect(()=>{
    let frame:number|undefined
    const sync=()=>{
      if(frame!==undefined)return
      frame=window.requestAnimationFrame(()=>{
        frame=undefined
        setViewport({w:window.innerWidth,h:window.innerHeight})
        setLayout(l=>{
          if(!l.auto)return l
          const next=leftBlankPlacement()
          return next.x===l.x&&next.y===l.y?l:{...next,collapsed:l.collapsed,auto:true}
        })
      })
    }
    const content=document.querySelector<HTMLElement>('[data-conversation-content]')
    const observer=content?new ResizeObserver(sync):undefined
    observer?.observe(content!)
    window.addEventListener('resize',sync)
    const timer=window.setTimeout(sync,300)
    sync()
    return ()=>{
      if(frame!==undefined)window.cancelAnimationFrame(frame)
      window.clearTimeout(timer)
      observer?.disconnect()
      window.removeEventListener('resize',sync)
    }
  },[])
  useEffect(()=>()=>{if(photo)URL.revokeObjectURL(photo.url)},[photo])
  useEffect(()=>()=>{if(editPhoto)URL.revokeObjectURL(editPhoto.url)},[editPhoto])
  const stepPreview=(delta:number)=>setPreview(current=>{
    if(!current||current.items.length<2)return current
    return {...current,index:(current.index+delta+current.items.length)%current.items.length,zoomed:false}
  })
  const toggleZoom=()=>setPreview(current=>current?{...current,zoomed:!current.zoomed}:current)
  useEffect(()=>{
    if(!preview)return
    const onKey=(event:KeyboardEvent)=>{
      if(event.key==='Escape'){
        event.preventDefault();event.stopPropagation()
        if(preview.zoomed)setPreview(current=>current?{...current,zoomed:false}:current)
        else setPreview(undefined)
        return
      }
      if(event.key!=='ArrowLeft'&&event.key!=='ArrowRight')return
      if(!preview.items||preview.items.length<2)return
      event.preventDefault();event.stopPropagation()
      stepPreview(event.key==='ArrowLeft'?-1:1)
    }
    window.addEventListener('keydown',onKey,true)
    return ()=>window.removeEventListener('keydown',onKey,true)
  },[preview])

  // Persist the user's chosen position and collapsed state for this account on this computer.
  useEffect(()=>{
    try{localStorage.setItem(storageKey,JSON.stringify(layout))}catch{/* private mode: window still works for this visit */}
  },[layout,storageKey])

  useLayoutEffect(()=>{
    const el=panelRef.current
    if(!el)return
    const measure=()=>{const w=el.offsetWidth,h=el.offsetHeight;setSize(s=>s.w===w&&s.h===h?s:{w,h})}
    measure()
    const observer=new ResizeObserver(measure)
    observer.observe(el)
    return ()=>observer.disconnect()
  },[])

  const maxX=Math.max(EDGE,viewport.w-size.w-EDGE)
  const maxY=Math.max(EDGE,viewport.h-size.h-EDGE)
  const x=Math.min(Math.max(EDGE,anchorX),maxX)
  const y=Math.min(Math.max(EDGE,anchorY),maxY)

  function beginDrag(event:ReactPointerEvent<HTMLElement>){
    if(event.button!==0)return
    event.preventDefault()
    drag.current={pointer:event.pointerId,px:event.clientX,py:event.clientY,ox:x,oy:y}
    try{event.currentTarget.setPointerCapture(event.pointerId)}catch{/* capture is best-effort */}
    setDragging(true)
  }
  function moveDrag(event:ReactPointerEvent<HTMLElement>){
    const d=drag.current
    if(!d||d.pointer!==event.pointerId)return
    const nx=Math.min(Math.max(EDGE,d.ox+event.clientX-d.px),Math.max(EDGE,window.innerWidth-size.w-EDGE))
    const ny=Math.min(Math.max(EDGE,d.oy+event.clientY-d.py),Math.max(EDGE,window.innerHeight-size.h-EDGE))
    setLayout(l=>l.x===nx&&l.y===ny?l:{...l,x:nx,y:ny,auto:false})
  }
  function endDrag(event:ReactPointerEvent<HTMLElement>){
    const d=drag.current
    if(!d||d.pointer!==event.pointerId)return
    drag.current=null;setDragging(false)
    try{event.currentTarget.releasePointerCapture(event.pointerId)}catch{/* already released */}
  }

  async function copy(item:Quote){
    try{
      if(navigator.clipboard?.writeText)await navigator.clipboard.writeText(item.text)
      else legacyCopy(item.text)
      notify('已复制这句')
    }catch{
      try{legacyCopy(item.text);notify('已复制这句')}
      catch{notify('复制失败，请手动选择文字复制')}
    }
  }
  async function remove(id:string){
    if(busy)return
    setBusy(true);setError('')
    try{
      await api('quote.delete',{id})
      setDeleteMenu(undefined);setItems(list=>list?.filter(item=>item.id!==id))
      window.dispatchEvent(new Event('loom-quote:quotes-changed'))
      notify('已删除这句')
    }catch(e){
      setError(e instanceof Error?e.message:'删除失败，请稍后重试')
    }finally{setBusy(false)}
  }
  function pickPhoto(file:File){
    if(!QUOTE_IMAGE_TYPES.includes(file.type)){setError('图片仅支持 PNG、JPEG、WebP 或 GIF 格式');return}
    if(file.size>QUOTE_IMAGE_MAX){setError('图片不能超过 5 MiB');return}
    setError('')
    setPhoto({file,url:URL.createObjectURL(file)})
  }
  async function addQuote(){
    const value=draft.trim()
    if(adding||(!value&&!photo))return
    if(value.length>4000){setError('单句摘录最多 4,000 字');return}
    setAdding(true);setError('')
    try{
      const image=photo?{name:photo.file.name||'图片',mime:photo.file.type,data:await fileBase64(photo.file)}:undefined
      const workspaceId=workspace.workspaceId
      await api('quote.save',{
        text:value,
        ...(workspaceId?{workspaceId,...(workspace.workspaceTitle?{workspaceTitle:workspace.workspaceTitle}:{})}:{}),
        ...(image?{image}:{}),
      })
      setDraft('')
      setPhoto(undefined)
      await load()
      window.dispatchEvent(new Event('loom-quote:quotes-changed'))
      notify('已记下这句')
    }catch(e){
      setError(e instanceof Error?e.message:'没能记下，请稍后重试')
    }finally{setAdding(false)}
  }
  function startEdit(item:Quote){
    setEditing(item.id);setEditText(item.text);setEditReflection(item.reflection??'');setEditPhoto(undefined);setEditRemoveImage(false)
    setDeleteMenu(undefined);setError('')
  }
  function cancelEdit(){
    setEditing(undefined);setEditText('');setEditReflection('');setEditPhoto(undefined);setEditRemoveImage(false)
  }
  function pickEditPhoto(file:File){
    if(!QUOTE_IMAGE_TYPES.includes(file.type)){setError('图片仅支持 PNG、JPEG、WebP 或 GIF 格式');return}
    if(file.size>QUOTE_IMAGE_MAX){setError('图片不能超过 5 MiB');return}
    setError('')
    setEditRemoveImage(false)
    setEditPhoto({file,url:URL.createObjectURL(file)})
  }
  async function saveEdit(item:Quote){
    if(editBusy)return
    const value=editText.trim()
    const keepsImage=!!editPhoto||(!editRemoveImage&&!!item.image)
    if(!keepsImage&&!value){setError('请填写摘句内容（或保留图片）');return}
    if(value.length>4000){setError('单句摘录最多 4,000 字');return}
    setEditBusy(true);setError('')
    try{
      const image=editPhoto?{name:editPhoto.file.name||'图片',mime:editPhoto.file.type,data:await fileBase64(editPhoto.file)}:undefined
      await api('quote.update',{id:item.id,text:value,reflection:editReflection.trim(),...(image?{image}:{}),...(editRemoveImage&&!image?{removeImage:true}:{})})
      cancelEdit()
      await load()
      window.dispatchEvent(new Event('loom-quote:quotes-changed'))
      notify('已保存修改')
    }catch(e){
      setError(e instanceof Error?e.message:'保存失败，请稍后重试')
    }finally{setEditBusy(false)}
  }
  async function setImportance(item:Quote,raw:string){
    if(importanceBusy)return
    const importance:QuoteImportance|undefined=raw==='important'?raw:undefined
    setImportanceBusy(item.id);setError('')
    try{
      await api('quote.importance',{id:item.id,importance:importance??null})
      setItems(list=>list?.map(entry=>entry.id===item.id?{...entry,importance}:entry))
      window.dispatchEvent(new Event('loom-quote:quotes-changed'))
      notify(importance==='important'?'已收藏':'已取消收藏')
    }catch(e){
      setError(e instanceof Error?e.message:'重要程度保存失败，请稍后重试')
    }finally{setImportanceBusy(undefined)}
  }
  async function cancelReflection(item:Quote){
    if(reflectionBusy)return
    setReflectionBusy(item.id);setError('')
    try{
      await api('quote.reflect',{id:item.id,reflection:''})
      setItems(list=>list?.map(entry=>entry.id===item.id?{...entry,reflection:undefined,reflectedAt:undefined}:entry))
      setDeleteMenu(undefined)
      window.dispatchEvent(new Event('loom-quote:quotes-changed'))
      notify('已取消感悟，保留摘句')
    }catch(e){
      setError(e instanceof Error?e.message:'取消感悟失败，请稍后重试')
    }finally{setReflectionBusy(undefined)}
  }

  const setCollapsed=(collapsed:boolean)=>setLayout(l=>({...l,collapsed}))
  const needle=query.trim().toLowerCase()
  const importanceLabel=(importance?:QuoteImportance)=>importance==='important'?'收藏 重要摘句':''
  const currentWorkspaceId=workspace.workspaceId
  const workspaceTabLabel=currentWorkspaceId?'本工作区':'未归属'
  const scopedItems=items?.filter(item=>scope==='global'||(currentWorkspaceId?item.workspaceId===currentWorkspaceId:!item.workspaceId))
  const scopeCount=scopedItems?.length??0
  const shown=scopedItems?.filter(item=>(!favoritesOnly||item.importance==='important')&&
    (!needle||[item.text,item.reflection,item.workspaceTitle,item.sessionTitle,item.image?.name,importanceLabel(item.importance)].some(value=>value?.toLowerCase().includes(needle))))
  const sourceOf=(item:Quote)=>{
    const parts=[scope==='global'?item.workspaceTitle:undefined,item.sessionTitle].filter((value):value is string=>!!value)
    if(parts.length)return parts.join(' · ')
    return item.sessionId?undefined:'手动记录'
  }
  const previewItemOf=(item:Quote):PreviewItem=>({
    id:item.id,
    ...(item.image?{image:`${base}image?id=${encodeURIComponent(item.id)}`,alt:item.image.name||'图片摘句'}:{}),
    text:item.text,reflection:item.reflection,importance:item.importance,
    ...(sourceOf(item)?{source:sourceOf(item)}:{}),
    createdAt:item.createdAt,
  })
  const openPreview=(item:Quote)=>{
    const list=(shown??[]).map(entry=>previewItemOf(entry))
    const index=list.findIndex(entry=>entry.id===item.id)
    setPreview(index<0?{items:[previewItemOf(item)],index:0}:{items:list,index})
  }
  const openEditPreview=(item:Quote,image:string|undefined,alt:string,text:string)=>{
    const current:PreviewItem={
      id:item.id,...(image?{image,alt}:{}),text,reflection:item.reflection,importance:item.importance,
      ...(sourceOf(item)?{source:sourceOf(item)}:{}),
      createdAt:item.createdAt,
    }
    const list=shown?.length?shown.map(entry=>entry.id===item.id?current:previewItemOf(entry)):[current]
    setPreview({items:list,index:Math.max(0,list.findIndex(entry=>entry.id===item.id))})
  }
  const previewItem=preview?preview.items[preview.index]:undefined

  return <><div ref={panelRef} className={'loom-quote-quote-float'+(collapsed?' is-collapsed':'')+(flash?' is-flash':'')}
    style={{left:x,top:y}} data-loom-quote="quotes-float" data-collapsed={collapsed||undefined}
    data-dragging={dragging||undefined} role="region" aria-label="我的摘句">
    <div className="loom-quote-quote-float-pill-wrap">
      <span className="loom-quote-quote-float-drag loom-quote-quote-float-handle" title="拖动位置" aria-hidden="true"
        onPointerDown={beginDrag} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag}>
        <GripVertical size={14}/>
      </span>
      <button type="button" className="loom-quote-quote-float-pill" aria-label={`展开摘句（${scopeCount} 句）`}
        title="展开摘句" aria-expanded={false} onClick={()=>setCollapsed(false)}>
        <QuoteIcon size={14} aria-hidden/><span>摘句</span><span className="loom-quote-quote-float-count">{scopeCount}</span>
      </button>
    </div>
    <div className="loom-quote-quote-float-panel">
      <header className="loom-quote-quote-float-head loom-quote-quote-float-drag"
        onPointerDown={event=>{if((event.target as HTMLElement).closest('button'))return;beginDrag(event)}}
        onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag}>
        <GripVertical size={16} className="loom-quote-quote-float-grip" aria-hidden/>
        <h2 className="loom-quote-quote-float-title">我的摘句<span className="loom-quote-quote-float-badge">{scopeCount}</span></h2>
        <button type="button" className="loom-quote-quote-float-btn" aria-label="收起摘句" title="收起摘句" onClick={()=>setCollapsed(true)}><Minus size={16}/></button>
      </header>
      <div className="loom-quote-quote-float-body">
        <div className="loom-quote-quote-float-scope">
          <div className="loom-quote-quote-float-scope-tabs" role="group" aria-label="摘句范围"
            aria-describedby="loom-quote-scope-where loom-quote-scope-hint">
            <button type="button" className={'loom-quote-quote-float-scope-tab'+(scope==='workspace'?' is-active':'')}
              aria-pressed={scope==='workspace'} disabled={scopeBusy}
              title={currentWorkspaceId?`只看「${workspace.workspaceTitle||'当前工作区'}」的摘句，助手也只参考本工作区`:'当前对话不在工作区，只显示未归属的摘句'}
              onClick={()=>void changeScope('workspace')}><Folder size={13} aria-hidden/>{workspaceTabLabel}</button>
            <button type="button" className={'loom-quote-quote-float-scope-tab'+(scope==='global'?' is-active':'')}
              aria-pressed={scope==='global'} disabled={scopeBusy}
              title="查看所有工作区的摘句，助手也可参考所有工作区" onClick={()=>void changeScope('global')}><Globe size={13} aria-hidden/>全局</button>
          </div>
          <span id="loom-quote-scope-where" className="loom-quote-quote-float-scope-where"
            title={scope==='workspace'?(workspace.workspacePath||workspace.workspaceTitle):'所有工作区'}>
            {scope==='workspace'?(workspace.workspaceTitle||'未归属工作区'):'所有工作区'}
          </span>
        </div>
        <p id="loom-quote-scope-hint" className="loom-quote-quote-float-scope-hint">
          {scope==='workspace'?'助手也只参考本工作区':'助手可参考所有工作区'}
        </p>
        {offline&&<div className="loom-quote-quote-float-error" role="status"><span>暂时无法更新，显示上次内容</span>
          <button type="button" className="loom-quote-quote-float-btn" onClick={()=>void load()}><RefreshCw size={14}/>重新加载</button></div>}
        {error&&<div className="loom-quote-quote-float-error" role="alert"><span>{error}</span>
          <button type="button" className="loom-quote-quote-float-btn" onClick={()=>setError('')}>关闭</button></div>}
        <form className="loom-quote-quote-float-add" onSubmit={event=>{event.preventDefault();void addQuote()}}>
          <textarea aria-label="自己填写摘句" placeholder="输入或粘贴想记下的句子，也可以放截图…" rows={2} value={draft}
            onChange={event=>setDraft(event.target.value)}
            onPaste={event=>{
              const files=[...(event.clipboardData?.items??[])]
                .filter(item=>item.type.startsWith('image/')).map(item=>item.getAsFile())
                .filter((file):file is File=>!!file)
              if(!files.length)return
              event.preventDefault();pickPhoto(files[0])
            }}
            onKeyDown={event=>{
              if(event.key==='Enter'&&!event.shiftKey&&!event.nativeEvent.isComposing){event.preventDefault();void addQuote()}
            }}/>
          {photo&&<div className="loom-quote-quote-float-attach">
            <img src={photo.url} alt="待添加的图片"/>
            <span>{photo.file.name||'图片'}</span>
            <button type="button" className="loom-quote-quote-float-btn" aria-label="移除图片" title="移除图片" onClick={()=>setPhoto(undefined)}><X size={14}/></button>
          </div>}
          <div className="loom-quote-quote-float-add-row">
            <div className="loom-quote-quote-float-add-tools">
              <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden aria-label="选择图片"
                onChange={event=>{const file=event.target.files?.[0];if(file)pickPhoto(file);event.target.value=''}}/>
              <button type="button" className="loom-quote-quote-float-btn" onClick={()=>fileInput.current?.click()}><ImagePlus size={16}/>添加图片</button>
              <span className="loom-quote-quote-float-add-hint">或直接粘贴截图</span>
            </div>
            <button type="submit" className="loom-quote-quote-float-btn primary" aria-label="记下摘句" disabled={adding||(!draft.trim()&&!photo)}>
              {adding?'正在记下…':'记下'}
            </button>
          </div>
        </form>
        {items===undefined?<div className="loom-quote-quote-float-note" role="status">正在读取摘句…</div>
          :items.length===0?<div className="loom-quote-quote-float-empty">
            <strong>还没有摘句</strong>
            <p>在对话里选中一句话点「记下这句」，或直接在上面输入、粘贴想记的句子，就会出现在这里。</p>
          </div>:scopedItems!.length===0?<div className="loom-quote-quote-float-empty">
            <strong>{scope==='workspace'
              ? (currentWorkspaceId?(workspace.workspaceTitle?`「${workspace.workspaceTitle}」还没有摘句`:'当前工作区还没有摘句'):'当前不在工作区')
              : '没有找到摘句'}</strong>
            <p>{scope==='workspace'
              ? `全局共有 ${items.length} 条摘句（含其他工作区和未归属），切换到「全局」可查看。`
              : '切换到其他范围看看。'}</p>
          </div>:<>
            <div className="loom-quote-quote-float-filters">
              <label className="loom-quote-quote-float-search"><Search size={16} aria-hidden/>
                <input aria-label="搜索摘句" placeholder="搜索摘句或感悟" value={query} onChange={e=>setQuery(e.target.value)}/></label>
              <button type="button" className={'loom-quote-quote-float-favorite-filter'+(favoritesOnly?' is-active':'')}
                aria-label="只看收藏" aria-pressed={favoritesOnly} title={favoritesOnly?'显示全部摘句':'只看收藏的摘句'}
                onClick={()=>setFavoritesOnly(value=>!value)}>
                <Star size={15} aria-hidden fill={favoritesOnly?'currentColor':'none'}/><span>只看收藏</span>
              </button>
            </div>
            {shown!.length===0?<div className="loom-quote-quote-float-note">
              {favoritesOnly?(needle?'没有找到匹配的收藏摘句。':'还没有收藏的摘句。点击摘句旁的星标即可收藏。'):'没有找到匹配的摘句。'}
            </div>
              :<div className="loom-quote-quote-float-list">{shown!.map(item=>{
                const isEditing=editing===item.id
                const keepsImage=!!editPhoto||(!editRemoveImage&&!!item.image)
                const imageUrl=`${base}image?id=${encodeURIComponent(item.id)}`
                const editPreview=editPhoto?.url??(keepsImage&&item.image?imageUrl:undefined)
                return <article key={item.id} className="loom-quote-quote-float-item" data-quote-id={item.id}>
                  {isEditing?<>
                    {editPreview&&<button type="button" className="loom-quote-quote-float-photo" title="预览摘句"
                      aria-label={`预览摘句：${editPhoto?editPhoto.file.name||'图片':item.image?.name||'摘句图片'}`}
                      onClick={()=>openEditPreview(item,editPreview,editPhoto?editPhoto.file.name||'待保存的图片':item.image?.name||'图片摘句',editText.trim())}>
                      <img src={editPreview} alt={editPhoto?'待保存的图片':item.image?.name||'图片摘句'} loading="lazy"/>
                    </button>}
                    <textarea className="loom-quote-quote-float-edit-text" aria-label="编辑摘句内容" rows={3} value={editText}
                      placeholder={keepsImage?'给这张图写一句说明（可留空）…':'输入摘句内容…'}
                      onChange={event=>setEditText(event.target.value)}/>
                    <textarea className="loom-quote-quote-float-edit-note" aria-label="编辑感悟内容" rows={2} value={editReflection}
                      placeholder="写下你的感悟（可以不填）…"
                      onChange={event=>setEditReflection(event.target.value)}/>
                    <div className="loom-quote-quote-float-edit-tools">
                      <input ref={editFileInput} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden aria-label="选择图片"
                        onChange={event=>{const file=event.target.files?.[0];if(file)pickEditPhoto(file);event.target.value=''}}/>
                      <button type="button" className="loom-quote-quote-float-btn" disabled={editBusy} onClick={()=>editFileInput.current?.click()}><ImagePlus size={16}/>{keepsImage?'更换图片':'添加图片'}</button>
                      {keepsImage&&<button type="button" className="loom-quote-quote-float-btn" disabled={editBusy} onClick={()=>{setEditPhoto(undefined);setEditRemoveImage(!!item.image)}}><X size={14}/>移除图片</button>}
                      <span className="loom-quote-quote-float-edit-space"/>
                      <button type="button" className="loom-quote-quote-float-btn primary" disabled={editBusy} onClick={()=>void saveEdit(item)}>{editBusy?'正在保存…':'保存'}</button>
                      <button type="button" className="loom-quote-quote-float-btn" disabled={editBusy} onClick={cancelEdit}>取消</button>
                    </div>
                  </>:<>
                    {item.image&&<button type="button" className="loom-quote-quote-float-photo" title="预览摘句" aria-label={`预览摘句：${item.image.name}`}
                      onClick={()=>openPreview(item)}>
                      <img src={imageUrl} alt={item.image.name||'图片摘句'} loading="lazy"/>
                    </button>}
                    {item.text&&<button type="button" className="loom-quote-quote-float-text-trigger" title="点击预览摘句"
                      aria-label="预览摘句内容" onClick={()=>openPreview(item)}>
                      {isPreformattedQuote(item.text)
                        ?<pre className="loom-quote-quote-float-text loom-quote-quote-float-pre">{item.text}</pre>
                        :<p className="loom-quote-quote-float-text">{item.text}</p>}
                    </button>}
                    {item.reflection&&<div className="loom-quote-reflection-note"><strong>我的感悟</strong>{item.reflection}</div>}
                    <div className="loom-quote-quote-float-info">
                      <span className="loom-quote-quote-float-source"><time dateTime={item.createdAt} title={new Date(item.createdAt).toLocaleString('zh-CN')}>{stamp(item.createdAt)}</time>
                        {scope==='global'?<> · <span className="loom-quote-quote-float-workspace" title={item.workspaceTitle||'未归属工作区'}>{item.workspaceTitle||'未归属工作区'}</span></>:null}
                        {item.sessionTitle?<> · {item.sessionTitle}</>:!item.sessionId?<> · 手动记录</>:null}</span>
                      <button type="button" className={'loom-quote-quote-float-btn loom-quote-quote-float-star'+(item.importance?' is-favorite':'')}
                        aria-label={item.importance?'取消收藏':'收藏'} aria-pressed={!!item.importance}
                        title={item.importance?'取消收藏':'收藏（视为重要摘句）'} disabled={importanceBusy===item.id}
                        onClick={()=>void setImportance(item,item.importance?'':'important')}>
                        <Star size={16} aria-hidden fill={item.importance?'currentColor':'none'}/>
                      </button>
                    </div>
                    <div className="loom-quote-quote-float-meta">
                      {item.sessionId&&<button type="button" className="loom-quote-quote-float-btn" aria-label="回到原对话" title="回到原对话" onClick={()=>{
                        if(!openSession(item.sessionId!))return
                        window.dispatchEvent(new CustomEvent('loom-quote:quote-focus',{detail:{id:item.id,text:item.sourceText??item.text,sessionId:item.sessionId,messageKey:item.messageKey,occurrence:item.occurrence,createdAt:item.createdAt}}))
                      }}><ArrowUpRight size={16}/></button>}
                      {item.text&&<button type="button" className="loom-quote-quote-float-btn" aria-label="复制" title="复制摘句" onClick={()=>void copy(item)}><Copy size={16}/></button>}
                      <button type="button" className="loom-quote-quote-float-btn" aria-label="编辑" title="编辑摘句和感悟" onClick={()=>startEdit(item)}><Pencil size={16}/></button>
                      <button type="button" className={'loom-quote-quote-float-btn'+(deleteMenu===item.id?' is-active':'')} aria-label="删除" title="删除…" aria-haspopup="menu" aria-expanded={deleteMenu===item.id}
                        onClick={()=>setDeleteMenu(deleteMenu===item.id?undefined:item.id)}><Trash2 size={16}/></button>
                    </div>
                    {deleteMenu===item.id&&<div className="loom-quote-quote-float-delete-menu" role="group" aria-label="删除选项">
                      <button type="button" className="loom-quote-quote-float-btn danger" disabled={!item.reflection||reflectionBusy===item.id}
                        title={item.reflection?'只删除感悟，保留摘句':'这条摘句没有感悟'} onClick={()=>void cancelReflection(item)}>{reflectionBusy===item.id?'正在取消…':'删除感悟'}</button>
                      <button type="button" className="loom-quote-quote-float-btn danger" disabled={busy} onClick={()=>void remove(item.id)}>{busy?'正在删除…':'删除摘句'}</button>
                      <button type="button" className="loom-quote-quote-float-btn" aria-label="取消删除" title="取消" onClick={()=>setDeleteMenu(undefined)}>取消</button>
                    </div>}
                  </>}
                </article>
              })}</div>}
          </>}
      </div>
    </div>
  </div>
  {request&&<ReflectionEditor request={request} close={()=>reflection.set(undefined)}/>}
  {preview&&previewItem&&createPortal(
    <div className="loom-quote-quote-preview-backdrop" onMouseDown={event=>{if(event.target===event.currentTarget)setPreview(undefined)}}>
      <div className={'loom-quote-quote-preview'+(previewItem.image?' has-media':'')+(preview.zoomed?' is-zoomed':'')} role="dialog" aria-modal="true" aria-label="摘句预览">
        <button type="button" className="loom-quote-quote-preview-close" aria-label="关闭摘句预览" autoFocus onClick={()=>setPreview(undefined)}><X size={16}/></button>
        {preview.items.length>1&&<>
          <button type="button" className="loom-quote-quote-preview-nav prev" aria-label="上一条摘句" onClick={()=>stepPreview(-1)}><ChevronLeft size={20}/></button>
          <button type="button" className="loom-quote-quote-preview-nav next" aria-label="下一条摘句" onClick={()=>stepPreview(1)}><ChevronRight size={20}/></button>
        </>}
        {previewItem.image&&<div className="loom-quote-quote-preview-media">
          <button type="button" className="loom-quote-quote-preview-zoom" title={preview.zoomed?'点击缩小图片':'点击放大图片'}
            aria-label={preview.zoomed?'点击缩小图片':'点击放大图片'} onClick={toggleZoom}>
            <img src={previewItem.image} alt={previewItem.alt||'摘句图片'}/>
          </button>
          <button type="button" className="loom-quote-quote-preview-zoom-btn" title={preview.zoomed?'缩小图片':'放大图片'}
            aria-label={preview.zoomed?'缩小图片':'放大图片'} onClick={toggleZoom}>
            {preview.zoomed?<Minimize2 size={16}/>:<Maximize2 size={16}/>}
          </button>
        </div>}
        <div className="loom-quote-quote-preview-text">
          {previewItem.text&&isPreformattedQuote(previewItem.text)
            ?<pre className="loom-quote-quote-preview-quote is-pre">{previewItem.text}</pre>
            :<p className={'loom-quote-quote-preview-quote'+(previewItem.text?'':' empty')}>{previewItem.text||'（没有文字说明）'}</p>}
          {previewItem.reflection&&<div className="loom-quote-reflection-note"><strong>我的感悟</strong>{previewItem.reflection}</div>}
          <div className="loom-quote-quote-preview-meta">
            {previewItem.importance&&<span className={'loom-quote-quote-preview-importance '+previewItem.importance}>已收藏</span>}
            {previewItem.source&&<span>{previewItem.source}</span>}
            {previewItem.createdAt&&<time dateTime={previewItem.createdAt}>{new Date(previewItem.createdAt).toLocaleString('zh-CN',{year:'numeric',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})}</time>}
            {preview.items.length>1&&<span className="loom-quote-quote-preview-count">{preview.index+1} / {preview.items.length}</span>}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )}
  </>
}
