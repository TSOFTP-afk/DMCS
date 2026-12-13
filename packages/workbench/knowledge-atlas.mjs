// Owner's knowledge atlas. The workbench needs a finite projection of a
// published graph, never the raw payloads, evidence locators or entity registry.
import { setImmediate as yieldTurn } from 'node:timers/promises'

const maxNodes = 4096
const maxEdges = 8192
const maxRowBytes = 16384
const nodeBudget = 2 * 1024 * 1024
const edgeBudget = 1024 * 1024
const maxVersions = 128
const identifier = value => typeof value === 'string' && /^[a-zA-Z0-9_.:-]{1,256}$/.test(value)
const displayText = value => typeof value === 'string' &&
  !/(?:[a-z]:[\\/]|\\\\|file:\/\/|\/(?:Users|home|mnt|Volumes|tmp|private|var|root|etc|usr)\/)/i.test(value)
const entityId = value => displayText(value) && /^java:[a-z0-9_.-]+:[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(value)
const listOf = (values, predicate) => Array.isArray(values) && values.every(predicate)

function project(row, version, nodeIds) {
  if (!row.payload || !identifier(row.id)) return
  let p
  try { p = JSON.parse(row.payload) } catch { return }
  if (p?.id !== row.id || p.version !== version || !identifier(p.kind) ||
      !Number.isSafeInteger(p.revision) || p.revision < 1 || !listOf(p.source_refs, identifier)) return
  const common = { id: row.id, revision: p.revision, sourceRefs: p.source_refs }
  if (nodeIds) {
    if (!nodeIds.has(row.source) || !nodeIds.has(row.target) || row.source === row.target ||
        p.source !== row.source || p.target !== row.target || p.kind !== row.kind || !displayText(p.condition)) return
    return { ...common, source: row.source, target: row.target, relation: row.kind, condition: p.condition }
  }
  const { title, summary, content, aliases = [], entity_refs: entityRefs = [] } = p
  if (![title, summary, content].every(displayText) || !title.trim() ||
      !listOf(aliases, displayText) || !listOf(entityRefs, entityId)) return
  return { ...common, title, kind: p.kind, summary, content, aliases, entityRefs }
}

// Limit both input and output. Yield in small chunks so an atlas refresh
// doesn't monopolize DSH's event loop. Keep all reads on the same snapshot.
async function collect(rows, version, budget, nodeIds) {
  const result = []
  let seen = 0
  for (const row of rows) {
    if (++seen % 96 === 0) await yieldTurn()
    const item = project(row, version, nodeIds)
    if (!item) continue
    budget -= Buffer.byteLength(JSON.stringify(item)) + 1
    if (budget < 0) break
    result.push(item)
  }
  return result
}

async function snapshot(db, version) {
  db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=30; BEGIN')
  // Match knowledge/mechanisms/src/history.rs (schema 1, MCKB).
  if (db.prepare('PRAGMA application_id').get().application_id !== 0x4d434b42 ||
      db.prepare('PRAGMA user_version').get().user_version !== 1) throw new Error('Invalid MCKB schema')
  const releaseId = db.prepare('SELECT release_id FROM active_release WHERE singleton=1').get()?.release_id
  if (!identifier(releaseId)) throw new Error('Missing active release')
  const scope = { edition: 'java', version, mod_environment: 'vanilla' }
  const rows = db.prepare(
    'SELECT version FROM scope WHERE release_id=? ORDER BY version=? DESC, version DESC LIMIT ?'
  ).all(releaseId, version, maxVersions + 1)
  const versions = rows.slice(0, maxVersions).map(row => row.version).filter(v => /^[0-9][a-zA-Z0-9_.-]{0,39}$/.test(v))
  const graph = { releaseId, scope, versions, status: 'empty', partial: false,
    reason: '当前发布不含此版本的原版知识。', totalNodes: 0, totalEdges: 0, nodes: [], edges: [] }
  if (!versions.includes(version)) return graph

  const keys = [releaseId, version]
  graph.totalNodes = db.prepare('SELECT count(*) AS n FROM node WHERE release_id=? AND version=?').get(...keys).n
  graph.totalEdges = db.prepare('SELECT count(*) AS n FROM edge WHERE release_id=? AND version=?').get(...keys).n
  const nodes = db.prepare(
    'SELECT id, CASE WHEN length(CAST(payload AS BLOB))<=? THEN payload END AS payload ' +
    'FROM node WHERE release_id=? AND version=? ORDER BY id LIMIT ?'
  ).iterate(maxRowBytes, ...keys, maxNodes)
  graph.nodes = await collect(nodes, version, nodeBudget)
  const edges = db.prepare(
    'SELECT id, source, target, kind, CASE WHEN length(CAST(payload AS BLOB))<=? THEN payload END AS payload ' +
    'FROM edge WHERE release_id=? AND version=? ORDER BY id LIMIT ?'
  ).iterate(maxRowBytes, ...keys, maxEdges)
  graph.edges = await collect(edges, version, edgeBudget, new Set(graph.nodes.map(n => n.id)))
  graph.partial = graph.totalNodes !== graph.nodes.length || graph.totalEdges !== graph.edges.length || rows.length !== versions.length
  graph.status = graph.partial ? 'partial' : graph.nodes.length ? 'ok' : 'empty'
  graph.reason = graph.partial ? '已达到星图读取上限，或有无效记录被略过。可在知识页精确查询。'
    : graph.nodes.length ? '' : '此版本尚无知识节点。'
  return graph
}

export async function readKnowledgeAtlas(file, version) {
  try {
    // Lazy import: an older Node host can still use the rest of the launcher.
    const { DatabaseSync } = await import('node:sqlite')
    const db = new DatabaseSync(file, { readOnly: true })
    try { return await snapshot(db, version) }
    finally { db.close() }
  } catch (error) {
    throw new Error('无法读取知识星图。请检查当前发布、知识库配置及 Node.js 的 SQLite 支持。', { cause: error })
  }
}
