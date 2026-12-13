#!/usr/bin/env node
import { gameWorkspace, mechanismProject, recipeProject, rustTool } from './paths.mjs'
import { execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, open, readdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { recipeLinks } from './knowledge-links.mjs'
import { readKnowledgeAtlas } from './knowledge-atlas.mjs'

const pluginFolder = dirname(fileURLToPath(import.meta.url))
const minecraftVersion = /^(?:\d+\.\d+(?:\.\d+)?(?:[-_](?:snapshot|pre|rc)[-_]?\d+)?|\d{2}w\d{2}[a-z]|[abr]\d+(?:\.\d+)+[a-z0-9_]*)$/i
const contentReadLimit = 1024 * 1024
const logReadLimit = 128 * 1024
const selectionLimit = 4096
const own = (object, key) => Object.hasOwn(object, key)

const instanceInput = { id: { type: 'string', description: 'Instance ID from list_instances. Omit to use the shared selection.' } }
const actionInputs = {
  list_instances: [{}, []],
  get_instance: [instanceInput, []],
  get_selection: [{}, []],
  select_instance: [instanceInput, ['id']],
  recent_log: [{ ...instanceInput, lines: { type: 'integer', minimum: 1, maximum: 100 } }, []],
  open_instance_folder: [instanceInput, []],
  list_mods: [instanceInput, []],
  set_mod_enabled: [{
    ...instanceInput,
    file: { type: 'string', maxLength: 260, description: 'Mod JAR file name from list_mods, including any .disabled suffix.' },
    enabled: { type: 'boolean', description: 'Whether the mod should be enabled.' },
  }, ['file', 'enabled']],
  inspect_launch: [instanceInput, []],
  launch_instance: [{
    ...instanceInput,
    username: { type: 'string', minLength: 3, maxLength: 16, description: 'Explicit offline player name. Use only when the user requests an offline launch.' },
    memoryMiB: { type: 'integer', minimum: 768, maximum: 32768 },
    javaPath: { type: 'string', maxLength: 1024, description: 'Optional compatible Java executable returned by inspect_launch.' },
  }, ['username']],
  get_game_run: [{ operationId: { type: 'string', maxLength: 36 } }, ['operationId']],
  stop_game: [{ operationId: { type: 'string', maxLength: 36 } }, ['operationId']],
  list_download_versions: [{
    kind: { type: 'string', enum: ['release', 'snapshot', 'old_beta', 'old_alpha', 'all'] },
    query: { type: 'string', minLength: 0, maxLength: 100 },
    limit: { type: 'integer', minimum: 1, maximum: 100 },
  }, []],
  install_vanilla: [{ version: { type: 'string', maxLength: 128 } }, ['version']],
  query_knowledge: [{
    ...instanceInput,
    version: { type: 'string', description: 'Explicit Minecraft Java version when querying without an instance.' },
    query: { type: 'string', minLength: 1, maxLength: 300, description: 'Search text, node:<stable node ID>, or recipe:<namespace>:<recipe ID> for an exact reverse lookup.' },
    recipeOutput: { type: 'string', description: 'Optional fully qualified Java item ID for a recipe lookup.' },
    linkOffset: { type: 'integer', minimum: 0, maximum: 1000000, description: 'Offset in the typed cross-index.' },
    linkLimit: { type: 'integer', minimum: 1, maximum: 40, description: 'Maximum cross-links returned (default 10).' },
  }, ['query']],
}

// A whole graph is for the owner's workbench, not a tool response. Keep it
// out of the CLI, MCP (including direct calls) and agent tool registrations.
const webInputs = {
  ...actionInputs,
  get_knowledge_atlas: [{ version: { type: 'string', maxLength: 40 } }, []],
}
export const webActions = Object.keys(webInputs)

const descriptions = {
  list_instances: 'List local PCL Minecraft instances and their detected versions, loaders, and mod counts.',
  get_instance: 'Read details of an instance or the shared selection.',
  get_selection: 'Read the instance currently selected by the launcher page, CLI, or AI.',
  select_instance: 'Change the launcher page, CLI, and AI shared selection.',
  recent_log: 'Read up to 100 recent lines from the selected instance or shared game directory, with authentication lines removed.',
  open_instance_folder: 'Open the resolved game directory for the selected instance in Windows Explorer.',
  list_mods: 'List the mod JAR files in the selected instance mods directory and whether each is enabled.',
  set_mod_enabled: 'Enable or disable one mod JAR in an isolated instance by renaming it to or from a .disabled suffix. Use only when the user requests this change.',
  inspect_launch: 'Check the installed instance files and identify compatible Java before launch.',
  launch_instance: 'Start the selected Minecraft game directly with an explicit offline player name. Requires a user request to launch offline.',
  get_game_run: 'Read the state of a Minecraft launch operation by its ID.',
  stop_game: 'Stop a running Minecraft launch operation started by this launcher.',
  list_download_versions: 'List official Minecraft Java release or snapshot versions available to download.',
  install_vanilla: 'Download and install an official vanilla Minecraft Java version into the local library. Use when the user requests this installation.',
  query_knowledge: 'Query read-only vanilla Java knowledge and recipe_index links. Use recipe:minecraft:hopper or a recipeOutput to find related nodes. Shared item references are not causal rules.',
}

const mutatingActions = new Set(['select_instance', 'open_instance_folder', 'set_mod_enabled', 'launch_instance', 'stop_game', 'install_vanilla']);

export const toolDefinitions = Object.entries(actionInputs).map(([name, [properties, required]]) => ({
  name,
  description: descriptions[name],
  inputSchema: { type: 'object', properties, required, additionalProperties: false },
  annotations: { readOnlyHint: !mutatingActions.has(name), openWorldHint: ['list_download_versions', 'install_vanilla'].includes(name) },
}))

function under(base, target) {
  const child = relative(base, target)
  return child === '' || (!isAbsolute(child) && child !== '..' && !child.startsWith(`..${sep}`))
}

async function within(base, target) {
  const actual = await realpath(target)
  if (!under(base, actual)) throw new Error('文件位于已配置的 Minecraft 目录之外。')
  return actual
}

async function readBounded(file, cap, { tail = false } = {}) {
  const handle = await open(file, 'r')
  try {
    const { size } = await handle.stat()
    if (!tail && size > cap) throw new Error('文件超过允许读取的大小。')
    const buffer = Buffer.alloc(Math.min(size, cap))
    const start = tail ? size - buffer.length : 0
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, start)
    let content = buffer.toString('utf8', 0, bytesRead).replace(/^\uFEFF/, '')
    if (start > 0) {
      const newline = content.indexOf('\n')
      content = newline === -1 ? '' : content.slice(newline + 1)
    }
    return content
  } finally {
    await handle.close()
  }
}

