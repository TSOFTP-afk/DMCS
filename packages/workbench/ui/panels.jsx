import React, {useState,useEffect,useRef} from 'react'
import {invoke} from './api.js'
import {useRead,Status,Icon} from './common.jsx'
import {isName,activeRun} from './state.js'
import {PclSettings} from './pcl-settings.jsx'
import settingsStyles from './settings.css'

export function Account({prefs,settings,close,t}){
  const [name,set]=useState('')
  const {player,profiles,accountMode}=prefs
  function use(name){
    if(settings.getSnapshot().accountMode!=='offline'||!isName(name)) return
    settings.save({profiles:[name,...profiles.filter(item=>item!==name)],player:name})
    close()
  }
  return <>
    <div className="account-modes" role="radiogroup" aria-label={t('accountMode')}>
      {['offline','microsoft'].map(mode=><label key={mode}>
        <input type="radio" name="mcl-account-mode" value={mode} checked={accountMode===mode}
          onChange={()=>settings.save({accountMode:mode})}/>
        <span>{t(mode==='offline'?'launchOffline':'launchMicrosoft')}</span>
      </label>)}
    </div>
    {accountMode==='microsoft'?<section className="account-note stack" role="status">
      <b>{t('microsoftUnavailable')}</b>
      <p className="small muted">{t('microsoftExplanation')}</p>
    </section>:<>
    {profiles.map(item=><div key={item} className="row-between">
      <span className="row"><b className="avatar">{item[0]}</b>{item}</span>
      <span className="row">
        <button className="btn" onClick={()=>use(item)} disabled={item===player}>{t(item===player?'current':'use')}</button>
        <button className="btn btn-quiet" onClick={()=>settings.save({profiles:profiles.filter(n=>n!==item),player:item===player?'':player})}>{t('remove')}</button>
      </span>
    </div>)}
    <form className="stack" onSubmit={e=>{e.preventDefault(); if(isName(name))use(name)}}>
      <label className="label-stack">{t('launchName')}<input required autoComplete="off" value={name} minLength={3} maxLength={16}
        pattern="[A-Za-z0-9_]{3,16}" placeholder="Steve" onChange={e=>set(e.target.value)}/></label>
      <p className="small muted">{t('launchNameHint')}</p>
      <button className="btn btn-primary" disabled={!isName(name)}>{t('add')}</button>
    </form>
    </>}
    <p className="small muted">{t('accountScope')}</p>
  </>
}

export function Settings(props){
  const {instance,t,settings,prefs,motion,reduce}=props
  if(instance) return <LaunchSettings {...props}/>
  return <div className="pref-grid">
    <style>{settingsStyles}</style>
    <PclSettings {...{t,prefs,settings}}/>
    <div className="pref-side">
      <LaunchSettings {...props}/>
      <section className="pref-card appearance-settings" aria-labelledby="mcl-appearance">
        <h3 id="mcl-appearance"><Icon name="motion"/>{t('appearance')}</h3>
        <div id="mcl-motion" className="account-modes" role="radiogroup" aria-label={t('motion')} aria-describedby="mcl-motion-note">
          {['full','ui','off'].map(mode=><label key={mode}>
            <input name="mcl-motion" type="radio" value={mode} disabled={reduce} checked={motion===mode}
              onChange={()=>settings.save({motion:mode})}/>
            <span>{t(mode)}</span>
          </label>)}
        </div>
        <p className="small muted" id="mcl-motion-note">{t(reduce?'reduced':'motionHint_'+motion)}</p>
      </section>
    </div>
  </div>
}

