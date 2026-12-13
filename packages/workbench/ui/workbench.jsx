import React,{useEffect,useLayoutEffect,useRef,useState,useCallback} from 'react'
import {useStore,useRead,Status,Icon,Cube,Tabs,Dialog} from './common.jsx'
import {invoke,instanceSubtitle} from './api.js'
import {launchPlayer} from './state.js'
import {Landscape,Tile} from './landscape.jsx'
import {Settings,History,Issues,Account,Tasks,Logs,Mods,Pool} from './panels.jsx'
import {KnowledgePanel} from './knowledge.jsx'
import {Catalog} from './catalog.jsx'
import {Atlas} from './atlas.jsx'
import {FloatingHeader} from './floating.jsx'
import base from './base.css'
import card from './card.css'
import floatingStyles from './floating.css'

function HeaderAccount({prefs,t,account}){
  const online=prefs.accountMode==='microsoft'
  const label=online?t('launchMicrosoft'):prefs.player||t('chooseAccount')
  const detail=t(online?'notConnected':'launchOffline')
  const title=[t('switchAccount'),label,detail].join(' · ')
  return <button type="button" id="mcl-account" onClick={account} aria-haspopup="dialog" aria-label={title} title={title}>
    <span className="avatar" aria-hidden="true">{online?'M':prefs.player[0]||'+'}</span>
    <span className="account-copy"><strong>{label}</strong><small>{detail}</small></span>
    <svg className="ic" aria-hidden="true" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>
  </button>
}

function Roster({state,model,t,prefs,download,picker,close}){
  const {instances,loader,filter,favorites,loading,selection,selecting}=state
  const matches=instances.filter(row=>(!loader||loader===row.loader)&&(!favorites||prefs.favorites.includes(row.id))
    &&[row.name,row.id,row.gameVersion,row.loader,row.loaderVersion].join(' ').toLowerCase().includes(filter.trim().toLowerCase()))
  const list=useRef(null)
  useLayoutEffect(()=>{
    const active=list.current.querySelector('[aria-current=true]')
    if(active) list.current.scrollTop=active.offsetTop-list.current.offsetTop-56
  },[selection,picker,loading])
  return <div className={picker?'roster picker':'roster'}>
    <div className="row-between">
      <h3>{t('instances')} <span id={picker?undefined:'roster-count'}>{instances.length}</span></h3>
      <div className="row">
        <button className="text-link" title={t('refresh')} aria-label={t('refresh')} onClick={model.refresh} disabled={loading}><Icon name="refresh"/></button>
        <button className="plus" title={t('newInstance')} aria-label={t('newInstance')} onClick={()=>{close();download('vanilla')}}>＋</button>
      </div>
    </div>
    <label className="roster-search">
      <Icon name="search"/><input type="search" value={filter} placeholder={t('search')} aria-label={t('search')} onChange={e=>model.set({filter:e.target.value})}/>
    </label>
    <div className="filters">
      {['all','favorites'].map(key=><button key={key} aria-pressed={favorites===(key==='favorites')}
        onClick={()=>model.set({favorites:key==='favorites'})}>{t(key)}</button>)}
      <select aria-label={t('filterLoader')} value={loader} onChange={e=>model.set({loader:e.target.value})}>
        <option value="">{t('filterLoader')}</option>
        {[...new Set(instances.map(row=>row.loader).filter(Boolean))].sort().map(item=><option key={item}>{item}</option>)}
      </select>
    </div>
    <div className="roster-list" ref={list}>
      {!matches.length&&<p role="status" className="muted">{t(loading?'loading':instances.length?'noMatch':'empty')}</p>}
      {matches.map(item=><button key={item.id} className="roster-item" disabled={selecting}
          aria-current={item.id===selection} onClick={()=>{close();void model.select(item.id)}}>
        <Tile scene={state.scenes.get(item.id)}/>
        <span><b title={item.id}>{prefs.favorites.includes(item.id)?'★ ':''}{item.name??item.id}</b>
          <small>{instanceSubtitle(item,t)}</small></span>
      </button>)}
    </div>
  </div>
}

