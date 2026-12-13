#!/usr/bin/env node
import { execFile, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, open, readFile, readdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { delimiter, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { once } from 'node:events';
import { LaunchPrecheck, MinecraftFolder, Version, launch } from '@xmcl/core';

const exec = promisify(execFile);
const moduleFile = fileURLToPath(import.meta.url);
const defaultState = join(dirname(moduleFile), '.runtime', 'game-engine');
const runPattern = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/;
const terminalStates = new Set(['exited', 'failed', 'stopped']);

async function isFile(path) {
  return (await stat(path).catch(() => null))?.isFile() === true;
}

function within(root, target) {
  const remainder = relative(root, target);
  return remainder === '' || (remainder !== '..' && !remainder.startsWith(`..${sep}`) && !isAbsolute(remainder));
}

async function readJson(path) {
  return JSON.parse(await readFile(path, 'utf8'));
}

async function writeJson(path, payload) {
  const temp = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temp, JSON.stringify(payload) + '\n', { flag: 'wx' });
    await rename(temp, path);
  } finally {
    await rm(temp, { force: true });
  }
}

async function directories(path) {
  const rows = await readdir(path, { withFileTypes: true }).catch(() => []);
  return rows.filter(row => row.isDirectory()).map(row => join(path, row.name));
}

function javaMajor(versionOutput) {
  const text = /(?:openjdk|java) version "\s*([^"]+)"/i.exec(versionOutput)?.[1];
  return Number.parseInt(text?.replace(/^1\./, ''), 10) || null;
}

async function availableJava(resourcePath) {
  const programFiles = process.env.ProgramFiles ?? 'C:\\Program Files';
  const vendorRoots = ['Java', 'Microsoft', 'Eclipse Adoptium', 'BellSoft', 'Zulu'].map(folder => join(programFiles, folder));
  const vendorBins = (await Promise.all(vendorRoots.map(directories))).flat().map(folder => join(folder, 'bin'));
  const runtimeChannels = await directories(join(resourcePath, 'runtime'));
  const runtimeLevels = (await Promise.all(runtimeChannels.map(directories))).flat();
  const runtimeBins = (await Promise.all(runtimeLevels.map(directories))).flat().map(folder => join(folder, 'bin'));
  const search = [...vendorBins, ...runtimeBins, ...(process.env.Path ?? process.env.PATH ?? '').split(delimiter)];
  if (process.env.JAVA_HOME) search.unshift(join(process.env.JAVA_HOME, 'bin'));
  const candidates = await Promise.all(search.filter(isAbsolute).map(folder => realpath(join(folder, 'java.exe')).catch(() => null)));
  const unique = [...new Set(candidates.filter(Boolean))];
  const checked = await Promise.all(unique.map(async path => {
    try {
      const result = await exec(path, ['-version'], { windowsHide: true, timeout: 4000, maxBuffer: 16384 });
      const major = javaMajor(result.stdout + result.stderr);
      return major ? { path, major } : null;
    } catch {
      return null;
    }
  }));
  return checked.filter(Boolean);
}

