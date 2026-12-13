// Read-only join of the two *effective* vanilla views. Recipe history can live in
// archive_operations, not recipes; use the provider's resolver, never raw snapshots.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const exec = promisify(execFile)
const resource = /^[a-z0-9_.-]+:[a-z0-9_./-]+$/
const itemPrefix = 'java:item:'
const hopperBlock = 'java:block:minecraft:hopper'
const hopperItem = 'java:item:minecraft:hopper'
const hopperBinding = 'Java 1.20.1 · net/minecraft/world/item/Items.java:692 · registerBlock(Blocks.HOPPER)'
const processing = new Set([
  'crafting_shaped', 'crafting_shapeless', 'smelting', 'blasting',
  'smoking', 'campfire_cooking', 'stonecutting', 'smithing_transform', 'smithing_trim',
])
const specials = new Map([
  ['crafting_special_bookcloning', 'book_cloning'],
  ['crafting_special_mapcloning', 'map_cloning'],
  ['crafting_special_shulkerboxcoloring', 'shulker_recolor'],
  ['crafting_special_suspiciousstew', 'suspicious_stew'],
])

// Explicit schema bindings to published mechanism IDs, NOT guesses from titles.
// Processing examples must not turn their inputs into general-purpose joins.
function serializerNode(recipe, version) {
  if (version !== '1.20.1') return
  const type = recipe.serializer?.split(':')
  if (type?.length === 2 && type[0] === 'minecraft') {
    const known = processing.has(type[1]) ? type[1] : specials.get(type[1])
    if (known) return 'mechanism.processing.' + known
  }
}

function add(map, id, value) {
  if (!map.has(id)) map.set(id, [])
  map.get(id).push(value)
}

function vanilla(scope, version) {
  return scope?.version === version && scope.bundle === false &&
    (scope.packs === undefined || (Array.isArray(scope.packs) && !scope.packs.length))
}

export function indexRecipes(records, version) {
  const byItem = new Map()
  const byMechanism = new Map()
  const byDigest = new Map()
  const recipes = new Map()
  for (const recipe of records) {
    if (!resource.test(recipe.id) || recipes.has(recipe.id) || !vanilla(recipe.scope, version) ||
        recipe.evidence?.edition !== 'java' || !recipe.evidence.path || !/^[a-f0-9]{64}$/.test(recipe.evidence.sha256)) {
      throw new Error('Inconsistent recipe provider record')
    }
    recipes.set(recipe.id, recipe)
    add(byDigest, recipe.evidence.sha256, recipe)
    const mechanism = serializerNode(recipe, version)
    if (mechanism) add(byMechanism, mechanism, recipe)
    if (recipe.result?.kind === 'fixed' && resource.test(recipe.result.item)) {
      add(byItem, itemPrefix + recipe.result.item, { recipe, kind: 'recipe_output' })
    }
    const inputs = new Set()
    for (const part of recipe.ingredients ?? []) {
      for (const choice of part.alternatives ?? []) {
        // The recipe provider has already resolved tags in this version and pack set.
        if (choice.item) inputs.add(choice.item)
        for (const item of choice.items ?? []) inputs.add(item)
      }
    }
    for (const item of inputs) {
      if (resource.test(item)) add(byItem, itemPrefix + item, { recipe, kind: 'recipe_ingredient' })
    }
  }
  return { byItem, byMechanism, byDigest, byEvidence: new Map(), recipes, version }
}

// A mere mention of a sample ingredient does not identify a recipe. Direct
// citations need both the original resource path and its content digest.
export function indexSources(index, sources) {
  for (const source of sources) {
    if (source.kind !== 'game_data' || source.source_version !== index.version) continue
    const path = source.locator.replaceAll('\\', '/').split('#')[0]
    for (const recipe of index.byDigest.get(source.sha256) ?? []) {
      const original = recipe.evidence.path
      if (path === original || path.endsWith('/' + original)) index.byEvidence.set(source.id, recipe)
    }
  }
}

