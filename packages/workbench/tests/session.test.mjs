import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as settle } from 'node:timers/promises'
import { activeRun, createSession, isName, preferences } from '../ui/state.js'

// Each simulated host request settles only when the test chooses, including after
// cancellation. No fetch, game directory, or wall-clock polling required.
function fixture(t) {
  const requests = []
  const model = createSession((action, args, signal) => {
    const deferred = Promise.withResolvers()
    requests.push({ action, args, signal, ...deferred })
    return deferred.promise
  })
  t.after(() => model.dispose())
  function take(action, args = {}) {
    const request = requests.shift()
    assert.equal(request?.action, action)
    assert.deepEqual(request.args, args)
    return request
  }
  function scan() {
    const controller = new AbortController()
    const done = model.scan(controller.signal)
    const list = take('list_instances')
    const shared = take('get_selection')
    return {
      done, list, shared, controller,
      finish(ids, id) {
        list.resolve({ instances: ids.map(id => ({ id })) })
        shared.resolve({ id })
        return done
      },
    }
  }
  function poll(operationId) {
    const unwatch = model.watch()
    t.after(unwatch)
    const request = take('get_game_run', { operationId })
    return { ...request, unwatch }
  }
  return { model, read: model.getSnapshot, requests, take, scan, poll }
}

test('A → B → A keeps each view and local selection while refreshing the shared selection', async t => {
  const a = fixture(t)
  const b = fixture(t)
  const ids = ['first', 'second']
  await a.scan().finish(ids, 'second')
  a.model.set({ page: 'library', tab: 'mods', filter: 'sec' })
  const late = a.scan()
  await b.scan().finish(ids, 'second')
  const change = b.model.select('first')
  b.take('select_instance', { id: 'first' }).resolve({ id: 'first' })
  await change
  b.model.set({ page: 'downloads' })
  const bSnapshot = b.read()
  await late.finish(ids, 'second')
  assert.equal(b.read(), bSnapshot)
  await a.scan().finish(ids, 'first')
  const { selection, shared, tab, filter, records } = a.read()
  assert.deepEqual({ selection, shared, tab, filter, records }, {
    selection: 'second', shared: 'first', tab: 'mods', filter: 'sec', records: [],
  })
  assert.equal(b.read().selection, 'first')
  assert.equal(b.read().page, 'downloads')
  assert.deepEqual(b.read().records.map(r => r.id), ['first'])
  assert.equal(a.requests.length, 0)
  await a.scan().finish(['first'], 'first')
  assert.equal(a.read().selection, 'first')
  await a.scan().finish([], null)
  assert.equal(a.read().selection, null)
})

test('a new scan, cancellation, or explicit selection supersedes late scan results', async t => {
  const { model, read, scan, take, requests } = fixture(t)
  const stale = scan()
  await scan().finish(['a', 'b'], null)
  assert.equal(read().selection, 'a')
  stale.list.reject(new Error('stale'))
  stale.shared.resolve({ id: null })
  await stale.done
  assert.equal(read().loadError, null)
  const cancelled = scan()
  cancelled.controller.abort()
  assert.ok(cancelled.list.signal.aborted && cancelled.shared.signal.aborted)
  await cancelled.finish(['other'], 'other')
  assert.equal(read().selection, 'a')
  const late = scan()
  const change = model.select('b')
  await model.select('a')
  take('select_instance', { id: 'b' }).resolve({ id: 'b' })
  await change
  await late.finish(['a'], 'a')
  assert.equal(read().selection, 'b')
  assert.equal(read().shared, 'b')
  assert.equal(read().loading, false)
  assert.equal(requests.length, 0)
})

test('selection and scan failures keep the last usable inventory and allow retry', async t => {
  const { read, scan, model, take } = fixture(t)
  await scan().finish(['a', 'b'], 'b')
  const select = model.select('a')
  take('select_instance', { id: 'a' }).reject(new Error('missing'))
  await select
  assert.equal(read().error.message, 'missing')
  assert.equal(read().selecting, false)
  assert.equal(read().selection, 'b')
  assert.equal(read().records.length, 0)
  const next = scan()
  next.list.reject(new Error('offline'))
  next.shared.resolve({ id: null })
  await next.done
  assert.equal(read().loadError.message, 'offline')
  assert.equal(read().loading, false)
  assert.equal(read().instances.length, 2)
  await scan().finish(['a'], 'a')
  assert.equal(read().loadError, null)
  assert.equal(read().selection, 'a')
})

