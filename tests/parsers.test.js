'use strict';

const test = require('node:test');
const assert = require('node:assert');
const path = require('path');

const adb = require('../app/core/adb');
const P = require('../app/core/paths');
const usbnet = require('../app/core/usbnet');
const hdc = require('../app/core/hdc');
const { TransferQueue } = require('../app/core/queue');

test('parseDevices 解析 adb devices -l', () => {
  const out = `List of devices attached
R58M12ABCDE            device usb:338690048X product:husky model:Pixel_8_Pro device:husky transport_id:1
91e2f3a4               unauthorized usb:1234 transport_id:2
`;

  const list = adb.parseDevices(out);
  assert.equal(list.length, 2);
  assert.equal(list[0].serial, 'R58M12ABCDE');
  assert.equal(list[0].state, 'device');
  assert.equal(list[0].model, 'Pixel 8 Pro');
  assert.equal(list[1].state, 'unauthorized');
  assert.equal(list[1].channel, 'adb');
});

test('parseLs 处理目录、文件、含空格文件名、软链接与 total', () => {
  const out = `total 32
drwxrwx--x 2 root sdcard_rw 4096 2026-11-28 20:11 DCIM
-rw-rw---- 1 u0_a123 sdcard_rw 1234 2026-12-01 14:30 My Photo 01.jpg
lrwxrwxrwx 1 root root 0 2026-01-01 00:00 sdcard -> /storage/self/primary
-rw-r--r-- 1 root root 0 2026-01-01 00:00 empty.txt
`;

  const entries = adb.parseLs(out);
  assert.equal(entries.length, 4);
  assert.equal(entries[0].type, 'dir');
  assert.equal(entries[0].size, 4096);
  assert.equal(entries[1].name, 'My Photo 01.jpg');
  assert.equal(entries[1].size, 1234);
  assert.equal(entries[2].type, 'link');
  assert.equal(entries[2].name, 'sdcard');
  assert.equal(entries[2].linkTarget, '/storage/self/primary');
  assert.equal(entries[3].name, 'empty.txt');
});

test('parseProgress 解析 adb 进度行', () => {
  assert.deepEqual(adb.parseProgress('[ 42%] /sdcard/DCIM/a.jpg'), { percent: 42, file: '/sdcard/DCIM/a.jpg' });
  assert.deepEqual(adb.parseProgress('[100%] /sdcard/a.mp4'), { percent: 100, file: '/sdcard/a.mp4' });
  assert.equal(adb.parseProgress('adb: error: failed'), null);
});

test('resolveInside 拒绝路径穿越', () => {
  const root = '/tmp/lb-root';
  assert.equal(P.resolveInside(root, 'a/b.txt'), path.join(root, 'a/b.txt'));
  assert.equal(P.resolveInside(root, ''), root);
  assert.throws(() => P.resolveInside(root, '../../etc/passwd'), /路径/);
  assert.throws(() => P.resolveInside(root, 'a/../../b'), /路径/);
  assert.equal(P.resolveInside(root, '/abs/path.txt'), path.join(root, 'abs/path.txt'));
});

test('safeName 清理非法字符并保留扩展名', () => {
  assert.equal(P.safeName('a/b:c.txt'), 'a_b_c.txt');
  assert.equal(P.safeName('   '), '未命名文件');
  assert.equal(P.safeName('..'), '未命名文件');
  assert.equal(P.safeName('normal.png'), 'normal.png');
});

test('parseIfconfig 识别 USB 网卡与雷雳桥接', () => {
  const text = `lo0: flags=8049<UP,LOOPBACK,RUNNING,MULTICAST> mtu 16384
	inet 127.0.0.1 netmask 0xff000000
en0: flags=8863<UP,BROADCAST,SMART,RUNNING,SIMPLEX,MULTICAST> mtu 1500
	inet 192.168.1.9 netmask 0xffffff00 broadcast 192.168.1.255
	status: active
en7: flags=8863<UP,BROADCAST,SMART,RUNNING,SIMPLEX,MULTICAST> mtu 1500
	inet 192.168.42.87 netmask 0xffffff00 broadcast 192.168.42.255
	status: active
bridge0: flags=8863<UP,BROADCAST,SMART,RUNNING,SIMPLEX,MULTICAST> mtu 1500
	inet 169.254.88.2 netmask 0xffff0000 broadcast 169.254.255.255
	member: en5, en6
	status: active
`;

  const ifaces = usbnet.parseIfconfig(text);
  const byDev = Object.fromEntries(ifaces.map((i) => [i.device, i]));
  assert.equal(byDev.en7.ip, '192.168.42.87');
  assert.equal(byDev.en7.prefix, 24);
  assert.equal(byDev.bridge0.ip, '169.254.88.2');
  assert.equal(byDev.bridge0.prefix, 16);
  assert.equal(byDev.lo0.ip, '127.0.0.1');
});