// This is intentionally ephemeral. No persisted cache can outlive a new recipe
// import; the reverse lookup pins the very same immutable release as the Rust query.
async function effectiveRecipes(recipeExe, recipeDb, version, output) {
  const argv = ['--db', recipeDb, 'find', '--version', version]
  if (output !== undefined) argv.push('--output', output)
  const { stdout } = await exec(recipeExe, argv, {
    windowsHide: true, timeout: 4500, maxBuffer: 12 * 1024 * 1024,
  })
  const page = JSON.parse(stdout)
  if (page.schema_version !== 1 || !vanilla(page.scope, version) || !Array.isArray(page.recipes) ||
      page.total_matches !== page.recipes.length || !['matches', 'not_found'].includes(page.status)) {
    throw new Error('Incomplete recipe catalog')
  }
  if (output !== undefined && page.recipes.length && page.filters?.output !== output) {
    throw new Error('Recipe provider changed the requested output')
  }
  return page.recipes.map(recipe => ({ ...recipe, scope: page.scope }))
}

// Combined search budgets knowledge and recipes together. A complete result can
// be reused; a clipped result must never silently narrow a recipeOutput join.
async function outputSeeds(result, selector, recipeExe, recipeDb, version) {
  const output = selector.slice(itemPrefix.length)
  const expected = result.recipe_match_count
  if (!selector.startsWith(itemPrefix) || !resource.test(output) ||
      !Number.isSafeInteger(expected) || expected < 0) throw new Error('Invalid output selector')
  const supplied = result.context.recipes.map(r => r.record)
  const records = supplied.length < expected
    ? await effectiveRecipes(recipeExe, recipeDb, version, output)
    : supplied
  if (records.length !== expected ||
      records.some(r => r.result?.kind !== 'fixed' || r.result.item !== output)) {
    throw new Error('Inconsistent output selection')
  }
  return records
}

export function linkedNodes(db, index, release) {
  const refs = [...index.byItem.keys()]
  if (index.version === '1.20.1' && index.byItem.has(hopperItem)) refs.push(hopperBlock)
  const mechanisms = [...index.byMechanism.keys()]
  const sources = db.prepare(
    "SELECT payload FROM evidence WHERE release_id=? AND json_extract(payload, '$.sha256') IN (SELECT value FROM json_each(?))"
  ).all(release, JSON.stringify([...index.byDigest.keys()]))
  indexSources(index, sources.map(row => JSON.parse(row.payload)))
  // Both arms use existing composite primary keys; never resolve by bare suffix
  // or localized name. A recipe existing in v2 is not evidence for v1.
  const rows = db.prepare(
    'WITH matches(id) AS (' +
    ' SELECT node_id FROM node_entity WHERE release_id=? AND version=?' +
    ' AND entity_id IN (SELECT value FROM json_each(?))' +
    ' UNION SELECT node_id FROM node_evidence WHERE release_id=? AND version=?' +
    ' AND evidence_id IN (SELECT value FROM json_each(?))' +
    ' UNION SELECT value FROM json_each(?)' +
    ') SELECT n.payload FROM matches m JOIN node n ON n.id=m.id' +
    ' WHERE n.release_id=? AND n.version=? ORDER BY n.id'
  ).all(release, index.version, JSON.stringify(refs), release, index.version,
    JSON.stringify([...index.byEvidence.keys()]), JSON.stringify(mechanisms), release, index.version)
  return rows.map(({ payload }) => JSON.parse(payload))
}

