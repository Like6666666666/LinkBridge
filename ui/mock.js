'use strict';

/**
 * 仅用于“直接用浏览器打开 ui/index.html”时的界面预览。
 * 在真正的 Electron 窗口里，window.linkbridge 存在，这份 mock 不会被使用。
 */
(function () {
  const listeners = new Set();
  const emit = (type, payload) => listeners.forEach((fn) => fn({ type, payload, at: Date.now() }));
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  const INBOX = '/Users/leo/Downloads/LinkBridge';

  let server = {
    running: true,
    port: 52180,
    code: '428913',
    addresses: [{ ip: '192.168.42.87', label: 'USB 10/100/1000 LAN (en7)' }],
    urls: ['http://192.168.42.87:52180'],
    inbox: INBOX,
    hostName: 'leo',
    startedAt: Date.now() - 1000 * 60 * 8,
    activeTransfers: 0,
  };

  const tree = {
    '/': [
      { name: 'sdcard', type: 'dir' },
      { name: 'storage', type: 'dir' },
    ],
    '/sdcard': [
      { name: 'DCIM', type: 'dir' },
      { name: 'Download', type: 'dir' },
      { name: 'Pictures', type: 'dir' },
      { name: 'Music', type: 'dir' },
      { name: 'Movies', type: 'dir' },
      { name: 'Documents', type: 'dir' },
    ],
    '/sdcard/DCIM': [{ name: 'Camera', type: 'dir' }],
    '/sdcard/DCIM/Camera': [
      { name: 'IMG_20261201_143012.jpg', type: 'file', size: 4_382_720, mtime: '2026-12-01 14:30' },
      { name: 'IMG_20261201_143045.jpg', type: 'file', size: 5_112_233, mtime: '2026-12-01 14:30' },
      { name: 'VID_20261128_201133.mp4', type: 'file', size: 268_435_456, mtime: '2026-11-28 20:11' },
      { name: 'Screenshot_2026-11-25-09-12-44.png', type: 'file', size: 1_884_160, mtime: '2026-11-25 09:12' },
    ],
    '/sdcard/Download': [
      { name: '微信文件', type: 'dir' },
      { name: '设计稿_v3.fig', type: 'file', size: 86_310_912, mtime: '2026-11-30 11:20' },
      { name: '会议纪要.pdf', type: 'file', size: 2_097_152, mtime: '2026-11-29 18:04' },
    ],
    '/sdcard/Download/微信文件': [
      { name: '报价单.xlsx', type: 'file', size: 42_118, mtime: '2026-11-20 10:02' },
      { name: '合同扫描件.pdf', type: 'file', size: 8_912_345, mtime: '2026-11-20 10:03' },
    ],
    '/sdcard/Pictures': [{ name: 'Screenshots', type: 'dir' }],
    '/sdcard/Pictures/Screenshots': [],
    '/sdcard/Music': [{ name: 'demo_track.wav', type: 'file', size: 31_457_280, mtime: '2026-11-12 21:00' }],
    '/sdcard/Movies': [{ name: '旅行记录.mp4', type: 'file', size: 1_073_741_824, mtime: '2026-10-02 09:30' }],
    '/sdcard/Documents': [{ name: '作品集.pdf', type: 'file', size: 12_582_912, mtime: '2026-09-15 16:40' }],
  };

  const queueItems = [
    {
      id: 'demo-1',
      title: 'VID_20261002_183000.mp4',
      subtitle: 'ADB · 来自设备',
      direction: 'to-mac',
      channel: 'adb',
      status: 'running',
      totalBytes: 734_003_200,
      doneBytes: 264_241_152,
      percent: 36,
      speed: 38_400_000,
      currentFile: '',
      error: '',
    },
    {
      id: 'demo-2',
      title: 'IMG_20261201_143012.jpg',
      subtitle: 'ADB · 来自设备',
      direction: 'to-mac',
      channel: 'adb',
      status: 'done',
      totalBytes: 4_382_720,
      doneBytes: 4_382_720,
      percent: 100,
      speed: 0,
      currentFile: '',
      error: '',
    },
  ];

  const tick = setInterval(() => {
    const item = queueItems[0];
    if (!item || item.status !== 'running') return;
    item.doneBytes = Math.min(item.totalBytes, item.doneBytes + 2_400_000);
    item.percent = Math.round((item.doneBytes / item.totalBytes) * 100);
    if (item.doneBytes >= item.totalBytes) {
      item.status = 'done';
      item.percent = 100;
      item.speed = 0;
      emit('toast', { kind: 'success', message: `${item.title} 已接收` });
    }
    emit('queue:update', { items: queueItems.slice(), activeCount: item.status === 'running' ? 1 : 0, pending: 0 });
  }, 900);

  const devices = {
    adb: [
      {
        id: 'R58M12ABCDE',
        serial: 'R58M12ABCDE',
        state: 'device',
        model: 'Pixel 8 Pro',
        product: 'husky',
        device: 'husky',
        channel: 'adb',
      },
    ],
    hdc: [
      { id: 'FMR0223C13000649', serial: 'FMR0223C13000649', model: 'Mate 60 Pro', state: 'device', channel: 'hdc' },
    ],
    errors: [],
  };

  function makeEntries(path) {
    const list = tree[path] || [];
    return list.map((e) => ({ ...e, path: path === '/' ? '/' + e.name : path + '/' + e.name }));
  }

  window.__mockBridge = {
    isNative: false,
    env: async () => ({
      platform: 'darwin',
      arch: 'arm64',
      appVersion: '1.0.0',
      appName: 'LinkBridge',
      hostName: 'leo',
      inbox: INBOX,
      logs: '/Users/leo/Library/Logs/LinkBridge/linkbridge.log',
      settings: { inbox: INBOX, port: 52180, autoStartServer: true },
      adb: { ok: true, path: '/opt/homebrew/bin/adb', version: 'Android Debug Bridge version 1.0.41' },
      hdc: { ok: true, path: '/Applications/DevEco-Studio.app/.../hdc', version: 'hdc 3.0.0' },
      interfaces: [
        { device: 'en7', portName: 'USB 10/100/1000 LAN', ip: '192.168.42.87', cidr: '192.168.42.87/24', isUSB: true, kind: 'usb-net', hint: 'Android / HarmonyOS USB 网络共享' },
        { device: 'bridge0', portName: 'Thunderbolt Bridge', ip: '169.254.88.2', cidr: '169.254.88.2/16', isUSB: true, kind: 'thunderbolt' },
      ],
      server,
      downloads: '/Users/leo/Downloads',
    }),
    devices: async () => ({ ...devices, interfaces: (await window.__mockBridge.env()).interfaces, server }),
    refreshBins: async () => ({ adb: { ok: true }, hdc: { ok: true } }),
    remoteList: async ({ path }) => {
      await wait(220);
      return { path, entries: makeEntries(path), parent: path === '/' ? '' : path.split('/').slice(0, -1).join('/') || '' };
    },
    pull: async ({ items }) => {
      items.forEach((it) => {
        queueItems.unshift({
          id: 'p-' + Math.random().toString(16).slice(2),
          title: it.name,
          subtitle: 'ADB · 来自设备',
          direction: 'to-mac',
          channel: 'adb',
          status: 'running',
          totalBytes: it.size || 1,
          doneBytes: 0,
          percent: 0,
          speed: 12_000_000,
          error: '',
        });
      });
      emit('queue:update', { items: queueItems.slice(), activeCount: 1, pending: 0 });
      return { items: queueItems.slice() };
    },
    push: async ({ localPaths }) => {
      localPaths.forEach((p) => {
        queueItems.unshift({
          id: 'u-' + Math.random().toString(16).slice(2),
          title: p.split('/').pop(),
          subtitle: 'ADB · 发往设备',
          direction: 'to-device',
          channel: 'adb',
          status: 'running',
          totalBytes: 5_000_000,
          doneBytes: 1_000_000,
          percent: 20,
          speed: 3_000_000,
          error: '',
        });
      });
      emit('queue:update', { items: queueItems.slice(), activeCount: 1, pending: 0 });
      return { items: queueItems.slice() };
    },
    queue: async () => ({ items: queueItems.slice(), activeCount: 1, pending: 0 }),
    queueAction: async () => ({ items: queueItems.slice(), activeCount: 1, pending: 0 }),
    queueClear: async () => ({ items: queueItems.filter((i) => i.status === 'running'), activeCount: 1, pending: 0 }),
    serverStart: async () => server,
    serverStop: async () => ({ ...server, running: false, urls: [] }),
    serverRotate: async () => ((server.code = String(Math.floor(Math.random() * 1000000)).padStart(6, '0')), server),
    serverStatus: async () => server,
    patchSettings: async (patch) => patch,
    pickDirectory: async () => INBOX,
    pickFiles: async () => ['/Users/leo/Desktop/截图 2026-12-02.png'],
    reveal: async () => true,
    openPath: async () => '',
    openInbox: async () => '',
    openUrl: async () => true,
    installTools: async () => ({ ok: true }),
    qr: async () => ({ ok: false, error: '预览模式不渲染二维码' }),
    copy: async () => true,
    getPathForFile: () => '',
    onEvent: (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
  };

  window.addEventListener('beforeunload', () => clearInterval(tick));
})();