function LaunchSettings({t,instance,prefs,settings,checks,describeError,account}){
  const [saved,set]=useState(0)
  const [dirty,mark]=useState(false)
  const memoryInput=useRef(null)
  const override=instance?prefs.overrides[instance.id]:null
  const {result,error}=checks??{}
  const candidates=result?.javaCandidates?.filter(item=>item.compatible)??[]
  function save(memory,javaPath){
    if(instance) settings.save({overrides:{...prefs.overrides,[instance.id]:{memory,javaPath}}})
    else settings.save({memory})
    mark(false)
    set(saved+1)
  }
  function chooseMemory(value){
    memoryInput.current.value=value
    memoryInput.current.focus()
    mark(true)
  }
  return <section className={instance?'stack pref-block':'pref-card pref-block'} aria-labelledby="mcl-launch-heading">
    <h3 id="mcl-launch-heading">{!instance&&<Icon name="launch"/>}{t(instance?'config':'defaults')}</h3>
    <p className="small muted">{t('prefNote')}</p>
    <div className="row-between wrapped launch-profile">
      <span>{t(prefs.accountMode==='microsoft'?'launchMicrosoft':'launchOffline')}</span>
      <button className="btn" aria-haspopup="dialog" onClick={account}>
        {prefs.accountMode==='microsoft'?t('microsoftUnavailable'):prefs.player||t('chooseAccount')} ⌄
      </button>
    </div>
    <form className="stack" key={saved} onChange={()=>mark(true)} onSubmit={e=>{
      e.preventDefault()
      const fields=new FormData(e.currentTarget)
      save(fields.get('memory'),fields.get('javaPath')??override?.javaPath??'')
    }}>
      <label className={instance?'label-stack':'memory-field'}>{t('launchMemory')}
        <input ref={memoryInput} name="memory" type="number" min={768} max={32768} step={1}
          placeholder={instance?prefs.memory||t('defaultMemory'):t('launchMemoryAuto')}
          defaultValue={instance?override?.memory??'':prefs.memory}/>
      </label>
      {!instance&&<div className="memory-presets" role="group" aria-label={t('memoryPresets')}>
        {['',2048,4096,8192].map(value=><button key={value} type="button" onClick={()=>chooseMemory(value)}>
          {value?value/1024+' GiB':t('memoryAuto')}
        </button>)}
      </div>}
      {instance&&<Status loading={checks.loading&&t('launchChecking')} error={error} describeError={describeError}>
        <label className="label-stack">{t('launchJava')} · Java {result?.javaMajor??'—'}
          <select name="javaPath" defaultValue={override?.javaPath??''}>
            <option value="">{t('launchJavaAuto')}</option>
            {candidates.map(j=><option key={j.path} value={j.path}>{j.path}</option>)}
          </select>
        </label>
        {result?.recommendedJava&&<small className="muted">{result.recommendedJava}</small>}
        <Issues result={result}/>
      </Status>}
      <div className="row wrapped pref-save">
        <button className="btn btn-primary" type="submit">{t('save')}</button>
        <button className="btn" type="button" onClick={()=>save('','')}>{t('reset')}</button>
        {saved>0&&!dirty&&!prefs.storageError&&<span role="status">{t('stored')}</span>}
      </div>
    </form>
  </section>
}
export function Issues({result}){
  return result?.missing?.length ? <ul className="small" role="alert">{result.missing.map((m,i)=>
    <li key={i}>{typeof m==='string'?m:m.message??m.path??m.code}</li>)}</ul>:null
}
export function History({records,t}){
  return <div className="stack">
    <p className="small muted">{t('historyNote')}</p>
    {!records.length&&<p>{t('noActivity')}</p>}
    <div>{records.map(({at,id,label,detail,error},i)=><article className="list-item" key={at+'-'+i}>
      <div><b className={error?'bad':''}>{t(label)}</b> · {id}{detail&&<p className="small muted">{detail}</p>}</div>
      <time className="small muted nowrap">{new Date(at).toLocaleTimeString()}</time>
    </article>)}</div>
  </div>
}
export function Tasks({tasks,model,t}){
  if(!tasks.length) return <p className="muted">{t('noTasks')}</p>
  return tasks.map(task=><article key={task.kind+task.id} className="task-card" data-state={task.status}>
    <div className="row-between"><h3>{t(task.kind)} · {task.id}</h3>
      <span className="task-state nowrap">{t(task.run?.state??task.status)}</span></div>
    {task.status==='pending'&&task.run?.state!=='running'&&<progress aria-label={t('pending')}/>}
    {task.error&&<p role="alert">{task.error}</p>}
    {activeRun(task.run)&&<button className="btn" disabled={task.stopping||task.run.state==='stopping'}
      onClick={()=>model.stop(task)}>{t('stopGame')}</button>}
  </article>)
}

