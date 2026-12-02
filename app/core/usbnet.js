'use strict';

/**
 * USB 网络接口发现（macOS 优先）。
 *
 * 有线传输的两条网络型通道都建立在“USB 链路会虚拟出一张网卡”这个事实上：
 *  1. Android / HarmonyOS 打开「USB 网络共享」→ Mac 出现 RNDIS/NCM 网卡（192.168.42.x）
 *  2. Mac ↔ Windows 用雷雳/USB4 线 → 系统建立「Thunderbolt Bridge」（169.254.x 或自定义）
 *  3. Mac ↔ Windows 用两端 USB 网卡 + 网线 → 「USB 10/100/1000 LAN」
 */

const { execFile } = require('child_process');

function run(file, args, timeout = 12000) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { encoding: 'utf8', timeout }, (err, stdout) => {
      if (err) reject(err);
      else resolve(stdout);
    });
  });
}

function netmaskToPrefix(mask) {
  if (/^0x[0-9a-f]+$/i.test(mask)) {
    const n = parseInt(mask, 16);
    let count = 0;
    for (let i = 0; i < 32; i += 1) if ((n >>> i) & 1) count += 1;
    return count;
  }
  const parts = String(mask).split('.').map(Number);
  if (parts.length !== 4 || parts.some((p) => !Number.isFinite(p))) return 24;
  return parts.reduce((acc, p) => acc + p.toString(2).split('').filter((c) => c === '1').length, 0);
}

/** networksetup -listallhardwareports: Device -> 人类可读端口名（"USB 10/100/1000 LAN"） */
function parseHardwarePorts(text) {
  const map = new Map();
  let portName = '';
  for (const line of String(text || '').split(/\r?\n/)) {
    const t = line.trim();
    if (t.startsWith('Hardware Port:')) portName = t.slice('Hardware Port:'.length).trim();
    else if (t.startsWith('Device:')) {
      const dev = t.slice('Device:'.length).trim();
      if (dev && portName) map.set(dev, portName);
    }
  }
  return map;
}

/** ifconfig -a 解析为 [{device, flags, ip, netmask, prefix, status, media}] */
function parseIfconfig(text) {
  const list = [];
  let current = null;
  for (const line of String(text || '').split(/\r?\n/)) {
    const head = /^([A-Za-z0-9_.-]+):\s+flags=([^<]*)(?:<([^>]*)>)?/i.exec(line);
    if (head) {
      current = { device: head[1], flags: head[3] || '', ip: null, netmask: null, prefix: 0, status: '', media: '' };
      list.push(current);
      continue;
    }
    if (!current) continue;
    const t = line.trim();
    if (t.startsWith('inet ')) {
      const m = /^inet\s+(\d+\.\d+\.\d+\.\d+)\s+netmask\s+(\S+)/.exec(t);
      if (m) {
        current.ip = m[1];
        current.netmask = m[2];
        current.prefix = netmaskToPrefix(m[2]);
      }
    } else if (t.startsWith('status:')) {
      current.status = t.slice(7).trim();
    } else if (t.startsWith('media:')) {
      current.media = t.slice(6).trim();
    } else if (t.startsWith('member:')) {
      current.member = (current.member ? current.member + ', ' : '') + t.slice(7).trim();
    }
  }
  return list;
}

/** Linux: ip -4 -o addr show */
function parseIpAddr(text) {
  const list = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = /^\d+:\s+([^\s:@]+)(?:@\S+)?\s+(inet)\s+(\d+\.\d+\.\d+\.\d+\/\d+).*?(?:\s+link\/\S+)?/.exec(line.trim());
    if (!m) continue;
    const [ip, prefix] = m[3].split('/');
    list.push({ device: m[1], ip, prefix: Number(prefix), netmask: null, flags: '', status: 'active', media: '' });
  }
  return list;
}

