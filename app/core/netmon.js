'use strict';

/**
 * macOS 网络观测：实时速率、接口/IP、Wi‑Fi、连接数、局域网设备、安全体检、网关延迟。
 *
 * 设计约束：
 *  - 只读系统命令，不抓包、不改网络配置、不访问公网；
 *  - 1 秒采样只跑 ifconfig / netstat / lsof / arp，重命令（system_profiler、ping）放后台低频刷新；
 *  - 所有解析函数独立导出，便于单元测试。
 */

const os = require('os');
const { execFile } = require('child_process');

function run(file, args = [], timeout = 5000) {
  return new Promise((resolve) => {
    execFile(
      file,
      args,
      { encoding: 'utf8', timeout, maxBuffer: 8 * 1024 * 1024 },
      (err, stdout, stderr) => resolve({ ok: !err, stdout: stdout || '', stderr: stderr || '', error: err })
    );
  });
}

const num = (v) => {
  const n = Number(String(v).replace(/,/g, ''));
  return Number.isFinite(n) ? n : 0;
};

function netmaskToPrefix(mask) {
  if (/^0x[0-9a-f]+$/i.test(String(mask))) {
    let n = parseInt(mask, 16);
    let count = 0;
    while (n) {
      count += n & 1;
      n >>>= 1;
    }
    return count;
  }
  const parts = String(mask).split('.').map(Number);
  if (parts.length !== 4 || parts.some((p) => !Number.isFinite(p))) return 0;
  return parts.reduce((acc, p) => acc + p.toString(2).replace(/0/g, '').length, 0);
}

function parseIfconfig(text) {
  const list = [];
  let cur = null;
  for (const line of String(text || '').split(/\r?\n/)) {
    const head = /^([A-Za-z0-9_.-]+):\s+flags=(\w+)<([^>]*)>/.exec(line);
    if (head) {
      cur = {
        device: head[1],
        flags: head[3] || '',
        up: (head[3] || '').includes('UP'),
        running: (head[3] || '').includes('RUNNING'),
        ipv4: '',
        ipv6: [],
        mac: '',
        netmask: '',
        prefix: 0,
        mtu: 0,
        status: '',
        media: '',
      };
      const mtu = /\bmtu\s+(\d+)/.exec(line);
      if (mtu) cur.mtu = num(mtu[1]);
      list.push(cur);
      continue;
    }
    if (!cur) continue;
    const t = line.trim();
    if (t.startsWith('ether ')) cur.mac = t.slice(6).trim();
    else if (t.startsWith('inet ')) {
      const m = /^inet\s+(\d+\.\d+\.\d+\.\d+)\s+netmask\s+(\S+)/.exec(t);
      if (m) {
        cur.ipv4 = m[1];
        cur.netmask = m[2];
        cur.prefix = netmaskToPrefix(m[2]);
      }
    } else if (t.startsWith('inet6 ')) {
      const m = /^inet6\s+(\S+)/.exec(t);
      if (m) cur.ipv6.push(m[1]);
    } else if (t.startsWith('status:')) cur.status = t.slice(7).trim();
    else if (t.startsWith('media:')) cur.media = t.slice(6).trim();
  }
  return list;
}

function parseNetstat(text) {
  const map = new Map();
  for (const line of String(text || '').split(/\r?\n/)) {
    const cols = line.trim().split(/\s+/);
    if (cols.length < 10 || !/^<Link#/.test(cols[2] || '')) continue;
    const tail = cols.slice(-7).map(num);
    if (tail.some((v, i) => i > 0 && !Number.isFinite(v))) continue;
    map.set(cols[0], {
      rxPackets: tail[0],
      errorsIn: tail[1],
      rxBytes: tail[2],
      txPackets: tail[3],
      errorsOut: tail[4],
      txBytes: tail[5],
      collisions: tail[6],
    });
  }
  return map;
}

function parseRoute(text) {
  let gateway = '';
  let iface = '';
  for (const line of String(text || '').split(/\r?\n/)) {
    const g = /^\s*gateway:\s*(\S+)/.exec(line);
    if (g) gateway = g[1];
    const i = /^\s*interface:\s*(\S+)/.exec(line);
    if (i) iface = i[1];
  }
  return { gateway, iface };
}

function parseDns(text) {
  const servers = [];
  let ifIndex = 0;
  for (const line of String(text || '').split(/\r?\n/)) {
    const ns = /^\s*nameserver\[?\d*\]?\s*:\s*(\S+)/.exec(line);
    if (ns && !servers.includes(ns[1])) servers.push(ns[1]);
    const idx = /^\s*if_index\s*:\s*(\d+)/.exec(line);
    if (idx && !ifIndex) ifIndex = num(idx[1]);
  }
  return { servers, ifIndex };
}

function parseArp(text, selfIps = []) {
  const own = new Set(selfIps);
  const seen = new Set();
  const devices = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = /^(.+?)\s+\(([^)]+)\)\s+at\s+([0-9a-f:]+)\s+on\s+(\S+)/i.exec(line.trim());
    if (!m) continue;
    const [, host, ip, mac, iface] = m;
    if (!/^\d+\.\d+\.\d+\.\d+$/.test(ip)) continue;
    if (own.has(ip) || seen.has(ip)) continue;
    if (/^(224|239)\./.test(ip)) continue;
    seen.add(ip);
    const name = host && host !== '?' && !/\(.*\)/.test(host) ? host : '';
    devices.push({ ip, mac: mac.toLowerCase(), iface, name });
  }
  return devices.sort((a, b) => a.ip.localeCompare(b.ip, undefined, { numeric: true }));
}