export function Logs({instance,t,describeError}){
  const [revision,refresh]=useState(0)
  const [filter,set]=useState('')
  const [errors,toggle]=useState(false)
  const {result,loading,error}=useRead('recent_log',instance.id,revision)
  const source=Array.isArray(result?.lines)?result.lines:(result?.lines??'').split('\n').filter(Boolean)
  const problem=/\b(?:ERROR|FATAL|Exception|Caused by)\b|[a-z]Exception\b/i
  const lines=source.filter(line=>(!errors||problem.test(line))&&line.toLowerCase().includes(filter.toLowerCase()))
  return <div className="stack">
    <div className="row-between wrapped"><h3>{t('logs')}</h3>
      <button className="btn" onClick={()=>refresh(revision+1)}><Icon name="refresh"/> {t('reloadLog')}</button></div>
    <p className="small muted">{t('logNote')}</p>
    <div className="row wrapped">
      <input type="search" aria-label={t('filterLog')} value={filter} placeholder={t('filterLog')} onChange={e=>set(e.target.value)}/>
      <label className="row"><input type="checkbox" checked={errors} onChange={e=>toggle(e.target.checked)}/>{t('errors')}</label>
    </div>
    <Status loading={loading&&t('loadingLog')} error={error} describeError={describeError}>
      <small className="muted">{result?.source}</small>
      {lines.length?<pre className="console" tabIndex={0}>{lines.map((line,i)=>
        <span key={i} className={problem.test(line)?'bad':''}>{line+'\n'}</span>)}</pre>:<p>{t(source.length?'noLines':'noLog')}</p>}
    </Status>
  </div>
}

export function Mods({t,mods,model,instance,describeError,showMap,download,refresh}){
  const [pending,wait]=useState(null), [failed,fail]=useState(null)
  const [term,setTerm]=useState(''), [kind,setKind]=useState('all')
  const {result,loading,error}=mods
  const filtered=result?.mods.filter(m=>m.file.toLowerCase().includes(term.trim().toLowerCase())&&
    (kind==='all'||m.enabled===(kind==='modEnabled')))??[]
  async function toggle(mod){
    if(!result.isolated||pending) return
    const label=mod.enabled?'disableMod':'enableMod'
    const id=instance.id
    wait(mod.file);fail(null)
    try {
      await invoke('set_mod_enabled',{id,file:mod.file,enabled:!mod.enabled})
      model.record(label,id,mod.file)
      model.refresh()
    } catch(e){
      fail(e)
      model.record(label,id,mod.file+' · '+e.message,true)
    } finally {wait(null)}
  }
  return <section className="stack">
    <div className="row-between wrapped">
      <h3>{t('mods')} · {instance.modCount??'—'}</h3>
      <div className="row wrapped">
        <button className="btn star-action" onClick={()=>showMap('mods')}>{t('modMap')}</button>
        <button className="btn" onClick={()=>download('mods')}>{t('browseMods')}</button>
        <button className="btn btn-icon" title={t('refreshMods')} aria-label={t('refreshMods')} onClick={refresh}><Icon name="refresh"/></button>
      </div>
    </div>
    <Status loading={loading&&t('modsLoading')} error={error} describeError={describeError}>
      {!result?.isolated&&<p className="small muted">{t('sharedMods')}</p>}
      {result?.truncated&&<p className="small muted">{t('modsTruncated')}</p>}
      <div className="row wrapped">
        <input type="search" value={term} placeholder={t('searchMods')} aria-label={t('searchMods')} onChange={e=>setTerm(e.target.value)}/>
        <select value={kind} aria-label={t('modsTab')} onChange={e=>setKind(e.target.value)}>
          {['all','modEnabled','modDisabled'].map(key=><option value={key} key={key}>{t(key)}</option>)}
        </select>
      </div>
      {failed&&<p role="alert">{describeError(failed)}</p>}
      {!filtered.length&&<p>{t(result?.mods.length?'noLines':'noMods')}</p>}
      <div>{filtered.map(m=><article className="list-item" key={m.file}>
        <div><b>{m.name}</b><p className="small muted">{t(m.enabled?'modEnabled':'modDisabled')} · {(m.bytes/1048576).toFixed(2)} MiB</p></div>
        <div className="row">
          <button className="btn btn-icon btn-quiet" aria-label={t('modMap')+' '+m.file} title={t('modMap')} onClick={()=>showMap('mods',m.file)}>✧</button>
          {result.isolated&&<button className="btn" disabled={!!pending} onClick={()=>toggle(m)}
            aria-label={t(m.enabled?'disableMod':'enableMod')+' '+m.file}>{t(m.enabled?'disableMod':'enableMod')}</button>}
        </div>
      </article>)}</div>
    </Status>
  </section>
}

