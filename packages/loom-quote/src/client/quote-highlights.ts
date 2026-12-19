/**
 * Underline saved quotes inside the native DSH conversation. Uses CSS Custom Highlight API
 * so message DOM, text selection and copy behaviour stay untouched.
 */
import {api} from './kit.js'
import type {Quote} from './types.js'

const HIGHLIGHT='loom-quote-saved-quotes'
const HIGHLIGHT_ELSEWHERE='loom-quote-saved-quotes-elsewhere'
const FOCUS_HIGHLIGHT='loom-quote-saved-quote-focus'

const BLOCK_TAGS=new Set([
  'ADDRESS','ARTICLE','ASIDE','BLOCKQUOTE','DD','DIV','DL','DT','FIGCAPTION','FIGURE','FOOTER',
  'H1','H2','H3','H4','H5','H6','HEADER','LI','MAIN','NAV','OL','P','PRE','SECTION','TABLE',
  'TBODY','TFOOT','THEAD','TR','UL',
])
const CELL_TAGS=new Set(['TD','TH'])

function excluded(element:Element):boolean{
  if(element.matches('.katex-mathml, [data-text-interaction-exclude], [hidden], .sr-only'))return true
  if(element.matches('[aria-hidden="true"]')&&!element.matches('.katex-html'))return true
  return element.tagName==='BUTTON'&&element.parentElement?.tagName!=='CODE'
}
function boundary(node:Node):'\n'|'\t'|''{
  const tag=(node as Element).tagName
  if(CELL_TAGS.has(tag))return '\t'
  return BLOCK_TAGS.has(tag)?'\n':''
}
function separator(previous:Node,current:Node):'\n'|'\t'|''{
  const left=boundary(previous),right=boundary(current)
  if(left==='\n'||right==='\n')return '\n'
  return left==='\t'||right==='\t'?'\t':''
}

interface Span{node:Text;start:number;offsets:number[]}
interface Projection{text:string;spans:Span[]}

function textProjection(node:Text):{text:string;offsets:number[]}{
  const source=node.data,parent=node.parentElement
  const view=node.ownerDocument.defaultView
  const whiteSpace=parent===null||view===null?'':view.getComputedStyle(parent).whiteSpace
  const preserves=whiteSpace==='pre'||whiteSpace==='pre-wrap'||whiteSpace==='pre-line'||whiteSpace==='break-spaces'
  const offsets=new Array<number>(source.length+1).fill(0)
  const structural=!preserves&&/^[\t\n\f\r ]*$/u.test(source)
    &&[node.previousSibling,node.nextSibling].some(sibling=>sibling!==null&&boundary(sibling)!=='')
  if(structural)return {text:'',offsets}
  let text='',cursor=0
  if(!preserves&&(node.previousSibling as Element|null)?.tagName==='BR'&&source.startsWith('\n'))cursor=1
  while(cursor<source.length){
    const softBreak=preserves?null:/^[ \t]*[\r\n]+[ \t]*/u.exec(source.slice(cursor))
    if(softBreak!==null){
      const end=cursor+softBreak[0].length
      for(let index=cursor;index<end;index++)offsets[index]=text.length
      text+=' ';offsets[end]=text.length;cursor=end;continue
    }
    offsets[cursor]=text.length;text+=source.charAt(cursor);cursor+=1;offsets[cursor]=text.length
  }
  return {text,offsets}
}

function fragment(node:Node):Projection{
  if(node.nodeType===Node.TEXT_NODE){
    const projected=textProjection(node as Text)
    return {
      text:projected.text,
      spans:projected.offsets.length<=1?[]:[{node:node as Text,start:0,offsets:projected.offsets}],
    }
  }
  if(node.nodeType!==Node.ELEMENT_NODE)return {text:'',spans:[]}
  const element=node as Element
  if(excluded(element))return {text:'',spans:[]}
  if(element.tagName==='BR')return {text:'\n',spans:[]}
  let text='',previous:Node|null=null
  const spans:Span[]=[]
  for(const child of [...node.childNodes]){
    const part=fragment(child)
    if(part.text!==''&&previous!==null){
      const sep=separator(previous,child)
      const needed=sep==='\n'
        ?!text.endsWith('\n')&&!part.text.startsWith('\n')
        :sep==='\t'&&!/[\t\n]$/u.test(text)&&!/^[\t\n]/u.test(part.text)
      if(needed)text+=sep
    }
    const base=text.length
    text+=part.text
    for(const span of part.spans)spans.push({node:span.node,start:base+span.start,offsets:span.offsets})
    if(part.text!=='')previous=child
  }
  return {text,spans}
}

