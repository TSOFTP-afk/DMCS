import React,{useLayoutEffect,useRef} from 'react'
import {Cube} from './common.jsx'
import {fitPanel,visibleArea} from './floating-position.js'

export function FloatingHeader({model,t,collapse,account,prefs}) {
  const grip=useRef(null)
  // Dragging updates CSS without publishing a session change for every pixel.
  // Commit only the final position; a temporary resize never erases it.
  useLayoutEffect(()=>{
    const handle=grip.current, panel=handle.closest('.mcl'), layer=panel.parentElement
    const viewport=window.visualViewport
    let box,position,drag
    function place(next) {
      position=fitPanel(next,box,panel.offsetWidth,panel.offsetHeight)
      panel.style.setProperty('--float-x',position.x+'px')
      panel.style.setProperty('--float-y',position.y+'px')
    }
    function resize() {
      box=visibleArea(layer.getBoundingClientRect(),viewport)
      panel.style.setProperty('--float-w',box.width+'px')
      panel.style.setProperty('--float-h',box.height+'px')
      place(drag?position:model.getSnapshot().floatPosition)
    }
    function down(e) {
      if(drag||!e.isPrimary||e.button!==0) return
      handle.setPointerCapture(e.pointerId)
      drag={id:e.pointerId,x:e.clientX-position.x,y:e.clientY-position.y}
      handle.dataset.moving=''
    }
    function move(e) {
      if(drag?.id===e.pointerId) place({x:e.clientX-drag.x,y:e.clientY-drag.y})
    }
    function finish(e) {
      if(drag?.id!==e.pointerId) return
      drag=null
      delete handle.dataset.moving
      if(handle.hasPointerCapture(e.pointerId)) handle.releasePointerCapture(e.pointerId)
      model.set({floatPosition:position})
    }
    function reset() {
      if(drag) return
      model.set({floatPosition:null})
      place(null)
    }
    function key(e) {
      if(drag||e.altKey||e.metaKey||e.ctrlKey) return
      const step=e.shiftKey?48:12
      const delta={ArrowLeft:[-step,0],ArrowRight:[step,0],ArrowUp:[0,-step],ArrowDown:[0,step]}[e.key]
      if(!delta&&e.key!=='Home') return
      e.preventDefault()
      e.stopPropagation()
      if(!delta) return reset()
      place({x:position.x+delta[0],y:position.y+delta[1]})
      model.set({floatPosition:position})
    }
    const events={pointerdown:down,pointermove:move,pointerup:finish,pointercancel:finish,
      lostpointercapture:finish,keydown:key,dblclick:reset}
    for(const [name,fn] of Object.entries(events)) handle.addEventListener(name,fn)
    const observer=new ResizeObserver(resize)
    observer.observe(panel)
    observer.observe(layer)
    viewport?.addEventListener('resize',resize)
    viewport?.addEventListener('scroll',resize)
    resize()
    return ()=>{
      observer.disconnect()
      viewport?.removeEventListener('resize',resize)
      viewport?.removeEventListener('scroll',resize)
      for(const [name,fn] of Object.entries(events)) handle.removeEventListener(name,fn)
      if(drag&&handle.hasPointerCapture(drag.id)) handle.releasePointerCapture(drag.id)
      for(const name of ['x','y','w','h']) panel.style.removeProperty('--float-'+name)
    }
  },[model])
  return <div className="mini-header">
    <div className="mini-grip" ref={grip} tabIndex={0} role="group"
      aria-label={t('movePanel')} title={t('movePanel')} aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight Home">
      <Cube/><strong>{t('workbench')}</strong>
      <svg width="11" height="16" aria-hidden="true" viewBox="0 0 11 16">
        <path d="M3 3h.1M8 3h.1M3 8h.1M8 8h.1M3 13h.1M8 13h.1" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"/>
      </svg>
    </div>
    <button type="button" id="mcl-mini-account" aria-haspopup="dialog" onClick={account}
      aria-label={t('switchAccount')+' · '+t(prefs.accountMode==='microsoft'?'launchMicrosoft':'launchOffline')}
      title={prefs.accountMode==='microsoft'?t('microsoftUnavailable'):prefs.player||t('chooseAccount')}>
      {t(prefs.accountMode==='microsoft'?'miniMicrosoft':'miniOffline')} ⌄
    </button>
    <button type="button" className="btn btn-quiet btn-icon" id="mcl-mini-close"
      title={t('collapse')} aria-label={t('collapse')} onClick={collapse}>
      <svg className="ic" aria-hidden="true" viewBox="0 0 24 24"><path d="M4 12h16"/></svg>
    </button>
    <button type="button" className="btn btn-quiet btn-icon" id="mcl-mini-full"
      title={t('fullPanel')} aria-label={t('fullPanel')} onClick={()=>model.set({floating:false})}>
      <svg className="ic" aria-hidden="true" viewBox="0 0 24 24"><path d="M3 8V3h5m8 0h5v5M3 16v5h5m8 0h5v-5"/></svg>
    </button>
  </div>
}
