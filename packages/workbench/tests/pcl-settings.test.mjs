import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, linkSync, rmSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Readable } from 'node:stream'
import { apply } from '../index.js'
import { createLauncher, toolDefinitions } from '../launcher.mjs'
import { preferences } from '../ui/state.js'

const action = 'preview_pcl_settings'
function fixture(t) {
  const root = mkdtempSync(join(dirname(fileURLToPath(import.meta.url)), '.pcl-preview-'))
  t.after(() => rmSync(root, {force:true, recursive:true}))
  mkdirSync(join(root,'PCL'))
  const file = join(root, 'PCL', 'Setup.ini')
  let service, route
  apply({
    provide(name, value) { service = value },
    effect(fn) { fn() },
    webServer: { register(value) { route = value } },
  }, {root})
  const post = async (args, status=200, role='owner') => {
    const body = Buffer.from(JSON.stringify({action, args}))
    const request = Object.assign(Readable.from([body]), {method:'POST', headers:{'content-type':'application/json'}})
    let code, response
    await route.handler(request, {
      writeHead(value, headers) { code=value; assert.equal(headers['cache-control'],'no-store') },
      end(text) { response = JSON.parse(text) },
    }, {principal:{kind:role}})
    assert.equal(code, status)
    assert.equal(response.ok, status===200)
    return response.ok ? response.value : response.error
  }
  return {root,file,post,service}
}

test('PCL preview: only owner POST, not launcher tools, MCP or shared service', async t => {
  const {root,post,service} = fixture(t)
  assert.ok(!toolDefinitions.some(tool=>tool.name===action))
  await assert.rejects(service.invoke(action,{root}))
  for (const web of [true,false]) await assert.rejects(createLauncher({root},{web})(action,{root}))
  await post({root},403,'guest')
  for (const args of [null, [], {}, {workspace:false}, {root, arbitrary:'abc'}, {root, workspace:true},
    {root:'..'}, {root:'\\\\server\\drive'}, {root:'//server/path'}, {root:'\\\\?\\C:\\folder'},
    {root:root+'/foo/..'}, {root:root+'/./'}, {root:root+'/file:stream'}, {root:root+'/.minecraft'},
    {root:root+'/versions/abc'}, {root:root+'/nul'}, {root:root+'\0'}, {root:root+'x'.repeat(1024)}]) {
    const message = await post(args,400)
    assert.ok(!message.includes(root))
  }
})

test('PCL preview: read only approved names, isolation and window settings, no profile or token output', async t => {
  const {root,file,post} = fixture(t)
  const contents = [
    '\ufeffLoginLegacyName:Alex¨Alex¨测试玩家¨bad@example.net¨bad name¨Steve',
    'LoginMsJson:{"Account":"DoNotReturn"}',
    'CacheMsV2Access:'+'DoNotReturn'.repeat(600),
    'CacheMsV2ProfileJson:{"name":"Hidden"}',
    'Email:private@example.net', 'LoginAuthUsername:Hidden', 'LoginAuthPass:DoNotReturn',
    'CacheMsName:OldName', 'CacheMsV2Name:ModernName¨OldName¨12345678901234567¨bad@example.net',
    'LaunchArgumentIndie:0', 'LaunchArgumentIndieV2:3', 'LaunchArgumentWindowType:3',
    'LaunchArgumentWindowWidth:854', 'LaunchArgumentWindowHeight:480',
    'WindowWidth:940','WindowHeight:620',
  ].join('\r\n')
  writeFileSync(file,contents)
  const expected = {root,offline:['Alex','测试玩家','Steve'],microsoft:['ModernName','OldName'],
    isolation:3,windowMode:3,gameSize:[854,480],launcherSize:[940,620]}
  assert.deepEqual(await post({workspace:true}),expected)
  assert.deepEqual(await post({root:root+'/'}),expected)
  writeFileSync(file,'LoginLegacyName:\nLaunchArgumentIndie:1\nCacheMsName:anonymous@example.net\nWindowWidth:secret')
  assert.deepEqual(await post({root}),{root,offline:[],microsoft:[],isolation:1,windowMode:null,gameSize:null,launcherSize:null})
})

test('PCL preview rejects missing, unrelated, oversized and linked files and directories', async t => {
  const {root,file,post} = fixture(t)
  await post({root},400)
  writeFileSync(file,'VersionArgumentIndieV2:True\nLoginMsJson:DoNotReturn')
  await post({root},400)
  writeFileSync(file,'LaunchArgumentIndie:1\n'+'x'.repeat(512*1024))
  await post({root},400)
  writeFileSync(file,'LaunchArgumentIndie:1')
  const link = join(root,'redirected')
  symlinkSync(join(root,'PCL'), join(root,'redirected'), 'junction')
  const elsewhere=join(root,'temp')
  mkdirSync(elsewhere)
  symlinkSync(link,join(elsewhere,'PCL'),'junction')
  await post({root:elsewhere},400)
  linkSync(file,join(root,'copy.ini'))
  await post({root},400)
})

test('PCL folder survives reopening, optional unlink keeps existing local profile intact', t => {
  let data=JSON.stringify({profiles:['Demo'],player:'Demo'})
  const before=Object.getOwnPropertyDescriptor(globalThis,'localStorage')
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:()=>data,setItem:(k,v)=>{data=v}}})
  t.after(()=>{if(before)Object.defineProperty(globalThis,'localStorage',before);else delete globalThis.localStorage})
  assert.equal(preferences().getSnapshot().pclRoot,'')
  preferences().save({pclRoot:'D:\\Games'})
  assert.equal(preferences().getSnapshot().pclRoot,'D:\\Games')
  preferences().save({pclRoot:''})
  const prefs=preferences().getSnapshot()
  assert.equal(prefs.pclRoot,'')
  assert.equal(prefs.player,'Demo')
  assert.deepEqual(prefs.profiles,['Demo'])
})