test('parseHardwarePorts 建立 设备→端口名 映射', () => {
  const text = `Hardware Port: USB 10/100/1000 LAN
Device: en7
Ethernet Address: aa:bb:cc:dd:ee:ff

Hardware Port: Thunderbolt Bridge
Device: bridge0
Ethernet Address: 11:22:33:44:55:66
`;
  const map = usbnet.parseHardwarePorts(text);
  assert.equal(map.get('en7'), 'USB 10/100/1000 LAN');
  assert.equal(map.get('bridge0'), 'Thunderbolt Bridge');
});

test('parseLs 兼容老式 “Aug 12 10:20” 时间格式', () => {
  const out = `total 8
drwxrwx--x 2 root sdcard_rw 4096 Aug 12 10:20 DCIM
-rw-rw---- 1 u0_a1 sdcard_rw 8192 Aug 12 10:20 照片 2024.jpg
`;
  const entries = adb.parseLs(out);
  assert.equal(entries.length, 2);
  assert.equal(entries[0].name, 'DCIM');
  assert.equal(entries[0].mtime, 'Aug 12 10:20');
  assert.equal(entries[1].name, '照片 2024.jpg');
  assert.equal(entries[1].size, 8192);
});

test('safeName 去掉前导点，resolveInside 拦截隐藏目录', () => {
  assert.equal(P.safeName('.env'), 'env');
  assert.throws(() => P.resolveInside('/tmp/lb-root', '.incoming'), /路径/);
});

test('hdc 不会把错误提示当成设备', () => {
  assert.equal(hdc.parseTargets('[Empty]').length, 0);
  assert.equal(hdc.parseTargets('Connect server failed').length, 0);
  const list = hdc.parseTargets('FMR0223A24000123\n192.168.1.5:5555\n');
  assert.deepEqual(list.map((d) => d.id), ['FMR0223A24000123', '192.168.1.5:5555']);
});

test('USB 通道只认 USB/雷雳/以太网口，不绑到 Wi-Fi', () => {
  const wifi = { device: 'en0', ip: '192.168.42.9', prefix: 24, flags: '', status: 'active', media: '' };
  const usbNic = { device: 'en7', ip: '192.168.42.87', prefix: 24, flags: '', status: 'active', media: '' };
  const bridge = { device: 'bridge0', ip: '169.254.88.2', prefix: 16, flags: '', status: 'active', media: '' };
  assert.equal(usbnet.describe(wifi, 'Wi-Fi').isUSB, false);
  assert.equal(usbnet.describe(usbNic, 'USB 10/100/1000 LAN').isUSB, true);
  assert.equal(usbnet.describe(bridge, 'Thunderbolt Bridge').isUSB, true);
  assert.deepEqual(
    usbnet.usbAddresses([usbnet.describe(wifi, 'Wi-Fi'), usbnet.describe(usbNic, 'USB 10/100/1000 LAN')]),
    [{ ip: '192.168.42.87', label: 'USB 10/100/1000 LAN (en7)' }]
  );
});

test('网页传输条目能算出百分比，并在重传时归零', () => {
  const q = new TransferQueue({ concurrency: 1 });
  const item = q.upsertExternal({ id: 'up-1', title: 'a.jpg', direction: 'to-mac', bytes: 0, total: 1000, status: 'running' });
  assert.equal(item.percent, 0);
  q.upsertExternal({ id: 'up-1', title: 'a.jpg', direction: 'to-mac', bytes: 400, total: 1000, status: 'running' });
  assert.equal(q.items.get('up-1').percent, 40);
  q.upsertExternal({ id: 'up-1', title: 'a.jpg', direction: 'to-mac', bytes: 1000, total: 1000, status: 'done' });
  assert.equal(q.items.get('up-1').percent, 100);
  q.upsertExternal({ id: 'up-1', title: 'a.jpg', direction: 'to-mac', bytes: 0, total: 1000, status: 'running' });
  assert.equal(q.items.get('up-1').percent, 0);
  assert.equal(q.items.get('up-1').doneBytes, 0);
});