async function iniField(base, file, key) {
  try {
    const content = await readBounded(await within(base, file), contentReadLimit)
    const entry = content.split(/\r?\n/).find(line => line.startsWith(`${key}:`) || line.startsWith(`${key}=`))
    return entry?.slice(key.length + 1).trim()
  } catch (error) {
    if (error.code === 'ENOENT') return undefined
    throw error
  }
}

async function directoryEntries(base, path) {
  try {
    return await readdir(await within(base, path), { withFileTypes: true })
  } catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  }
}

function classify(data, id) {
  const coordinates = Array.isArray(data.libraries) ? data.libraries.map(lib => lib?.name).filter(name => typeof name === 'string') : []
  const knownLoaders = [
    ['NeoForge', ['net.neoforged:neoforge:', 'net.neoforged.fancymodloader:loader:']],
    ['Forge', ['net.minecraftforge:forge:', 'net.minecraftforge:fmlloader:']],
    ['Fabric', ['net.fabricmc:fabric-loader:']],
    ['Quilt', ['org.quiltmc:quilt-loader:']],
    ['LiteLoader', ['com.mumfrey:liteloader:']],
  ]
  const known = knownLoaders.map(([name, prefixes]) => [name, prefixes.map(prefix => coordinates.find(value => value.startsWith(prefix))).find(Boolean)?.split(':')[2]])
    .find(([, version]) => version)
  const launchArgs = Array.isArray(data.arguments?.game) ? data.arguments.game : []
  const argValue = key => {
    const position = launchArgs.indexOf(key)
    return position === -1 ? undefined : launchArgs[position + 1]
  }
  const hint = id.match(/(?:^|[ _-])(neoforge|forge|fabric|quilt|liteloader)(?:[ _-]+([^ ]+))?/i)
  const guessedLoader = knownLoaders.find(([name]) => name.toLowerCase() === hint?.[1].toLowerCase())?.[0]
  const plain = id.match(/^(\d+\.\d+(?:\.\d+)?)[ _-]+(?:neoforge|forge|fabric|quilt|liteloader)[ _-]/i)?.[1]
  const base = [data.clientVersion, data.inheritsFrom, argValue('--fml.mcVersion'), plain, data.id, id].find(value => typeof value === 'string' && minecraftVersion.test(value))
  const loader = known?.[0] ?? guessedLoader ?? (base && !data.inheritsFrom ? 'Vanilla' : 'Unknown')
  let loaderVersion = (loader === 'Forge' ? argValue('--fml.forgeVersion') : loader === 'NeoForge' ? argValue('--fml.neoForgeVersion') : undefined) ?? known?.[1] ?? hint?.[2] ?? null
  if (typeof loaderVersion !== 'string') loaderVersion = null
  if (base && loaderVersion?.startsWith(`${base}-`)) loaderVersion = loaderVersion.slice(base.length + 1)
  if (base && loaderVersion?.endsWith(`-${base}`)) loaderVersion = loaderVersion.slice(0, -(base.length + 1))
  return { gameVersion: base ?? null, loader, loaderVersion }
}

