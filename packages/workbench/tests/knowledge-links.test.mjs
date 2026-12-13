import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { indexRecipes, indexSources, joinIndex, linkedNodes, recipeLinks } from '../knowledge-links.mjs'
import { rustTool } from '../paths.mjs'
import { createLauncher } from '../launcher.mjs'
import { apply } from '../index.js'

const version = '1.20.1'
const raw = 'java:item:minecraft:raw_iron'
const iron = 'java:item:minecraft:iron_ingot'
const node = (id, ...refs) => ({ id, version, entity_refs: refs, source_refs: ['source.test'] })
const recipe = {
  id: 'minecraft:iron_ingot_from_smelting_raw_iron',
  scope: { version, bundle: false }, serializer: 'minecraft:smelting', station: 'smelting',
  result: { kind: 'fixed', item: 'minecraft:iron_ingot' },
  ingredients: [{ alternatives: [
    { item: 'minecraft:raw_iron', items: ['minecraft:raw_iron'] },
    { tag: 'test:ores', items: ['minecraft:raw_iron', 'test:raw_iron'] },
  ] }],
  evidence: { edition: 'java', version: '1.20', path: 'test.json', sha256: 'a'.repeat(64) },
}

test('join only identical registries and IDs, deduplicate tag members, retain inherited evidence', () => {
  const index = indexRecipes([recipe], version)
  const r = joinIndex(index, [
    node('y', raw, raw), node('z', 'java:item:test:raw_iron'), node('x', iron),
    node('coal.fuel', 'java:item:minecraft:coal'), node('block', 'java:block:minecraft:raw_iron'),
    node('other', 'java:item:other:raw_iron'), { ...node('old', raw), version: '1.16.5' },
    { ...node('unverified', raw), source_refs: [] },
  ])
  assert.deepEqual(r.links.map(x => [x.node_id, x.kind]), [
    ['x', 'recipe_output'], ['y', 'recipe_ingredient'], ['z', 'recipe_ingredient'],
  ])
  assert.equal(r.recipes[recipe.id].evidence.version, '1.20')
  const dynamic = indexRecipes([{ ...recipe, result: { kind: 'code_defined' } }], version)
  assert.equal(joinIndex(dynamic, [node('x', iron)]).total, 0)
})

test('reject other effective versions, non-default packs, duplicates and unproven recipes', () => {
  assert.throws(() => indexRecipes([recipe], '1.20.2'))
  assert.throws(() => indexRecipes([{ ...recipe, scope: { version, bundle: false, packs: ['x'] } }], version))
  assert.throws(() => indexRecipes([recipe, recipe], version))
  assert.throws(() => indexRecipes([{ ...recipe, evidence: null }], version))
})

test('forward and reverse joins agree, pin by release AND version, page without duplication', () => {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec('CREATE TABLE node(release_id,version,id,payload);CREATE TABLE node_entity(release_id,version,entity_id,node_id);' +
      'CREATE TABLE node_evidence(release_id,version,node_id,evidence_id);CREATE TABLE evidence(release_id,payload)')
    const nodes = [node('raw', raw), node('mechanism.processing.smelting'), node('mechanism.processing.blasting', raw)]
    const entries = nodes.map(n => ['current', n])
    entries.push(['old', node('wrongRelease', raw)], ['current', { ...node('wrongVersion', raw), version: '1.16.5' }])
    for (const [release, n] of entries) {
      db.prepare('INSERT INTO node VALUES(?,?,?,?)').run(release, n.version, n.id, JSON.stringify(n))
      for (const ref of n.entity_refs) db.prepare('INSERT INTO node_entity VALUES(?,?,?,?)').run(release, n.version, ref, n.id)
    }
    const index = indexRecipes([recipe], version)
    const forward = joinIndex(index, nodes)
    const reverseNodes = linkedNodes(db, index, 'current')
    assert.deepEqual(forward.links.map(x => x.kind), ['recipe_ingredient', 'recipe_serializer'])
    assert.deepEqual(forward.links, joinIndex(index, reverseNodes).links)
    const a = joinIndex(index, nodes, { linkLimit: 1 })
    const b = joinIndex(index, nodes, { linkLimit: 1, linkOffset: 1 })
    assert.equal(a.has_more, true)
    assert.equal(b.has_more, false)
    assert.deepEqual([...a.links, ...b.links], forward.links)
    assert.equal(linkedNodes(db, index, 'missing').length, 0)
  } finally { db.close() }
})