function Launch({instance,prefs,t,state,model,checks,account,motion,describeError,tab,picker}){
  const {result,error,loading}=checks
  const {id}=instance
  const task=state.tasks.find(item=>item.id===id && item.kind==='run')
  const run=task?.run
  const pending=task?.status==='pending'
  const online=prefs.accountMode==='microsoft'
  const stopping=task?.stopping||run?.state==='stopping'
  const status=pending?(stopping?'stopping':run?.state==='running'?'running':'starting'):
    online?'blocked':loading?'checking':result?.ready?'ready':'blocked'
  const config=prefs.overrides[id]
  const memory=config?.memory||prefs.memory
  const javaPath=result?.javaCandidates?.find(j=>j.compatible&&j.path===config?.javaPath)?.path
  const name=launchPlayer(prefs)
  const action=pending?'stopGame':online?'switchAccount':error?'retry':!result?.ready?'viewIssues':!name?'chooseAccount':'launch'
  const title=pending?(stopping?'stopping':run?.state??'launchPending'):online?'microsoftUnavailable':loading?'launchChecking':
    error?'checkFailed':result?.ready?(name?'ready':'environmentReady'):'blocked'
  function primary(){
    if(pending) return model.stop(task)
    if(online) return account()
    if(error) return model.refresh()
    if(!result?.ready) return tab('config')
    if(!name) return account()
    const args={id,username:name}
    if(memory)args.memoryMiB=Number(memory)
    if(javaPath)args.javaPath=javaPath
    void model.launch(args)
  }
  return <div id="launch-home">
    <Landscape scene={state.scenes.get(id)} instanceId={id} t={t} status={status} motion={motion} picker={state.floating?picker:null}>
      {!state.floating&&<p className="world-tag">{t(instance.isolated===true?'isolated':instance.isolated===false?'shared':'metadata')}</p>}
      <h2 className="instance-name" title={id}>{instance.name??id}</h2>
      <p className="metadata">{instanceSubtitle(instance,t)}{!state.floating&&<> · {instance.modCount??'—'} {t('mods')}</>}</p>
    </Landscape>
    <div className="launch-box" id="launch-status" data-state={status}>
      <div className="launch-body">
        <div className="launch-copy" aria-live="polite">
          <span className="launch-title"><span className="status-dot"/>{t(title)}</span>
          <span className="small muted">{[!pending&&!state.floating&&!online&&!name&&t('usernameNeeded'),result?.javaMajor&&'Java '+result.javaMajor,
            (memory||(instance.loader&&instance.loader!=='Vanilla'?4096:2048))+' MiB', run?.pid&&pending?'PID '+run.pid:null].filter(Boolean).join(' · ')}</span>
        </div>
        <div className="row wrapped">
          <button id="launch-button" className={'btn '+(pending?'btn-stop':'btn-primary')} onClick={primary}
            aria-haspopup={action==='switchAccount'||action==='chooseAccount'?'dialog':undefined}
            disabled={pending?!run||stopping:!online&&(loading||state.selecting)}>
            {action==='launch'&&<span className="triangle"/>}{t(loading&&!pending&&!online?'checks':action)}
          </button>
        </div>
      </div>
      {['starting','checking','stopping'].includes(status)&&<progress aria-label={t(title)}/>}
      {error&&<p role="alert">{describeError(error)}</p>}
      {!state.floating&&<Issues result={result}/>}
      {task&&!pending&&<p className="small row" role="status">{t(run?.state??'launchFailed')}
        <button className="text-link" onClick={()=>tab('logs')}>{t('openLog')}</button></p>}
      {task?.error&&<p role="alert">{task.error}</p>}
    </div>
  </div>
}

