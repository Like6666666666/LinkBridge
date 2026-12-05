'use strict';

/**
 * 主进程与界面之间的全部能力装配。
 * 渲染进程只能通过 preload 暴露的白名单接口访问这里。
 */

const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const path = require('path');

const { shell, Notification, powerSaveBlocker } = require('electron');

const adb = require('./core/adb');
const hdc = require('./core/hdc');
const usbnet = require('./core/usbnet');
const usbreverse = require('./core/usbreverse');
const { NetMonitor } = require('./core/netmon');
const P = require('./core/paths');
const { UtpServer } = require('./core/utp');
const { TransferQueue } = require('./core/queue');

/**
 * @param {object} opts
 * @param {import('electron').BrowserWindow} opts.win
 * @param {object} opts.app
 * @param {object} opts.settings
 * @param {object} opts.logger
 */
function createServices({ win, app, settings, logger }) {
  let winRef = win;
  const setWindow = (w) => { winRef = w; };
  const userData = app.getPath('userData');
  const toolsDir = path.join(userData, 'tools');
  const platformToolsDir = path.join(toolsDir, 'platform-tools');

  const state = {
    adb: { ok: false, path: null, version: '', reason: '尚未检测' },
    hdc: { ok: false, path: null, version: '', reason: '尚未检测' },
    interfaces: [],
    installedTools: false,
    bridge: { running: false, port: 0, devices: [], urls: [], error: '' },
  };

  const inbox = () => {
    const saved = settings.get('inbox');
    return saved && saved.trim() ? path.resolve(saved) : P.defaultInbox();
  };

  const queue = new TransferQueue({ concurrency: 2, logger });
  const server = new UtpServer({ root: inbox(), port: settings.get('port') || 52180, logger });
  const powerBlockerId = { value: 0 };
  const netmon = new NetMonitor({ logger });

  /** 事件统一出口：渲染进程、日志、通知 */
  function send(type, payload) {
    if (!winRef || winRef.isDestroyed()) return;
    winRef.webContents.send('lb:event', { type, payload, at: Date.now() });
  }

  queue.on('update', (snap) => {
    send('queue:update', snap);
    const active = snap.items.some((i) => i.status === 'running');
    if (active && !powerBlockerId.value) {
      powerBlockerId.value = powerSaveBlocker.start('prevent-app-suspension');
    } else if (!active && powerBlockerId.value) {
      try {
        powerSaveBlocker.stop(powerBlockerId.value);
      } catch (_) {}
      powerBlockerId.value = 0;
    }
  });

  server.on('transfer', (evt) => {
    if (evt.type === 'start') {
      queue.upsertExternal({
        id: evt.id,
        title: evt.name,
        direction: evt.direction,
        bytes: evt.bytes || 0,
        total: evt.total >= 0 ? evt.total : null,
        status: 'running',
      });
    } else if (evt.type === 'progress') {
      queue.upsertExternal({
        id: evt.id,
        title: evt.name,
        direction: evt.direction,
        bytes: evt.bytes,
        total: evt.total >= 0 ? evt.total : null,
        status: 'running',
        speed: evt.speed || 0,
      });
    } else if (evt.type === 'done') {
      queue.upsertExternal({
        id: evt.id,
        title: evt.name,
        direction: evt.direction,
        bytes: evt.bytes,
        total: evt.total,
        status: 'done',
      });
      notify('传输完成', `${evt.name} 已保存到收件箱`);
      send('toast', { kind: 'success', message: `${evt.name} 已接收` });
    } else if (evt.type === 'error') {
      queue.upsertExternal({
        id: evt.id,
        title: evt.name,
        direction: evt.direction,
        status: 'error',
        error: evt.error,
      });
    }
  });

  server.on('status', (st) => send('server:status', st));

  function notify(title, body) {
    try {
      if (winRef && winRef.isFocused()) return;
      if (!Notification.isSupported()) return;
      const n = new Notification({ title, body, silent: false });
      n.on('click', () => {
        if (winRef && !winRef.isDestroyed()) {
          winRef.show();
          winRef.focus();
        }
      });
      n.show();
    } catch (_) {}
  }

  async function refreshBins() {
    const extraAdb = [path.join(platformToolsDir, 'adb')];
    const [a, h] = await Promise.all([adb.resolve(extraAdb), hdc.resolve([path.join(toolsDir, 'hdc')])]);
    state.adb = a;
    state.hdc = h;
    return { adb: a, hdc: h };
  }

  async function init() {
    P.ensureDir(inbox());
    await refreshBins();
    if (state.adb.ok) {
      try {
        await adb.run(state.adb.path, ['start-server'], { timeout: 12000 });
      } catch (_) {}
    }
    await refreshInterfaces();
    if (settings.get('autoStartServer')) {
      const addrs = usbnet.usbAddresses(state.interfaces);
      if (addrs.length) {
        try {
          await server.start(addrs);
          send('server:status', server.status());
        } catch (err) {
          logger.warn('自动启动 USB 通道失败', err.message);
        }
      }
    }
  }

  async function refreshInterfaces() {
    state.interfaces = await usbnet.listInterfaces();
    return state.interfaces;
  }

  function binFor(channel) {
    const info = channel === 'hdc' ? state.hdc : state.adb;
    if (!info.ok) throw new Error(channel === 'hdc' ? '未找到 hdc，请安装 HarmonyOS SDK 或 DevEco Studio' : '未找到 adb，可在设置里一键安装 Platform Tools');
    return info.path;
  }

  async function listDevices() {
    const result = { adb: [], hdc: [], interfaces: state.interfaces, errors: [] };
    if (state.adb.ok) {
      try {
        result.adb = await adb.listDevices(state.adb.path);
      } catch (err) {
        result.errors.push({ channel: 'adb', message: (err.stderr || err.message || '').trim() });
      }
    }
    if (state.hdc.ok) {
      try {
        result.hdc = await hdc.listDevices(state.hdc.path);
      } catch (err) {
        result.errors.push({ channel: 'hdc', message: (err.message || '').trim() });
      }
    }
    return result;
  }

  async function listRemote({ channel, target, remotePath }) {
    const bin = binFor(channel);
    if (channel === 'hdc') return hdc.listDir(bin, target, remotePath);
    return adb.listDir(bin, target, remotePath);
  }

  function queuePull({ channel, target, items, destDir }) {
    const bin = binFor(channel);
    const dest = destDir && destDir.trim() ? path.resolve(destDir) : inbox();
    P.ensureDir(dest);
    settings.set('lastDestDir', dest);

    for (const entry of items) {
      const isDir = entry.type === 'dir';
      const totalBytes = isDir ? null : Math.max(0, Number(entry.size) || 0);
      queue.add({
        channel,
        title: entry.name,
        subtitle: `${channel.toUpperCase()} · 来自设备`,
        direction: 'to-mac',
        totalBytes,
        runner: async (report, { signal }) => {
          const tmp = path.join(dest, `.linkbridge-tmp-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`);
          await fsp.mkdir(tmp, { recursive: true });
          let filesDone = 0;
          try {
            if (isDir) {
              const estimate = channel === 'adb' ? await adb.dirSize(bin, target, entry.path) : null;
              if (estimate) report({ bytes: 0, total: estimate });
              const transferPromise = channel === 'hdc'
                ? hdc.recv(bin, target, entry.path, tmp, {
                    signal,
                    onProgress: (p) => report({ percent: p.percent, currentFile: p.currentFile, filesDone }),
                  })
                : adb.pull(bin, target, entry.path, tmp, {
                    signal,
                    onProgress: (p) => {
                      if (p.percent >= 100) filesDone += 1;
                      report({ percent: p.percent, currentFile: p.currentFile, filesDone });
                    },
                  });
              await transferPromise;
            } else {
              const remoteName = entry.path.replace(/\/+$/, '').split('/').pop();
              const ok = (p) => {
                report({ bytes: totalBytes ? (totalBytes * p.percent) / 100 : 0, percent: p.percent, currentFile: remoteName });
              };
              // 单文件：直接把这一个文件拉进临时目录，避免顺带下载同目录下的其他文件
              if (channel === 'hdc') {
                await hdc.recv(bin, target, entry.path, path.join(tmp, remoteName), { signal, onProgress: ok });
              } else {
                await adb.pull(bin, target, entry.path, tmp, { signal, onProgress: ok });
              }
            }
            const produced = path.join(tmp, path.basename(entry.path));
            const alt = path.join(tmp, entry.name);
            // adb 对“0 files pulled”也返回 0，必须真的看到文件才算成功，否则会骗用户说已保存
            if (!fs.existsSync(produced) && !fs.existsSync(alt)) {
              throw new Error(`没有取回「${entry.name}」：设备端可能无权限，或 adbd 没有返回文件`);
            }
            const source = fs.existsSync(produced) ? produced : alt;
            const final = P.uniquePath(dest, entry.name);
            await fsp.rename(source, final);
            report({ bytes: totalBytes || 0, percent: 100, filesDone: filesDone || 1 });
            send('toast', { kind: 'success', message: `${entry.name} 已保存` });
          } finally {
            fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
          }
        },
      });
    }
    return queue.snapshot();
  }

  function queuePush({ channel, target, localPaths, remoteDir }) {
    const bin = binFor(channel);
    const dir = remoteDir || '/sdcard';
    for (const localPath of localPaths) {
      let stat;
      try {
        stat = fs.statSync(localPath);
      } catch (_) {
        continue;
      }
      const totalBytes = stat.isFile() ? stat.size : null;
      queue.add({
        channel,
        title: path.basename(localPath),
        subtitle: `${channel.toUpperCase()} · 发往设备 ${dir}`,
        direction: 'to-device',
        totalBytes,
        runner: async (report, { signal }) => {
          if (channel === 'hdc') {
            await hdc.send(bin, target, localPath, dir, {
              signal,
              onProgress: (p) => report({ percent: p.percent, currentFile: p.currentFile }),
            });
          } else {
            await adb.push(bin, target, localPath, dir, {
              signal,
              onProgress: (p) => report({ percent: p.percent, currentFile: p.currentFile }),
            });
          }
          report({ percent: 100 });
          send('toast', { kind: 'success', message: `${path.basename(localPath)} 已发送` });
        },
      });
    }
    return queue.snapshot();
  }

  async function startServer(mode = 'usb') {
    // 从 USB 直连切回网络共享前，先拆掉 adb reverse，否则手机仍指向已关闭的回环端口
    if (state.bridge.running) await stopBridge();
    await refreshInterfaces();
    let addrs;
    if (mode === 'loopback') addrs = [{ ip: '127.0.0.1', label: '仅本机（测试）' }];
    else if (Array.isArray(mode)) addrs = mode;
    else addrs = usbnet.usbAddresses(state.interfaces);
    if (!addrs.length) throw new Error('没有检测到 USB 网络接口：请先在手机上打开「USB 网络共享」，或检查雷雳桥接');
    const st = await server.start(addrs);
    send('server:status', st);
    return st;
  }

  async function networkSnapshot(payload = {}) {
    return netmon.sample({
      server: server.status(),
      bridge: bridgeStatus(),
      force: Boolean(payload.force),
    });
  }

  function bridgeStatus() {
    return {
      ...state.bridge,
      server: server.status(),
      adb: state.adb,
      interfaces: state.interfaces,
    };
  }

  /**
   * USB 直连：服务只监听 127.0.0.1，再通过 adb reverse 把手机端口送回 Mac。
   * 这是 macOS 上绕过 RNDIS 缺失、又完全不依赖 Wi‑Fi 的方式。
   */
  async function startBridge() {
    if (!state.adb.ok) {
      throw new Error('未找到 adb：请先在「设置」里一键安装 Platform Tools；只想零安装传文件，请改用 USB 网络共享');
    }
    const devices = await adb.listDevices(state.adb.path);
    const ready = devices.filter((d) => d.state === 'device');
    if (!ready.length) {
      if (devices.some((d) => d.state === 'unauthorized')) {
        throw new Error('手机还没有授权这台 Mac：请解锁手机，在「允许 USB 调试吗？」弹窗里勾选始终允许并点“允许”');
      }
      if (devices.some((d) => d.state === 'offline')) {
        throw new Error('手机处于 offline 状态：拔掉数据线重插，或在开发者选项里撤销 USB 调试授权后重试');
      }
      throw new Error('没有检测到手机：请确认数据线支持数据传输（不是只能充电的线），并已打开「USB 调试」');
    }

    await refreshInterfaces();
    const addrs = [
      { ip: '127.0.0.1', label: 'USB 直连（adb reverse）' },
      ...usbnet.usbAddresses(state.interfaces),
    ];
    const st = await server.start(addrs);
    const port = st.port;
    const result = await usbreverse.establish(state.adb.path, ready.map((d) => d.serial), port);

    if (!result.ok.length) {
      await server.stop();
      const first = result.failed[0];
      throw new Error(`adb reverse 建立失败${first ? '：' + first.message : ''}`);
    }

    state.bridge = {
      running: true,
      port,
      devices: result.ok.map((d) => ({
        serial: d.serial,
        model: (ready.find((r) => r.serial === d.serial) || {}).model || d.serial,
        ok: true,
      })),
      failed: result.failed,
      urls: [`http://127.0.0.1:${port}`],
      error: '',
      startedAt: Date.now(),
    };
    send('bridge:status', bridgeStatus());
    send('server:status', st);
    return bridgeStatus();
  }

  async function stopBridge() {
    const port = state.bridge.port;
    for (const d of state.bridge.devices || []) {
      try {
        await usbreverse.remove(state.adb.path, d.serial, port);
      } catch (err) {
        logger.warn(`移除 adb reverse 失败（${d.serial}）`, err.message);
      }
    }
    state.bridge = { running: false, port: 0, devices: [], urls: [], error: '' };
    await server.stop();
    send('bridge:status', bridgeStatus());
    send('server:status', server.status());
    return bridgeStatus();
  }

  /** 连接诊断：把“为什么连不上”拆成可核对的条件 */
  async function diagnose() {
    await refreshInterfaces();
    const devices = await listDevices();
    const checks = [];
    const push = (level, title, detail) => checks.push({ level, title, detail });

    if (state.adb.ok) push('ok', 'adb 已就绪', state.adb.version || state.adb.path);
    else push('error', '没有找到 adb', 'ADB 通道不可用。可在设置里一键安装 Platform Tools，或改用 USB 网络共享。');

    const adbList = devices.adb || [];
    if (!adbList.length) {
      push('warn', '没有识别到 Android / HarmonyOS 手机', '常见原因：数据线只能充电、USB 模式选成了“仅充电”、没有打开 USB 调试、或手机没有解锁。');
    }
    for (const d of adbList) {
      if (d.state === 'device') push('ok', `已连接：${d.model}`, `序列号 ${d.serial}；可直接打开设备浏览文件，或用 USB 直连。`);
      else if (d.state === 'unauthorized') push('error', `等待授权：${d.model}`, '解锁手机，在“允许 USB 调试吗？”弹窗里勾选“始终允许”并点允许；没有弹窗就到开发者选项里撤销授权再插线。');
      else push('warn', `设备状态异常：${d.model}`, `当前状态 ${d.state}；拔插数据线或重新授权后再试。`);
    }

    const usbIfaces = (state.interfaces || []).filter((i) => i.isUSB && i.ip);
    if (usbIfaces.length) {
      push('ok', `发现 ${usbIfaces.length} 个 USB 网络接口`, usbIfaces.map((i) => `${i.portName} ${i.ip}`).join('；'));
    } else {
      push('warn', '没有发现 USB 虚拟网卡', '手机开了「USB 网络共享」却没有出现网卡，多半是 macOS 缺少 Android 的 RNDIS 驱动；这不是线的问题，直接用“USB 直连”即可。');
    }

    if (adbList.some((d) => d.state === 'device')) {
      push('ok', '推荐：手机 USB 直连', '点击“一键直连手机”，手机浏览器打开 http://127.0.0.1:端口 即可收发文件，不需要开网络共享。');
    }

    if (state.hdc.ok) push('ok', 'hdc 已就绪', state.hdc.version || state.hdc.path);
    else push('info', '没有找到 hdc', '只有 HarmonyOS NEXT 需要它，由 DevEco Studio 自带。');

    push('info', 'macOS 与 Android USB 网络共享', 'Android 的 USB 网络共享使用 RNDIS，macOS 不自带该驱动；因此“共享开了但没网卡”是系统限制，优先用 USB 直连。');

    return {
      adb: state.adb,
      hdc: state.hdc,
      devices,
      interfaces: state.interfaces,
      bridge: bridgeStatus(),
      checks,
    };
  }

  async function patchSettings(patch) {
    const prevInbox = inbox();
    const next = settings.patch(patch || {});
    const nextInbox = inbox();
    if (nextInbox !== prevInbox) {
      P.ensureDir(nextInbox);
      server.root = nextInbox;
      server.incoming = path.join(nextInbox, '.incoming');
      P.ensureDir(server.incoming);
      if (server.running) {
        const addrs = server.addresses;
        await server.stop();
        await server.start(addrs);
      }
    }
    return next;
  }

  function env() {
    return {
      platform: process.platform,
      arch: process.arch,
      appVersion: app.getVersion(),
      appName: app.getName(),
      hostName: (os.hostname() || '').replace(/\.local.*$/i, '').replace(/[-_]/g, ' ').trim() || os.userInfo().username,
      inbox: inbox(),
      logs: logger.file,
      settings: settings.all(),
      adb: state.adb,
      hdc: state.hdc,
      interfaces: state.interfaces,
      server: server.status(),
      bridge: bridgeStatus(),
      downloads: app.getPath('downloads'),
    };
  }

  return {
    app,
    get win() { return winRef; },
    setWindow,
    settings,
    logger,
    queue,
    server,
    state,
    inbox,
    env,
    init,
    send,
    notify,
    refreshBins,
    refreshInterfaces,
    listDevices,
    listRemote,
    queuePull,
    queuePush,
    startServer,
    startBridge,
    stopBridge,
    bridgeStatus,
    networkSnapshot,
    diagnose,
    patchSettings,
    binFor,
    openInbox: () => shell.openPath(inbox()),
  };
}

module.exports = { createServices };
