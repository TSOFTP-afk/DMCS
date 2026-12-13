import { invoke } from './api.js'
import { createSceneDeck } from './scenes/gallery.js'

export function store(initial) {
  let state = initial
  const listeners = new Set()
  return {
    getSnapshot: () => state,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    set(patch) {
      state = { ...state, ...patch }
      for (const fn of listeners) fn()
    },
  }
}

const prefKey = 'local.minecraftLauncher.v2'
export function preferences() {
  let saved
  try { saved = JSON.parse(localStorage.getItem(prefKey)) } catch {}
  const profiles = Array.isArray(saved?.profiles) ? saved.profiles.filter(isName) : []
  const prefs = store({
    favorites: Array.isArray(saved?.favorites) ? saved.favorites : [],
    profiles, player: profiles.includes(saved?.player) ? saved.player : '',
    // The selected mode is not a login session. Keep the last offline profile
    // separately so changing modes never manufactures an authenticated player.
    accountMode: saved?.accountMode === 'microsoft' ? 'microsoft' : 'offline',
    pclRoot: typeof saved?.pclRoot === 'string' && saved.pclRoot.length <= 1024 ? saved.pclRoot : '',
    motion: ['full','ui','off'].includes(saved?.motion) ? saved.motion : 'full',
    memory: saved?.memory ?? '', overrides: saved?.overrides ?? {},
  })
  prefs.save = patch => {
    prefs.set(patch)
    try {
      const { storageError, ...value } = prefs.getSnapshot()
      localStorage.setItem(prefKey, JSON.stringify(value))
      if (storageError) prefs.set({storageError:false})
    } catch { prefs.set({storageError:true}) }
  }
  return prefs
}
export const isName = name => typeof name==='string' && /^[A-Za-z0-9_]{3,16}$/.test(name)
export function launchPlayer({accountMode, player, profiles}) {
  return accountMode === 'offline' && isName(player) && profiles.includes(player) ? player : ''
}
export const activeRun = run => ['queued','preparing','running','stopping'].includes(run?.state)