function parseAirport(text) {
  const out = {
    iface: '',
    mac: '',
    status: '',
    ssid: '',
    phy: '',
    channel: '',
    band: '',
    security: '',
    rssi: null,
    noise: null,
    txRate: null,
  };
  const lines = String(text || '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    if (/^\s{8}\S+:\s*$/.test(lines[i]) && /MAC Address:/i.test(lines[i + 1] || '')) {
      out.iface = lines[i].trim().replace(/:$/, '');
      break;
    }
  }
  const mac = /MAC Address:\s*([0-9a-f:]+)/i.exec(text);
  if (mac) out.mac = mac[1].toLowerCase();
  const status = /^\s*Status:\s*(\S+)/m.exec(text);
  if (status) out.status = status[1];

  const idx = text.indexOf('Current Network Information:');
  if (idx >= 0) {
    const rest = lines.slice(lines.findIndex((l) => l.includes('Current Network Information:')) + 1);
    const fields = {};
    for (const line of rest) {
      const t = line.trim();
      if (!t) continue;
      if (/^Other Local Wi-Fi Networks:/i.test(t)) break;
      if (/^\s{10,}\S/.test(line) && line.trim().endsWith(':') && !/^(PHY Mode|Channel|Security|Signal|Transmit|Network Type)/i.test(t)) {
        out.ssid = t.replace(/:$/, '');
        continue;
      }
      const kv = /^\s{10,}([^:]+):\s*(.+)$/.exec(line);
      if (kv) fields[kv[1].trim()] = kv[2].trim();
    }
    if (fields['PHY Mode']) out.phy = fields['PHY Mode'];
    if (fields.Channel) {
      out.channel = fields.Channel;
      const band = /(\d+(?:\.\d+)?GHz)/i.exec(fields.Channel);
      if (band) out.band = band[1];
    }
    if (fields.Security) out.security = fields.Security;
    if (fields['Signal / Noise']) {
      const sig = /(-?\d+)\s*dBm\s*\/\s*(-?\d+)\s*dBm/.exec(fields['Signal / Noise']);
      if (sig) {
        out.rssi = num(sig[1]);
        out.noise = num(sig[2]);
      }
    }
    if (fields['Transmit Rate']) out.txRate = num(fields['Transmit Rate']);
  }
  return out;
}

function parsePing(text) {
  const out = { sent: 0, received: 0, loss: 0, min: null, avg: null, max: null, stddev: null };
  const packets = /(\d+)\s+packets transmitted,\s+(\d+)\s+packets received/i.exec(text);
  if (packets) {
    out.sent = num(packets[1]);
    out.received = num(packets[2]);
    out.loss = out.sent ? Math.round(((out.sent - out.received) / out.sent) * 100) : 0;
  }
  const rtt = /round-trip\s+min\/avg\/max\/stddev\s*=\s*([\d.]+)\/([\d.]+)\/([\d.]+)\/([\d.]+)/i.exec(text);
  if (rtt) {
    out.min = num(rtt[1]);
    out.avg = num(rtt[2]);
    out.max = num(rtt[3]);
    out.stddev = num(rtt[4]);
  }
  return out;
}

