'use strict';

const { Menu, app, dialog, shell } = require('electron');
const update = require('./update');

function buildMenu(svc) {
  const openInbox = () => svc.openInbox();

  const chooseInbox = async () => {
    const res = await dialog.showOpenDialog(svc.win, {
      title: '选择接收目录',
      properties: ['openDirectory', 'createDirectory'],
      defaultPath: svc.inbox(),
    });
    if (res.canceled || !res.filePaths.length) return;
    await svc.patchSettings({ inbox: res.filePaths[0] });
    svc.send('settings:changed', svc.settings.all());
  };

  const template = [
    {
      label: app.name,
      submenu: [
        { role: 'about', label: '关于 LinkBridge' },
        {
          label: '检查更新…',
          click: () => update.checkAndPrompt(svc.win),
        },
        { type: 'separator' },
        { label: '偏好设置…', accelerator: 'Cmd+,', click: () => svc.send('menu', 'settings') },
        { type: 'separator' },
        { role: 'hide', label: '隐藏 LinkBridge' },
        { role: 'hideOthers', label: '隐藏其他' },
        { role: 'unhide', label: '显示全部' },
        { type: 'separator' },
        { role: 'quit', label: '退出 LinkBridge' },
      ],
    },
    {
      label: '文件',
      submenu: [
        { label: '打开收件箱', accelerator: 'CmdOrCtrl+O', click: openInbox },
        { label: '选择接收目录…', accelerator: 'CmdOrCtrl+Shift+O', click: chooseInbox },
        { type: 'separator' },
        { role: 'close', label: '关闭窗口' },
      ],
    },
    {
      label: '编辑',
      submenu: [
        { role: 'undo', label: '撤销' },
        { role: 'redo', label: '重做' },
        { type: 'separator' },
        { role: 'cut', label: '剪切' },
        { role: 'copy', label: '复制' },
        { role: 'paste', label: '粘贴' },
        { role: 'selectAll', label: '全选' },
      ],
    },
    {
      label: '设备',
      submenu: [
        {
          label: '刷新设备',
          accelerator: 'CmdOrCtrl+Shift+R',
          click: () => svc.send('menu', 'refresh'),
        },
        {
          label: '重新检测工具链',
          click: async () => {
            await svc.refreshBins();
            svc.send('menu', 'refresh');
          },
        },
        {
          label: '重启 USB 通道',
          click: async () => {
            try {
              await svc.startServer('usb');
              svc.send('toast', { kind: 'success', message: 'USB 通道已重启' });
            } catch (err) {
              svc.send('toast', { kind: 'error', message: err.message });
            }
          },
        },
      ],
    },
    {
      label: '显示',
      submenu: [
        { role: 'togglefullscreen', label: '进入全屏幕' },
        { role: 'zoomIn', label: '放大' },
        { role: 'zoomOut', label: '缩小' },
        { role: 'resetZoom', label: '实际大小' },
        { type: 'separator' },
        { role: 'toggleDevTools', label: '开发者工具' },
        { role: 'reload', label: '重新载入' },
      ],
    },
    {
      label: '窗口',
      submenu: [{ role: 'minimize', label: '最小化' }, { role: 'zoom', label: '缩放' }, { role: 'front', label: '前置全部窗口' }],
    },
    {
      label: '帮助',
      submenu: [
        { label: '使用说明', click: () => svc.send('menu', 'help') },
        { label: '打开日志目录', click: () => shell.showItemInFolder(svc.logger.file) },
        { label: 'Android 开发者文档', click: () => shell.openExternal('https://developer.android.com/tools/adb') },
      ],
    },
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

module.exports = { buildMenu };
