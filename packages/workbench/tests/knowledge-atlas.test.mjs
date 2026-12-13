import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, mkdtempSync, existsSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { apply } from '../index.js'
import { createLauncher, toolDefinitions } from '../launcher.mjs'

const action = 'get_knowledge_atlas'
const version = '1.20.1'
const earlier = '1.16.5'
const absent = '1.99.99'

function plugin(config) {
  let route
  apply({
    provide() {},
    effect(fn) { fn() },
    webServer: { register(r) { route = r } },
  }, config)
  assert.equal(route.path, '/api/minecraft-launcher')
  assert.equal(route.auth, 'required')
  return async (args = {}, status = 200, role = 'owner') => {
    const body = Buffer.from(JSON.stringify({ action, args }))
    const request = Object.assign(Readable.from([body]), { method: 'POST', headers: { 'content-type': 'application/json' } })
    let code, reply
    await route.handler(request, {
      writeHead(value) { code = value },
      end(text) { reply = JSON.parse(text) },
    }, { principal: { kind: role } })
    assert.equal(code, status, reply.error)
    assert.equal(reply.ok, status === 200)
    return reply.ok ? reply.value.graph : reply.error
  }
}

function fixture(t) {
  const knowledgeRoot = mkdtempSync(join(dirname(fileURLToPath(import.meta.url)), '.atlas-'))
  mkdirSync(join(knowledgeRoot, 'var'))
  const file = join(knowledgeRoot, 'var', 'knowledge.sqlite3')
  const db = new DatabaseSync(file)
  t.after(() => { db.close(); rmSync(knowledgeRoot, { recursive: true, force: true }) })
  db.exec([
    'PRAGMA journal_mode=WAL', 'PRAGMA application_id=0x4d434b42', 'PRAGMA user_version=1',
    'CREATE TABLE active_release(singleton PRIMARY KEY, release_id)',
    'CREATE TABLE scope(release_id, version, PRIMARY KEY(release_id, version))',
    'CREATE TABLE node(release_id, version, id, payload, PRIMARY KEY(release_id, version, id))',
    'CREATE TABLE edge(release_id, version, id, source, target, kind, payload, PRIMARY KEY(release_id, version, id))',
    "INSERT INTO active_release VALUES(1,'current')",
    "INSERT INTO scope VALUES('current','1.20.1'),('current','1.16.5'),('next','1.20.1')",
  ].join(';'))
  const node = db.prepare('INSERT INTO node VALUES(?,?,?,?)')
  const edge = db.prepare('INSERT INTO edge VALUES(?,?,?,?,?,?,?)')
  const common = { revision: 1, source_refs: ['source.test'], locator: 'C:\\private\\secret' }
  function addNode(id, overrides = {}, release = 'current', v = version) {
    const payload = { ...common, id, version: v, kind: 'mechanism', title: id, aliases: ['测试'],
      summary: release + '-' + v, content: '正式正文', entity_refs: ['java:item:minecraft:hopper'], ...overrides }
    node.run(release, v, id, JSON.stringify(payload))
  }
  function addEdge(id, source, target, release = 'current', v = version) {
    const payload = { ...common, id, source, target, kind: 'REFERENCES', version: v, condition: release + '-' + v }
    edge.run(release, v, id, source, target, payload.kind, JSON.stringify(payload))
  }
  return { db, addNode, addEdge, post: plugin({ knowledgeRoot }), knowledgeRoot }
}

test('owner Web reads the active version only, keeps isolated nodes, and follows release changes', async t => {
  const { db, addNode, addEdge, post } = fixture(t)
  for (const [release, v] of [['current', version], ['current', earlier], ['next', version]]) {
    addNode('a', {}, release, v)
    addNode('b', {}, release, v)
    addEdge('ab', 'a', 'b', release, v)
  }
  addNode('isolated')
  const check = (g, release, v, ids) => {
    assert.equal(g.status, 'ok')
    assert.equal(g.partial, false)
    assert.equal(g.releaseId, release)
    assert.deepEqual(g.scope, { edition: 'java', mod_environment: 'vanilla', version: v })
    assert.equal(g.totalNodes, ids.length)
    assert.equal(g.totalEdges, 1)
    assert.deepEqual(g.nodes.map(n => n.id), ids)
    assert.equal(g.nodes[0].summary, release + '-' + v)
    assert.deepEqual(g.nodes[0].entityRefs, ['java:item:minecraft:hopper'])
    assert.equal(g.nodes[0].content, '正式正文')
    assert.deepEqual(g.edges, [{ id: 'ab', source: 'a', target: 'b', relation: 'REFERENCES',
      condition: release + '-' + v, sourceRefs: ['source.test'], revision: 1 }])
    assert.doesNotMatch(JSON.stringify(g), /locator|private|secret/)
  }
  const g = await post()
  assert.deepEqual(new Set(g.versions), new Set([version, earlier]))
  check(g, 'current', version, ['a', 'b', 'isolated'])
  check(await post({ version: earlier }), 'current', earlier, ['a', 'b'])
  const empty = await post({ version: absent })
  assert.equal(empty.status, 'empty')
  assert.equal(empty.scope.version, absent)
  assert.deepEqual(empty.nodes, [])
  assert.deepEqual(empty.edges, [])
  db.exec("UPDATE active_release SET release_id='next'")
  check(await post(), 'next', version, ['a', 'b'])
  assert.equal((await post({ version: earlier })).status, 'empty')
})

