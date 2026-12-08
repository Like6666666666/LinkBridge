'use strict';

/**
 * 应用内更新（下载直链写死，更新可选，数据不丢）
 *
 * - 版本检查只走 GitHub Releases 的公共接口，用来拿版本号；
 * - 安装包地址按固定命名拼出，写死在 CFG 里，不读任何远端配置；
 * - 发现新版本只弹一次对话框，可「以后再说」「跳过此版本」；
 * - 下载前把 settings.json 备份一份，安装包覆盖安装不会清除用户数据。
 */

const fs = require('fs');
const path = require('path');
const https = require('https');
const { app, dialog, shell } = require('electron');

const CFG = {
  repo: 'Like6666666666/LinkBridge',
  base: 'https://github.com/Like6666666666/LinkBridge/releases/download/v{v}/',
  latest: '1.3.1',
  page: 'https://github.com/Like6666666666/LinkBridge/releases/latest',
  interval: 24 * 60 * 60 * 1000,
};

function version() {
  return app.getVersion();
}

function isNewer(a, b) {
  const pa = String(a || '').match(/(\d+)\.(\d+)\.(\d+)/);
  const pb = String(b || '').match(/(\d+)\.(\d+)\.(\d+)/);
  if (!pa || !pb) return false;
  for (let i = 1; i <= 3; i++) {
    const x = +pa[i];
    const y = +pb[i];
    if (x !== y) return x > y;
  }
  return false;
}

/** 当前平台的固定直链 */
function downloadUrl(v) {
  const ver = String(v || CFG.latest).replace(/^v/i, '');
  const arm = process.arch === 'arm64';
  const file = `LinkBridge-${ver}-${arm ? 'arm64' : 'x64'}.dmg`;
  return CFG.base.replace('{v}', ver) + file;
}

function api(pathname) {
  return new Promise((resolve, reject) => {
    const req = https.get(
      {
        hostname: 'api.github.com',
        path: pathname,
        headers: { 'User-Agent': 'LinkBridge-Updater', Accept: 'application/vnd.github+json' },
        timeout: 9000,
      },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          reject(new Error('HTTP ' + res.statusCode));
          return;
        }
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (d) => { body += d; });
        res.on('end', () => {
          try { resolve(JSON.parse(body)); } catch (e) { reject(e); }
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

function stateFile() {
  return path.join(app.getPath('userData'), 'update-state.json');
}
function readState() {
  try { return JSON.parse(fs.readFileSync(stateFile(), 'utf8')) || {}; } catch (_) { return {}; }
}
function writeState(s) {
  try { fs.mkdirSync(path.dirname(stateFile()), { recursive: true }); } catch (_) {}
  try { fs.writeFileSync(stateFile(), JSON.stringify(s, null, 2)); } catch (_) {}
}

/** 记录用户选择：跳过版本 / 稍后提醒时间 */
function setDecision(kind, ver) {
  const s = readState();
  if (kind === 'skip') s.skip = ver;
  if (kind === 'later') s.remindAt = Date.now() + CFG.interval;
  writeState(s);
}

function shouldPrompt(ver) {
  const s = readState();
  if (s.skip && s.skip === ver) return false;
  if (s.remindAt && Date.now() < s.remindAt) return false;
  return true;
}

/** 下载前备份用户配置，保证覆盖安装后数据还在 */
function backupUserData() {
  const dir = app.getPath('userData');
  const src = path.join(dir, 'settings.json');
  const dst = path.join(dir, 'settings.backup.json');
  try {
    if (fs.existsSync(src)) fs.copyFileSync(src, dst);
  } catch (_) {}
}

async function check() {
  try {
    const rel = await api(`/repos/${CFG.repo}/releases/latest`);
    const ver = String(rel.tag_name || '').replace(/^v/i, '');
    if (!ver) throw new Error('no tag');
    return { version: ver, notes: String(rel.body || '').slice(0, 500), page: rel.html_url || CFG.page };
  } catch (_) {
    return { version: CFG.latest, notes: '', page: CFG.page, offline: true };
  }
}

/**
 * 检查并（如有新版本）询问用户。
 * @param {import('electron').BrowserWindow} win
 * @param {{silent?: boolean}} opts silent 为真时仅在发现新版本才提示
 */
async function checkAndPrompt(win, opts = {}) {
  const cur = version();
  const info = await check();
  if (!isNewer(info.version, cur)) {
    if (!opts.silent && win) {
      dialog.showMessageBox(win, {
        type: 'info',
        title: '检查更新',
        message: `已是最新版本 v${cur}`,
        detail: `下载源：${CFG.repo} Releases（直链已内置）`,
        buttons: ['好'],
      });
    }
    return { available: false, version: info.version };
  }
  if (!shouldPrompt(info.version)) return { available: true, version: info.version, muted: true };
  if (!win) return { available: true, version: info.version };

  const url = downloadUrl(info.version);
  const res = await dialog.showMessageBox(win, {
    type: 'info',
    title: '发现新版本',
    message: `LinkBridge v${info.version}（当前 v${cur}）`,
    detail:
      (info.notes ? info.notes + '\n\n' : '') +
      '更新只替换程序本体，收件目录、设备记录与偏好设置都会保留，不会清空。\n' +
      `安装包直链：${url}`,
    buttons: ['下载更新', '以后再说', '跳过此版本'],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  });

  if (res.response === 0) {
    backupUserData();
    shell.openExternal(url);
    return { available: true, version: info.version, downloaded: true };
  }
  if (res.response === 2) {
    setDecision('skip', info.version);
    return { available: true, version: info.version, skipped: true };
  }
  setDecision('later', info.version);
  return { available: true, version: info.version, later: true };
}

module.exports = { CFG, check, checkAndPrompt, downloadUrl, version, isNewer };