function MapButton({kind,t,showMap}){
  const mod=kind==='mods'
  return <button data-open-star={kind} onClick={()=>showMap(kind)} aria-label={t(mod?'modMap':'kbMap')} aria-haspopup="dialog">
    <svg className="star-mark" viewBox="0 0 24 24" aria-hidden="true">
      {mod?<><path d="M12 8v4m-7 4v-4h14v4"/><rect x="9" y="2" width="6" height="6" rx="1.3"/><rect x="2" y="16" width="6" height="6" rx="1.3"/><rect x="16" y="16" width="6" height="6" rx="1.3"/></>
      :<><path d="M6 7l4 9m4 1 4-5M7 6l7 2"/><circle cx="5" cy="5" r="2.3"/><circle cx="11" cy="19" r="2.6"/><path d="m18 3 1.4 4.1L23 8.5 19.4 10 18 14l-1.5-4-3.6-1.5 3.6-1.4Z"/></>}
    </svg>
    <span><b>{t(mod?'modMap':'kbMap')}</b><small>{t(mod?'modHint':'kbHint')}</small></span>
  </button>
}

function Inspector(props){
  const {instance,state,model,prefs,t,account,settings,describeError,motion}=props
  const {id}=instance
  const area=useRef(null)
  const memory=model.inspectionFor(instance)
  const [graph,setGraph]=useState(null)
  const [term,query]=useState(null)
  const [notice,notify]=useState(null)
  const [revision,bump]=useState(0)
  const checks=useRead('inspect_launch',id,state.revision)
  const needsMods=(!state.floating&&state.tab==='modsTab')||graph?.kind==='mods'
  const mods=useRead('list_mods',needsMods?id:null,revision+'-'+state.revision)
  const refresh=()=>bump(n=>n+1)
  const showMap=(kind,query,atlasVersion)=>setGraph({kind,query,atlasVersion})
  const records=state.records.filter(item=>item.id===id)
  const favorite=prefs.favorites.includes(id)
  const tab=next=>{model.set({floating:false,page:'library',tab:next});notify(null);query(null)}
  useLayoutEffect(()=>{area.current.scrollTop=0},[state.tab])
  async function folder(){
    notify({pending:true})
    try {
      const result=await invoke('open_instance_folder',{id})
      if(!result.opened) throw new Error(t('commandError'))
      model.record('folder',id)
      notify({message:t('openedFolder')})
    } catch(error){model.record('folder',id,error.message,true);notify({error})}
  }
  const openFolder=<button className="btn" onClick={folder} disabled={notice?.pending}>{t('folder')}</button>
  return <div className="inspector" ref={area} data-compact={state.tab==='overview'?undefined:''}>
    {state.floating?<><Launch {...props} checks={checks} tab={tab}/>
      <div className="stats">
        <button type="button" id="mcl-mini-query" onClick={()=>tab('knowledge')}><Icon name="search"/><b>{t('compactQuery')}</b></button>
        <MapButton kind="knowledge" t={t} showMap={kind=>showMap(kind,undefined,memory.knowledge?.reference||undefined)}/>
      </div>
    </>:<>
    <div className="tiny-tools"><button className="text-link" onClick={props.picker}>{t('changeInstance')} ⌄</button></div>
    {state.tab==='overview'?<Launch {...props} checks={checks} tab={tab}/>:
      <div id="compact-instance"><Cube/><strong title={id}>{instance.name??id}</strong>
        <button className="text-link" onClick={()=>tab('overview')}>{t('back')}</button></div>}
    <Tabs detail t={t} value={state.tab} change={tab} tabs={['overview','modsTab','resources','config','logs','knowledge','history']}/>
    <section role="tabpanel" id="mcl-detail" aria-labelledby={'mcl-tab-'+state.tab} key={state.tab}>
      {state.tab==='overview'&&<div className="stack">
        <div className="stats">{['mods','knowledge'].map(kind=><MapButton key={kind} {...{kind,t,showMap}}/>)}</div>
        <div className="instance-controls">
          <button id="instance-favorite" className="btn" aria-pressed={favorite}
            onClick={()=>settings.save({favorites:favorite?prefs.favorites.filter(item=>item!==id):[...prefs.favorites,id]})}>
            {favorite?'★ ':'☆ '}{t(favorite?'unfavorite':'favorite')}</button>
          {openFolder}
          <button className="btn" onClick={model.refresh} disabled={checks.loading||state.loading}>{t('checks')}</button>
          {id!==state.shared&&<button className="btn" onClick={()=>model.select(id)} disabled={state.selecting}>{t('selectShared')}</button>}
        </div>
        {instance.metadataStatus!=='ok'&&<p className="muted small">{t('metadata')}</p>}
        <button id="last-change" title={instance.gameDirectory} onClick={()=>tab(records.length?'history':'resources')}>
          {records.length?t(records[0].label)+' · '+new Date(records[0].at).toLocaleTimeString()+'  ›':instance.gameDirectory}
        </button>
      </div>}
      {state.tab==='config'&&<Settings {...props} checks={checks}/>}
      {state.tab==='modsTab'&&<Mods {...props} {...{mods,showMap,refresh}}/>}
      {state.tab==='resources'&&<div className="stack"><h3>{t('directory')}</h3><code>{instance.gameDirectory}</code>
        <p className="muted">{t('resourceNote')}</p><div>{openFolder}</div></div>}
      {state.tab==='knowledge'&&<KnowledgePanel {...props} memory={memory} term={term} key={term?.key??0} showMap={showMap}/>}
      {state.tab==='logs'&&<Logs {...props}/>}
      {state.tab==='history'&&<History t={t} records={records}/>}
      {notice?.error&&<p role="alert">{describeError(notice.error)}</p>}
      {notice?.message&&<p role="status">{notice.message}</p>}
    </section>
    </>}
    {graph&&(graph.kind==='mods'&&!mods.result?
      <Dialog t={t} title={t('modMap')} close={()=>setGraph(null)}>
        <Status loading={mods.loading&&t('modsLoading')} error={mods.error} describeError={describeError}/>
        {mods.error&&<button className="btn" onClick={refresh}>{t('retry')}</button>}
      </Dialog>:
      <Atlas {...graph} layouts={memory.layouts} instance={instance} mods={mods.result} t={t} motion={motion} onClose={()=>setGraph(null)}
        onKnowledge={(label,version,versions)=>{setGraph(null);tab('knowledge');query({label,version,versions,key:Date.now()})}}/>)}
  </div>
}

