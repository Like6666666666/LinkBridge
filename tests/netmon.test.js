'use strict';

const test = require('node:test');
const assert = require('node:assert');

const {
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
} = require('../app/core/netmon');

const IFCONFIG = `lo0: flags=8049<UP,LOOPBACK,RUNNING,MULTICAST> mtu 16384
	inet 127.0.0.1 netmask 0xff000000
en0: flags=8863<UP,BROADCAST,SMART,RUNNING,SIMPLEX,MULTICAST> mtu 1500
	options=6460<TSO4,TSO6>
	ether da:03:03:5f:cd:50
	inet6 fe80::1482:edf7:6a99:182a%en0 prefixlen 64 secured scopeid 0xd
	inet 192.168.43.11 netmask 0xffffff00 broadcast 192.168.43.255
	nd6 options=201<PERFORMNUD,DAD>
	media: autoselect
	status: active
bridge0: flags=8822<UP,BROADCAST,SMART,SIMPLEX,MULTICAST> mtu 1500
	ether 36:7c:0d:be:f5:c0
	status: inactive
`;

const NETSTAT = `Name       Mtu   Network       Address            Ipkts Ierrs     Ibytes    Opkts Oerrs     Obytes  Coll
lo0        16384 <Link#1>                       3122897     0 1047002112  3122897     0 1047002112     0
en0        1500  <Link#13>   da:03:03:5f:cd:50  7148111     0 1667786752  5438013     0 2042229760     0
en0        1500  192.168.43    192.168.43.11     7148111     - 1667786752  5438013     - 2042229760     0
`;

test('解析 ifconfig：IP、IPv6、MAC、状态', () => {
  const list = parseIfconfig(IFCONFIG);
  const en0 = list.find((i) => i.device === 'en0');
  assert.equal(en0.ipv4, '192.168.43.11');
  assert.equal(en0.prefix, 24);
  assert.equal(en0.mac, 'da:03:03:5f:cd:50');
  assert.equal(en0.status, 'active');
  assert.ok(en0.ipv6.includes('fe80::1482:edf7:6a99:182a%en0'));
  assert.equal(list.find((i) => i.device === 'lo0').prefix, 8);
});

test('解析 netstat：只取 <Link#> 行，避免 IPv4 行重复累计', () => {
  const map = parseNetstat(NETSTAT);
  assert.equal(map.size, 2);
  assert.equal(map.get('en0').rxBytes, 1667786752);
  assert.equal(map.get('en0').txBytes, 2042229760);
  assert.equal(map.get('lo0').rxBytes, 1047002112);
});

test('解析默认路由与 DNS', () => {
  const route = parseRoute('   route to: default\ndestination: default\n     gateway: 192.168.43.1\n  interface: en0\n');
  assert.equal(route.gateway, '192.168.43.1');
  assert.equal(route.iface, 'en0');

  const dns = parseDns('resolver #1\n  nameserver[0] : 192.168.43.1\n  if_index : 13 (en0)\nresolver #2\n  nameserver[0] : 8.8.8.8\n');
  assert.deepEqual(dns.servers, ['192.168.43.1', '8.8.8.8']);
  assert.equal(dns.ifIndex, 13);
});

test('解析 ARP：过滤自身与组播，保留主机名', () => {
  const text = `? (192.168.43.1) at 52:62:99:9f:bc:da on en0 ifscope [ethernet]
oppo-k13-turbo-pro-5g (192.168.43.9) at aa:d0:30:14:27:29 on en0 ifscope [ethernet]
mac (192.168.43.11) at da:3:3:5f:cd:50 on en0 ifscope permanent [ethernet]
mdns.mcast.net (224.0.0.251) at 1:0:5e:0:0:fb on en0 ifscope permanent [ethernet]
? (192.168.43.20) at (incomplete) on en0 ifscope [ethernet]`;
  const devices = parseArp(text, ['192.168.43.11']);
  assert.equal(devices.length, 2);
  assert.equal(devices[0].ip, '192.168.43.1');
  assert.equal(devices[1].name, 'oppo-k13-turbo-pro-5g');
  assert.equal(devices[1].mac, 'aa:d0:30:14:27:29');
});

test('解析 Wi-Fi：当前网络、协议、信道、信号与加密', () => {
  const text = `Wi-Fi:

      Interfaces:
        en0:
          MAC Address: da:03:03:5f:cd:50
          Status: On
          Current Network Information:
            MyHome:
              PHY Mode: 802.11a/n/ac/ax
              Channel: 149 (5GHz, 80MHz)
              Security: WPA2/WPA3 Personal
              Signal / Noise: -45 dBm / -90 dBm
              Transmit Rate: 1200
          Other Local Wi-Fi Networks:
            Neighbor:
              PHY Mode: 802.11ac
              Channel: 6 (2GHz, 20MHz)
              Security: WPA2 Personal`;
  const wifi = parseAirport(text);
  assert.equal(wifi.iface, 'en0');
  assert.equal(wifi.status, 'On');
  assert.equal(wifi.ssid, 'MyHome');
  assert.equal(wifi.phy, '802.11a/n/ac/ax');
  assert.equal(wifi.band, '5GHz');
  assert.equal(wifi.security, 'WPA2/WPA3 Personal');
  assert.equal(wifi.rssi, -45);
  assert.equal(wifi.txRate, 1200);
  assert.equal(wifiLabel(wifi.phy, wifi.band), 'Wi‑Fi 6（802.11ax）');
});