async function resolveIsolation(context, folder, data, loader, globalIsolation) {
  const setup = join(folder, 'PCL', 'Setup.ini')
  const modern = await iniField(context.gameRoot, setup, 'VersionArgumentIndieV2')
  if (/^(true|false)$/i.test(modern ?? '')) return modern.toLowerCase() === 'true'
  const legacy = await iniField(context.gameRoot, setup, 'VersionArgumentIndie')
  if (legacy === '1' || legacy === '2') return legacy === '1'
  const mods = await directoryEntries(context.gameRoot, join(folder, 'mods'))
  const saves = await directoryEntries(context.gameRoot, join(folder, 'saves'))
  if (mods.some(entry => entry.isFile()) || saves.some(entry => entry.isDirectory())) return true
  const modable = ['Forge', 'NeoForge', 'Fabric', 'Quilt', 'LiteLoader'].includes(loader)
  const isRelease = !['snapshot', 'old_beta', 'old_alpha'].includes(data.type)
  switch (globalIsolation) {
    case '0': return false
    case '1': return modable
    case '2': return !isRelease
    case '3': return !isRelease || modable
    default: return true
  }
}

async function describeInstance(context, id, globalIsolation) {
  const folder = await within(context.gameRoot, join(context.versions, id))
  let data = {}
  let metadataStatus = 'ok'
  try {
    data = JSON.parse(await readBounded(await within(context.gameRoot, join(folder, `${id}.json`)), contentReadLimit))
    if (!data || Array.isArray(data) || typeof data !== 'object') throw new Error('Invalid Minecraft version metadata')
  } catch (error) {
    data = {}
    metadataStatus = error.code === 'ENOENT' ? 'missing' : 'invalid'
  }
  const classification = classify(data, id)
  const isolated = await resolveIsolation(context, folder, data, classification.loader, globalIsolation)
  const gameDirectory = isolated ? folder : context.gameRoot
  const mods = await directoryEntries(context.gameRoot, join(gameDirectory, 'mods'))
  const modCount = mods.filter(entry => entry.isFile() && /\.(jar|zip)$/i.test(entry.name)).length
  return { id, name: id, ...classification, hasMods: modCount > 0, modCount, gameDirectory, isolated, metadataStatus }
}

async function loadSelection(file) {
  try {
    const selection = JSON.parse(await readBounded(file, selectionLimit))
    return typeof selection?.id === 'string' ? selection.id : null
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
}

async function saveSelection(file, id) {
  await mkdir(dirname(file), { recursive: true })
  const temp = `${file}.${randomUUID()}.tmp`
  try {
    await writeFile(temp, `${JSON.stringify({ id })}\n`, { flag: 'wx' })
    await rename(temp, file)
  } finally {
    await rm(temp, { force: true })
  }
  return { id }
}

function sanitizeLine(line) {
  if (/(?:access[ _-]?token|refresh[ _-]?token|client[ _-]?token|auth(?:orization)?[ _-]?token|session[ _-]?(?:id|token)|api[ _-]?key|password|密钥|令牌|密码|(?:authorization|token)\s*[:=]|bearer\s+\S|--xuid\b)/i.test(line)) {
    return '[已隐藏可能包含认证信息的日志行]'
  }
  return line.replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\b[\w.%+-]+@[\w.-]+\.[A-Za-z]{2,}\b/g, '[邮箱已隐藏]').slice(0, 1000)
}

