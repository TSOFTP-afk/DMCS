import assert from 'node:assert/strict'
import test from 'node:test'
import {createSession, launchPlayer, preferences} from '../ui/state.js'
import {createLauncher, toolDefinitions} from '../launcher.mjs'

function localPrefs(t, extra={}) {
  const old = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  let stored = JSON.stringify({profiles:['Demo','Alex'], player:'Demo', pclRoot:'D:\\PCL', ...extra})
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    getItem:()=>stored, setItem:(_,v)=>{stored=v},
  }})
  t.after(()=>{
    if(old) Object.defineProperty(globalThis,'localStorage',old)
    else delete globalThis.localStorage
  })
  return preferences()
}

test('account mode defaults to offline for old preferences and preserves profiles across reloads',t=>{
  const prefs=localPrefs(t)
  assert.equal(prefs.getSnapshot().accountMode,'offline')
  assert.equal(launchPlayer(prefs.getSnapshot()),'Demo')
  prefs.save({accountMode:'microsoft'})
  const restored=preferences()
  const value=restored.getSnapshot()
  assert.equal(value.accountMode,'microsoft')
  assert.equal(value.player,'Demo')
  assert.deepEqual(value.profiles,['Demo','Alex'])
  assert.equal(value.pclRoot,'D:\\PCL')
  assert.equal(launchPlayer(value),'')
  restored.save({accountMode:'offline'})
  assert.equal(launchPlayer(preferences().getSnapshot()),'Demo')
})

test('unconnected Microsoft mode blocks launches in all sessions but allows stopping an existing game',async t=>{
  const prefs=localPrefs(t)
  const calls=[]
  const api=async (op,args)=>{
    calls.push({op,args})
    return {state:op==='stop_game'?'stopped':'running',operationId:'fixture'}
  }
  const a=createSession(api,prefs), b=createSession(api,prefs)
  const args={id:'test',username:'Demo'}
  await a.launch(args)
  assert.deepEqual(calls,[{op:'launch_instance',args}])
  prefs.save({accountMode:'microsoft'})
  await a.launch({...args,id:'different'})
  await b.launch(args)
  assert.equal(calls.length,1)
  assert.equal(b.getSnapshot().tasks.length,0)
  await a.stop(a.getSnapshot().tasks[0])
  assert.deepEqual(calls[1],{op:'stop_game',args:{operationId:'fixture'}})
  prefs.save({accountMode:'offline',player:'Alex'})
  await b.launch(args) // stale button from the previous profile
  assert.equal(calls.length,2)
  await b.launch({...args,username:'Alex'})
  assert.deepEqual(calls[2],{op:'launch_instance',args:{id:'test',username:'Alex'}})
  a.dispose();b.dispose()
})

test('no fake Microsoft profile, token forwarding or new account API',async t=>{
  const prefs=localPrefs(t,{accountMode:'microsoft',profiles:[],player:'Fake',accessToken:'unused'})
  assert.equal(launchPlayer(prefs.getSnapshot()),'')
  assert.ok(!Object.hasOwn(prefs.getSnapshot(),'accessToken'))
  prefs.save({accountMode:'offline'})
  assert.equal(launchPlayer(prefs.getSnapshot()),'')
  assert.ok(!toolDefinitions.some(tool=>/account|microsoft|login/i.test(tool.name)))
  for(const web of [false,true]) {
    const call=createLauncher({}, {web})
    await assert.rejects(call('set_account_mode',{mode:'microsoft'}))
    for (const extra of [{authMode:'microsoft'},{accessToken:'unused'}]) {
      await assert.rejects(call('launch_instance',{username:'Demo',...extra}),/不支持的参数/)
    }
  }
})