async function plan(root, instance, javaPath) {
  const id = instance?.id;
  if (typeof id !== 'string' || id.length === 0 || id === '.' || id === '..' || /[\\/:]/.test(id)) {
    throw new Error('无效的实例 ID。');
  }

  const workspace = await realpath(root);
  const resourcePath = await realpath(join(workspace, '.minecraft'));
  if (!within(workspace, resourcePath)) throw new Error('Minecraft 数据目录超出当前工作区。');
  const versionFolder = await realpath(join(resourcePath, 'versions', id));
  const gamePath = await realpath(instance.gameDirectory);
  if (!within(resourcePath, versionFolder) || (gamePath !== resourcePath && gamePath !== versionFolder)) {
    throw new Error('实例游戏目录不在当前 Minecraft 数据区。');
  }

  const version = await Version.parse(resourcePath, id);
  const folder = MinecraftFolder.from(resourcePath);
  const javaRequired = version.javaVersion?.majorVersion ?? null;
  const javaCandidates = (await availableJava(resourcePath)).map(java => ({
    ...java, compatible: java.major === javaRequired,
  }));
  const recommended = javaCandidates.find(java => java.compatible);
  const requested = javaPath ? javaCandidates.find(java => java.path.toLowerCase() === javaPath.toLowerCase()) : recommended;
  const missing = [];
  if (!javaRequired) missing.push('版本资料没有声明 Java 主版本。');
  else if (!requested?.compatible) missing.push(`需要可用的 Java ${javaRequired}。`);
  const baseVersion = version.minecraftVersion;
  const gameJar = folder.getVersionJar(baseVersion);
  if (!within(resourcePath, gameJar) || !await isFile(gameJar)) {
    // PCL writes some merged versions under their instance ID instead of retaining the vanilla JAR path.
    const mergedJar = folder.getVersionJar(id);
    if (within(resourcePath, mergedJar) && await isFile(mergedJar)) version.minecraftVersion = id;
    else missing.push('缺少 Minecraft 客户端 JAR。');
  }
  const absentLibraries = await Promise.all(version.libraries.map(async library => {
    const path = library.download?.path;
    if (typeof path !== 'string') return library.name;
    const artifact = folder.getLibraryByPath(path);
    return within(resourcePath, artifact) && await isFile(artifact) ? null : library.name;
  }));
  const missingLibraries = absentLibraries.filter(Boolean);
  if (missingLibraries.length) missing.push(`缺少 ${missingLibraries.length} 项依赖库。`);
  const assetsId = version.assetIndex?.id ?? version.assets;
  if (assetsId && !await isFile(folder.getAssetsIndex(assetsId))) missing.push('缺少游戏资源索引。');

  return {
    details: {
      instanceId: id,
      minecraftVersion: instance.gameVersion ?? baseVersion,
      loader: instance.loader ?? null,
      javaMajor: javaRequired,
      javaCandidates,
      recommendedJava: recommended?.path ?? null,
      missing,
      ready: missing.length === 0,
      authMode: 'offline',
    },
    internal: { resourcePath, version, gamePath, java: requested },
  };
}

function offlineProfile(username) {
  const digest = createHash('md5').update(`OfflinePlayer:${username}`, 'utf8').digest();
  digest[6] = (digest[6] & 0x0f) | 0x30;
  digest[8] = (digest[8] & 0x3f) | 0x80;
  return { name: username, id: digest.toString('hex') };
}

function operationFolder(stateDir, operationId) {
  if (typeof operationId !== 'string' || !runPattern.test(operationId)) throw new Error('无效的游戏运行 ID。');
  return join(stateDir, 'runs', operationId);
}

function processAlive(pid) {
  if (!Number.isSafeInteger(pid) || pid < 1) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error.code === 'EPERM') return true;
    if (error.code === 'ESRCH') return false;
    throw error;
  }
}

export async function claimGameDirectory(gamePath) {
  // Windows releases the named pipe when the worker exits, including after a crash.
  const stateKey = createHash('sha256').update(gamePath.toLowerCase()).digest('hex');
  const guard = createServer(socket => socket.destroy());
  try {
    const listening = once(guard, 'listening');
    guard.listen(`\\\\.\\pipe\\dsh-minecraft-launch-${stateKey}`);
    await listening;
  } catch (error) {
    if (error.code === 'EADDRINUSE') throw new Error('该游戏目录已在启动或使用中。');
    throw error;
  }
  return () => new Promise((resolve, reject) => guard.close(error => error ? reject(error) : resolve()));
}