async function recentLog(instance, gameRoot, count) {
  const source = join(instance.gameDirectory, 'logs', 'latest.log')
  try {
    const path = await within(gameRoot, source)
    const content = await readBounded(path, logReadLimit, { tail: true })
    return { status: 'ok', source, isolated: instance.isolated, lines: content.trimEnd().split(/\r?\n/).filter(Boolean).slice(-count).map(sanitizeLine) }
  } catch (error) {
    if (error.code === 'ENOENT') return { status: 'missing', source, isolated: instance.isolated, lines: [] }
    throw error
  }
}

function startWindowsProcess(file, args, cwd) {
  if (process.platform !== 'win32') throw new Error('该操作需要 Windows。')
  return new Promise((complete, fail) => {
    const child = spawn(file, args, { cwd, detached: true, stdio: 'ignore', shell: false })
    child.once('error', fail)
    child.once('spawn', () => {
      child.unref()
      complete({ opened: true })
    })
  })
}

async function queryKnowledge({ recipeRoot, knowledgeRoot, instance, args }) {
  const version = args.version ?? instance?.gameVersion
  if (typeof version !== 'string' || !minecraftVersion.test(version)) throw new Error('无法从实例确认游戏版本。请指定 Minecraft Java 版本。')
  const scope = { edition: 'java', version, mod_environment: 'vanilla' }
  const note = instance && (instance.loader !== 'Vanilla' || instance.hasMods)
    ? '这是 Java 原版参考。所选实例的模组、配置和数据包可能改变实际规则。'
    : '按当前知识库发布中的 Java 原版证据查询。'
  const exactRecipe = /^recipe:([a-z0-9_.-]+:[a-z0-9_./-]+)$/.exec(args.query.trim())
  const exactNode = /^node:([a-zA-Z0-9_.:/-]+)$/.exec(args.query.trim())
  if ((exactRecipe || exactNode) && args.recipeOutput) throw new Error('指定配方或知识节点 ID 时，请清空配方产物筛选。')
  const request = exactRecipe ? { op: 'get_recipe', id: exactRecipe[1], scope }
    : exactNode ? { op: 'get_node', id: exactNode[1], scope }
    : { op: 'search', query: args.query, mode: 'combined', scope }
  if (args.recipeOutput) request.recipe_output = args.recipeOutput
  const kb = knowledgeRoot
  const recipes = recipeRoot
  const command = rustTool(kb, 'mc-kb-draft')
  const knowledgeDb = join(kb, 'var', 'knowledge.sqlite3')
  const argv = ['--db', knowledgeDb]
  const recipeExe = rustTool(recipes, 'mc-recipe-kb')
  const recipeDb = join(recipes, 'var', 'recipes.sqlite3')
  try {
    const recipeFiles = await Promise.allSettled([stat(recipeExe), stat(recipeDb)])
    const enabled = recipeFiles.every(file => file.status === 'fulfilled' && file.value.isFile())
    if (enabled) argv.push('--recipe-exe', recipeExe, '--recipe-db', recipeDb)
    const output = await new Promise((complete, fail) => {
      const child = execFile(command, [...argv, 'query'], { cwd: kb, timeout: 12000, maxBuffer: contentReadLimit, windowsHide: true }, (error, stdout) => {
        if (error) fail(error)
        else complete(stdout)
      })
      child.stdin.on('error', fail)
      child.stdin.end(JSON.stringify(request))
    })
    const result = JSON.parse(output)
    result.recipe_index = await recipeLinks({
      result, version, args, knowledgeDb, recipeDb, recipeExe, enabled,
      reverse: Boolean(exactRecipe || args.recipeOutput),
    })
    return { scope, note, result }
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error('找不到知识库程序。请检查 Rust 构建产物和知识库配置。')
    if (error.killed) throw new Error('知识库查询超时。')
    throw new Error('知识库查询失败，请检查数据库及版本范围。', { cause: error })
  }
}

