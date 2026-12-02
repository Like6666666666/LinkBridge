'use strict';

/**
 * ADB 通道：Android / HarmonyOS 4 及更早版本（EMUI、MagicOS 等仍兼容 ADB 的系统）。
 * 只依赖系统里已有的 adb 可执行文件，不捆绑二进制、不要求 root。
 */

const { execFile, spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

function run(file, args, options = {}) {
  return new Promise((resolve, reject) => {
    execFile(
      file,
      args,
      { encoding: 'utf8', timeout: options.timeout || 20000, maxBuffer: 64 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) {
          err.stdout = stdout;
          err.stderr = stderr;
          reject(err);
        } else {
          resolve({ stdout, stderr });
        }
      }
    );
  });
}

function expandHome(p) {
  if (!p) return p;
  return p.startsWith('~') ? path.join(os.homedir(), p.slice(1)) : p;
}

function isExecutable(p) {
  try {
    fs.accessSync(p, fs.constants.X_OK);
    return fs.statSync(p).isFile();
  } catch (_) {
    return false;
  }
}

/** 常见 adb 位置：App 内置、Homebrew、Android Studio SDK、我们自己的下载目录、PATH */
async function resolve(extraDirs = []) {
  const bundled = [
    process.resourcesPath && path.join(process.resourcesPath, 'tools', 'platform-tools', 'adb'),
    path.join(__dirname, '..', '..', 'vendor', 'platform-tools', 'adb'),
  ].filter(Boolean);

  const candidates = [
    process.env.LINKBRIDGE_ADB,
    ...bundled,
    ...extraDirs,
    '/opt/homebrew/bin/adb',
    '/usr/local/bin/adb',
    expandHome('~/Library/Android/sdk/platform-tools/adb'),
    expandHome('~/Android/Sdk/platform-tools/adb'),
    '/Applications/Android Studio.app/Contents/sdk/platform-tools/adb',
    expandHome('~/Library/Application Support/LinkBridge/platform-tools/adb'),
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (isExecutable(candidate)) {
      const info = await version(candidate);
      if (info.ok) return { ...info, path: candidate };
    }
  }

  // 最后尝试 PATH
  try {
    const { stdout } = await run('/usr/bin/which', ['adb']);
    const p = stdout.trim();
    if (p && isExecutable(p)) {
      const info = await version(p);
      if (info.ok) return { ...info, path: p };
    }
  } catch (_) {}

  return { ok: false, path: null, version: '', reason: '未找到 adb（Android Platform Tools）' };
}

async function version(bin) {
  try {
    const { stdout } = await run(bin, ['version'], { timeout: 8000 });
    const first = (stdout || '').split('\n').find((l) => l.trim());
    return { ok: true, version: (first || '').trim() };
  } catch (err) {
    return { ok: false, version: '', reason: (err.stderr || err.message || '').trim() };
  }
}

/** 解析 `adb devices -l` */
function parseDevices(stdout) {
  const list = [];
  const lines = String(stdout || '').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('List of devices') || trimmed.startsWith('*')) continue;
    const cols = trimmed.split(/\s+/);
    if (cols.length < 2) continue;
    const serial = cols[0];
    const state = cols[1];
    if (!/^(device|offline|unauthorized|recovery|sideload|bootloader|no|unknown)$/i.test(state)) continue;
    const extra = {};
    for (const col of cols.slice(2)) {
      const idx = col.indexOf(':');
      if (idx > 0) extra[col.slice(0, idx)] = col.slice(idx + 1);
    }
    const model = (extra.model || '').replace(/_/g, ' ');
    list.push({
      id: serial,
      serial,
      state,
      model: model || extra.device || 'Android 设备',
      product: extra.product || '',
      device: extra.device || '',
      transportId: extra.transport_id || '',
      channel: 'adb',
      raw: trimmed,
    });
  }
  return list;
}

async function listDevices(bin) {
  const { stdout } = await run(bin, ['devices', '-l'], { timeout: 15000 });
  return parseDevices(stdout);
}