export function Workbench({model,settings,t,collapse}){
  const state=useStore(model)
  const prefs=useStore(settings)
  const [dialog,open]=useState(null)
  const [reduce,setReduce]=useState(()=>matchMedia('(prefers-reduced-motion: reduce)').matches)
  const describeError=useCallback(error=>[401,403].includes(error?.status)?t('login'):
    /未知的启动器操作|Unknown launcher action/i.test(error?.message)?t('restartRequired'):t('commandError')+' · '+error?.message,[t])
  const instance=state.instances.find(item=>item.id===state.selection)
  const pending=state.tasks.filter(item=>item.status==='pending')
  const running=pending.some(item=>item.run)
  const motion=reduce?'off':prefs.motion
  const account=()=>open('account'), close=()=>open(null), picker=()=>open('changeInstance')
  const download=catalog=>model.set({floating:false,page:'downloads',catalog})
  const page=state.floating?'library':state.page
  const props={state,model,instance,settings,prefs,t,account,picker,close,download,motion,describeError}
  useEffect(()=>{
    const media=matchMedia('(prefers-reduced-motion: reduce)')
    const change=()=>setReduce(media.matches)
    media.addEventListener('change',change)
    return ()=>media.removeEventListener('change',change)
  },[])
  useEffect(()=>{
    const ctrl=new AbortController()
    void model.scan(ctrl.signal)
    return ()=>ctrl.abort()
  },[model,state.revision])
  useEffect(()=>running?model.watch():undefined,[model,running])
  useEffect(()=>{
    const ctrl=new AbortController()
    let checking=false
    async function sync(){
      if(checking||document.hidden) return
      checking=true
      try { await model.syncSelection(ctrl.signal) } finally { checking=false }
    }
    const timer=setInterval(sync,2400)
    window.addEventListener('focus',sync)
    return ()=>{ctrl.abort();clearInterval(timer);window.removeEventListener('focus',sync)}
  },[model])
  return <div className={state.floating?'mcl mcl-floating':'mcl'} data-motion={motion} onKeyDown={e=>{
    if(e.key==='Escape'&&!e.defaultPrevented&&!e.target.closest('dialog,input,select')){
      e.stopPropagation();collapse()
    }
  }}>
    <style>{base}</style><style>{card}</style><style>{floatingStyles}</style>
    <section className="workbench" aria-label={t('title')}>
      {state.floating?<FloatingHeader {...{model,t,collapse,account,prefs}}/>:<div className="wb-head">
        <h1><Cube/><span>{t('workbench')}</span></h1>
        <Tabs value={state.page} t={t} tabs={['library','downloads','pool','activity','settings']} change={page=>model.set({page})}/>
        <HeaderAccount {...{prefs,t,account}}/>
        <div className="row head-actions">
          <button className="btn btn-quiet task-trigger" aria-haspopup="dialog" title={t('taskCenter')} aria-label={t('taskCenter')} onClick={()=>open('taskCenter')}>
            <Icon name="tasks"/><span>{t('tasks')}</span>{pending.length>0&&<b id="task-running-count">{pending.length}</b>}
          </button>
          <button type="button" className="btn btn-quiet btn-icon" id="mcl-mini" title={t('floatingPanel')}
            aria-label={t('floatingPanel')} onClick={()=>model.set({floating:true})}>
            <svg className="ic" aria-hidden="true" viewBox="0 0 24 24"><rect x="2" y="4" width="20" height="16" rx="2"/><rect x="11" y="10" width="8" height="7" rx="1" fill="currentColor"/></svg>
          </button>
          <button className="btn btn-quiet btn-icon" id="mcl-expand" title={t(state.expanded?'split':'expand')}
            aria-label={t(state.expanded?'split':'expand')} onClick={()=>model.set({expanded:!state.expanded})}>
            <svg className="ic" aria-hidden="true" viewBox="0 0 24 24"><path d={state.expanded?'M3 8h5V3m13 5h-5V3M3 16h5v5m13-5h-5v5':'M3 8V3h5m8 0h5v5M3 16v5h5m8 0h5v-5'}/></svg>
          </button>
          <button className="btn btn-quiet btn-icon" id="close-card" title={t('collapse')} aria-label={t('collapse')} onClick={collapse}>×</button>
        </div>
      </div>}
      <section className={state.floating?'mini-body':'page'} role={state.floating?undefined:'tabpanel'} key={page}
        id={state.floating?undefined:'mcl-page'} aria-labelledby={state.floating?undefined:'mcl-tab-'+page} data-library={page==='library'}>
        {page==='library'&&<>
          {!state.floating&&<Roster {...props} picker={false}/>}
          {instance?<Inspector {...props} key={instance.id}/>:<div className="inspector stack empty">
            <button className="text-link tiny-tools" onClick={picker}>{t('changeInstance')}</button>
            <Status loading={state.loading&&t('loading')} error={state.loadError} describeError={describeError}>
              <p>{t('empty')}</p>
              <button className="btn" onClick={()=>download('vanilla')}>{t('newInstance')}</button>
            </Status>
            {state.loadError&&<button className="btn" onClick={model.refresh}>{t('retry')}</button>}
          </div>}
        </>}
        {page==='downloads'&&<Catalog {...props} instances={state.instances} tasks={state.tasks} select={model.select} invoke={invoke}
          initialTab={state.catalog} onTabChange={catalog=>model.set({catalog})} install={model.install}/>}
        {page==='pool'&&<Pool instances={state.instances} t={t}/>}
        {page==='settings'&&<Settings {...props} instance={null} reduce={reduce}/>}
        {page==='activity'&&<History t={t} records={state.records}/>}
      </section>
      {(state.error||state.loadError&&instance||prefs.storageError)&&<div role="alert" className="alert row-between">
        {prefs.storageError?t('storageError'):describeError(state.error||state.loadError)}
        <button className="btn" onClick={()=>{model.set({error:null,loadError:null});settings.set({storageError:false})}}>{t('close')}</button>
      </div>}
    </section>
    {dialog&&<Dialog title={t(dialog)} t={t} close={close}>
      {dialog==='changeInstance'&&<Roster {...props} picker/>}
      {dialog==='account'&&<Account {...props}/>}
      {dialog==='taskCenter'&&<Tasks t={t} tasks={state.tasks} model={model}/>}
    </Dialog>}
  </div>
}
