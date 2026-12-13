import { link, lstat, readdir, realpath, unlink } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';
import { claimGameDirectory } from './game-engine.mjs';

const modExtension = /^.+\.jar(?:\.disabled)?$/i;
const disabledExtension = /\.disabled$/i;
const displayLimit = 500;

async function entryInfo(path) {
  try {
    const info = await lstat(path);
    if (info.isSymbolicLink() || !info.isFile()) throw new Error('模组路径必须指向普通文件。');
    return info;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function modsDirectory(instance) {
  const gameDirectory = await realpath(instance.gameDirectory);
  const directory = join(gameDirectory, 'mods');
  let info;
  try {
    info = await lstat(directory);
  } catch (error) {
    if (error.code === 'ENOENT') return { gameDirectory, directory, present: false };
    throw error;
  }
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('模组目录必须是实例下的实际目录。');
  const actual = await realpath(directory);
  const within = relative(gameDirectory, actual);
  if (within === '' || within === '..' || within.startsWith(`..${sep}`) || isAbsolute(within)) {
    throw new Error('模组目录超出当前实例。');
  }
  return { gameDirectory, directory: actual, present: true };
}

export async function listInstanceMods(instance) {
  const { directory, present } = await modsDirectory(instance);
  const entries = present ? await readdir(directory, { withFileTypes: true }) : [];
  const files = entries.filter(row => row.isFile() && modExtension.test(row.name))
    .map(row => row.name)
    .sort((left, right) => left.localeCompare(right, 'zh-CN', { numeric: true }));
  const candidates = await Promise.all(files.slice(0, displayLimit).map(async file => {
    const info = await entryInfo(join(directory, file));
    if (!info) return null;
    return {
      file,
      name: file.replace(/\.jar(?:\.disabled)?$/i, ''),
      enabled: !disabledExtension.test(file),
      bytes: info.size,
    };
  }));
  return { instanceId: instance.id, isolated: instance.isolated === true, directory, mods: candidates.filter(Boolean), truncated: files.length > displayLimit };
}

export async function setInstanceModEnabled(instance, { file, enabled } = {}) {
  if (instance.isolated !== true) throw new Error('此实例使用共用目录。请在隔离实例中启用或停用模组。');
  if (typeof file !== 'string' || !modExtension.test(file) || /[\\/:\u0000-\u001f]/.test(file)) {
    throw new Error('请使用模组列表中的 JAR 文件名。');
  }
  if (typeof enabled !== 'boolean') throw new Error('启用状态必须是布尔值。');
  const { gameDirectory } = await modsDirectory(instance);
  const release = await claimGameDirectory(gameDirectory);
  try {
    const { directory, present } = await modsDirectory(instance);
    if (!present) throw new Error('当前实例没有模组目录。');
    const enabledName = file.replace(disabledExtension, '');
    const disabledName = `${enabledName}.disabled`;
    const targetName = enabled ? enabledName : disabledName;
    const source = join(directory, enabled ? disabledName : enabledName);
    const target = join(directory, targetName);
    const [sourceInfo, targetInfo] = await Promise.all([entryInfo(source), entryInfo(target)]);
    if (sourceInfo && targetInfo) throw new Error('启用和停用文件均已存在，请先检查同名模组。');
    if (targetInfo) return { instanceId: instance.id, file: targetName, enabled, changed: false };
    if (!sourceInfo) throw new Error('找不到所选模组。');

    // A hard link claims the new filename without overwriting an existing JAR.
    await link(source, target);
    try {
      await unlink(source);
    } catch (error) {
      // If removing the original failed, keep it and undo our second link.
      await unlink(target);
      throw error;
    }
    return { instanceId: instance.id, file: targetName, enabled, changed: true };
  } finally {
    await release();
  }
}