/** POSIX shell 单引号转义，供 `adb shell` 在设备端执行 */
function shQuote(str) {
  return "'" + String(str).replace(/'/g, "'\\''") + "'";
}

function joinRemote(dir, name) {
  if (!dir || dir === '/') return '/' + name;
  return dir.replace(/\/+$/, '') + '/' + name;
}

/** 解析 `ls -la` 输出（toybox / GNU 均可） */
function parseLs(stdout) {
  const entries = [];
  const lines = String(stdout || '').split(/\r?\n/);
  // 两种时间格式：ISO（toybox/新版 busybox）与 “Aug 12 10:20”（老版 ls）
  const reIso = /^([bcdlps-])([rwxsStT-]{9})(?:[+@.])?\s+\d+\s+(\S+)\s+(\S+)\s+(\d+)\s+(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?)\s+(.*)$/;
  const reShort = /^([bcdlps-])([rwxsStT-]{9})(?:[+@.])?\s+\d+\s+(\S+)\s+(\S+)\s+(\d+)\s+([A-Z][a-z]{2})\s+(\d{1,2})\s+(\d{2}:\d{2}(?::\d{2})?)\s+(.*)$/;

  for (const line of lines) {
    const trimmed = line.replace(/\r$/, '');
    if (!trimmed || /^total\s+/i.test(trimmed)) continue;
    let m = reIso.exec(trimmed);
    if (!m) m = reShort.exec(trimmed);
    if (!m) continue;

    // 正则捕获组数：ISO 为 8 组（m.length 9），短格式为 9 组（m.length 10）
    const isIso = m.length === 9;
    let name = m[isIso ? 8 : 9] || '';
    if (!name) continue;
    const typeChar = m[1];
    let linkTarget = '';
    const arrow = name.indexOf(' -> ');
    if (arrow > 0) {
      linkTarget = name.slice(arrow + 4).trim();
      name = name.slice(0, arrow).trim();
    }
    let type = 'file';
    if (typeChar === 'd') type = 'dir';
    else if (typeChar === 'l') type = 'link';
    else if (typeChar === 'b' || typeChar === 'c') type = 'other';

    const size = Number(m[5]);
    entries.push({
      name,
      type,
      size: Number.isFinite(size) ? size : 0,
      mode: typeChar + m[2],
      owner: m[3],
      mtime: (isIso ? `${m[6]} ${m[7]}` : `${m[6]} ${m[7]} ${m[8]}`).trim(),
      linkTarget,
      sizeBytesKnown: typeChar === '-',
    });
  }
  return entries;
}

function sortEntries(entries) {
  const weight = (e) => (e.type === 'dir' ? 0 : e.type === 'file' ? 1 : 2);
  return entries.sort((a, b) => {
    const w = weight(a) - weight(b);
    if (w !== 0) return w;
    return a.name.localeCompare(b.name, 'zh-Hans-CN', { numeric: true });
  });
}

async function listDir(bin, serial, remotePath) {
  const target = remotePath || '/';
  let out;
  try {
    out = await run(bin, ['-s', serial, 'shell', `ls -la ${shQuote(target)}`], { timeout: 25000 });
  } catch (err) {
    const msg = (err.stderr || err.stdout || err.message || '').trim();
    out = await run(bin, ['-s', serial, 'shell', `ls -l ${shQuote(target)}`], { timeout: 25000 }).catch(() => {
      throw new Error(msg || '无法读取设备目录');
    });
  }
  const stdout = out.stdout || '';
  if (/No such file or directory|Permission denied/i.test(stdout)) {
    throw new Error(stdout.trim().split('\n').pop());
  }
  const entries = parseLs(stdout).filter((e) => e.type !== 'other' || e.size > 0);
  return sortEntries(entries).map((e) => ({ ...e, path: joinRemote(target, e.name) }));
}

/** 用 `du -sk` 估算目录大小（KB）；失败返回 null */
async function dirSize(bin, serial, remotePath) {
  try {
    const { stdout } = await run(bin, ['-s', serial, 'shell', `du -sk ${shQuote(remotePath)}`], { timeout: 30000 });
    const m = /\d+/.exec(stdout.trim());
    if (m) return Number(m[0]) * 1024;
  } catch (_) {}
  return null;
}

/**
 * 生命周期：spawn + 按行回调。
 * adb 的进度用 \r 刷新，所以按 \r 和 \n 一起切。
 */
function spawnLines(bin, args, { onLine, onExit, signal, env } = {}) {
  const child = spawn(bin, args, { env: { ...process.env, ...(env || {}) } });
  let buf = '';
  const pump = (chunk) => {
    buf += chunk.toString('utf8');
    const parts = buf.split(/[\r\n]+/);
    buf = parts.pop() || '';
    for (const part of parts) {
      if (part.trim() && onLine) onLine(part.trim());
    }
  };
  child.stdout.on('data', pump);
  child.stderr.on('data', pump);
  child.on('error', (err) => onExit && onExit({ code: -1, error: err }));
  child.on('close', (code) => {
    if (buf.trim() && onLine) onLine(buf.trim());
    if (onExit) onExit({ code });
  });
  const abort = () => {
    try {
      child.kill('SIGTERM');
    } catch (_) {}
  };
  if (signal) {
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true });
  }
  return child;
}