test('Web-only action: rejects non-owners, overrides and invalid versions; no writes on missing database', async t => {
  const { post, knowledgeRoot, db } = fixture(t)
  assert.equal(toolDefinitions.some(tool => tool.name === action), false)
  await assert.rejects(createLauncher({ knowledgeRoot })(action, {}), /未知操作/)
  await post({}, 403, 'guest')
  for (const args of [{ db: 'x' }, { releaseId: 'old' }, { sql: 'SELECT 1' }, { id: 'x' },
    { version: 'x/../y' }, { version: true }, { version: '1.20.1 OR 1=1' }]) await post(args, 400)
  const missing = join(knowledgeRoot, 'not-created')
  assert.match(await plugin({ knowledgeRoot: missing })({}, 400), /无法读取知识星图/)
  assert.equal(existsSync(missing), false)
  db.exec('PRAGMA application_id=0')
  assert.match(await post({}, 400), /无法读取知识星图/)
})

test('skips invalid, oversized or path-bearing rows and suppresses dangling edges, never falls back', async t => {
  const { addNode, addEdge, post } = fixture(t)
  addNode('a')
  addNode('b')
  addNode('cross', { version: earlier })
  addNode('big', { content: 'Z'.repeat(17000) })
  addNode('bad', { title: 'E:\\private\\data' })
  addNode('secret', { source_refs: ['file:///C:/private'] })
  addNode('other', {}, 'current', earlier)
  addEdge('ok', 'a', 'b')
  addEdge('cross', 'a', 'cross')
  addEdge('absent', 'a', 'other')
  const g = await post()
  assert.equal(g.status, 'partial')
  assert.equal(g.partial, true)
  assert.ok(g.reason)
  assert.deepEqual([g.totalNodes, g.totalEdges], [6, 3])
  assert.deepEqual(g.nodes.map(n => n.id), ['a', 'b'])
  assert.deepEqual(g.edges.map(e => e.id), ['ok'])
  assert.doesNotMatch(JSON.stringify(g), /private|secret|file:\/\//)
})

test('large graph is truncated deterministically; relationships never point outside returned nodes', async t => {
  const { db, addNode, addEdge, post } = fixture(t)
  db.exec('BEGIN')
  for (let i = 0; i < 4100; i++) addNode('n' + String(i).padStart(4, '0'))
  addEdge('inside', 'n0000', 'n0001')
  addEdge('outside', 'n0000', 'n4099')
  db.exec('COMMIT')
  const g = await post()
  assert.equal(g.partial, true)
  assert.equal(g.totalNodes, 4100)
  assert.equal(g.nodes.length, 4096)
  assert.equal(g.nodes.at(-1).id, 'n4095')
  assert.equal(g.totalEdges, 2)
  assert.deepEqual(g.edges.map(e => e.id), ['inside'])
})

// Opt-in installed profile data, read only, no server or game launch.
const root = process.env.MC_LINK_TEST_ROOT
const knowledgeRoot = process.env.DMCS_KNOWLEDGE_ROOT || (root && join(root, 'knowledge', 'mechanisms'))
const recipeRoot = process.env.DMCS_RECIPE_ROOT || (root && join(root, 'knowledge', 'recipes'))
const projects = { root, knowledgeRoot, recipeRoot }
test('installed owner POST equals active graph for both versions and serves no fallback', { skip: !root }, async () => {
  const post = plugin(projects)
  const db = new DatabaseSync(join(knowledgeRoot, 'var', 'knowledge.sqlite3'), { readOnly: true })
  try {
    const release = db.prepare('SELECT release_id FROM active_release WHERE singleton=1').get().release_id
    for (const v of [version, earlier, absent]) {
      const g = await post(v === version ? {} : { version: v })
      const nodes = db.prepare('SELECT id FROM node WHERE release_id=? AND version=? ORDER BY id').all(release, v)
      const edges = db.prepare('SELECT id,source,target,kind FROM edge WHERE release_id=? AND version=? ORDER BY id').all(release, v)
      assert.equal(g.releaseId, release)
      assert.equal(g.scope.version, v)
      assert.equal(g.status, v === absent ? 'empty' : 'ok')
      assert.deepEqual(g.nodes.map(n => n.id), nodes.map(n => n.id))
      assert.deepEqual(g.edges.map(e => [e.id, e.source, e.target, e.relation]), edges.map(e => [e.id, e.source, e.target, e.kind]))
      assert.doesNotMatch(JSON.stringify(g), /[a-z]:[\\/]|"locator":/i)
    }
  } finally { db.close() }
})
