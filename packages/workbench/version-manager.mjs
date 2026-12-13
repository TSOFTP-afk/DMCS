import { createHash } from 'node:crypto'
import { lstat, mkdir, mkdtemp, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path'
import { MinecraftFolder, Version } from '@xmcl/core'
import {
  createDefaultNodeInstallRuntime,
  executeInstallManifest,
  resolveAssetMetadataInstallFiles,
  resolveAssetObjectInstallFiles,
  resolveLibraryInstallFiles,
  resolveMinecraftJarInstallFile,
} from '@xmcl/installer'

const catalogUrl = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json'
const types = new Set(['release', 'snapshot', 'old_beta', 'old_alpha'])
const versionId = /^[a-z\d][a-z\d._-]{0,118}(?<!\.)$/i
const reservedName = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i
const sha1 = /^[a-f0-9]{40}$/i
let cachedCatalog

function safeVersionId(id) {
  return typeof id === 'string' && versionId.test(id) && !reservedName.test(id)
}

function boundedSignal(signal, timeout) {
  const deadline = AbortSignal.timeout(timeout)
  return signal ? AbortSignal.any([signal, deadline]) : deadline
}

async function fetchOfficial(url, signal) {
  const response = await fetch(url, { signal: boundedSignal(signal, 20_000), redirect: 'error' })
  if (!response.ok) throw new Error(`Minecraft 官方下载源请求失败（HTTP ${response.status}）`)
  return response
}

async function loadCatalog(signal) {
  signal?.throwIfAborted()
  if (cachedCatalog?.until > Date.now()) return cachedCatalog.versions
  const manifest = await (await fetchOfficial(catalogUrl, signal)).json()
  if (!Array.isArray(manifest.versions) || !manifest.versions.length) throw new Error('Minecraft 官方版本目录无有效条目')
  const versions = manifest.versions.filter(row => row && safeVersionId(row.id) && types.has(row.type)
    && typeof row.releaseTime === 'string' && Number.isFinite(Date.parse(row.releaseTime))
    && typeof row.url === 'string' && /^https:\/\/piston-meta\.mojang\.com\//.test(row.url)
    && typeof row.sha1 === 'string' && sha1.test(row.sha1))
  if (versions.length === 0) throw new Error('Minecraft 官方版本目录格式不受支持')
  cachedCatalog = { versions, until: Date.now() + 5 * 60_000 }
  return versions
}

export async function listLatest({ kind = 'all', query = '', limit = 30, signal } = {}) {
  if (kind !== 'all' && !types.has(kind)) throw new Error('未知的 Minecraft 版本类型')
  if (typeof query !== 'string' || query.length > 120) throw new Error('搜索词必须为不超过 120 字符的文字')
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error('返回条数必须在 1 到 100 之间')
  const needle = query.trim().toLowerCase()
  const catalog = await loadCatalog(signal)
  const versions = catalog.filter(row => (kind === 'all' || row.type === kind) && row.id.toLowerCase().includes(needle))
    .sort((left, right) => Date.parse(right.releaseTime) - Date.parse(left.releaseTime))
    .slice(0, limit).map(({ id, type, releaseTime }) => ({ id, type, releaseTime }))
  return { versions }
}

async function inspectPath(path) {
  try { return await lstat(path) } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
}

function isBelow(root, path) {
  const local = relative(root, path)
  return local !== '' && !isAbsolute(local) && local !== '..' && !local.startsWith(`..${sep}`)
}

async function validateDestinations(root, paths) {
  const checked = new Set()
  for (const path of paths) {
    if (!isBelow(root, path)) throw new Error('安装资料指向游戏目录之外')
    for (let current = path; isBelow(root, current) && !checked.has(current); current = dirname(current)) {
      checked.add(current)
    }
  }
  const targets = [...checked]
  for (let offset = 0; offset < targets.length; offset += 64) {
    await Promise.all(targets.slice(offset, offset + 64).map(async target => {
      if ((await inspectPath(target))?.isSymbolicLink()) throw new Error(`安装路径经过符号链接：${relative(root, target)}`)
    }))
  }
}

async function planVanilla(folder, record, signal) {
  const response = await fetchOfficial(record.url, signal)
  const metadata = Buffer.from(await response.arrayBuffer())
  if (createHash('sha1').update(metadata).digest('hex') !== record.sha1.toLowerCase()) throw new Error('Minecraft 版本元数据的 SHA-1 校验失败')
  const normalized = Version.normalizeVersionJson(metadata.toString('utf8'), folder.getVersionRoot(record.id))
  if (normalized.id !== record.id || normalized.inheritsFrom) throw new Error('Minecraft 官方版本资料与目标版本不匹配')
  const resolved = Version.resolve(folder, [normalized])
  const client = resolveMinecraftJarInstallFile(resolved)
  if (!client?.checksum?.value || !sha1.test(client.checksum.value)) throw new Error('该版本没有可校验的官方客户端下载')
  const libraries = resolveLibraryInstallFiles(resolved.libraries, folder)
  const assetMetadata = resolveAssetMetadataInstallFiles(resolved, folder)
  return { metadata, resolved, client, libraries, assetMetadata }
}

async function executeFiles(id, files, root, runtime, signal) {
  if (!files.length) return
  signal.throwIfAborted()
  await validateDestinations(root, files.map(file => file.path))
  await executeInstallManifest({ schemaVersion: 1, tasks: [{ id, type: 'files', files }] }, runtime, { signal, attempts: 3 })
}

export async function installVanilla(gameRoot, version, { signal: requestedSignal, onProgress, dryRun = false } = {}) {
  if (!safeVersionId(version)) throw new Error('Minecraft 版本 ID 不合法')
  const signal = boundedSignal(requestedSignal, 15 * 60_000)
  signal.throwIfAborted()
  const root = await realpath(gameRoot)
  const folder = MinecraftFolder.from(root)
  const destination = folder.getVersionRoot(version)
  await validateDestinations(root, [destination])
  if (await inspectPath(destination)) throw new Error(`已经存在同名实例：${version}`)
  const record = (await loadCatalog(signal)).find(row => row.id === version)
  if (!record) throw new Error(`Minecraft 官方目录中没有该版本：${version}`)

  onProgress?.({ phase: 'metadata', version })
  const plan = await planVanilla(folder, record, signal)
  if (dryRun) return { installed: false, id: version, version, type: record.type, files: 1 + plan.libraries.length + plan.assetMetadata.length }

  await mkdir(folder.versions, { recursive: true })
  const staging = await mkdtemp(join(folder.versions, '.dsh-minecraft-install-'))
  let committed = false
  try {
    const runtime = createDefaultNodeInstallRuntime({ signal, maxConcurrency: 12 })
    const baseFiles = [{ ...plan.client, path: join(staging, basename(plan.client.path)) }, ...plan.libraries, ...plan.assetMetadata]
    onProgress?.({ phase: 'download', version, files: baseFiles.length })
    await executeFiles('minecraft-client-and-libraries', baseFiles, root, runtime, signal)
    const assets = await resolveAssetObjectInstallFiles(plan.resolved, folder)
    onProgress?.({ phase: 'assets', version, files: assets.length })
    await executeFiles('minecraft-assets', assets, root, runtime, signal)
    await writeFile(join(staging, `${version}.json`), plan.metadata, { flag: 'wx', signal })
    signal.throwIfAborted()
    if (await inspectPath(destination)) throw new Error(`已经存在同名实例：${version}`)
    await rename(staging, destination)
    committed = true
    return { installed: true, id: version, version, type: record.type }
  } finally {
    if (!committed && isBelow(folder.versions, staging)) {
      await rm(staging, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 })
    }
  }
}
