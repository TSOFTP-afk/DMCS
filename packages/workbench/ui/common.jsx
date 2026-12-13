import React, {useLayoutEffect, useEffect, useRef, useState, useSyncExternalStore} from 'react'
import { invoke } from './api.js'
export function useStore(model) {
  return useSyncExternalStore(model.subscribe,model.getSnapshot)
}

export function useRead(action,id,revision=0) {
  const [response, set]=useState(null)
  useEffect(()=>{
    if(!id) return
    const ctrl=new AbortController()
    const accept=value=>{if(!ctrl.signal.aborted) set({action,id,revision,...value})}
    const args=action==='recent_log'?{id,lines:100}:{id}
    invoke(action,args,ctrl.signal).then(result=>accept({result}),error=>accept({error}))
    return ()=>ctrl.abort()
  },[action,id,revision])
  return response?.action===action && response.id===id && response.revision===revision ? response : {loading:true}
}

export function Cube(){
  return <svg className="voxel" width="21" height="21" viewBox="0 0 32 32" aria-hidden="true">
    <path fill="#5866d9" d="M2 9l14 7v15L2 23z"/><path fill="#3046ac" d="M30 9l-14 7v15l14-8z"/>
    <path fill="#98acff" d="M16 1l14 8-14 8L2 9z"/><path fill="#fff" opacity=".75" d="M9 5l14 8 3-2-14-8z"/>
  </svg>
}
export function Icon({name}){
  const paths={
    folder:'M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2ZM3 10h18',
    launch:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM10 8l6 4-6 4Z',
    motion:'M3 8h10a2 2 0 1 0-2-2M2 12h17a2 2 0 1 0-2-2M5 16h9a2 2 0 1 1-2 2',
    tasks:'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',
    refresh:'M20 8v5h-5M4 16v-5h5m-.6-4A7 7 0 0 1 20 13M4 11a7 7 0 0 0 11.6 6',
    history:'M4 12a8 8 0 1 0 2-5L3 10m0-5v5h5m4-3v5l4 2',
    search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6',
  }
  return <svg viewBox="0 0 24 24" aria-hidden="true" className="ic"><path d={paths[name]}/></svg>
}
export function Tabs({tabs,value,change,detail,t}) {
  const ref=useRef(null)
  useLayoutEffect(()=>{
    const bar=ref.current
    const active=bar.querySelector('[aria-selected=true]')
    function align(){
      bar.style.setProperty('--line-w',active.offsetWidth+'px')
      bar.style.setProperty('--line-x',active.offsetLeft+'px')
      if(active.offsetLeft < bar.scrollLeft || active.offsetLeft + active.offsetWidth > bar.scrollLeft + bar.clientWidth)
        bar.scrollLeft=active.offsetLeft - (bar.clientWidth-active.offsetWidth)/2
    }
    align()
    const observer=new ResizeObserver(align)
    observer.observe(bar)
    observer.observe(active)
    return ()=>observer.disconnect()
  },[value,t])
  function move(e,i){
    const next={ArrowLeft:(i+tabs.length-1)%tabs.length,ArrowRight:(i+1)%tabs.length,Home:0,End:tabs.length-1}[e.key]
    if(next==null) return
    e.preventDefault()
    ref.current.children[next].focus({preventScroll:true})
    change(tabs[next])
  }
  return <nav role="tablist" aria-label={t(detail?'instances':'title')} ref={ref}
    className={(detail?'detailnav':'worknav')+' sliding-tabs moving'}>
    {tabs.map((tab,i)=><button key={tab} role="tab" id={'mcl-tab-'+tab} tabIndex={value===tab?0:-1}
      aria-selected={value===tab} aria-controls={value===tab?(detail?'mcl-detail':'mcl-page'):undefined}
      onKeyDown={e=>move(e,i)} onClick={()=>change(tab)}>{t(tab)}</button>)}
  </nav>
}
export function Dialog({t,title,close,children}){
  const ref=useRef(null)
  useLayoutEffect(()=>{
    const node=ref.current
    node.showModal()
    return ()=>node.close()
  },[])
  return <dialog ref={ref} className="mcl-dialog" aria-label={title} onCancel={e=>{e.preventDefault();close()}}
    onClick={e=>{if(e.target===e.currentTarget) close()}}>
    <div className="stack">
      <header className="row-between"><h2>{title}</h2><button className="btn btn-icon btn-quiet" aria-label={t('close')} onClick={close}>×</button></header>
      {children}
    </div>
  </dialog>
}
export function Status({error, loading, describeError, children}){
  if(error) return <p role="alert">{describeError(error)}</p>
  if(loading) return <div className="stack muted" role="status">{loading}<progress aria-label={loading}/></div>
  return children
}
