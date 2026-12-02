'use strict';

/**
 * USB 直连（adb reverse）
 *
 * 背景：Android 的「USB 网络共享」在 macOS 上依赖 RNDIS 驱动，而 macOS 并不自带，
 * Apple Silicon 上也没有可用的第三方 kext，于是手机开了共享、Mac 却不会出现网卡。
 *
 * 这条通道换一个思路：不改网络配置，直接用 USB 调试链路做反向端口映射
 *   adb -s <serial> reverse tcp:52180 tcp:52180
 * 手机访问 http://127.0.0.1:52180 就会被送到 Mac 上的 LinkBridge 服务。
 * 全程只走数据线，不要求手机和 Mac 在同一网段，也不受 Wi-Fi 影响。
 */

const { execFile } = require('child_process');

function run(bin, args, timeout = 20000) {
  return new Promise((resolve, reject) => {
    execFile(
      bin,
      args,
      { encoding: 'utf8', timeout, maxBuffer: 8 * 1024 * 1024 },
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

/** 端口必须是 1024–65535 的整数，避免把 80 / 443 之类系统端口映射出去 */
function assertPort(port) {
  const n = typeof port === 'string' ? Number(port.trim()) : port;
  if (!Number.isInteger(n) || n < 1024 || n > 65535) {
    throw new Error(`端口不合法：${port}`);
  }
  return n;
}

function assertSerial(serial) {
  const s = String(serial || '').trim();
  if (!s || /^-/.test(s) || /\s/.test(s)) throw new Error('设备序列号不合法');
  return s;
}

function argsForAdd(serial, port) {
  const s = assertSerial(serial);
  const p = assertPort(port);
  return ['-s', s, 'reverse', `tcp:${p}`, `tcp:${p}`];
}

function argsForRemove(serial, port) {
  const s = assertSerial(serial);
  const p = assertPort(port);
  return ['-s', s, 'reverse', '--remove', `tcp:${p}`];
}

function argsForList(serial) {
  return ['-s', assertSerial(serial), 'reverse', '--list'];
}

/**
 * 解析 `adb reverse --list`：
 *   tcp:52180 tcp:52180
 *   host-192.168.1.2:5555 tcp:52180 tcp:52180
 */
function parseList(text) {
  const list = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || /^no reverse/i.test(t)) continue;
    const m = /^(?:(\S+)\s+)?tcp:(\d{1,5})\s+tcp:(\d{1,5})$/i.exec(t);
    if (!m) continue;
    list.push({
      serial: m[1] || '',
      localPort: Number(m[2]),
      remotePort: Number(m[3]),
      raw: t,
    });
  }
  return list;
}

async function add(adbPath, serial, port) {
  if (!adbPath) throw new Error('未找到 adb，无法建立 USB 直连');
  const args = argsForAdd(serial, port);
  await run(adbPath, args, 15000);
  return { serial: assertSerial(serial), port: assertPort(port) };
}

async function remove(adbPath, serial, port) {
  if (!adbPath) return;
  const args = argsForRemove(serial, port);
  await run(adbPath, args, 12000);
}

async function list(adbPath, serial) {
  const { stdout } = await run(adbPath, argsForList(serial), 12000);
  return parseList(stdout);
}

/**
 * 给多台设备逐一建立映射，单台失败不影响其他设备。
 * @returns {{ ok: Array, failed: Array }}
 */
async function establish(adbPath, serials, port) {
  const ok = [];
  const failed = [];
  for (const serial of serials || []) {
    try {
      await add(adbPath, serial, port);
      ok.push({ serial, port: assertPort(port) });
    } catch (err) {
      failed.push({
        serial,
        message: (err.stderr || err.message || '').trim() || 'adb reverse 失败',
      });
    }
  }
  return { ok, failed };
}

module.exports = {
  add,
  remove,
  list,
  establish,
  parseList,
  assertPort,
  assertSerial,
  argsForAdd,
  argsForRemove,
  argsForList,
};
