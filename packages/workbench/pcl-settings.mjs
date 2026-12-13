import { gameWorkspace } from './paths.mjs'
import { execFile } from 'node:child_process'
import { lstat, open, realpath } from 'node:fs/promises'
import { isAbsolute, join, parse, resolve, sep } from 'node:path'
import { promisify } from 'node:util'

// Only the authenticated owner HTTP handler can reach this reader. In particular,
// the root is never used by the launcher, instance scanner, agent or CLI.
const windows = process.platform === 'win32'
const maxBytes = 512 * 1024
const fields = new Set([
  'LoginLegacyName', 'CacheMsV2Name', 'CacheMsName',
  'LaunchArgumentIndie', 'LaunchArgumentIndieV2',
  'LaunchArgumentWindowType', 'LaunchArgumentWindowWidth', 'LaunchArgumentWindowHeight',
  'WindowWidth', 'WindowHeight',
])

function check(condition) {
  if (!condition) throw new Error('Invalid PCL configuration')
}

function localRoot(input) {
  check(typeof input === 'string' && input.length <= 1024 && !/[\x00-\x1f\x7f]/.test(input))
  const root = input.trim()
  check(isAbsolute(root) && !/^[\\/]{2}/.test(root))
  if (windows) check(/^[a-z]:[\\/]/i.test(root))
  else check(!root.includes('\\'))
  const parts = root.slice(parse(root).root.length).split(/[\\/]/)
  for (const part of parts) {
    check(!/[<>:"|?*]|[. ]$/.test(part) && !/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part))
    check(!/^\.minecraft$/i.test(part))
  }
  check(!/[\\/]versions[\\/][^\\/]+[\\/]?$/i.test(root))
  return resolve(root)
}

// lstat recognizes junctions and symlinks, but not every Windows reparse tag.
// Check the drive before touching the path and reject every reparse component.
// The script is constant; the supplied path is data only, never a shell argument.
const inspectWindowsPath = String.raw`
$ErrorActionPreference = 'Stop'
$p = $env:MCL_LOCAL_INI
$d = [System.IO.DriveInfo]::new($p.Substring(0,3))
if ($d.DriveType -notin 'Fixed','Removable','Ram') { exit 1 }
$part = $d.Name
foreach ($name in $p.Substring(3).Split('\')) {
  $part = [IO.Path]::Combine($part, $name)
  if ([IO.File]::GetAttributes($part) -band [IO.FileAttributes]::ReparsePoint) { exit 1 }
}
`
async function checkPath(file) {
  if (windows) {
    const system = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    await promisify(execFile)(system, ['-NoLogo','-NoProfile','-NonInteractive','-Command',inspectWindowsPath], {
      windowsHide: true, timeout: 5000, maxBuffer: 4096, env: {
        SystemRoot: process.env.SystemRoot, WINDIR: process.env.SystemRoot, MCL_LOCAL_INI: file,
      },
    })
  }
  let path = parse(file).root
  let info
  for (const part of file.slice(path.length).split(sep)) {
    path = join(path, part)
    info = await lstat(path, { bigint: true })
    check(path === file ? info.isFile() && info.nlink === 1n : info.isDirectory())
  }
  const canonical = await realpath(file)
  check(windows ? canonical.toLowerCase() === file.toLowerCase() : canonical === file)
  check(info.size > 0 && info.size <= maxBytes)
  return info
}

function decode(bytes) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
  catch { return new TextDecoder('gb18030', { fatal: true }).decode(bytes) }
}

// Parse colon-separated PCL lines incrementally. Never collect arbitrary text,
// login JSON, launch commands, profiles, account files, logs or registry data.
async function readFields(handle, size) {
  const result = new Map()
  const chunk = Buffer.alloc(4096)
  const value = Buffer.alloc(2048)
  let key = '', reading = false, ignore = false, used = 0, offset = 0
  function endLine() {
    if (reading && !ignore) result.set(key, decode(value.subarray(0, used)).trim())
    key = ''
    reading = ignore = false
    used = 0
  }
  while (offset < size) {
    const { bytesRead } = await handle.read(chunk, 0, Math.min(chunk.length, size - offset), offset)
    check(bytesRead)
    const bom = !offset && chunk[0] === 0xef && chunk[1] === 0xbb && chunk[2] === 0xbf
    for (let i = bom ? 3 : 0; i < bytesRead; i++) {
      const c = chunk[i]
      if (c === 10 || c === 13) endLine()
      else if (ignore) continue
      else if (reading) {
        if (used < value.length) value[used++] = c
        else ignore = true
      } else if (c === 58) {
        reading = fields.has(key)
        ignore = !reading
      } else if (key.length < 40 && c >= 48 && c <= 122) key += String.fromCharCode(c)
      else ignore = true
    }
    offset += bytesRead
  }
  endLine()
  check(result.size)
  return result
}

function project(fields) {
  const names = (key, pattern) => [...new Set((fields.get(key) || '').split('¨')
    .map(name => name.trim()).filter(name => pattern.test(name)))].slice(0, 32)
  const option = key => /^[0-4]$/.test(fields.get(key) || '') ? Number(fields.get(key)) : null
  const size = prefix => {
    const width = fields.get(prefix + 'Width'), height = fields.get(prefix + 'Height')
    return [width, height].every(s => /^\d{2,5}$/.test(s || '') && Number(s) <= 32768)
      ? [Number(width), Number(height)] : null
  }
  const windowMode = option('LaunchArgumentWindowType')
  return {
    offline: names('LoginLegacyName', /^[a-zA-Z0-9_\p{Script=Han}]{1,16}$/u),
    microsoft: [...new Set(['CacheMsV2Name','CacheMsName'].flatMap(key => names(key, /^[a-zA-Z0-9_]{3,16}$/)))],
    isolation: option('LaunchArgumentIndieV2') ?? option('LaunchArgumentIndie'),
    windowMode, gameSize: windowMode === 3 ? size('LaunchArgumentWindow') : null,
    launcherSize: size('Window'),
  }
}

export async function previewPclSettings(args, config = {}) {
  try {
    check(args && typeof args === 'object' && !Array.isArray(args) && Object.keys(args).length === 1)
    const workspace = Object.hasOwn(args, 'workspace') && args.workspace === true
    check(workspace || Object.hasOwn(args, 'root'))
    const root = localRoot(workspace ? config.root ?? gameWorkspace() : args.root)
    const file = join(root, 'PCL', 'Setup.ini')
    const info = await checkPath(file)
    const handle = await open(file, 'r')
    try {
      const sameFile = s => s.isFile() && s.nlink === 1n && s.dev === info.dev && s.ino === info.ino &&
        s.size === info.size && s.mtimeNs === info.mtimeNs
      check(sameFile(await handle.stat({ bigint: true })))
      const settings = project(await readFields(handle, Number(info.size)))
      check(sameFile(await handle.stat({ bigint: true })))
      return { root, ...settings }
    } finally { await handle.close() }
  } catch {
    // Never echo filesystem errors, untrusted field values or subprocess output.
    throw new Error('无法读取 PCL 配置，请指定含 PCL\\Setup.ini 的本机启动器根目录。')
  }
}