// Results always land on the owning conversation, even when another one is visible.
export function createSession(call = invoke, settings = null) {
  const dealScenes = createSceneDeck()
  const model = store({
    open:true, floating:true, floatPosition:null, expanded:false,
    page:'library', tab:'overview', catalog:'vanilla', filter:'', loader:'', favorites:false,
    selection:null, shared:null, instances:[], revision:0, tasks:[], records:[], loading:true,
  })
  const read = model.getSnapshot
  const set = model.set
  // Unmounting the frame (collapse, narrow view or session switch) must not
  // erase a query or a dragged graph. Never persist either in shared preferences.
  const inspections = new Map()
  function inspectionFor({id, gameVersion}) {
    const key = JSON.stringify([id, gameVersion])
    if (!inspections.has(key)) inspections.set(key, {knowledge:null, layouts:new Map()})
    return inspections.get(key)
  }
  const lifetime = new AbortController()
  const signal = lifetime.signal
  let generation=0
  function record(label,id,detail='',error=false) {
    set({records:[{label,id,detail,error,at:Date.now()},...read().records].slice(0,150)})
  }
  function refresh() { set({revision:read().revision+1}) }
  async function scan(abort) {
    const ticket=++generation
    set({loading:true,loadError:null})
    try {
      const [{instances},{id:shared}] = await Promise.all([call('list_instances',{},abort),call('get_selection',{},abort)])
      if(abort.aborted || ticket!==generation) return
      const selected = [read().selection,shared].find(id=>instances.some(row=>row.id===id))
      set({instances, scenes:dealScenes(instances), shared, selection:selected ?? instances[0]?.id ?? null, loading:false})
    } catch(loadError) {
      if(!abort.aborted && ticket===generation) set({loadError,loading:false})
    }
  }
  // Follow AI/CLI changes while linked. A restored local selection may belong
  // to a different conversation, so never overwrite it on re-entry.
  async function syncSelection(abort) {
    const ticket=generation
    if(read().selecting || read().loading) return
    try {
      const {id}=await call('get_selection',{},abort)
      const current=read()
      if(abort.aborted || ticket!==generation || current.selecting || current.shared===id) return
      const follow=current.selection===current.shared || !current.shared
      if(follow && id && current.instances.some(row=>row.id===id)){
        set({shared:id,selection:id,tab:'overview'})
      } else set({shared:id})
    } catch {
      // Explicit refresh handles connection errors without background toasts.
    }
  }
  async function select(id) {
    if(read().selecting) return
    set({selecting:true,error:null})
    try {
      await call('select_instance',{id},signal)
      if(signal.aborted) return
      ++generation
      set({selection:id,shared:id,page:'library',tab:'overview',loading:false})
      record('selected',id)
      if(!read().instances.some(row=>row.id===id)) refresh()
    } catch(error) { if(!signal.aborted) set({error}) }
    finally { if(!signal.aborted) set({selecting:false}) }
  }
  function replace(task,patch) {
    const tasks=read().tasks
    if(!tasks.includes(task)) return
    const next={...task,...patch}
    set({tasks:tasks.map(row=>row===task ? next : row)})
    return next
  }
  function acceptRun(task,run) {
    if(task.run?.state==='stopping' && activeRun(run)) run={...run,state:'stopping'}
    const status=activeRun(run)?'pending':run.state==='failed'?'error':'done'
    const updated=replace(task,{run,status,error:run.reason,stopping:false})
    if(updated && status!=='pending') record(run.state,task.id,run.reason,status==='error')
    return updated
  }
  async function start(kind,id,args) {
    if(read().tasks.some(row=>row.kind===kind && row.id===id && row.status==='pending')) return
    const task={kind,id,status:'pending',at:Date.now()}
    const previous=read().tasks.filter(t=>t.kind!==kind||t.id!==id)
    set({tasks:[task,...previous]})
    try {
      const result=await call(kind==='install'?'install_vanilla':'launch_instance',args,signal)
      if(signal.aborted) return
      if(kind==='install') {
        replace(task,{status:'done'})
        refresh()
      } else acceptRun(task,result)
      record(kind,id)
    } catch(error) {
      if(signal.aborted) return
      replace(task,{status:'error',error:error.message})
      record(kind,id,error.message,true)
    }
  }
  async function stop(task) {
    if(!activeRun(task.run) || task.stopping || task.run.state==='stopping') return
    const pending=replace(task,{stopping:true})
    if(!pending) return
    try {
      const run=await call('stop_game',{operationId:task.run.operationId},signal)
      if(signal.aborted) return
      acceptRun(pending,run)
      record('stopGame',task.id)
    } catch(error) {
      if(signal.aborted) return
      replace(pending,{stopping:false,error:error.message})
      record('stopGame',task.id,error.message,true)
    }
  }
  // Tied to the mounted card. A late poll cannot undo a more recent stop.
  function watch() {
    const controller=new AbortController()
    let timer
    async function poll() {
      const pending=read().tasks.filter(row=>activeRun(row.run)&&!row.stopping)
      await Promise.all(pending.map(async task=>{
        try {
          const run=await call('get_game_run',{operationId:task.run.operationId},controller.signal)
          if(!controller.signal.aborted) acceptRun(task,run)
        } catch(error) {
          if(!controller.signal.aborted) replace(task,{error:error.message})
        }
      }))
      if(!controller.signal.aborted) timer=setTimeout(poll,1200)
    }
    void poll()
    return ()=>{controller.abort();clearTimeout(timer)}
  }
  function dispose() {
    lifetime.abort()
    inspections.clear()
  }
  function launch(args) {
    // Re-check the live preference at dispatch, not just the rendered button:
    // another workbench session may already have switched away from offline.
    if (settings) {
      const player = launchPlayer(settings.getSnapshot())
      if (!player || args.username !== player) return
    }
    return start('run',args.id,args)
  }
  return {...model,scan,syncSelection,select,record,refresh,stop,watch,dispose,inspectionFor,
    launch, install:id=>start('install',id,{version:id})}
}