function validateAction(action, args, inputs) {
  if (!own(inputs, action)) throw new Error(`未知操作：${action}`)
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('参数必须是 JSON 对象。')
  const [fields, required] = inputs[action]
  for (const key of required) {
    if (!own(args, key)) throw new Error(`缺少参数：${key}`)
  }
  for (const [key, value] of Object.entries(args)) {
    if (!own(fields, key)) throw new Error(`不支持的参数：${key}`)
    const field = fields[key]
    if (field.type === 'string' && (typeof value !== 'string' || value.trim().length < (field.minLength ?? 1) || value.length > (field.maxLength ?? 300))) {
      throw new Error(`参数 ${key} 的文本长度不符合要求。`)
    }
    if (field.enum && !field.enum.includes(value)) throw new Error(`不支持的 ${key}：${value}`)
    if (field.type === 'integer' && (!Number.isInteger(value) || value < field.minimum || value > field.maximum)) {
      throw new Error(`参数 ${key} 必须在 ${field.minimum} 到 ${field.maximum} 之间。`)
    }
    if (field.type === 'boolean' && typeof value !== 'boolean') throw new Error(`参数 ${key} 必须是布尔值。`)
  }
}

export function createLauncher({
  root = gameWorkspace(),
  knowledgeRoot = mechanismProject(),
  recipeRoot = recipeProject(),
  stateDir = join(pluginFolder, '.runtime'),
} = {}, { web = false } = {}) {
  const selectionFile = join(stateDir, 'selection.json')
  let engine;
  const getEngine = () => engine ??= import('./game-engine.mjs').then(({ createGameEngine }) => createGameEngine({ root, stateDir }));

  async function context() {
    const workspace = await realpath(root)
    const gameRoot = await within(workspace, join(workspace, '.minecraft'))
    const versions = await within(gameRoot, join(gameRoot, 'versions'))
    return { workspace, gameRoot, versions }
  }

  async function availableInstances() {
    const paths = await context()
    const entries = await directoryEntries(paths.gameRoot, paths.versions)
    return { ...paths, ids: entries.filter(entry => entry.isDirectory() && !entry.name.startsWith('.')).map(entry => entry.name) }
  }

  async function getInstance(id) {
    const paths = await availableInstances()
    if (!paths.ids.includes(id)) throw new Error(id ? `找不到实例：${id}` : '请先选择一个 Minecraft 实例。')
    const isolation = await iniField(paths.workspace, join(paths.workspace, 'PCL', 'Setup.ini'), 'LaunchArgumentIndieV2')
    return { instance: await describeInstance(paths, id, isolation), gameRoot: paths.gameRoot }
  }

  return async function invoke(action, args = {}) {
    validateAction(action, args, web ? webInputs : actionInputs)
    switch (action) {
      case 'list_instances': {
        const paths = await availableInstances()
        const isolation = await iniField(paths.workspace, join(paths.workspace, 'PCL', 'Setup.ini'), 'LaunchArgumentIndieV2')
        const sorted = paths.ids.sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true }))
        const instances = await Promise.all(sorted.map(id => describeInstance(paths, id, isolation)))
        return { instances }
      }
      case 'get_selection': {
        const saved = await loadSelection(selectionFile)
        const { ids } = await availableInstances()
        return { id: ids.includes(saved) ? saved : null }
      }
      case 'select_instance':
        await getInstance(args.id)
        return saveSelection(selectionFile, args.id)
      case 'get_instance':
        return (await getInstance(args.id ?? await loadSelection(selectionFile))).instance
      case 'recent_log': {
        const { instance, gameRoot } = await getInstance(args.id ?? await loadSelection(selectionFile))
        return recentLog(instance, gameRoot, args.lines ?? 40)
      }
      case 'open_instance_folder': {
        const { instance } = await getInstance(args.id ?? await loadSelection(selectionFile))
        return startWindowsProcess(join(process.env.WINDIR ?? 'C:\\Windows', 'explorer.exe'), [instance.gameDirectory], instance.gameDirectory)
      }
      case 'list_mods': {
        const { instance } = await getInstance(args.id ?? await loadSelection(selectionFile));
        const { listInstanceMods } = await import('./instance-mods.mjs');
        return listInstanceMods(instance);
      }
      case 'set_mod_enabled': {
        const { instance } = await getInstance(args.id ?? await loadSelection(selectionFile));
        const { setInstanceModEnabled } = await import('./instance-mods.mjs');
        return setInstanceModEnabled(instance, { file: args.file, enabled: args.enabled });
      }
      case 'inspect_launch': {
        const { instance } = await getInstance(args.id ?? await loadSelection(selectionFile));
        return (await getEngine()).inspect(instance);
      }
      case 'launch_instance': {
        const { instance } = await getInstance(args.id ?? await loadSelection(selectionFile));
        const { username, memoryMiB, javaPath } = args;
        return (await getEngine()).launch(instance, { username, memoryMiB, javaPath });
      }
      case 'get_game_run':
        return (await getEngine()).getRun(args.operationId);
      case 'stop_game':
        return (await getEngine()).stop(args.operationId);
      case 'list_download_versions': {
        const { listLatest } = await import('./version-manager.mjs');
        return listLatest({ kind: 'release', ...args });
      }
      case 'install_vanilla': {
        const { gameRoot } = await context();
        const { installVanilla } = await import('./version-manager.mjs');
        return { ...await installVanilla(gameRoot, args.version), status: 'installed' };
      }
      case 'get_knowledge_atlas': {
        const version = args.version ?? '1.20.1'
        if (!minecraftVersion.test(version)) throw new Error('请指定有效的 Minecraft Java 版本。')
        const file = join(knowledgeRoot, 'var', 'knowledge.sqlite3')
        return { graph: await readKnowledgeAtlas(file, version) }
      }
      case 'query_knowledge': {
        const id = args.id ?? (args.version ? null : await loadSelection(selectionFile))
        const instance = id ? (await getInstance(id)).instance : null
        return queryKnowledge({ recipeRoot, knowledgeRoot, args, instance })
      }
    }
  }
}