test('direct citation requires correct file path, same version and content digest', () => {
  const index = indexRecipes([recipe], version)
  const src = { id: 'source.test', source_version: version, sha256: recipe.evidence.sha256,
    locator: 'baseline/' + recipe.evidence.path, kind: 'game_data' }
  const evidenceOnly = node('mechanism.processing.example')
  for (const invalid of [{ locator: 'wrong.json' }, { sha256: 'b'.repeat(64) }, { source_version: '1.16.5' }]) {
    indexSources(index, [{ ...src, ...invalid }])
    assert.equal(joinIndex(index, [evidenceOnly]).total, 0)
  }
  indexSources(index, [src])
  assert.equal(joinIndex(index, [evidenceOnly]).links[0].kind, 'recipe_source')
})

test('block-item exceptions require an explicit, versioned registration', () => {
  const hopper = { ...recipe, result: { kind: 'fixed', item: 'minecraft:hopper' } }
  const target = node('transfer', 'java:block:minecraft:hopper')
  const r = joinIndex(indexRecipes([hopper], version), [target])
  assert.match(r.links[0].binding, /registerBlock/)
  const earlier = '1.16.5'
  const index = indexRecipes([{ ...hopper, scope: { version: earlier, bundle: false } }], earlier)
  assert.equal(joinIndex(index, [{ ...target, version: earlier }]).total, 0)
})

// Opt in for the installed pair of read-only databases. No server or game is started.
const root = process.env.MC_LINK_TEST_ROOT
const knowledgeRoot = process.env.DMCS_KNOWLEDGE_ROOT || (root && join(root, 'knowledge', 'mechanisms'))
const recipeRoot = process.env.DMCS_RECIPE_ROOT || (root && join(root, 'knowledge', 'recipes'))
const projects = { root, knowledgeRoot, recipeRoot }
// A page is bounded by links, not recipes. One recipe may span multiple pages.
async function indexPages(first, read) {
  const pages = [first.recipe_index]
  while (pages.at(-1).has_more) {
    const previous = pages.at(-1)
    const offset = previous.offset + previous.links.length
    assert.ok(offset > previous.offset && offset < previous.total)
    const next = await read(offset)
    assert.equal(next.release_id, first.release_id)
    assert.equal(next.recipe_index.offset, offset)
    assert.equal(next.recipe_index.total, previous.total)
    pages.push(next.recipe_index)
  }
  assert.equal(pages.flatMap(page => page.links).length, first.recipe_index.total)
  return pages
}

