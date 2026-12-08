'use strict';

const { app, BrowserWindow, shell, nativeTheme } = require('electron');
const path = require('path');

const { Settings } = require('./core/settings');
const { createLogger } = require('./core/logger');
const { createServices } = require('./services');
const { registerIpc } = require('./ipc');
const { buildMenu } = require('./menu');
const update = require('./update');

let mainWindow = null;
let services = null;
let logger = null;

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  // 第二个实例直接退出，避免它继续执行 whenReady 里的建窗流程
  app.exit(0);
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 1000,
    minHeight: 660,
    show: false,
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 18, y: 20 },
    vibrancy: 'sidebar',
    visualEffectState: 'active',
    backgroundColor: '#00000000',
    roundedCorners: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
    },
  });

  mainWindow.loadFile(path.join(__dirname, '..', 'ui', 'index.html'));

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    if (process.env.LB_DEV) mainWindow.webContents.openDevTools({ mode: 'detach' });
  });

  // 外链一律交给系统浏览器，禁止应用内跳转
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  // 只允许停留在自己的页面：任何外部跳转、把文件拖进窗口导致的 file:// 导航都拦下
  mainWindow.webContents.on('will-navigate', (e, url) => {
    const current = mainWindow.webContents.getURL();
    if (!url.startsWith('file://') || (current && url !== current)) e.preventDefault();
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  // 拖拽文件到窗口时不要触发默认导航
  mainWindow.webContents.on('will-attach-webview', () => {});

  return mainWindow;
}

app.whenReady().then(async () => {
  app.setName('LinkBridge');

  const userData = app.getPath('userData');
  let logDir = path.join(userData, 'logs');
  try {
    logDir = app.getPath('logs');
  } catch (_) {}
  logger = createLogger(logDir);

  const settingsFile = path.join(userData, 'settings.json');
  const settings = new Settings(settingsFile);

  nativeTheme.themeSource = 'system';

  const win = createWindow();
  services = createServices({ win, app, settings, logger });

  registerIpc(services);
  buildMenu(services);

  try {
    await services.init();
  } catch (err) {
    logger.error('初始化失败', err);
  }

  // 启动后静默检查一次版本：只有发现新版本才会弹窗，用户可选择稍后/跳过
  setTimeout(() => {
    update.checkAndPrompt(mainWindow, { silent: true }).catch(() => {});
  }, 3000);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      const w = createWindow();
      services.setWindow(w);
      w.webContents.on('did-finish-load', () => services.send('app:ready'));
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', async () => {
  try {
    await services?.server.stop();
  } catch (_) {}
  logger?.info('退出');
});
