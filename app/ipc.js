'use strict';

const { ipcMain, dialog, shell, clipboard } = require('electron');
const path = require('path');

const platformTools = require('./core/platformTools');

function registerIpc(svc) {
  const { app, settings, queue, server, logger, state } = svc;

  function handle(channel, fn) {
    ipcMain.handle(channel, async (_event, payload) => {
      try {
        return await fn(payload || {});
      } catch (err) {
        logger.error(`IPC ${channel}`, err);
        return { __error: (err && err.message) || String(err) };
      }
    });
  }

  handle('lb:env', () => svc.env());

  handle('lb:devices', async () => {
    const devices = await svc.listDevices();
    await svc.refreshInterfaces();
    return {
      adb: devices.adb,
      hdc: devices.hdc,
      errors: devices.errors,
      bins: { adb: state.adb, hdc: state.hdc },
      interfaces: state.interfaces,
      server: server.status(),
      bridge: svc.bridgeStatus(),
    };
  });

  handle('lb:refresh-bins', () => svc.refreshBins());

  handle('lb:remote-list', async ({ channel, target, path: remotePath }) => {
    if (!channel || !target) throw new Error('缺少设备信息');
    return svc.listRemote({ channel, target, remotePath: remotePath || '/' });
  });

  handle('lb:pull', async ({ channel, target, items, destDir }) => {
    if (!Array.isArray(items) || !items.length) throw new Error('没有选择文件');
    return svc.queuePull({ channel, target, items, destDir });
  });

  handle('lb:push', async ({ channel, target, localPaths, remoteDir }) => {
    if (!Array.isArray(localPaths) || !localPaths.length) throw new Error('没有选择文件');
    return svc.queuePush({ channel, target, localPaths, remoteDir: remoteDir || '/sdcard' });
  });

  handle('lb:queue', () => queue.snapshot());

  handle('lb:queue-action', ({ id, action }) => {
    if (action === 'cancel') queue.cancel(id);
    if (action === 'remove') queue.remove(id);
    return queue.snapshot();
  });

  handle('lb:queue-clear', () => {
    queue.clearFinished();
    return queue.snapshot();
  });

  handle('lb:server-start', async ({ mode }) => {
    const st = await svc.startServer(mode || 'usb');
    return st;
  });

  handle('lb:server-stop', async () => {
    if (state.bridge.running) return svc.stopBridge();
    await server.stop();
    return server.status();
  });

  handle('lb:server-rotate', () => {
    server.rotateCode();
    const st = server.status();
    svc.send('server:status', st);
    return st;
  });

  handle('lb:server-status', () => server.status());

  handle('lb:bridge-start', () => svc.startBridge());

  handle('lb:bridge-stop', () => svc.stopBridge());

  handle('lb:bridge-status', () => svc.bridgeStatus());

  handle('lb:diagnose', () => svc.diagnose());

  handle('lb:net-snapshot', (payload) => svc.networkSnapshot(payload));

  handle('lb:settings', async (patch) => svc.patchSettings(patch));

  handle('lb:pick-dir', async ({ defaultPath }) => {
    const res = await dialog.showOpenDialog(svc.win, {
      title: '选择文件保存位置',
      properties: ['openDirectory', 'createDirectory'],
      defaultPath: defaultPath || settings.get('lastDestDir') || app.getPath('downloads'),
    });
    if (res.canceled || !res.filePaths.length) return null;
    return res.filePaths[0];
  });

  handle('lb:pick-files', async () => {
    const res = await dialog.showOpenDialog(svc.win, {
      title: '选择要发送到设备的文件',
      properties: ['openFile', 'multiSelections'],
    });
    if (res.canceled) return [];
    return res.filePaths;
  });

  handle('lb:reveal', ({ path: p }) => {
    if (!p) return false;
    shell.showItemInFolder(path.resolve(p));
    return true;
  });

  handle('lb:open', ({ path: p }) => {
    if (!p) return false;
    return shell.openPath(path.resolve(p));
  });

  handle('lb:inbox-open', () => shell.openPath(svc.inbox()));

  handle('lb:open-url', ({ url }) => {
    if (!/^https?:\/\//i.test(String(url || ''))) throw new Error('只允许打开 http/https 链接');
    shell.openExternal(url);
    return true;
  });

  handle('lb:install-tools', async () => {
    const toolsDir = path.join(app.getPath('userData'), 'tools');
    svc.send('tools:progress', { phase: 'download', received: 0, total: 0, percent: 0 });
    const result = await platformTools.install(toolsDir, ({ received, total }) => {
      svc.send('tools:progress', {
        phase: 'download',
        received,
        total,
        percent: total ? Math.round((received / total) * 100) : 0,
      });
    });
    await svc.refreshBins();
    svc.send('tools:progress', { phase: 'done', percent: 100 });
    return { ...result, adb: state.adb };
  });

  handle('lb:qr', async ({ text }) => {
    try {
      const qrcode = require('qrcode');
      const dataUrl = await qrcode.toDataURL(text, {
        margin: 1,
        width: 480,
        errorCorrectionLevel: 'M',
        color: { dark: '#0b1220ff', light: '#ffffffff' },
      });
      return { ok: true, dataUrl };
    } catch (err) {
      return { ok: false, error: '未安装 qrcode 可选依赖：' + err.message };
    }
  });

  handle('lb:copy', ({ text }) => {
    clipboard.writeText(String(text || ''));
    return true;
  });

  return { handle };
}

module.exports = { registerIpc };
