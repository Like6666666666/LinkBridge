'use strict';

/**
 * 一键安装 Android Platform Tools（adb）。
 * 仅从 Google 官方地址下载，解压到 App 的用户数据目录，不写入 /usr/local。
 */

const https = require('https');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const URL_MAC = 'https://dl.google.com/android/repository/platform-tools-latest-darwin.zip';

function download(url, dest, onProgress, redirects = 0) {
  return new Promise((resolve, reject) => {
    if (redirects > 5) return reject(new Error('重定向次数过多'));
    https
      .get(url, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          return download(res.headers.location, dest, onProgress, redirects + 1).then(resolve, reject);
        }
        if (res.statusCode !== 200) {
          res.resume();
          return reject(new Error(`下载失败：HTTP ${res.statusCode}`));
        }
        const total = Number(res.headers['content-length'] || 0);
        let received = 0;
        const ws = fs.createWriteStream(dest);
        res.on('data', (chunk) => {
          received += chunk.length;
          if (total && onProgress) onProgress({ received, total });
        });
        res.pipe(ws);
        ws.on('finish', () => resolve({ received, total }));
        ws.on('error', reject);
        res.on('error', reject);
      })
      .on('error', reject);
  });
}

function unzip(zipFile, outDir) {
  return new Promise((resolve, reject) => {
    const child = spawn('/usr/bin/unzip', ['-q', '-o', zipFile, '-d', outDir]);
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`unzip 退出码 ${code}`))));
  });
}

/**
 * @param {string} toolsDir  例如 userData/tools
 * @param {(p:{received:number,total:number})=>void} onProgress
 */
async function install(toolsDir, onProgress) {
  if (process.platform !== 'darwin') throw new Error('当前仅支持 macOS 自动安装');
  fs.mkdirSync(toolsDir, { recursive: true });
  const zipFile = path.join(toolsDir, 'platform-tools.zip');
  await download(URL_MAC, zipFile, onProgress);
  await unzip(zipFile, toolsDir);
  const adbPath = path.join(toolsDir, 'platform-tools', 'adb');
  if (!fs.existsSync(adbPath)) throw new Error('解压后未找到 adb');
  fs.chmodSync(adbPath, 0o755);
  try {
    fs.unlinkSync(zipFile);
  } catch (_) {}
  return { adbPath, dir: path.dirname(adbPath) };
}

module.exports = { install, download, URL_MAC };