test('installation survives navigation, suppresses duplicates, and refreshes only on success', async t => {
  const { model, read, take, requests } = fixture(t)
  const version = '1.20.1'
  const install = model.install(version)
  await model.install(version)
  const first = take('install_vanilla', { version })
  assert.equal(requests.length, 0)
  model.set({ page: 'settings', open: false })
  assert.equal(first.signal.aborted, false)
  first.reject(new Error('unavailable'))
  await install
  assert.equal(read().tasks[0].status, 'error')
  assert.equal(read().records[0].detail, 'unavailable')
  assert.equal(read().revision, 0)
  const retry = model.install(version)
  take('install_vanilla', { version }).resolve({ status: 'installed' })
  await retry
  model.set({ open: true })
  assert.equal(read().page, 'settings')
  assert.deepEqual(read().tasks.map(t => t.status), ['done'])
  assert.deepEqual(read().records.map(r => r.error), [false, true])
  assert.equal(read().revision, 1)
})

const launch = { id: 'first', username: 'Steve', memoryMiB: 2048 }
const run = { instanceId: launch.id, operationId: 'run-1', state: 'running' }

test('launch, close, reopen and stop track the original operation despite late polls', async t => {
  const { model, read, take, poll, requests } = fixture(t)
  const started = model.launch(launch)
  await model.launch(launch)
  const start = take('launch_instance', launch)
  assert.equal(requests.length, 0)
  model.set({ page: 'downloads', open: false })
  start.resolve({ ...run, state: 'queued' })
  await started
  assert.equal(read().tasks[0].status, 'pending')
  model.set({ open: true })
  const old = poll(run.operationId)
  old.unwatch()
  assert.ok(old.signal.aborted)
  const current = poll(run.operationId)
  current.resolve(run)
  old.resolve({ ...run, state: 'failed' })
  await settle()
  current.unwatch()
  assert.equal(read().tasks[0].run.state, 'running')
  const late = poll(run.operationId)
  const task = read().tasks[0]
  const stopping = model.stop(task)
  await model.stop(task)
  const stop = take('stop_game', { operationId: run.operationId })
  assert.equal(requests.length, 0)
  model.set({ page: 'library', selection: 'other', open: false })
  stop.resolve({ ...run, state: 'stopping' })
  await stopping
  late.resolve(run)
  await settle()
  late.unwatch()
  assert.equal(read().tasks[0].run.state, 'stopping')
  model.set({ open: true })
  // The worker may still report running after stop_game accepted the request.
  const delayed = poll(run.operationId)
  delayed.resolve(run)
  await settle()
  delayed.unwatch()
  assert.equal(read().tasks[0].run.state, 'stopping')
  const final = poll(run.operationId)
  final.resolve({ ...run, state: 'stopped' })
  await settle()
  final.unwatch()
  assert.equal(read().tasks[0].status, 'done')
  assert.equal(activeRun(read().tasks[0].run), false)
  assert.equal(read().selection, 'other')
  assert.deepEqual(read().records.map(r => [r.label, r.id]), [
    ['stopped', 'first'], ['stopGame', 'first'], ['run', 'first'],
  ])
})

test('launch retry and transient poll/stop errors keep the operation reachable until failure', async t => {
  const { model, read, take, poll } = fixture(t)
  const failed = model.launch(launch)
  take('launch_instance', launch).reject(new Error('no Java'))
  await failed
  assert.equal(read().tasks[0].status, 'error')
  assert.equal(read().tasks[0].error, 'no Java')
  const retried = model.launch(launch)
  take('launch_instance', launch).resolve({ ...run, state: 'preparing' })
  await retried
  const check = poll(run.operationId)
  check.reject(new Error('offline'))
  await settle()
  check.unwatch()
  assert.equal(read().tasks[0].error, 'offline')
  const stop = model.stop(read().tasks[0])
  take('stop_game', { operationId: run.operationId }).reject(new Error('busy'))
  await stop
  assert.equal(read().tasks[0].stopping, false)
  assert.equal(read().tasks[0].error, 'busy')
  assert.equal(read().tasks[0].status, 'pending')
  const last = poll(run.operationId)
  last.resolve({ ...run, state: 'failed', reason: 'worker exited' })
  await settle()
  last.unwatch()
  assert.deepEqual(read().tasks.map(t => [t.status, t.error]), [['error', 'worker exited']])
  assert.equal(read().records[0].error, true)
})