export function joinIndex(index, nodes, { linkOffset = 0, linkLimit = 10 } = {}) {
  const found = []
  for (const node of nodes) {
    if (node.version !== index.version || !node.source_refs?.length) continue
    for (const evidence_id of new Set(node.source_refs)) {
      const recipe = index.byEvidence.get(evidence_id)
      if (recipe) found.push({ node, recipe, kind: 'recipe_source', evidence_id })
    }
    if (node.id.startsWith('mechanism.processing.')) {
      for (const recipe of index.byMechanism.get(node.id) ?? []) {
        found.push({ node, recipe, kind: 'recipe_serializer', serializer: recipe.serializer })
      }
      continue
    }
    const refs = new Set(node.entity_refs)
    const viaBlock = index.version === '1.20.1' && refs.has(hopperBlock) && !refs.has(hopperItem)
    if (viaBlock) refs.add(hopperItem)
    for (const item_id of refs) {
      for (const { recipe, kind } of index.byItem.get(item_id) ?? []) {
        const binding = viaBlock && item_id === hopperItem ? { block_id: hopperBlock, binding: hopperBinding } : {}
        found.push({ node, recipe, kind, item_id, ...binding })
      }
    }
  }
  // Surface precise item matches before large serializer-wide families; preserve
  // a deterministic page order independent of SQL plans and provider ordering.
  const rank = { recipe_source: -1, recipe_output: 0, recipe_ingredient: 1, recipe_serializer: 2 }
  found.sort((a, b) => rank[a.kind] - rank[b.kind] || a.recipe.id.localeCompare(b.recipe.id) ||
    a.node.id.localeCompare(b.node.id) || (a.item_id ?? '').localeCompare(b.item_id ?? ''))
  const knowledge = Object.create(null), recipes = Object.create(null)
  const links = found.slice(linkOffset, linkOffset + linkLimit).map(({ node, recipe, ...via }) => {
    const { id, variant_id, kind, title, summary, source_refs } = node
    knowledge[id] = { id, variant_id, kind, title, summary, source_refs }
    recipes[recipe.id] = { id: recipe.id, station: recipe.station, serializer: recipe.serializer,
      result: recipe.result, evidence: recipe.evidence }
    return { node_id: id, recipe_id: recipe.id, ...via }
  })
  return {
    status: found.length ? 'ok' : 'no_match', total: found.length, offset: linkOffset, limit: linkLimit,
    has_more: linkOffset + links.length < found.length, links, knowledge, recipes,
  }
}

export async function recipeLinks({ result, version, args, knowledgeDb, recipeDb, recipeExe, enabled, reverse }) {
  const meta = {
    direction: reverse ? 'recipe_to_knowledge' : 'knowledge_to_recipe',
    version, release_id: result.release_id, links: [],
  }
  if (!enabled) return { ...meta, status: 'not_configured' }
  const scope = result.scope
  if (!result.release_id || !result.scope_available || scope?.version !== version ||
      scope.edition !== 'java' || scope.mod_environment !== 'vanilla' || scope.mods?.length || scope.packs?.length) {
    return { ...meta, status: 'scope_not_indexed' }
  }
  try {
    let nodes, index
    if (reverse) {
      if (result.providers.recipe !== 'ok') return { ...meta, status: 'unavailable' }
      const records = args.recipeOutput
        ? await outputSeeds(result, args.recipeOutput, recipeExe, recipeDb, version)
        : result.context.recipes.map(r => r.record)
      if (!records.length) return { ...meta, status: result.recipe_match_count ? 'partial' : 'no_match' }
      index = indexRecipes(records, version)
      const { DatabaseSync } = await import('node:sqlite')
      const db = new DatabaseSync(knowledgeDb, { readOnly: true })
      try {
        db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF')
        nodes = linkedNodes(db, index, result.release_id)
      } finally { db.close() }
      if (result.recipe_match_count > records.length) meta.truncated_seeds = true
    } else {
      nodes = Object.values(result.context.knowledge).map(r => r.record)
      if (!nodes.length) return { ...meta, status: 'no_match' }
      index = indexRecipes(await effectiveRecipes(recipeExe, recipeDb, version), version)
      indexSources(index, Object.values(result.context.sources))
    }
    return { ...meta, ...joinIndex(index, nodes, args) }
  } catch {
    // Cross-links are supplementary. Preserve even an empty or partial Rust answer.
    return { ...meta, status: 'unavailable' }
  }
}
