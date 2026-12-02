'use strict';

/**
 * HDC 通道：HarmonyOS NEXT（以及开启 hdc 调试的鸿蒙设备）。
 * hdc 来自 DevEco Studio / HarmonyOS SDK，不随 App 分发。
 *
 * 注意：HarmonyOS NEXT 的公共存储受沙盒限制，hdc 只能稳定访问
 * /data/local/tmp 与调试授权目录；普通用户传照片/文档请优先用
 * “USB 网络共享 + 浏览器”通道（见 web 客户端）。
 */

const { execFile, spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const adb = require('./adb');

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

function isExecutable(p) {
  try {
    return fs.statSync(p).isFile() && (fs.accessSync(p, fs.constants.X_OK), true);
  } catch (_) {
    return false;
  }
}

function scanSdk(dir, depth = 3) {
  const found = [];
  try {
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      let stat;
      try {
        stat = fs.statSync(full);
      } catch (_) {
        continue;
      }
      if (stat.isDirectory() && depth > 0) found.push(...scanSdk(full, depth - 1));
      if (name === 'hdc' && stat.isFile() && isExecutable(full)) found.push(full);
    }
  } catch (_) {}
  return found;
}

async function resolve(extraDirs = []) {
  const candidates = [process.env.LINKBRIDGE_HDC, ...extraDirs].filter(Boolean);

  const sdkRoots = [
    path.join(os.homedir(), 'Library', 'Huawei', 'Sdk'),
    path.join(os.homedir(), 'Library', 'OpenHarmony', 'Sdk'),
    path.join(os.homedir(), 'Library', 'Huawei', 'Sdk', 'openharmony'),
    '/Applications/DevEco-Studio.app/Contents/sdk',
  ];
  for (const root of sdkRoots) candidates.push(...scanSdk(root, 4));

  for (const candidate of candidates) {
    if (isExecutable(candidate)) {
      const info = await version(candidate);
      if (info.ok) return { ...info, path: candidate };
    }
  }

  try {
    const { stdout } = await run('/usr/bin/which', ['hdc']);
    const p = stdout.trim();
    if (p && isExecutable(p)) {
      const info = await version(p);
      if (info.ok) return { ...info, path: p };
    }
  } catch (_) {}

  return { ok: false, path: null, version: '', reason: '未找到 hdc（HarmonyOS SDK 工具链）' };
}

async function version(bin) {
  try {
    const { stdout } = await run(bin, ['-v'], { timeout: 8000 });
    return { ok: true, version: (stdout || '').trim().split('\n')[0] || 'hdc' };
  } catch (_) {
    try {
      const { stdout } = await run(bin, ['version'], { timeout: 8000 });
      return { ok: true, version: (stdout || '').trim().split('\n')[0] || 'hdc' };
    } catch (err) {
      return { ok: false, version: '', reason: (err.message || '').trim() };
    }
  }
}

function parseTargets(stdout) {
  const list = [];
  for (const raw of String(stdout || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('[')) continue;
    // hdc 出错时会直接往 stdout 打印提示，不能把 “Connect server failed” 当成设备
    if (/empty|not found|no target|unauthorized|offline|failed|error|refused|timeout/i.test(line)) continue;
    const id = line.split(/\s+/)[0];
    if (!/^[A-Za-z0-9.:_-]{4,}$/.test(id)) continue;
    list.push({ id, serial: id, model: 'HarmonyOS 设备', state: 'device', channel: 'hdc' });
  }
  return list;
}

async function listDevices(bin) {
  const { stdout } = await run(bin, ['list', 'targets'], { timeout: 15000 });
  return parseTargets(stdout);
}

async function listDir(bin, target, remotePath) {
  const target2 = remotePath || '/';
  const { stdout } = await run(bin, ['-t', target, 'shell', `ls -la ${adb.shQuote(target2)}`], { timeout: 25000 });
  if (/No such file|Permission denied|not exist/i.test(stdout)) {
    throw new Error(stdout.trim().split('\n').pop());
  }
  return adb.parseLs(stdout).map((e) => ({ ...e, path: adb.joinRemote(target2, e.name) }));
}

function transfer(verb, bin, target, from, to, opts = {}) {
  return new Promise((resolve, reject) => {
    adb.spawnLines(bin, ['-t', target, 'file', verb, from, to], {
      signal: opts.signal,
      onLine: (line) => {
        const p = adb.parseProgress(line);
        if (p) {
          if (opts.onProgress) opts.onProgress({ percent: p.percent, currentFile: p.file });
        }
      },
      onExit: ({ code, error }) => {
        if (error) reject(error);
        else if (code === 0) resolve({ ok: true });
        else reject(new Error(`hdc file ${verb} 退出码 ${code}`));
      },
    });
  });
}

const recv = (bin, target, remote, local, opts) => transfer('recv', bin, target, remote, local, opts);
const send = (bin, target, local, remote, opts) => transfer('send', bin, target, local, remote, opts);

function spawnLinesSafe(bin, args, opts) {
  return adb.spawnLines(bin, args, opts);
}

module.exports = {
  resolve,
  version,
  parseTargets,
  listDevices,
  listDir,
  recv,
  send,
  spawnLines: spawnLinesSafe,
  run,
};