test('disposing the session aborts pending commands and ignores late successes and failures', async t => {
  const { model, read, take } = fixture(t)
  const started = model.launch(launch)
  take('launch_instance', launch).resolve(run)
  await started
  const operations = [
    model.stop(read().tasks[0]),
    model.select('other'),
    model.install('1.20.1'),
    model.launch({ ...launch, id: 'other' }),
  ]
  const stopping = take('stop_game', { operationId: run.operationId })
  const selecting = take('select_instance', { id: 'other' })
  const installing = take('install_vanilla', { version: '1.20.1' })
  const launching = take('launch_instance', { ...launch, id: 'other' })
  model.dispose()
  const disposed = read()
  for (const request of [stopping, selecting, installing, launching]) assert.ok(request.signal.aborted)
  stopping.resolve({ ...run, state: 'stopped' })
  selecting.reject(new Error('cancelled'))
  installing.resolve({ status: 'installed' })
  launching.reject(new Error('cancelled'))
  await Promise.all(operations)
  assert.equal(read(), disposed)
})

function localStorageStub(t, text) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const storage = {
    getItem: () => text,
    setItem: (_, value) => { text = value },
  }
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true })
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original)
    else delete globalThis.localStorage
  })
  return storage
}

test('local preferences validate offline names and restore favorites, defaults and overrides', t => {
  localStorageStub(t, JSON.stringify({ profiles: ['Alex_42', '??', 1], player: '??', motion: 'unknown' }))
  assert.equal(isName('a'.repeat(16)), true)
  assert.equal(isName('a'.repeat(17)), false)
  const prefs = preferences()
  assert.deepEqual(prefs.getSnapshot().profiles, ['Alex_42'])
  assert.equal(prefs.getSnapshot().player, '')
  assert.equal(prefs.getSnapshot().motion, 'full')
  prefs.save({ favorites: ['first'], player: 'Alex_42', motion: 'off', memory: 4096, overrides: { first: { memory: 2048 } } })
  assert.deepEqual(preferences().getSnapshot(), prefs.getSnapshot())
})

test('malformed local storage and quota failure keep preferences usable in memory', t => {
  const storage = localStorageStub(t, '{')
  const prefs = preferences()
  assert.deepEqual(prefs.getSnapshot().favorites, [])
  const write = storage.setItem
  storage.setItem = () => { throw new Error('quota') }
  prefs.save({ favorites: ['first'] })
  assert.equal(prefs.getSnapshot().storageError, true)
  assert.deepEqual(prefs.getSnapshot().favorites, ['first'])
  storage.setItem = write
  prefs.save({ motion: 'ui' })
  assert.equal(prefs.getSnapshot().storageError, false)
  assert.deepEqual(preferences().getSnapshot().favorites, ['first'])
})

test('inspection memory survives collapse and navigation but is isolated by session, instance and version', t => {
  const a = fixture(t).model
  const b = fixture(t).model
  const instance = {id:'A', gameVersion:'1.20.1'}
  const memory = a.inspectionFor(instance)
  memory.knowledge = {query:'漏斗', recipeId:'minecraft:hopper'}
  memory.layouts.set('knowledge', {saved:new Map([['hopper', {x:1,y:2}]])})
  a.set({open:false})
  a.set({page:'activity'})
  a.set({open:true, page:'library'})
  assert.equal(a.inspectionFor({...instance}), memory)
  assert.equal(memory.knowledge.query, '漏斗')
  for (const other of [
    b.inspectionFor(instance),
    a.inspectionFor({...instance,id:'B'}),
    a.inspectionFor({...instance,gameVersion:'1.21.1'}),
  ]) {
    assert.equal(other.knowledge, null)
    assert.equal(other.layouts.size, 0)
  }
  a.dispose()
  assert.notEqual(a.inspectionFor(instance), memory)
})