/** 解析进度行：`[ 42%] /sdcard/a.jpg` */
function parseProgress(line) {
  const m = /\[?\s*(\d{1,3})%\s*\]?\s*(.*)$/.exec(line);
  if (!m) return null;
  return { percent: Math.min(100, Number(m[1])), file: (m[2] || '').trim() };
}

function pull(bin, serial, remotePath, localDir, opts = {}) {
  return new Promise((resolve, reject) => {
    let current = '';
    spawnLines(bin, ['-s', serial, 'pull', remotePath, localDir], {
      signal: opts.signal,
      onLine: (line) => {
        const p = parseProgress(line);
        if (p) {
          if (p.file) current = p.file;
          if (opts.onProgress) opts.onProgress({ percent: p.percent, currentFile: current });
        } else if (opts.onLine) {
          opts.onLine(line);
        }
      },
      onExit: ({ code, error }) => {
        if (error) reject(error);
        else if (code === 0) resolve({ ok: true });
        else reject(new Error(`adb pull 退出码 ${code}`));
      },
    });
  });
}

function push(bin, serial, localPath, remoteDir, opts = {}) {
  return new Promise((resolve, reject) => {
    let current = '';
    spawnLines(bin, ['-s', serial, 'push', localPath, remoteDir], {
      signal: opts.signal,
      onLine: (line) => {
        const p = parseProgress(line);
        if (p) {
          if (p.file) current = p.file;
          if (opts.onProgress) opts.onProgress({ percent: p.percent, currentFile: current });
        }
      },
      onExit: ({ code, error }) => {
        if (error) reject(error);
        else if (code === 0) resolve({ ok: true });
        else reject(new Error(`adb push 退出码 ${code}`));
      },
    });
  });
}

async function mkdir(bin, serial, remotePath) {
  await run(bin, ['-s', serial, 'shell', `mkdir -p ${shQuote(remotePath)}`], { timeout: 15000 });
}

async function remove(bin, serial, remotePath) {
  await run(bin, ['-s', serial, 'shell', `rm -rf ${shQuote(remotePath)}`], { timeout: 15000 });
}

/** 设备常见存储根目录（仅做提示，不强制） */
function storageRoots() {
  return ['/sdcard', '/storage/emulated/0', '/storage/self/primary', '/storage'];
}

module.exports = {
  resolve,
  version,
  parseDevices,
  parseLs,
  parseProgress,
  listDevices,
  listDir,
  dirSize,
  pull,
  push,
  mkdir,
  remove,
  shQuote,
  joinRemote,
  storageRoots,
  run,
};