const supportedProtocols = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']

async function serveMcp(invoke) {
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity })
  const send = response => process.stdout.write(`${JSON.stringify(response)}\n`)
  for await (const line of lines) {
    if (!line.trim()) continue
    if (Buffer.byteLength(line) > 16384) {
      send({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Request too large' } })
      continue
    }
    let request
    try {
      request = JSON.parse(line)
    } catch {
      send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })
      continue
    }
    if (!request || request.jsonrpc !== '2.0' || typeof request.method !== 'string') {
      send({ jsonrpc: '2.0', id: request?.id ?? null, error: { code: -32600, message: 'Invalid request' } })
      continue
    }
    if (!own(request, 'id')) continue
    const answer = result => send({ jsonrpc: '2.0', id: request.id, result })
    switch (request.method) {
      case 'initialize': {
        const requested = request.params?.protocolVersion
        answer({
          protocolVersion: supportedProtocols.includes(requested) ? requested : supportedProtocols[0],
          capabilities: { tools: {} },
          serverInfo: { name: 'minecraft-launcher-dsh', version: '0.3.0' },
        })
        break
      }
      case 'ping': answer({}); break
      case 'tools/list': answer({ tools: toolDefinitions }); break
      case 'tools/call': {
        try {
          const result = await invoke(request.params?.name, request.params?.arguments ?? {})
          answer({ content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result })
        } catch (error) {
          answer({ content: [{ type: 'text', text: error.message }], isError: true })
        }
        break
      }
      default: send({ jsonrpc: '2.0', id: request.id, error: { code: -32601, message: 'Method not found' } })
    }
  }
}

async function main(argv) {
  const args = [...argv]
  const options = {}
  const optionFields = { '--root': 'root', '--knowledge-root': 'knowledgeRoot', '--recipe-root': 'recipeRoot', '--state-dir': 'stateDir' }
  while (own(optionFields, args[0])) {
    const option = args.shift()
    const value = args.shift()
    if (!value) throw new Error(`缺少 ${option} 的路径。`)
    options[optionFields[option]] = resolve(value)
  }
  const action = args.shift()
  if (!action || action === '--help' || action === '-h') {
    process.stdout.write(`Usage: node ${basename(fileURLToPath(import.meta.url))} [--root <game-parent>] [--knowledge-root <path>] [--recipe-root <path>] [--state-dir <path>] <action|mcp> [JSON arguments]\nActions: ${Object.keys(actionInputs).join(', ')}\n`)
    return
  }
  const invoke = createLauncher(options)
  if (action === 'mcp') return serveMcp(invoke)
  if (args.length > 1) throw new Error('操作参数必须是单个 JSON 对象。')
  const result = await invoke(action, args.length ? JSON.parse(args[0]) : {})
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main(process.argv.slice(2)).catch(error => {
    process.stderr.write(`${error.message}\n`)
    process.exitCode = 1
  })
}