const USB_PORT_RE = /USB|Thunderbolt|雷雳|NCM|RNDIS|Android|Phone|Pixel|HUAWEI|Honor|LAN|Ethernet Adapter/i;
const KNOWN_TETHER_RE = [
  { net: '192.168.42.', label: 'Android / HarmonyOS USB 网络共享' },
  { net: '192.168.137.', label: 'Windows ICS 共享' },
  { net: '192.168.49.', label: 'USB 网卡直连' },
  { net: '169.254.', label: '雷雳桥接 / 链路本地' },
];

function inSubnet(ip, prefix, base) {
  const a = ip.split('.').map(Number);
  const b = base.split('.').map(Number);
  let bits = prefix;
  for (let i = 0; i < 4; i += 1) {
    const take = Math.min(8, bits);
    if (take <= 0) return true;
    const mask = (0xff << (8 - take)) & 0xff;
    if ((a[i] & mask) !== (b[i] & mask)) return false;
    bits -= take;
  }
  return true;
}

function describe(iface, portName) {
  const name = portName || iface.device;
  let kind = 'network';
  let isUSB = false;
  if (/Thunderbolt|雷雳/i.test(name)) {
    kind = 'thunderbolt';
    isUSB = true;
  } else if (/USB|NCM|RNDIS|Android|Phone|Pixel|HUAWEI|Honor/i.test(name)) {
    kind = 'usb-net';
    isUSB = true;
  } else if (/LAN|Ethernet/i.test(name) && !/Wi-Fi|AirPort/i.test(name)) {
    kind = 'ethernet';
    isUSB = /USB/i.test(name);
  }
  // 只有“端口本身是 USB / 雷雳 / 以太网”时，才按网段进一步确认；
  // 否则 Wi-Fi 恰好拿到 192.168.42.x / 169.254.x 时会被误绑到无线网卡上。
  const isWifi = /Wi-Fi|AirPort|Wireless|WLAN/i.test(name) || /^(wl|wlan)/i.test(iface.device || '');
  let tether = null;
  if (iface.ip && !iface.ip.startsWith('127.') && !isWifi) {
    tether = KNOWN_TETHER_RE.find((t) => iface.ip.startsWith(t.net)) || null;
    if (tether) {
      const isAndroidTether = tether.net === '192.168.42.';
      if (isAndroidTether || kind !== 'network') isUSB = true;
    }
  }
  if (isWifi) isUSB = false;

  return {
    device: iface.device,
    portName: name,
    kind,
    isUSB,
    ip: iface.ip,
    prefix: iface.prefix,
    cidr: iface.ip ? `${iface.ip}/${iface.prefix}` : '',
    status: iface.status || '',
    media: iface.media || '',
    member: iface.member || '',
    hint: tether ? tether.label : '',
  };
}

async function listInterfaces() {
  const platform = process.platform;
  let ifaces = [];

  try {
    if (platform === 'darwin') {
      let ports = new Map();
      try {
        ports = parseHardwarePorts(await run('networksetup', ['-listallhardwareports']));
      } catch (_) {}
      ifaces = parseIfconfig(await run('/sbin/ifconfig', ['-a']));
      return ifaces
        .filter((i) => i.ip && !i.ip.startsWith('127.'))
        .map((i) => describe(i, ports.get(i.device)))
        .sort((a, b) => Number(b.isUSB) - Number(a.isUSB));
    }

    ifaces = parseIpAddr(await run('ip', ['-4', '-o', 'addr', 'show']));
    return ifaces
      .filter((i) => i.ip && !i.ip.startsWith('127.'))
      .map((i) => {
        const d = describe(i, i.device);
        if (/^(enx|usb)/i.test(i.device)) d.isUSB = true;
        return d;
      })
      .sort((a, b) => Number(b.isUSB) - Number(a.isUSB));
  } catch (_) {
    return [];
  }
}

/** 仅返回适合承载“USB 通道”的地址（不含 Wi-Fi） */
function usbAddresses(ifaces) {
  return ifaces.filter((i) => i.isUSB && i.ip).map((i) => ({ ip: i.ip, label: `${i.portName} (${i.device})` }));
}

module.exports = { listInterfaces, usbAddresses, describe, parseIfconfig, parseHardwarePorts, parseIpAddr };