export function createGameEngine({ root, stateDir = defaultState, smokeDirectory } = {}) {
  const runs = resolve(stateDir);

  async function inspect(instance) {
    return (await plan(root, instance)).details;
  }

  async function getRun(operationId) {
    const folder = operationFolder(runs, operationId);
    let run;
    try {
      run = await readJson(join(folder, 'state.json'));
    } catch (error) {
      if (error.code === 'ENOENT') throw new Error('找不到该游戏运行记录。');
      throw error;
    }
    const workerPid = run.workerPid ?? (await readJson(join(folder, 'worker.json')).catch(() => null))?.pid;
    if (!terminalStates.has(run.state) && workerPid && !processAlive(workerPid)) {
      return { ...run, state: 'failed', reason: '启动服务已退出，无法确认游戏状态。' };
    }
    return run;
  }

  async function launchInstance(instance, { username, memoryMiB, javaPath } = {}) {
    if (process.platform !== 'win32') throw new Error('当前启动核心需要 Windows。');
    if (typeof username !== 'string' || !/^[A-Za-z0-9_]{3,16}$/.test(username)) {
      throw new Error('离线玩家名须为 3–16 个英文字母、数字或下划线。');
    }
    const memory = memoryMiB ?? (instance?.loader && instance.loader !== 'Vanilla' ? 4096 : 2048);
    if (!Number.isSafeInteger(memory) || memory < 768 || memory > 32768) throw new Error('游戏内存须为 768–32768 MiB。');
    if (javaPath !== undefined && (typeof javaPath !== 'string' || !isAbsolute(javaPath))) throw new Error('请选择已探测到的 Java。');
    const info = await plan(root, instance, javaPath);
    if (!info.details.ready) throw new Error(info.details.missing.join(' '));
    const operationId = randomUUID();
    const folder = operationFolder(runs, operationId);
    await mkdir(folder, { recursive: true });
    const state = { operationId, instanceId: instance.id, state: 'queued', authMode: 'offline' };
    await writeJson(join(folder, 'state.json'), state);
    await writeJson(join(folder, 'request.json'), {
      root, instance, username, javaPath: info.internal.java.path, memory, smokeDirectory,
    });
    const child = spawn(process.execPath, [moduleFile, '--game-worker', runs, operationId], {
      detached: true, stdio: 'ignore', windowsHide: true,
    });
    try {
      await once(child, 'spawn');
      child.unref();
      await writeJson(join(folder, 'worker.json'), { pid: child.pid });
    } catch (error) {
      await writeJson(join(folder, 'state.json'), { ...state, state: 'failed', reason: error.message });
      throw error;
    }
    return state;
  }

  async function stop(operationId) {
    const run = await getRun(operationId);
    if (terminalStates.has(run.state)) return run;
    await writeFile(join(operationFolder(runs, operationId), 'stop'), '');
    return { ...run, state: 'stopping' };
  }

  return { inspect, launch: launchInstance, getRun, stop };
}

async function runWorker(stateDir, operationId) {
  const folder = operationFolder(stateDir, operationId);
  let state = await readJson(join(folder, 'state.json'));
  const request = await readJson(join(folder, 'request.json'));
  const logPath = join(folder, 'game.log');
  const stopPath = join(folder, 'stop');
  let release;
  let child;
  let log;
  let monitor;
  const update = async (fields) => {
    state = { ...state, ...fields, workerPid: process.pid, logPath };
    await writeJson(join(folder, 'state.json'), state);
  };

  try {
    await update({ state: 'preparing' });
    const { details, internal } = await plan(request.root, request.instance, request.javaPath);
    if (!details.ready) throw new Error(details.missing.join(' '));
    // The optional override is a local test seam for a disposable game directory.
    const gamePath = request.smokeDirectory ? await realpath(request.smokeDirectory) : internal.gamePath;
    release = await claimGameDirectory(gamePath);
    if (await isFile(stopPath)) {
      await update({ state: 'stopped' });
      return;
    }
    log = await open(logPath, 'a');
    child = await launch({
      gamePath,
      resourcePath: internal.resourcePath,
      version: internal.version,
      javaPath: internal.java.path,
      gameProfile: offlineProfile(request.username),
      accessToken: '0',
      userType: 'legacy',
      maxMemory: request.memory,
      minMemory: Math.min(1024, request.memory),
      nativeRoot: join(folder, 'natives'),
      prechecks: [...LaunchPrecheck.DEFAULT_PRECHECKS],
      extraExecOption: { stdio: ['ignore', log.fd, log.fd], windowsHide: true, shell: false },
      spawn(command, args, options) {
        if (existsSync(stopPath)) throw new Error('启动已取消。');
        return spawn(command, args, options);
      },
    });
    const done = once(child, 'exit');
    done.catch(() => {});
    if (!child.pid) await once(child, 'spawn');
    await update({ state: 'running', pid: child.pid });
    let stopped = false;
    monitor = setInterval(async () => {
      if (!stopped && await isFile(stopPath) && child.exitCode === null) {
        stopped = child.kill();
      }
    }, 650);
    const [exitCode, signal] = await done;
    await update({ state: stopped ? 'stopped' : exitCode === 0 ? 'exited' : 'failed', exitCode, signal });
  } catch (error) {
    if (child && child.exitCode === null && child.pid) child.kill();
    await update({
      state: await isFile(stopPath) ? 'stopped' : 'failed',
      reason: error instanceof Error ? error.message : '启动失败。',
    });
  } finally {
    clearInterval(monitor);
    if (log) await log.close();
    if (release) await release();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href && process.argv[2] === '--game-worker') {
  await runWorker(process.argv[3], process.argv[4]);
}