function coveredRange(projection:Projection,start:number,end:number):Range|null{
  let first:{node:Text;offset:number}|undefined
  let last:{node:Text;offset:number}|undefined
  for(const span of projection.spans){
    const length=span.node.data.length
    let from=-1,to=-1
    for(let index=0;index<length;index++){
      const left=span.start+span.offsets[index],right=span.start+span.offsets[index+1]
      if(right>start&&left<end){
        if(from<0)from=index
        to=index+1
      }else if(from>=0&&left>=end)break
    }
    if(from<0)continue
    if(first===undefined)first={node:span.node,offset:from}
    last={node:span.node,offset:to}
  }
  if(first===undefined||last===undefined)return null
  const range=document.createRange()
  try{
    range.setStart(first.node,first.offset)
    range.setEnd(last.node,last.offset)
  }catch{return null}
  return range.collapsed?null:range
}

function quoteMatchesIn(projection:Projection,quote:string):Range[]{
  const ranges:Range[]=[]
  if(!quote)return ranges
  let from=0
  while(from<=projection.text.length-quote.length){
    const at=projection.text.indexOf(quote,from)
    if(at<0)break
    const range=coveredRange(projection,at,at+quote.length)
    if(range)ranges.push(range)
    from=at+quote.length
  }
  return ranges
}

export function quoteRanges(source:HTMLElement,quotes:readonly string[]):Range[]{
  if(!quotes.length)return []
  const projection=fragment(source)
  return quotes.flatMap(quote=>quoteMatchesIn(projection,quote))
}

export function selectedOccurrence(selection:Range,text:string){
  const row=selection.startContainer.parentElement?.closest('[data-chat-node-key]')
  if(!row)return 0
  let index=0
  for(const el of row.querySelectorAll<HTMLElement>('[data-text-interaction-source]')){
    if(!el.getClientRects().length)continue
    for(const match of quoteRanges(el,[text])){
      if(selection.comparePoint(match.startContainer,match.startOffset)===0)return index
      index++
    }
  }
  return 0
}

type SavedQuote=Quote
export type ReflectionMark={item:Quote;range:Range;turn?:number}
interface QuoteMatch{range:Range;id:string;text:string;reflection?:boolean;sessionId?:string;messageKey?:string;createdAt?:string}
interface SourceInfo{element:HTMLElement;sessionId:string;nodeKey?:string;turn?:number;projection:Projection}
interface FocusTarget{id?:string;text:string;sessionId?:string;messageKey?:string;createdAt?:string;occurrence?:number}
export interface QuoteHighlightOptions{
  turnStarts?:(sessionId:string)=>ReadonlyMap<number,number>
  marks?:(marks:ReflectionMark[])=>void
}