function parseLsof(text) {
  const out = { established: 0, listeners: [], publicListeners: [] };
  const seen = new Set();
  for (const line of String(text || '').split(/\r?\n/)) {
    if (!line.trim() || /^COMMAND\s+/.test(line)) continue;
    const cols = line.trim().split(/\s+/);
    const tcp = cols.indexOf('TCP');
    if (tcp < 0 || cols.length <= tcp + 1) continue;
    const command = cols[0];
    const name = cols.slice(tcp + 1).filter((c) => c !== '(LISTEN)').join(' ');
    if (name.includes('->')) {
      out.established += 1;
      continue;
    }
    const m = /^(.+):(\d+)$/.exec(name);
    if (!m) continue;
    const address = m[1].replace(/^\[|\]$/g, '');
    const port = num(m[2]);
    if (!port) continue;
    const wildcard = address === '*' || address === '0.0.0.0' || address === '::' || address === '';
    const key = `${address}:${port}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const item = { port, address, command, wildcard };
    out.listeners.push(item);
    if (wildcard) out.publicListeners.push(item);
  }
  out.listeners.sort((a, b) => a.port - b.port);
  out.publicListeners.sort((a, b) => a.port - b.port);
  return out;
}

function parseHardwarePorts(text) {
  const map = new Map();
  let port = '';
  for (const line of String(text || '').split(/\r?\n/)) {
    const t = line.trim();
    if (t.startsWith('Hardware Port:')) port = t.slice('Hardware Port:'.length).trim();
    else if (t.startsWith('Device:')) {
      const dev = t.slice('Device:'.length).trim();
      if (dev && port) map.set(dev, port);
    }
  }
  return map;
}

function parseHardware(text) {
  const pick = (key) => {
    const re = new RegExp(`${key}:\\s*(.+)`, 'i');
    const m = re.exec(text);
    return m ? m[1].trim() : '';
  };
  return {
    modelName: pick('Model Name'),
    modelId: pick('Model Identifier'),
    chip: pick('Chip'),
    memory: pick('Memory'),
  };
}

function wifiLabel(phy, band) {
  const p = String(phy || '').toLowerCase();
  if (!p) return '';
  if (/\bbe\b/.test(p)) return 'Wi‑Fi 7（802.11be）';
  if (/\bax\b/.test(p)) return /6\s*GHz/i.test(String(band || '')) ? 'Wi‑Fi 6E（802.11ax）' : 'Wi‑Fi 6（802.11ax）';
  if (/\bac\b/.test(p)) return 'Wi‑Fi 5（802.11ac）';
  if (/\bn\b/.test(p)) return 'Wi‑Fi 4（802.11n）';
  return 'Wi‑Fi';
}

// macOS 不公开 Apple Silicon 的无线芯片型号，这里只对已知机型给出「硬件规格」，
// 与实时连接状态分开展示，避免把推断值当成实测值。
const RADIO_SPECS = {
  'Mac17,1': { chip: 'Apple N1', wifi: 'Wi‑Fi 7（802.11be）' },
  'Mac17,2': { chip: 'Apple N1', wifi: 'Wi‑Fi 7（802.11be）' },
  'Mac17,3': { chip: 'Apple N1', wifi: 'Wi‑Fi 7（802.11be）' },
  'Mac17,4': { chip: 'Apple N1', wifi: 'Wi‑Fi 7（802.11be）' },
};

function radioSpec(modelId, chip) {
  const id = String(modelId || '').trim();
  if (RADIO_SPECS[id]) return { ...RADIO_SPECS[id], source: '机型规格' };
  // 2025 起的 Apple Silicon Mac 标配 Apple N1（Wi‑Fi 7），仅按机型代际兜底。
  if (/^Mac1[7-9],/.test(id) || /Apple M5|Apple M6/i.test(String(chip || ''))) {
    return { chip: 'Apple N1', wifi: 'Wi‑Fi 7（802.11be）', source: '机型规格' };
  }
  return { chip: '', wifi: '', source: '' };
}

function interfaceKind(device, port) {
  const p = String(port || '');
  if (/^bridge/i.test(device)) return 'bridge';
  if (/^utun/i.test(device)) return 'vpn';
  if (/^(lo|gif|stf|awdl|llw|anpi|ap\d)/i.test(device)) return 'virtual';
  if (/Wi-?Fi/i.test(p)) return 'wifi';
  if (/Thunderbolt/i.test(p)) return 'thunderbolt';
  if (/USB|LAN|Ethernet/i.test(p)) return 'ethernet';
  // 未登记硬件端口的 en* 基本都是内置/外接以太网
  if (/^en\d+$/.test(device)) return 'ethernet';
  return 'other';
}

function isPrivateIp(ip) {
  return /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|127\.)/.test(String(ip || ''));
}

function buildSecurity({ firewall, wifi, primary, listeners, server }) {
  const checks = [];
  const add = (key, label, ok, weight, detail) => checks.push({ key, label, ok, weight, detail });

  add(
    'firewall',
    '系统防火墙',
    Boolean(firewall && firewall.enabled),
    20,
    firewall && firewall.enabled ? '已开启，阻止未授权入站' : '当前关闭，任何局域网设备都可尝试入站连接'
  );

  const wifiConnected = Boolean(wifi && (wifi.active || wifi.ssid || /^on$/i.test(wifi.status || '')));
  const wifiKnownSecurity = Boolean(wifi && wifi.security);
  const wifiSecure = Boolean(wifiKnownSecurity && !/^(none|open|none \(open\))$/i.test(wifi.security));
  if (wifiConnected && wifiKnownSecurity) {
    add('wifi', 'Wi‑Fi 加密', wifiSecure, 20, wifiSecure ? wifi.security : '开放网络，流量可被同网设备监听');
  }

  const primaryPrivate = Boolean(primary && primary.ipv4 && isPrivateIp(primary.ipv4));
  add('private', '私有地址', primaryPrivate, 15, primaryPrivate ? `${primary.ipv4} 位于内网` : '主接口没有分配到私有 IPv4');

  const wild = (listeners && listeners.publicListeners) || [];
  add(
    'listeners',
    '公网监听',
    wild.length === 0,
    20,
    wild.length === 0
      ? '没有服务监听 0.0.0.0 / *'
      : `${wild.length} 个端口监听所有网卡：${wild.slice(0, 4).map((p) => p.port).join(', ')}${wild.length > 4 ? '…' : ''}`
  );

  if (server && server.running) {
    const addrs = (server.addresses || []).map((a) => a.ip).filter(Boolean);
    const allLocal = addrs.length > 0 && addrs.every((ip) => isPrivateIp(ip));
    add('linkbridge', 'LinkBridge 绑定', allLocal, 15, allLocal ? `仅绑定 ${addrs.join(' / ')}` : `监听 ${addrs.join(' / ')}`);
  }

  const total = checks.reduce((s, c) => s + c.weight, 0) || 1;
  const pass = checks.reduce((s, c) => s + (c.ok ? c.weight : 0), 0);
  const score = Math.round((pass / total) * 100);
  const grade = score >= 90 ? 'A' : score >= 75 ? 'B' : score >= 60 ? 'C' : 'D';
  return { score, grade, checks };
}

class NetMonitor {
  constructor({ logger } = {}) {
    this.logger = logger;
    this.static = null;
    this.staticAt = 0;
    this.staticBusy = false;
    this.ping = null;
    this.pingAt = 0;
    this.pingBusy = false;
    this.listen = { established: 0, listeners: [], publicListeners: [] };
    this.listenAt = 0;
    this.arp = [];
    this.arpAt = 0;
    this.prev = null;
    this.history = [];
    this.lastHistoryAt = 0;
    this.lastSampleAt = 0;
  }

  async refreshStatic() {
    if (this.staticBusy) return this.static;
    this.staticBusy = true;
    try {
      const [ifc, route, dns, ports, profiler, hardware, fw, netSetup] = await Promise.all([
        run('ifconfig', ['-a'], 4000),
        run('route', ['-n', 'get', 'default'], 3000),
        run('scutil', ['--dns'], 3000),
        run('networksetup', ['-listallhardwareports'], 4000),
        run('system_profiler', ['SPAirPortDataType'], 12000),
        run('system_profiler', ['SPHardwareDataType'], 8000),
        run('/usr/libexec/ApplicationFirewall/socketfilterfw', ['--getglobalstate', '--getblockall'], 3000),
        run('networksetup', ['-getairportnetwork', 'en0'], 3000),
      ]);

      const interfaces = parseIfconfig(ifc.stdout);
      const portMap = parseHardwarePorts(ports.stdout);
      const wifiDev = [...portMap.entries()].find(([, name]) => /Wi-?Fi/i.test(name));
      const airport = parseAirport(profiler.stdout);
      const wifiIface = (wifiDev && wifiDev[0]) || airport.iface || 'en0';
      if (!airport.iface) airport.iface = wifiIface;

      const ssidLine = /(?:Current Wi-?Fi Network|You are not associated)[^\n]*/i.exec(netSetup.stdout);
      if (!airport.ssid && ssidLine && !/not associated/i.test(ssidLine[0])) {
        const m = /:\s*(.+)$/.exec(ssidLine[0]);
        if (m) airport.ssid = m[1].trim();
      }

      this.static = {
        at: Date.now(),
        interfaces,
        portMap,
        route: parseRoute(route.stdout),
        dns: parseDns(dns.stdout),
        hardware: parseHardware(hardware.stdout),
        airport,
        wifiIface,
        firewall: {
          enabled: /enabled/i.test(fw.stdout) && !/disabled/i.test(fw.stdout),
          blockAll: /block all state set to enabled/i.test(fw.stdout),
          raw: (fw.stdout || '').trim(),
        },
        hostName: (os.hostname() || '').replace(/\.local.*$/i, ''),
      };
      this.staticAt = Date.now();
    } catch (err) {
      if (this.logger) this.logger.warn('网络观测静态采样失败', err.message);
    } finally {
      this.staticBusy = false;
    }
    return this.static;
  }

  async refreshPing(target) {
    if (this.pingBusy || !target) return;
    this.pingBusy = true;
    try {
      const res = await run('ping', ['-c', '3', '-i', '0.5', '-W', '1000', target], 5000);
      this.ping = { ...parsePing(res.stdout), target, at: Date.now(), ok: res.ok || /packets received/.test(res.stdout) };
    } catch (_) {
      this.ping = { target, sent: 0, received: 0, loss: 100, avg: null, at: Date.now(), ok: false };
    } finally {
      this.pingAt = Date.now();
      this.pingBusy = false;
    }
  }

  async sample(extra = {}) {
    const now = Date.now();
    const force = Boolean(extra.force);
    if ((force || !this.static || now - this.staticAt > 20000) && !this.staticBusy) {
      const p = this.refreshStatic();
      if (force || !this.static) await p;
    }
    const st = this.static;
    if (!st) return { ok: false, error: '无法读取网络信息（需要 macOS）', at: now };

    const primaryIface = st.interfaces.find((i) => i.device === st.route.iface) || st.interfaces.find((i) => i.ipv4) || null;

    const needListen = force || now - this.listenAt > 2000 || !this.listen.listeners.length;
    const needArp = force || now - this.arpAt > 5000;
    const needPing = force || !this.ping || now - this.pingAt > 8000;

    const tasks = [
      run('ifconfig', ['-a'], 3000),
      run('netstat', ['-ibn'], 3000),
      needListen ? run('lsof', ['-nP', '-iTCP'], 4000) : Promise.resolve(null),
      needArp ? run('arp', ['-a'], 3000) : Promise.resolve(null),
    ];
    const [ifc, ns, lsof, arp] = await Promise.all(tasks);

    const latest = parseIfconfig(ifc.stdout);
    const counters = parseNetstat(ns.stdout);

    if (lsof) {
      this.listen = parseLsof(lsof.stdout);
      this.listenAt = now;
    }
    if (arp) {
      const selfIps = latest.map((i) => i.ipv4).filter(Boolean);
      this.arp = parseArp(arp.stdout, selfIps);
      this.arpAt = now;
    }

    // Wi‑Fi 信息随静态数据每 20 秒刷新，避免 1 秒一次启动 system_profiler

    const dt = this.prev ? (now - this.prev.at) / 1000 : 0;
    const interfaces = latest.map((i) => {
      const c = counters.get(i.device) || {};
      const port = (st.portMap.get(i.device) || '').replace(/\s*\([^)]*\)\s*$/, '');
      const kind = interfaceKind(i.device, port);
      const prev = this.prev && this.prev.counters.get(i.device);
      let rxSpeed = 0;
      let txSpeed = 0;
      if (prev && dt > 0 && c.rxBytes >= prev.rxBytes) rxSpeed = (c.rxBytes - prev.rxBytes) / dt;
      if (prev && dt > 0 && c.txBytes >= prev.txBytes) txSpeed = (c.txBytes - prev.txBytes) / dt;
      return {
        ...i,
        kind,
        portName: port || (kind === 'wifi' ? 'Wi‑Fi' : kind === 'bridge' ? '雷雳桥接' : ''),
        rxBytes: c.rxBytes || 0,
        txBytes: c.txBytes || 0,
        rxPackets: c.rxPackets || 0,
        errorsIn: c.errorsIn || 0,
        errorsOut: c.errorsOut || 0,
        rxSpeed,
        txSpeed,
      };
    });

    const active = interfaces.filter(
      (i) => i.ipv4 && !/^(lo|gif|stf|awdl|llw|anpi|utun)/.test(i.device)
    );
    const totals = active.reduce(
      (acc, i) => ({
        rxSpeed: acc.rxSpeed + i.rxSpeed,
        txSpeed: acc.txSpeed + i.txSpeed,
        rxBytes: acc.rxBytes + i.rxBytes,
        txBytes: acc.txBytes + i.txBytes,
      }),
      { rxSpeed: 0, txSpeed: 0, rxBytes: 0, txBytes: 0 }
    );

    const primary = primaryIface
      ? {
          device: primaryIface.device,
          ipv4: primaryIface.ipv4,
          ipv6: primaryIface.ipv6[0] || '',
          mac: primaryIface.mac,
          gateway: st.route.gateway,
          dns: st.dns.servers,
          kind: interfaceKind(primaryIface.device, st.portMap.get(primaryIface.device)),
          portName: st.portMap.get(primaryIface.device) || '',
        }
      : { device: '', ipv4: '', gateway: st.route.gateway, dns: st.dns.servers };

    const airport = st.airport || {};
    const wifiIface = airport.iface || st.wifiIface || 'en0';
    const wifiLive = interfaces.find((i) => i.device === wifiIface);
    const wifiActive = Boolean((wifiLive && wifiLive.ipv4) || airport.ssid || /^on$/i.test(airport.status || ''));
    const radio = radioSpec(st.hardware.modelId, st.hardware.chip);
    const wifi = {
      iface: wifiIface,
      hardware: st.portMap.get(wifiIface) || 'Wi‑Fi',
      mac: airport.mac || (wifiLive && wifiLive.mac) || '',
      status: airport.status || '',
      ssid: airport.ssid || '',
      phy: airport.phy || '',
      channel: airport.channel || '',
      band: airport.band || '',
      security: airport.security || '',
      rssi: airport.rssi,
      noise: airport.noise,
      txRate: airport.txRate,
      type: wifiLabel(airport.phy, airport.band) || radio.wifi,
      radioChip: radio.chip,
      radioSource: radio.source,
      active: wifiActive,
      connected: Boolean(airport.ssid || /^on$/i.test(airport.status || '') || (wifiLive && wifiLive.ipv4)),
      hidden: Boolean(!airport.ssid && wifiLive && wifiLive.ipv4),
    };

    const security = buildSecurity({
      firewall: st.firewall,
      wifi,
      primary,
      listeners: this.listen,
      server: extra.server,
    });

    if (needPing) this.refreshPing(primary.gateway).catch(() => {});

    if (dt >= 0.8 || !this.lastHistoryAt) {
      this.history.push({ t: now, rx: Math.round(totals.rxSpeed), tx: Math.round(totals.txSpeed) });
      if (this.history.length > 90) this.history.shift();
      this.lastHistoryAt = now;
    }

    this.prev = { at: now, counters };

    return {
      ok: true,
      at: now,
      host: {
        name: st.hostName,
        model: st.hardware.modelName,
        modelId: st.hardware.modelId,
        chip: st.hardware.chip,
        platform: `${os.type()} ${os.release()}`,
        uptime: os.uptime(),
      },
      wifi,
      primary,
      interfaces: interfaces.filter((i) => !/^(lo|gif|stf|awdl|llw|anpi|ap\d)/.test(i.device)),
      totals,
      connections: {
        established: this.listen.established,
        listening: this.listen.listeners.length,
        localDevices: this.arp.length,
        devices: this.arp,
        publicListeners: this.listen.publicListeners,
      },
      security,
      latency: this.ping || { target: primary.gateway, pending: true },
      history: this.history.slice(),
      firewall: st.firewall,
      server: extra.server ? { running: extra.server.running, addresses: extra.server.addresses } : null,
    };
  }
}

module.exports = {
  NetMonitor,
  parseIfconfig,
  parseNetstat,
  parseRoute,
  parseDns,
  parseArp,
  parseAirport,
  parsePing,
  parseLsof,
  parseHardwarePorts,
  parseHardware,
  wifiLabel,
  radioSpec,
  interfaceKind,
  isPrivateIp,
  buildSecurity,
};