export function Pool({instances,t}){
  const [state,set]=useState(null)
  const [term,search]=useState('')
  const abort=useRef(null)
  useEffect(()=>()=>abort.current?.abort(),[])
  async function scan(){
    if(state?.loading) return
    const ctrl=abort.current=new AbortController()
    const refs=new Map(), errors=[], truncated=[]
    let done=0
    set({loading:true,done})
    const queue=instances.values()
    async function read(){
      for(const {id} of queue){
        if(ctrl.signal.aborted) return
        try {
          const result=await invoke('list_mods',{id},ctrl.signal)
          if(result.truncated) truncated.push(id)
          for(const file of result.mods){
            const key=file.name+' · '+file.bytes
            if(!refs.has(key)) refs.set(key,{key,...file,ids:[]})
            refs.get(key).ids.push(id)
          }
        } catch(error) { errors.push(id+' · '+error.message) }
        if(!ctrl.signal.aborted) set({loading:true,done:++done})
      }
    }
    await Promise.all([read(),read()])
    if(!ctrl.signal.aborted) set({errors,truncated,files:[...refs.values()].sort((a,b)=>b.ids.length-a.ids.length||a.name.localeCompare(b.name))})
  }
  return <section className="stack">
    <div className="row-between"><h2>{t('pool')}</h2><button className="btn" onClick={scan}
      disabled={state?.loading||!instances.length}>{t('poolScan')}</button></div>
    <p className="muted">{t('poolNote')}</p>
    {!state&&<p>{t('listEmpty')}</p>}
    {state?.loading&&<progress value={state.done} max={instances.length} aria-label={t('poolScan')}/>}
    {state?.errors?.length>0&&<p role="alert">{t('failures')} · {state.errors.join(' / ')}</p>}
    {state?.truncated?.length>0&&<p className="muted">{t('modsTruncated')} {state.truncated.join(' / ')}</p>}
    {state?.files&&<>
      <div className="row-between"><input type="search" placeholder={t('searchMods')} aria-label={t('searchMods')} value={term} onChange={e=>search(e.target.value)}/><b>{state.files.length}</b></div>
      <div>{state.files.filter(file=>file.name.toLowerCase().includes(term.toLowerCase())).map(file=>
        <details className="pool-file" key={file.key}><summary>{file.name} · {t('references')} × {file.ids.length}</summary>
          <p className="small muted">{(file.bytes/1048576).toFixed(2)} MiB · {file.ids.join(' / ')}</p>
        </details>)}</div>
    </>}
  </section>
}