/** Install highlight tracking for the current account's saved quotes. Returns a disposer. */
export function installQuoteHighlights(options:QuoteHighlightOptions={}):()=>void{
  if(typeof window==='undefined')return ()=>{}
  const registry=(globalThis.CSS as unknown as {highlights?:Map<string,unknown>}|undefined)?.highlights
  const HighlightCtor=(globalThis as unknown as {Highlight?:new(...ranges:Range[])=>unknown}).Highlight
  if(!registry||!HighlightCtor)return ()=>{}

  let items:SavedQuote[]=[]
  let hoverTargets:QuoteMatch[]=[]
  let removeButton:HTMLButtonElement|null=null
  let hovered:QuoteMatch|null=null
  let removing=false
  let confirming:string|null=null
  let confirmTimer:number|undefined
  let lastHoverRect:DOMRect|null=null
  let pointer={x:-1,y:-1}
  let pointerFrame:number|undefined
  let disposed=false
  let loaded=false
  let scanTimer:number|undefined
  let serial=0
  let focusTarget:FocusTarget|null=null
  let focusUntil=0
  let focusTimer:number|undefined
  let clearFocusTimer:number|undefined

  const conversation=()=>document.querySelector<HTMLElement>('[data-conversation-scroll]')
  const scrollContainerIn=(root:HTMLElement):HTMLElement|null=>{
    for(const element of root.querySelectorAll<HTMLElement>('*')){
      const style=getComputedStyle(element)
      if(/(auto|scroll|overlay)/.test(style.overflowY)&&element.scrollHeight>element.clientHeight+1)return element
    }
    return null
  }
  const scrollerOf=(element:Element):HTMLElement|null=>{
    for(let node:Element|null=element;node;node=node.parentElement){
      const style=getComputedStyle(node)
      if(/(auto|scroll|overlay)/.test(style.overflowY)&&node.scrollHeight>node.clientHeight+1)return node as HTMLElement
    }
    return null
  }
  const visibleConversationRoot=()=>{
    for(const root of document.querySelectorAll<HTMLElement>('[data-conversation-session]')){
      if(root.getClientRects().length>0&&root.querySelector('[data-conversation-scroll]'))return root
    }
    return null
  }
  const currentSources=():SourceInfo[]=>{
    const sources:SourceInfo[]=[]
    for(const element of document.querySelectorAll<HTMLElement>('[data-conversation-scroll] [data-text-interaction-source]')){
      if(element.closest('[hidden], [inert], [data-loom-quote="quotes-float"], button, input, textarea, select, [contenteditable="true"]'))continue
      if(!element.getClientRects().length)continue
      const sessionId=element.closest('[data-conversation-session]')?.getAttribute('data-conversation-session')
      if(!sessionId)continue
      const holder=element.closest<HTMLElement>('[data-chat-node-key]')
      const nodeKey=holder?.getAttribute('data-chat-node-key')??undefined
      const turnAttr=holder?.getAttribute('data-chat-turn')
      const turn=turnAttr==null||turnAttr===''?undefined:Number(turnAttr)
      sources.push({element,sessionId,nodeKey,turn:Number.isFinite(turn)?turn:undefined,projection:fragment(element)})
    }
    return sources
  }
  // 早期摘句只保存了原文和会话。原文所在的回合在记下之前就已开始；之后新生成的
  // 总结、复述属于更晚的回合，不会因为文字相同而被重新划线。
  const legacyAnchor=(item:FocusTarget,sources:readonly SourceInfo[]):string|undefined=>{
    if(!item.sessionId||!item.createdAt)return undefined
    const savedAt=Date.parse(item.createdAt)
    if(!Number.isFinite(savedAt))return undefined
    let starts:ReadonlyMap<number,number>
    try{starts=options.turnStarts?.(item.sessionId)??new Map()}catch{return undefined}
    if(!starts.size)return undefined
    let best:{key:string;start:number;turn:number}|undefined
    for(const source of sources){
      if(source.sessionId!==item.sessionId||!source.nodeKey||source.turn===undefined)continue
      const start=starts.get(source.turn)
      if(start===undefined||start>savedAt)continue
      if(!quoteMatchesIn(source.projection,item.text).length)continue
      if(!best||start>best.start||(start===best.start&&source.turn>best.turn))
        best={key:source.nodeKey,start,turn:source.turn}
    }
    return best?.key
  }
  const locate=(target:FocusTarget):Range|undefined=>{
    if(!target.text)return undefined
    const active=visibleConversationRoot()?.getAttribute('data-conversation-session')
    if(target.sessionId&&active&&active!==target.sessionId)return undefined
    const sessionId=target.sessionId??active
    if(!sessionId)return undefined
    const sources=currentSources()
    const key=target.messageKey??legacyAnchor({id:target.id??'',text:target.text,sessionId,createdAt:target.createdAt},sources)
    if(!key)return undefined
    let occurrence=0
    for(const source of sources){
      if(source.sessionId!==sessionId||source.nodeKey!==key)continue
      for(const range of quoteMatchesIn(source.projection,target.text)){
        if(occurrence++!==(target.occurrence??0))continue
        const rect=range.getBoundingClientRect()
        if(rect.width>0||rect.height>0)return range
      }
    }
    return undefined
  }
  const scrollToRange=(range:Range):boolean=>{
    const rect=range.getBoundingClientRect()
    if(rect.width===0&&rect.height===0)return false
    const container=range.startContainer
    const element=container.nodeType===Node.TEXT_NODE?container.parentElement:container as Element
    const scroller=element?scrollerOf(element):null
    if(!scroller){
      element?.scrollIntoView({block:'center',behavior:'smooth'})
      return true
    }
    const view=scroller.getBoundingClientRect()
    if(!view.height)return false
    const offset=(rect.top-view.top)-Math.max(0,(view.height-Math.min(rect.height,view.height))/2)
    scroller.scrollTo({top:Math.max(0,scroller.scrollTop+offset),behavior:'smooth'})
    return true
  }
  const stopFocus=()=>{
    focusTarget=null
    if(focusTimer!==undefined){window.clearTimeout(focusTimer);focusTimer=undefined}
    if(clearFocusTimer!==undefined){window.clearTimeout(clearFocusTimer);clearFocusTimer=undefined}
    registry.delete(FOCUS_HIGHLIGHT)
  }
  const focusTimeout=()=>{
    if(focusTimer!==undefined)return
    focusTimer=window.setTimeout(()=>{focusTimer=undefined;attemptFocus()},300)
  }
  const attemptFocus=()=>{
    if(disposed||!focusTarget)return
    if(Date.now()>focusUntil){stopFocus();return}
    const target=locate(focusTarget)
    if(target){
      if(scrollToRange(target)){
        registry.set(FOCUS_HIGHLIGHT,new HighlightCtor(target))
        if(clearFocusTimer!==undefined)window.clearTimeout(clearFocusTimer)
        clearFocusTimer=window.setTimeout(()=>{clearFocusTimer=undefined;registry.delete(FOCUS_HIGHLIGHT)},1600)
        focusTarget=null
        return
      }
      focusTimeout()
      return
    }
    // 目标在更早的历史里：把会话滚到顶部并请求加载更早的消息，再重试。
    const active=visibleConversationRoot()?.getAttribute('data-conversation-session')
    if(!active||(focusTarget.sessionId&&active!==focusTarget.sessionId)){focusTimeout();return}
    const root=conversation()
    const scroller=root?scrollContainerIn(root):null
    if(scroller&&scroller.scrollTop>0)scroller.scrollTop=0
    const older=root?.querySelector<HTMLButtonElement>('[data-chat-history] button')
    if(older&&!older.disabled)older.click()
    focusTimeout()
  }

  const buttonEl=()=>{
    if(removeButton)return removeButton
    const button=document.createElement('button')
    button.type='button'
    button.className='loom-quote-quote-remove'
    button.textContent='取消划线'
    button.hidden=true
    button.addEventListener('pointerdown',event=>{event.preventDefault();event.stopPropagation()})
    button.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();void cancelHovered()})
    document.body.appendChild(button)
    removeButton=button
    return button
  }
  const clearConfirm=()=>{
    if(confirmTimer!==undefined){window.clearTimeout(confirmTimer);confirmTimer=undefined}
    confirming=null
  }
  const paintRemove=(target:QuoteMatch|null,confirm:boolean)=>{
    const button=buttonEl()
    button.classList.toggle('danger',confirm)
    button.textContent=confirm?'确认取消感悟和划线':'取消划线'
    button.title=target?.reflection?'这条摘句有感悟，取消划线会同时取消感悟':'取消划线'
    button.setAttribute('aria-label',confirm?'确认取消感悟和划线':'取消划线')
  }
  const hideRemove=()=>{
    hovered=null
    clearConfirm()
    lastHoverRect=null
    if(removeButton)removeButton.hidden=true
  }
  const inside=(x:number,y:number,rect:DOMRect,pad=0)=>
    x>=rect.left-pad&&x<=rect.right+pad&&y>=rect.top-pad&&y<=rect.bottom+pad
  const placeRemove=(rect:DOMRect)=>{
    const button=buttonEl()
    lastHoverRect=rect
    button.hidden=false
    if(!removing)paintRemove(hovered,confirming!==null&&confirming===hovered?.id)
    if(!removing)button.disabled=false
    const width=button.offsetWidth||84,height=button.offsetHeight||28
    const left=Math.min(Math.max(8,rect.right-width),Math.max(8,window.innerWidth-width-8))
    let top=rect.bottom+6
    if(top+height>window.innerHeight-8)top=Math.max(8,rect.top-height-6)
    button.style.left=`${left}px`
    button.style.top=`${top}px`
  }
  const updateHover=()=>{
    if(disposed||removing)return
    const {x,y}=pointer
    if(x<0||y<0){hideRemove();return}
    if(removeButton&&!removeButton.hidden&&inside(x,y,removeButton.getBoundingClientRect(),8))return
    let best:QuoteMatch|null=null
    let bestRect:DOMRect|null=null
    for(const target of hoverTargets){
      for(const rect of target.range.getClientRects()){
        if(rect.width<=0||rect.height<=0||!inside(x,y,rect,2))continue
        if(!bestRect||rect.width*rect.height<bestRect.width*bestRect.height){best=target;bestRect=rect}
        break
      }
    }
    if(!best||!bestRect){hideRemove();return}
    if(confirming&&confirming!==best.id)clearConfirm()
    hovered=best
    placeRemove(bestRect)
  }
  const onPointerMove=(event:PointerEvent)=>{
    pointer={x:event.clientX,y:event.clientY}
    if(pointerFrame!==undefined)return
    pointerFrame=window.requestAnimationFrame(()=>{pointerFrame=undefined;updateHover()})
  }
  const cancelHovered=async()=>{
    if(!hovered||removing)return
    const target=hovered
    const button=buttonEl()
    if(target.reflection&&confirming!==target.id){
      confirming=target.id
      if(confirmTimer!==undefined)window.clearTimeout(confirmTimer)
      confirmTimer=window.setTimeout(()=>{
        confirmTimer=undefined
        if(confirming===target.id&&!removing){
          confirming=null
          if(removeButton&&!removeButton.hidden&&hovered?.id===target.id)
            lastHoverRect?placeRemove(lastHoverRect):paintRemove(hovered,false)
        }
      },6000)
      lastHoverRect?placeRemove(lastHoverRect):paintRemove(target,true)
      return
    }
    clearConfirm()
    removing=true;button.disabled=true;button.textContent='正在取消…'
    button.classList.remove('danger')
    try{
      await api('quote.delete',{id:target.id})
      items=items.filter(item=>item.id!==target.id)
      hideRemove();apply()
      removing=false
      window.dispatchEvent(new Event('loom-quote:quotes-changed'))
      window.dispatchEvent(new Event('loom-quote:refresh'))
    }catch{
      removing=false;button.disabled=false;button.textContent='取消失败，重试'
      window.setTimeout(()=>{
        if(removeButton&&!removeButton.hidden&&!removing){button.disabled=false;paintRemove(hovered,false)}
      },1600)
    }
  }

  const apply=()=>{
    if(disposed)return
    hoverTargets=[]
    if(!items.length){
      options.marks?.([])
      registry.delete(HIGHLIGHT)
      registry.delete(HIGHLIGHT_ELSEWHERE)
      hideRemove()
      if(focusTarget&&focusTimer===undefined)focusTimeout()
      return
    }
    const ranges:Range[]=[],elsewhere:Range[]=[],marks:ReflectionMark[]=[]
    const sources=currentSources()
    const byText=new Map<string,Map<string,Quote>>()
    for(const item of items){
      if(!item.sessionId)continue
      const value=item.sourceText??item.text
      if(!value)continue
      const anchors=byText.get(value)??new Map<string,Quote>()
      byText.set(value,anchors)
      const key=item.messageKey??legacyAnchor({...item,text:value},sources)
      if(key)anchors.set(JSON.stringify([item.sessionId,key,item.occurrence??0]),item)
    }
    for(const [value,anchors] of byText){
      const counts=new Map<string,number>()
      for(const source of sources){
        const matches=quoteMatchesIn(source.projection,value)
        if(!matches.length)continue
        const key=JSON.stringify([source.sessionId,source.nodeKey])
        for(const range of matches){
          const index=counts.get(key)??0
          counts.set(key,index+1)
          const item=anchors.get(JSON.stringify([source.sessionId,source.nodeKey,index]))
          if(!item){elsewhere.push(range);continue}
          ranges.push(range)
          if(item.reflection)marks.push({item,range,turn:source.turn})
          hoverTargets.push({range,id:item.id,text:value,reflection:!!item.reflection})
        }
      }
    }
    options.marks?.(marks)
    if(ranges.length)registry.set(HIGHLIGHT,new HighlightCtor(...ranges))
    else registry.delete(HIGHLIGHT)
    if(elsewhere.length)registry.set(HIGHLIGHT_ELSEWHERE,new HighlightCtor(...elsewhere))
    else registry.delete(HIGHLIGHT_ELSEWHERE)
    if(hovered&&!hoverTargets.some(item=>item.id===hovered!.id))hideRemove()
    if(focusTarget&&focusTimer===undefined)focusTimeout()
  }
  const schedule=()=>{
    if(disposed||scanTimer!==undefined)return
    scanTimer=window.setTimeout(()=>{scanTimer=undefined;apply()},140)
  }
  const load=async()=>{
    const current=++serial
    try{
      const data=await api<{quotes:Quote[]}>('quote.list')
      if(disposed||current!==serial)return
      items=data.quotes.filter(row=>!!row.sessionId)
      loaded=true
      apply()
    }catch{/* not signed in yet: retry on the next refresh or quote change */}
  }
  const firstRefresh=()=>{if(!loaded)void load()}
  const changed=()=>{void load()}
  const focusRequest=(event:Event)=>{
    const detail=(event as CustomEvent<Partial<FocusTarget>>).detail
    const text=typeof detail?.text==='string'?detail.text:''
    if(!text){stopFocus();return}
    focusTarget={
      text,
      ...(typeof detail?.id==='string'?{id:detail.id}:{}),
      ...(typeof detail?.sessionId==='string'?{sessionId:detail.sessionId}:{}),
      ...(typeof detail?.messageKey==='string'?{messageKey:detail.messageKey}:{}),
      ...(typeof detail?.occurrence==='number'?{occurrence:detail.occurrence}:{}),
      ...(typeof detail?.createdAt==='string'?{createdAt:detail.createdAt}:{}),
    }
    focusUntil=Date.now()+15000
    registry.delete(FOCUS_HIGHLIGHT)
    if(focusTimer!==undefined){window.clearTimeout(focusTimer);focusTimer=undefined}
    focusTimeout()
  }
  const observer=new MutationObserver(records=>{
    if(records.some(r=>!(r.target instanceof Element?r.target:r.target.parentElement)?.closest('[data-loom-quote="reflection-layer"], [data-loom-quote="reflection-host"]')))schedule()
  })
  observer.observe(document.body,{childList:true,subtree:true,characterData:true})
  window.addEventListener('loom-quote:refresh',firstRefresh)
  window.addEventListener('loom-quote:quote-saved',changed)
  window.addEventListener('loom-quote:quotes-changed',changed)
  window.addEventListener('loom-quote:quote-focus',focusRequest)
  document.addEventListener('pointermove',onPointerMove,{passive:true})
  document.documentElement.addEventListener('pointerleave',hideRemove)
  window.addEventListener('scroll',hideRemove,true)
  window.addEventListener('blur',hideRemove)
  void load()
  return ()=>{
    disposed=true
    stopFocus()
    hideRemove()
    if(pointerFrame!==undefined)window.cancelAnimationFrame(pointerFrame)
    if(scanTimer!==undefined)window.clearTimeout(scanTimer)
    observer.disconnect()
    window.removeEventListener('loom-quote:refresh',firstRefresh)
    window.removeEventListener('loom-quote:quote-saved',changed)
    window.removeEventListener('loom-quote:quotes-changed',changed)
    window.removeEventListener('loom-quote:quote-focus',focusRequest)
    document.removeEventListener('pointermove',onPointerMove)
    document.documentElement.removeEventListener('pointerleave',hideRemove)
    window.removeEventListener('scroll',hideRemove,true)
    window.removeEventListener('blur',hideRemove)
    removeButton?.remove()
    removeButton=null
    registry.delete(HIGHLIGHT)
    registry.delete(HIGHLIGHT_ELSEWHERE)
  }
}