test('real web plugin service: reverse, forward, explicit output, unavailable scope and missing provider', { skip: !root }, async () => {
  let service
  apply({
    provide(name, value) { assert.equal(name, 'minecraftLauncher'); service = value },
    effect() {},
  }, projects)
  const ask = async (query, options = {}) => (await service.invoke('query_knowledge', { version, query, ...options })).result
  const allLinks = async (query, options = {}) => {
    const read = linkOffset => ask(query, { linkLimit: 40, linkOffset, ...options })
    const first = await read(0)
    const pages = await indexPages(first, read)
    return { ...first, links: pages.flatMap(page => page.links) }
  }
  const broad = await ask('漏斗')
  assert.ok(broad.context.knowledge['entity.hopper'])
  assert.ok(broad.recipe_index.links.some(link => link.node_id === 'entity.hopper' &&
    link.recipe_id === 'minecraft:hopper' && link.kind === 'recipe_output'))
  // A generic hopper query can rank other hopper mechanisms ahead of transfer.
  const hopper = await ask('漏斗传输')
  assert.ok(hopper.context.knowledge['mechanism.hopper.item_transfer'])
  const hit = hopper.recipe_index.links.find(link =>
    link.node_id === 'mechanism.hopper.item_transfer' && link.recipe_id === 'minecraft:hopper')
  assert.equal(hit?.kind, 'recipe_output')
  const back = await allLinks('recipe:minecraft:hopper')
  assert.ok(back.context.recipes.some(r => r.record.id === 'minecraft:hopper'))
  assert.equal(back.recipe_index.release_id, hopper.release_id)
  assert.ok(back.links.some(link =>
    link.node_id === hit.node_id && link.recipe_id === hit.recipe_id && link.kind === hit.kind))
  const output = await allLinks('x', { recipeOutput: 'java:item:minecraft:hopper' })
  assert.deepEqual(output.links, back.links)
  const noOutput = await ask('x', { recipeOutput: 'java:item:minecraft:nonexistent_recipe_test' })
  assert.equal(noOutput.recipe_index.status, 'no_match')
  const reverse = await allLinks('recipe:' + recipe.id)
  const fwd = await allLinks('node:mechanism.iron_ore.item_drops')
  for (const r of [fwd, reverse]) assert.ok(r.links.some(link =>
    link.node_id === 'mechanism.iron_ore.item_drops' && link.recipe_id === recipe.id &&
    link.kind === 'recipe_ingredient' && link.item_id === raw))
  assert.equal((await ask('recipe:minecraft:nonexistent_recipe_test')).recipe_index.status, 'no_match')
  const other = await ask('recipe:minecraft:hopper', { version: '1.20.2' })
  assert.equal(other.recipe_index.status, 'scope_not_indexed')
  if (other.providers?.recipe === 'scope_not_indexed') {
    assert.deepEqual(other.context.recipes, [])
  } else {
    assert.equal(other.context.recipes[0].record.scope.version, '1.20.2')
  }
  const without = createLauncher({ ...projects, recipeRoot: join(root, '__recipe_provider_missing_for_test__') })
  const { result } = await without('query_knowledge', { version, query: '漏斗' })
  assert.equal(result.recipe_index.status, 'not_configured')
  assert.deepEqual(result.context.knowledge, broad.context.knowledge)
  if (/^(vanilla-expansion-|dmcs-vanilla-)/.test(hopper.release_id)) {
    for (const [id, recipeId, kind] of [
      ['mechanism.agriculture.cane_growth', 'minecraft:paper', 'recipe_ingredient'],
      ['mechanism.redstone.repeater_delay', 'minecraft:repeater', 'recipe_output'],
      ['mechanism.processing.shaped_spaces', 'minecraft:hopper', 'recipe_source'],
    ]) {
      const f = await allLinks('node:' + id)
      const b = await allLinks('recipe:' + recipeId)
      const match = link => link.node_id === id && link.recipe_id === recipeId && link.kind === kind
      assert.ok(f.links.some(match), id)
      assert.deepEqual(f.links.find(match), b.links.find(match))
    }
  }
})

test('explicit output recovers zero and partial deliveries regardless of hybrid search ranking', { skip: !root }, async () => {
  const launcher = createLauncher(projects)
  const ask = async query => (await launcher('query_knowledge', { version, query })).result
  const one = await ask('recipe:' + recipe.id)
  const { result } = await launcher('query_knowledge', { version, query: 'x', recipeOutput: iron, linkLimit: 40 })
  assert.equal(result.recipe_index.status, 'ok')
  assert.ok(result.recipe_match_count > 1)
  const pages = await indexPages(result, async linkOffset => (await launcher('query_knowledge', {
    version, query: 'x', recipeOutput: iron, linkLimit: 40, linkOffset,
  })).result)
  assert.equal(new Set(pages.flatMap(page => Object.keys(page.recipes))).size, result.recipe_match_count)
  const provider = recipeRoot
  const recover = (recipes, overrides = {}, linkOffset = 0) => recipeLinks({
    result: { ...result, context: { ...result.context, recipes }, ...overrides },
    version, args: { recipeOutput: iron, linkLimit: 40, linkOffset }, reverse: true, enabled: true,
    knowledgeDb: join(knowledgeRoot, 'var', 'knowledge.sqlite3'),
    recipeExe: rustTool(provider, 'mc-recipe-kb'),
    recipeDb: join(provider, 'var', 'recipes.sqlite3'),
  })
  for (const supplied of [[], one.context.recipes]) {
    for (const page of pages) {
      const restored = await recover(supplied, {}, page.offset)
      assert.deepEqual(restored.links, page.links)
      assert.equal(restored.truncated_seeds, undefined)
      assert.ok(Object.values(restored.recipes).every(r => 'java:item:' + r.result.item === iron))
    }
  }
  assert.equal((await recover([], { scope_available: false })).status, 'scope_not_indexed')
  assert.equal((await recover([], { providers: { recipe: 'failed' } })).status, 'unavailable')
  assert.equal((await recover([], { recipe_match_count: result.recipe_match_count + 1 })).status, 'unavailable')
})
