import React, {useLayoutEffect,useRef,useState,useSyncExternalStore} from 'react'
import {preferences,createSession,store} from './state.js'
import {Cube} from './common.jsx'
import {dictionaries} from './labels.js'
import {catalogLabels} from './catalog-labels.js'
import {Workbench} from './workbench.jsx'
import frame from './frame.css'

export const inject=['layout','slots','locale','sessions','uiSession']

export function apply(ctx) {
  const ns='local.minecraftLauncher'
  const labels=Object.fromEntries(Object.keys(dictionaries).map(language=>
    [language,{...dictionaries[language],...catalogLabels[language]}]))
  ctx.effect(()=>ctx.locale.register(ns,labels),'Minecraft workbench labels')
  const t=ctx.locale.bind(ns)
  const settings=preferences()
  const models=new Map()
  const hidden=store({open:false})
  const current=ctx.uiSession.adapter.current
  const sessions=ctx.sessions.list
  const panels=ctx.layout.panelInfo
  const active=store({id:null,model:hidden})
  ctx.effect(()=>{
    function sync(){
      const id=current.getSnapshot().key
      const preset=sessions.getSnapshot().byId[id]?.projectionValues?.agentPreset
      const key=panels.getSnapshot().activePanelId===null && preset==='minecraft'?id:null
      if(active.getSnapshot().id===key) return
      if(key&&!models.has(key))models.set(key,createSession(undefined,settings))
      active.set({id:key,model:models.get(key)??hidden})
    }
    const disposers=[current.subscribe(sync),sessions.subscribe(sync),panels.subscribe(sync)]
    sync()
    return ()=>{
      disposers.forEach(off=>off())
      models.forEach(model=>model.dispose())
      models.clear()
    }
  },'Minecraft workbench sessions')
  function useActive(){
    useSyncExternalStore(fn=>ctx.locale.subscribe(fn),()=>ctx.locale.getSnapshot())
    const {id,model}=useSyncExternalStore(active.subscribe,active.getSnapshot)
    const open=useSyncExternalStore(model.subscribe,()=>model.getSnapshot().open)
    const expanded=useSyncExternalStore(model.subscribe,()=>model.getSnapshot().expanded)
    const floating=useSyncExternalStore(model.subscribe,()=>model.getSnapshot().floating)
    return {id,model,open,expanded,floating}
  }
  function Trigger({sessionId}){
    const {id,open,model}=useActive()
    if(!id||id!==sessionId) return null
    return <button className="mcl-trigger" type="button" aria-pressed={open} title={t('title')}
      aria-label={t('title')} onClick={()=>model.set({open:!open})}>
      <Cube/><span>Minecraft</span>
    </button>
  }
  // Preserve the original child tree across preset and conversation transitions.
  // Only the full workbench takes space in the conversation layout.
  function Frame({children}){
    const {id,open,model,expanded,floating}=useActive()
    const slot=useRef(null)
    const [visible,show]=useState(false)
    useLayoutEffect(()=>{
      if(!open) return
      const node=slot.current
      const check=()=>show(node.clientWidth>0 && node.clientHeight>0)
      const ro=new ResizeObserver(check)
      ro.observe(node)
      check()
      return ()=>ro.disconnect()
    },[open,id])
    return <div className="mcl-frame" data-open={open} data-floating={open&&floating} data-expanded={!!expanded&&!floating}>
      <style>{frame}</style>
      <div className="mcl-chat">{children}</div>
      {open&&<div className="mcl-slot" ref={slot}>
        {visible&&<Workbench key={id} model={model} settings={settings} t={t} collapse={()=>model.set({open:false})}/>}
      </div>}
    </div>
  }
  for (const [name,component] of [
    ['conversation.hero.frame',Frame],
    ['conversation.hero.options',Trigger],
    ['conversation.session.header.utilities',Trigger],
  ]) {
    ctx.slots.inject(name,()=>ctx.slots.register({name,id:'minecraft.workbench'},component))
  }
}
