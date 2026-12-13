import test from 'node:test'
import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { createSceneDeck, gallery, paintSky } from '../ui/scenes/gallery.js'
import { burstPoints, createSkyEffects, createSurprisePicker } from '../ui/sky-effects.js'
import { createSession } from '../ui/state.js'

const rows = ids => ids.map(id => ({ id }))
const kinds = ['scene', 'meteors', 'fireworks']

test('each shuffled set uses every scene once and avoids a repeat across sets', () => {
  const n = gallery.length
  const ids = Array.from({length:n}, (_, i) => 'world-' + i)
  // Force the next shuffle to put the previous final scene at the front.
  let roll = 1 - Number.EPSILON
  const deal = createSceneDeck(() => roll)
  const first = [...deal(rows(ids)).values()]
  roll = 0
  const second = [...deal(rows(ids.map(id => id + '-new'))).values()]
  assert.deepEqual(new Set(first), new Set(gallery))
  assert.deepEqual(new Set(second), new Set(gallery))
  assert.notEqual(first.at(-1), second[0])
  assert.notDeepEqual(first, [...createSceneDeck(() => 0)(rows(ids)).values()])
})

test('assignments follow instance IDs through reorder, addition and temporary absence', () => {
  const deal = createSceneDeck(() => .5)
  const first = deal(rows(['A', 'B']))
  const changed = deal(rows(['B', 'C']))
  assert.deepEqual([...changed.keys()], ['B', 'C'])
  const restored = deal(rows(['C', 'B', 'A']))
  assert.equal(restored.get('A'), first.get('A'))
  assert.equal(restored.get('B'), first.get('B'))
  assert.equal(restored.get('C'), changed.get('C'))
  assert.equal(new Set(restored.values()).size, 3)
})

test('selecting another instance and rescanning a session keeps its scene assignments', async t => {
  let shared = 'A', ids = ['A', 'B']
  const model = createSession((action, args) => {
    if (action === 'list_instances') return { instances: rows(ids) }
    if (action === 'select_instance') shared = args.id
    return { id: shared }
  })
  t.after(() => model.dispose())
  const { signal } = new AbortController()
  await model.scan(signal)
  const before = new Map(model.getSnapshot().scenes)
  assert.equal(before.size, ids.length)
  await model.select('B')
  ids = ['B', 'A', 'C']
  await model.scan(signal)
  const { selection, scenes } = model.getSnapshot()
  assert.equal(selection, 'B')
  for (const [id, scene] of before) assert.equal(scenes.get(id), scene)
  assert.ok(gallery.includes(scenes.get('C')))
})

test('three clicks reveal all surprises in shuffled order without adjacent repeats', () => {
  let roll, last
  const pick = createSurprisePicker(() => roll)
  const orders = new Set()
  for (roll of [.99, 0, .5, 0, .99, .5]) {
    const batch = kinds.map(() => pick())
    assert.deepEqual(new Set(batch), new Set(kinds))
    assert.notEqual(batch[0], last)
    last = batch.at(-1)
    orders.add(batch.join(','))
  }
  assert.ok(orders.size > 1)
})

test('each scene has a distinct, finite firework silhouette', () => {
  const patterns = new Set()
  for (const {burst} of gallery) {
    const points = burstPoints(burst)
    assert.ok(points.length && points.every(([x,y]) => Number.isFinite(x) && Number.isFinite(y)), burst)
    patterns.add(JSON.stringify(points))
  }
  assert.equal(patterns.size, gallery.length)
})

test('panoramas have distinct geometry, valid tiles and visible click effects even in still frames', () => {
  const shapes = new Set()
  for (const scene of gallery) {
    const calls = []
    function record(x, y, width, height, color, alpha = 1) {
      assert.ok([x,y,width,height,alpha].every(Number.isFinite), scene.id)
      assert.ok(color, scene.id)
      if (alpha>0 && x<336 && y<100 && x+width>0 && y+height>0) calls.push([x,y,width,height])
    }
    const context = {
      createLinearGradient: () => ({ addColorStop() {} }),
      fillRect(...coords) { record(...coords, this.fillStyle) },
    }
    for (const small of [false, true]) {
      calls.length = 0
      paintSky({width:small ? 20 : 336, height:small ? 20 : 100, getContext:() => context}, scene, small)
      assert.ok(calls.length > 1, scene.id)
      if (!small) shapes.add(JSON.stringify(calls))
    }
    const pen = {block:record, glint:(x,y,r,color,a) => record(x,y,r,r,color,a)}
    function render(time, progress) {
      calls.length = 0
      scene.animate(pen, time, progress)
      if (progress !== undefined) scene.interact?.(pen, progress, 226, 32)
      assert.ok(calls.length, scene.id)
      return calls
    }
    const idle = render(0).slice()
    assert.notDeepEqual(render(0,.5), idle, scene.id)
    for (let i=0; i<=12; i++) render(i/4, i/12)
  }
  assert.equal(shapes.size, gallery.length)
})

test('effects render stills without scheduling frames and stop on hide or disposal', t => {
  let frame, disconnected = false, progress
  const doc = new EventTarget()
  const globals = {
    document: doc,
    IntersectionObserver: class {
      constructor(callback) { this.observe = () => callback([{isIntersecting:true}]) }
      disconnect() { disconnected = true }
    },
    requestAnimationFrame(callback) { frame = callback; return 1 },
    cancelAnimationFrame(id) { if (id === 1) frame = undefined },
  }
  for (const [key, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, {value, configurable:true})
    t.after(() => original ? Object.defineProperty(globalThis, key, original) : delete globalThis[key])
  }
  const calls = []
  const canvas = {width:336, height:100, getContext:() => ({
    clearRect() { calls.length = 0 },
    fillRect(...args) { calls.push(args) },
  })}
  for (const scene of gallery) {
    const layer = createSkyEffects(canvas, scene)
    try {
      layer.enable(false)
      const idle = JSON.stringify(calls)
      const expected = new Set(kinds.map(kind => {
        layer.play(kind)
        return JSON.stringify(calls)
      }))
      assert.equal(expected.size, kinds.length, scene.id)
      assert.ok(!expected.has(idle), scene.id)
      for (let i=0; i<kinds.length; i++) {
        layer.surprise()
        assert.ok(expected.delete(JSON.stringify(calls)), scene.id)
        assert.equal(frame, undefined)
      }
    } finally {
      layer.dispose()
    }
  }
  disconnected = false
  const effects = createSkyEffects(canvas, {...gallery[0], animate(_,t,u) { progress = u }})
  effects.enable(false)
  effects.play('scene')
  assert.equal(progress, .5)
  assert.equal(frame, undefined)
  effects.enable(true)
  effects.play('scene')
  frame(performance.now()+50)
  assert.ok(progress>0 && progress<.5)
  doc.hidden = true
  doc.dispatchEvent(new Event('visibilitychange'))
  assert.equal(frame, undefined)
  doc.hidden = false
  doc.dispatchEvent(new Event('visibilitychange'))
  assert.equal(typeof frame, 'function')
  effects.dispose()
  assert.equal(getEventListeners(doc,'visibilitychange').length, 0)
  assert.ok(disconnected)
  assert.equal(frame, undefined)
})