test('解析 ping 丢包与抖动', () => {
  const ping = parsePing(`--- 192.168.43.1 ping statistics ---
4 packets transmitted, 3 packets received, 25.0% packet loss
round-trip min/avg/max/stddev = 5.745/12.213/19.780/5.782 ms`);
  assert.equal(ping.sent, 4);
  assert.equal(ping.received, 3);
  assert.equal(ping.loss, 25);
  assert.equal(ping.avg, 12.213);
  assert.equal(ping.stddev, 5.782);
});

test('解析 lsof：活动连接、监听端口、公网监听', () => {
  const text = `COMMAND     PID USER   FD   TYPE             DEVICE SIZE/OFF NODE NAME
node      12345 leo   23u  IPv4 0x1234567890      0t0  TCP 127.0.0.1:52180 (LISTEN)
rapportd   678 leo   10u  IPv4 0xabcdef          0t0  TCP *:49152 (LISTEN)
Safari     999 leo   20u  IPv4 0x111111          0t0  TCP 192.168.43.11:50000->142.250.1.1:443 (ESTABLISHED)`;
  const conn = parseLsof(text);
  assert.equal(conn.established, 1);
  assert.equal(conn.listeners.length, 2);
  assert.equal(conn.publicListeners.length, 1);
  assert.equal(conn.publicListeners[0].port, 49152);
});

test('解析硬件端口与机型', () => {
  const ports = parseHardwarePorts(`Hardware Port: Wi-Fi
Device: en0
Ethernet Address: c0:c7:db:ad:bc:1f

Hardware Port: Thunderbolt Bridge
Device: bridge0
Ethernet Address: 36:7c:0d:be:f5:c0`);
  assert.equal(ports.get('en0'), 'Wi-Fi');
  assert.equal(ports.get('bridge0'), 'Thunderbolt Bridge');

  const hw = parseHardware('      Model Name: MacBook Air\n      Model Identifier: Mac17,3\n      Chip: Apple M5\n      Memory: 16 GB');
  assert.equal(hw.modelName, 'MacBook Air');
  assert.equal(hw.chip, 'Apple M5');
});

test('私有地址判定与安全评分', () => {
  assert.ok(isPrivateIp('192.168.43.11'));
  assert.ok(isPrivateIp('10.0.0.1'));
  assert.ok(!isPrivateIp('8.8.8.8'));

  const sec = buildSecurity({
    firewall: { enabled: true },
    wifi: { ssid: 'Home', security: 'WPA3 Personal' },
    primary: { ipv4: '192.168.43.11' },
    listeners: { publicListeners: [] },
    server: { running: true, addresses: [{ ip: '127.0.0.1' }] },
  });
  assert.equal(sec.score, 100);
  assert.equal(sec.grade, 'A');
  assert.equal(sec.checks.length, 5);

  const bad = buildSecurity({
    firewall: { enabled: false },
    wifi: { ssid: 'Open', security: 'None' },
    primary: { ipv4: '8.8.8.8' },
    listeners: { publicListeners: [{ port: 22 }] },
    server: null,
  });
  assert.equal(bad.score, 0);
  assert.equal(bad.grade, 'D');
});

test('radioSpec 只按已知机型给出无线硬件规格', () => {
  const m5 = radioSpec('Mac17,3', 'Apple M5');
  assert.equal(m5.chip, 'Apple N1');
  assert.match(m5.wifi, /Wi‑Fi 7/);
  assert.equal(m5.source, '机型规格');
  assert.equal(radioSpec('Mac14,2', 'Apple M2').chip, '');
  assert.equal(radioSpec('', '').wifi, '');
});

test('interfaceKind 识别雷雳桥接、USB 网卡与虚拟接口', () => {
  assert.equal(interfaceKind('bridge0', 'Thunderbolt Bridge'), 'bridge');
  assert.equal(interfaceKind('en5', 'AX88179B'), 'ethernet');
  assert.equal(interfaceKind('en0', 'Wi-Fi'), 'wifi');
  assert.equal(interfaceKind('utun3', ''), 'vpn');
  assert.equal(interfaceKind('awdl0', ''), 'virtual');
});

test('Wi‑Fi 安全项只在系统公开加密方式时计分', () => {
  const unknown = buildSecurity({
    firewall: { enabled: true },
    wifi: { active: true, security: '' },
    primary: { ipv4: '192.168.43.11' },
    listeners: { publicListeners: [] },
    server: { running: true, addresses: [{ ip: '127.0.0.1' }] },
  });
  assert.equal(unknown.checks.some((c) => c.key === 'wifi'), false);
  assert.equal(unknown.score, 100);
});
