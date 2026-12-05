'use strict';

(() => {
  const lb = window.linkbridge || window.__mockBridge;
  const IS_NATIVE = Boolean(window.linkbridge);

  /* ------------------------------ 工具函数 ------------------------------ */

  const esc = (s) =>
    String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function fmtBytes(n) {
    if (!Number.isFinite(n) || n <= 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let i = 0;
    let v = n;
    while (v >= 1024 && i < units.length - 1) {
      v /= 1024;
      i += 1;
    }
    return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
  }

  function fmtSpeed(n) {
    if (!Number.isFinite(n) || n < 1024) return '';
    return `${fmtBytes(n)}/s`;
  }

  function fmtRate(n) {
    return `${fmtBytes(Number.isFinite(n) ? n : 0)}/s`;
  }

  function fmtMs(n) {
    if (!Number.isFinite(n)) return '—';
    return `${n < 10 ? n.toFixed(1) : Math.round(n)} ms`;
  }

  function netTime(t) {
    const d = new Date(t || Date.now());
    const pad = (x) => String(x).padStart(2, '0');
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  function shortPath(p) {
    if (!p) return '';
    const parts = String(p).split('/').filter(Boolean);
    return parts.length ? parts[parts.length - 1] : 'Macintosh HD';
  }

  function fmtTime(t) {
    if (!t) return '—';
    const d = new Date(t);
    if (Number.isNaN(d.getTime())) return String(t);
    const now = new Date();
    const sameDay = d.toDateString() === now.toDateString();
    const pad = (x) => String(x).padStart(2, '0');
    return sameDay ? `${pad(d.getHours())}:${pad(d.getMinutes())}` : `${d.getMonth() + 1}月${d.getDate()}日`;
  }

  const ICON = {
    android: `<svg viewBox="0 0 16 16" width="14" height="14"><path d="M3.2 6.4h9.6v5.3a1 1 0 0 1-1 1H4.2a1 1 0 0 1-1-1z" fill="currentColor" opacity=".85"/><circle cx="5.9" cy="8.9" r=".75" fill="#fff"/><circle cx="10.1" cy="8.9" r=".75" fill="#fff"/><path d="M4.6 5.1 3.7 3.4M11.4 5.1l.9-1.7" stroke="currentColor" stroke-width="1.1" fill="none"/><path d="M4 11.5v2.2M12 11.5v2.2" stroke="currentColor" stroke-width="1.4"/></svg>`,
    harmony: `<svg viewBox="0 0 16 16" width="14" height="14"><path d="M8 1.8 13.4 4.9v6.2L8 14.2 2.6 11.1V4.9z" fill="currentColor" opacity=".16" stroke="currentColor" stroke-width="1"/><path d="M6.3 5.6h3.4M6.3 8h3.4M6.3 10.4h2" stroke="currentColor" stroke-width=".9" opacity=".9"/></svg>`,
    folder: `<svg class="file-icon dir" viewBox="0 0 16 16" width="16" height="16"><path d="M1.8 5.1a1.2 1.2 0 0 1 1.2-1.2h3l1.3 1.6h5.7a1.2 1.2 0 0 1 1.2 1.2v5.2a1.2 1.2 0 0 1-1.2 1.2H3a1.2 1.2 0 0 1-1.2-1.2z" fill="currentColor" opacity=".9"/></svg>`,
    file: `<svg class="file-icon" viewBox="0 0 16 16" width="16" height="16"><path d="M3.6 1.9h5.3l3.6 3.6v8.6H3.6z" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M8.7 2.2v3.6h3.6" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>`,
    usb: `<svg viewBox="0 0 16 16" width="14" height="14"><path d="M8 2.2v9.4M8 6.2l-2.6-1.6M8 8.8l3.2-2M4.2 4.2v1.6M11.6 6.6v1.5" stroke="currentColor" stroke-width="1.2" fill="none"/><circle cx="8" cy="12.4" r="1.1" fill="currentColor"/><circle cx="4.2" cy="3.6" r="1" fill="currentColor"/><circle cx="11.6" cy="8.5" r=".9" fill="currentColor"/></svg>`,
    down: `<svg viewBox="0 0 16 16" width="13" height="13"><path d="M8 2.6v8M5.4 8.4 8 11l2.6-2.6M3.2 13.2h9.6" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>`,
    up: `<svg viewBox="0 0 16 16" width="13" height="13"><path d="M8 11.4V3.4M5.4 5l2.6-2.6L10.6 5M3.2 13.2h9.6" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>`,
    check: `<svg viewBox="0 0 16 16" width="10" height="10"><path d="M3 8.4 6.3 11.4 13 4.6" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>`,
    warn: `<svg viewBox="0 0 16 16" width="26" height="26"><path d="M8 2.6 14.2 13H1.8z" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M8 6v3.4M8 11.4v.2" stroke="currentColor" stroke-width="1.4"/></svg>`,
  };

  /* ------------------------------ 状态 ------------------------------ */

  const S = {
    env: null,
    devices: { adb: [], hdc: [] },
    interfaces: [],
    server: null,
    bridge: { running: false, port: 0, devices: [], urls: [] },
    view: 'empty',
    channel: null,
    target: null,
    label: '',
    path: '/',
    entries: [],
    selected: new Set(),
    loading: false,
    error: '',
    destDir: '',
    queue: { items: [], activeCount: 0, pending: 0 },
    qr: '',
    tools: { downloading: false, percent: 0 },
    net: null,
    netTimer: null,
    netPollGen: 0,
  };

  /* ------------------------------ 渲染：侧栏 ------------------------------ */

  function renderSidebar() {
    const list = document.getElementById('device-list');
    const all = [
      ...S.devices.adb.map((d) => ({ ...d, channel: 'adb' })),
      ...S.devices.hdc.map((d) => ({ ...d, channel: 'hdc' })),
    ];

    if (!all.length) {
      list.innerHTML = `
        <button class="mini-card" data-action="help">
          <div class="mini-title">未发现设备</div>
          <div class="mini-sub">点击查看接线与授权步骤</div>
        </button>`;
    } else {
      list.innerHTML = all
        .map((d) => {
          const active = S.channel === d.channel && S.target === d.id;
          const ok = d.state === 'device';
          return `<button class="device-item ${active ? 'active' : ''}" data-action="select-device" data-channel="${d.channel}" data-id="${esc(d.id)}">
            <span class="d-icon">${d.channel === 'adb' ? ICON.android : ICON.harmony}</span>
            <span class="device-main">
              <span class="device-name">${esc(d.model)}</span>
              <span class="device-sub">${d.channel.toUpperCase()} · ${ok ? '已连接' : d.state === 'unauthorized' ? '等待手机授权' : d.state}</span>
            </span>
            <span class="dot ${ok ? 'ok' : 'warn'}"></span>
          </button>`;
        })
        .join('');
    }

    const mini = document.getElementById('usb-mini');
    if (S.bridge && S.bridge.running) {
      mini.innerHTML = `<button class="mini-card active" data-action="view-usb">
        <div class="mini-title"><span class="dot ok"></span>手机直连已开启</div>
        <div class="mini-url">http://127.0.0.1:${esc(String(S.bridge.port))}</div>
        <div class="mini-sub">配对码 ${esc(S.server ? S.server.code : '')} · 手机浏览器打开</div>
      </button>`;
    } else if (S.server && S.server.running) {
      mini.innerHTML = `<button class="mini-card active" data-action="view-usb">
        <div class="mini-title"><span class="dot ok"></span>通道已开启</div>
        <div class="mini-url">${esc((S.server.urls && S.server.urls[0]) || '')}</div>
        <div class="mini-sub">配对码 ${esc(S.server.code)}</div>
      </button>`;
    } else {
      mini.innerHTML = `<button class="mini-card" data-action="view-usb">
        <div class="mini-title"><span class="dot bad"></span>通道未开启</div>
        <div class="mini-sub">零安装接收手机 / Windows 文件</div>
      </button>`;
    }

    const dot = document.getElementById('foot-dot');
    const text = document.getElementById('foot-text');
    if (S.env) {
      const adbOk = S.env.adb && S.env.adb.ok;
      const hdcOk = S.env.hdc && S.env.hdc.ok;
      dot.className = 'dot ' + (adbOk || hdcOk ? 'ok' : 'bad');
      text.textContent = adbOk ? (hdcOk ? 'adb / hdc 已就绪' : 'adb 已就绪') : hdcOk ? 'hdc 已就绪' : '未检测到 adb / hdc';
    }
  }

  /* ------------------------------ 渲染：工具栏 ------------------------------ */

  function renderToolbar() {
    const left = document.getElementById('toolbar-left');
    const right = document.getElementById('toolbar-right');

    if (S.view === 'device') {
      const canBack = S.path !== '/';
      left.innerHTML = `
        ${canBack ? `<button class="icon-btn" data-action="up" title="上一级"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M10 3 5 8l5 5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg></button>` : ''}
        <div class="crumb">
          <span class="crumb-title">${esc(S.label || '设备')}</span>
          <span class="crumb-path">${esc(S.path)}</span>
        </div>`;
      right.innerHTML = `
        <button class="btn ghost" data-action="choose-dest" title="更改 Mac 上的保存位置">
          ${ICON.down}<span>保存到 ${esc(shortPath(S.destDir))}</span>
        </button>
        <button class="btn" data-action="upload">${ICON.up}<span>发送文件</span></button>
        <button class="icon-btn" data-action="refresh-list" title="刷新">
          <svg viewBox="0 0 16 16" width="14" height="14"><path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9M13.5 2.5v3.2h-3.2" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>
        </button>`;
      return;
    }

    if (S.view === 'usb') {
      left.innerHTML = `<div class="crumb"><span class="crumb-title">USB 网络通道</span><span class="crumb-path">${S.server && S.server.running ? '运行中' : '未开启'}</span></div>`;
      right.innerHTML = S.server && S.server.running
        ? `<button class="btn ghost" data-action="rotate-code">换配对码</button><button class="btn" data-action="stop-usb">停止通道</button>`
        : `<button class="btn primary" data-action="start-usb">开启通道</button>`;
      return;
    }

    if (S.view === 'settings') {
      left.innerHTML = `<h1>设置</h1>`;
      right.innerHTML = `<button class="btn ghost" data-action="open-inbox">打开收件箱</button>`;
      return;
    }

    if (S.view === 'network') {
      left.innerHTML = `<div class="crumb"><span class="crumb-title">网络监控</span><span class="crumb-path">1 秒刷新 · 只读系统信息</span></div>`;
      right.innerHTML = `<button class="btn ghost" data-action="net-refresh">重新采样</button><button class="btn" data-action="view-usb">回到 USB 通道</button>`;
      return;
    }

    left.innerHTML = `<h1>LinkBridge</h1>`;
    right.innerHTML = `<button class="btn ghost" data-action="help">连接指引</button>`;
  }

  /* ------------------------------ 渲染：主内容 ------------------------------ */

  function renderContent() {
    const c = document.getElementById('content');
    if (S.view === 'device') return renderDevice(c);
    if (S.view === 'usb') return renderUsb(c);
    if (S.view === 'network') return renderNetwork(c);
    if (S.view === 'settings') return renderSettings(c);
    return renderEmpty(c);
  }

  function renderEmpty(c) {
    c.innerHTML = `<div class="empty"><div class="empty-inner">
      <div class="empty-art">
        <svg viewBox="0 0 48 48" width="52" height="52"><rect x="9" y="7" width="16" height="26" rx="3" fill="none" stroke="currentColor" stroke-width="2"/><rect x="23" y="15" width="16" height="26" rx="3" fill="none" stroke="currentColor" stroke-width="2" opacity=".5"/><path d="M33 27h-9m0 0 3-3m-3 3 3 3" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round"/></svg>
      </div>
      <h2>把文件从设备搬进 Mac，一根线就够</h2>
      <p>Android、HarmonyOS 与 Windows 都走 USB 数据线，不经过 Wi‑Fi，不走云端。选一个通道开始。</p>
      <div class="steps">
        <div class="step"><span class="step-num">1</span><div class="step-text"><b>Android / HarmonyOS</b>：开启「USB 调试」后用 ADB 通道直接浏览整机文件；不想开调试就用 USB 网络共享 + 浏览器。</div></div>
        <div class="step"><span class="step-num">2</span><div class="step-text"><b>HarmonyOS NEXT</b>：hdc 通道适合开发者；日常传照片建议走 USB 网络共享，零安装。</div></div>
        <div class="step"><span class="step-num">3</span><div class="step-text"><b>Windows</b>：用雷雳 3/4 或 USB4 线连到 Mac，Windows 浏览器打开 Mac 的 USB 通道地址即可拖放文件。</div></div>
      </div>
      <div style="display:flex;gap:8px;justify-content:center;margin-top:18px">
        <button class="btn primary" data-action="view-usb">开启 USB 通道</button>
        <button class="btn ghost" data-action="help">查看完整接线步骤</button>
      </div>
    </div></div>`;
  }

  function renderDevice(c) {
    if (S.loading) {
      c.innerHTML = `<div class="skeleton">正在读取设备目录…</div>`;
      return;
    }
    if (S.error) {
      c.innerHTML = `<div class="skeleton">${esc(S.error)}<div style="margin-top:12px"><button class="btn ghost" data-action="refresh-list">重试</button></div></div>`;
      return;
    }

    const rows = S.entries.length
      ? S.entries
          .map((e) => {
            const sel = S.selected.has(e.path);
            return `<div class="row ${sel ? 'selected' : ''}" data-action="row" data-path="${esc(e.path)}" data-type="${e.type}">
              <button class="checkbox ${sel ? 'on' : ''}" data-action="toggle" data-path="${esc(e.path)}">${sel ? ICON.check : ''}</button>
              <div class="cell-name">${e.type === 'dir' ? ICON.folder : ICON.file}<span>${esc(e.name)}</span></div>
              <div class="cell-dim">${e.type === 'dir' ? '—' : fmtBytes(e.size)}</div>
              <div class="cell-dim">${esc(e.mtime || '')}</div>
              <div class="row-actions">
                ${e.type === 'dir'
                  ? `<button class="mini-btn" data-action="open-dir" data-path="${esc(e.path)}">打开</button>`
                  : `<button class="mini-btn" data-action="pull-one" data-path="${esc(e.path)}">下载</button>`}
              </div>
            </div>`;
          })
          .join('')
      : `<div class="skeleton">这个文件夹是空的</div>`;

    const chips = S.path === '/'
      ? `<div class="chips">
          <button class="chip" data-action="open-dir" data-path="/sdcard">/sdcard</button>
          <button class="chip" data-action="open-dir" data-path="/storage/emulated/0">/storage/emulated/0</button>
          <button class="chip" data-action="open-dir" data-path="/sdcard/DCIM/Camera">相册</button>
          <button class="chip" data-action="open-dir" data-path="/sdcard/Download">下载</button>
          <button class="chip" data-action="open-dir" data-path="/sdcard/Documents">文档</button>
        </div>`
      : '';

    c.innerHTML = `${chips}
      <div class="list-head">
        <span class="list-meta">${S.entries.length} 项 · 已选 ${S.selected.size}</span>
        <div style="display:flex;gap:6px">
          <button class="btn ghost" data-action="toggle-all">${S.selected.size === S.entries.length && S.entries.length ? '取消全选' : '全选'}</button>
          <button class="btn primary" data-action="download" ${S.selected.size ? '' : 'disabled'}>${ICON.down}<span>下载选中</span></button>
        </div>
      </div>
      <div class="table">${rows}</div>
      <div class="list-meta" style="margin-top:10px">拖拽 Mac 上的文件到窗口，可直接发送到 ${esc(S.path)}</div>`;
  }

  function renderUsb(c) {
    const running = S.server && S.server.running;
    const bridgeOn = Boolean(S.bridge && S.bridge.running);
    const port = (S.bridge && S.bridge.port) || (S.server && S.server.port) || '';
    const bridgeUrl = bridgeOn ? ((S.bridge.urls && S.bridge.urls[0]) || `http://127.0.0.1:${port}`) : '';
    const url = bridgeOn ? bridgeUrl : running ? (S.server.urls && S.server.urls[0]) || '' : '';
    const mapped = (S.bridge && S.bridge.devices) || [];
    const usbIfaces = (S.interfaces || []).filter((i) => i.isUSB && i.ip);

    const hero = running
      ? `<div class="hero">
          <div class="hero-left">
            <div class="kicker">${bridgeOn ? '手机浏览器打开这个地址（走数据线）' : '在手机 / Windows 浏览器中打开'}</div>
            <div class="url">${esc(url)}</div>
            <div class="code-row">
              <span class="code-label">配对码</span>
              <span class="code">${esc(S.server.code)}</span>
              <button class="mini-btn" data-action="copy-code">复制</button>
              <button class="mini-btn" data-action="rotate-code">换一个</button>
            </div>
            ${bridgeOn
              ? `<div class="addr-list">${mapped
                  .map((d) => `<div class="addr"><span class="dot ok"></span><b>${esc(d.model || d.serial)}</b><span>已映射 127.0.0.1:${esc(String(port))}</span></div>`)
                  .join('')}</div>`
              : `<div class="addr-list">${(S.server.addresses || [])
                  .map((a) => `<div class="addr"><span class="dot ok"></span><b>${esc(a.ip)}</b><span>${esc(a.label || '')}</span></div>`)
                  .join('')}</div>`}
          </div>
          <div class="qr-wrap">${S.qr ? `<img alt="配对二维码" src="${S.qr}" />` : '<div class="qr-fallback">在手机浏览器<br>输入左侧地址<br>并填写配对码</div>'}</div>
        </div>`
      : `<div class="hero" style="grid-template-columns:1fr">
          <div class="hero-left">
            <div class="kicker">尚未开启</div>
            <div class="url" style="color:var(--text-2);font-size:14px">插好数据线，选一种方式：USB 直连不需要网络共享，网络共享适合零安装浏览器传文件</div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">
              <button class="btn primary" data-action="start-bridge">一键直连手机</button>
              <button class="btn ghost" data-action="start-usb">检测 USB 网络共享</button>
            </div>
          </div>
        </div>`;

    c.innerHTML = `<div class="panel">
      <h2>USB 文件通道 <button class="mini-btn" data-action="diagnose" style="vertical-align:middle;margin-left:8px">连接诊断</button></h2>
      <p class="lead">两种走法都只经过数据线，不经过 Wi‑Fi，也不上云端。</p>

      <div class="mode-grid">
        <div class="mode-card">
          <div class="mode-head"><b>手机 USB 直连</b><span class="mode-tag ${bridgeOn ? 'on' : ''}">${bridgeOn ? '已连接' : '推荐'}</span></div>
          <p>用 adb reverse 把手机的 127.0.0.1:${esc(String(port || '端口'))} 映射到 Mac。不需要打开 USB 网络共享，也不受 macOS 缺少 RNDIS 驱动的影响。</p>
          <div class="mode-meta">${bridgeOn ? `已映射 ${mapped.length} 台设备 · 配对码 ${esc(S.server ? S.server.code : '')}` : '需要手机已授权 USB 调试'}</div>
          <button class="btn ${bridgeOn ? 'ghost' : 'primary'}" data-action="${bridgeOn ? 'stop-bridge' : 'start-bridge'}">${bridgeOn ? '断开直连' : '一键直连手机'}</button>
        </div>
        <div class="mode-card">
          <div class="mode-head"><b>USB 网络共享</b><span class="mode-tag">零安装</span></div>
          <p>手机打开「USB 网络共享」后 Mac 会出现一张虚拟网卡，手机和 Windows 直接用浏览器访问，不用装 App。</p>
          <div class="mode-meta">${usbIfaces.length ? `已发现 ${usbIfaces.length} 个 USB 网卡` : '未发现网卡；Android 的 RNDIS 在 macOS 上通常没有驱动，可改用 USB 直连'}</div>
          <button class="btn ghost" data-action="start-usb">检测并开启</button>
        </div>
      </div>

      ${hero}

      <div class="section-title">检测到的网络接口</div>
      <div class="table">
        ${(S.interfaces || [])
          .map(
            (i) => `<div class="row" style="grid-template-columns:120px 1fr 150px;height:34px">
              <div class="cell-name">${ICON.usb}<span>${esc(i.device)}</span></div>
              <div class="cell-dim" style="color:var(--text-2)">${esc(i.portName)}</div>
              <div class="cell-dim">${esc(i.ip || '未分配 IP')}</div>
            </div>`
          )
          .join('') || `<div class="skeleton">未检测到 USB 网卡</div>`}
      </div>

      <div class="section-title">怎么连</div>
      <div class="tips">
        <div class="tip"><i>1</i><div><b>手机（推荐）</b>：数据线连 Mac → 开发者选项打开「USB 调试」→ 手机上点“允许” → 回到这里点「一键直连手机」→ 手机浏览器打开 <span class="inline-code">http://127.0.0.1:${esc(String(port || '端口'))}</span> → 输入配对码。</div></div>
        <div class="tip"><i>2</i><div><b>USB 网络共享</b>：手机「设置 → 连接与共享 → USB 网络共享」打开 → 点「检测并开启」，等 Mac 出现网卡后访问上面的地址。macOS 对 Android 的 RNDIS 共享通常没有驱动，没网卡时不要换线，直接用上一条。</div></div>
        <div class="tip"><i>3</i><div><b>Windows</b>：用雷雳 3/4 或 USB4 线连接两台电脑，macOS 会自动建立「雷雳桥接」，Windows 端启用 Thunderbolt Networking；或在两端各插一个 USB 网卡用网线直连。</div></div>
      </div>

      <div class="section-title">安全</div>
      <div class="tips">
        <div class="tip"><i>·</i><div>${bridgeOn ? 'USB 直连只监听 127.0.0.1，只有通过数据线映射进来的手机能访问。' : '网络共享模式只监听 USB 网卡地址'}；Wi‑Fi / 公网无法访问；配对码 6 位，10 分钟内最多尝试 12 次。</div></div>
        <div class="tip"><i>·</i><div>网页端只能看到收件箱 <span class="inline-code">${esc((S.server && S.server.inbox) || S.destDir)}</span>，路径做了越界校验。</div></div>
      </div>
    </div>`;
  }

  function renderNetwork(c) {
    c.innerHTML = `<div class="net-panel">
      <div class="net-kpis">
        <div class="net-kpi">
          <div class="net-kpi-top"><span class="dot ok"></span><span>实时下载</span><span class="net-kpi-time" id="net-time">—</span></div>
          <b id="net-rx">—</b><span id="net-rx-sub">累计 —</span>
        </div>
        <div class="net-kpi">
          <div class="net-kpi-top"><span class="dot warn"></span><span>实时上传</span></div>
          <b id="net-tx">—</b><span id="net-tx-sub">累计 —</span>
        </div>
        <div class="net-kpi">
          <div class="net-kpi-top"><span class="dot"></span><span>网关延迟</span></div>
          <b id="net-latency">—</b><span id="net-latency-sub">正在测量网关</span>
        </div>
        <div class="net-kpi">
          <div class="net-kpi-top"><span class="dot"></span><span>安全评分</span></div>
          <b id="net-score">—</b><span id="net-grade">等待体检</span>
        </div>
      </div>

      <div class="net-card net-chart-card">
        <div class="net-card-head">
          <b>实时吞吐</b>
          <span class="net-legend"><i class="rx"></i>下载 <span id="net-rx-legend">0 B/s</span><i class="tx"></i>上传 <span id="net-tx-legend">0 B/s</span></span>
        </div>
        <canvas id="net-chart" height="132"></canvas>
        <div class="net-chart-foot"><span>最近 90 秒</span><span id="net-chart-empty">正在积累采样…</span></div>
      </div>

      <div class="net-grid">
        <div class="net-card">
          <div class="net-card-head"><b>当前网络</b><span class="mode-tag" id="net-wifi-badge">—</span></div>
          <dl class="net-kv">
            <dt>连接</dt><dd id="net-wifi-ssid">—</dd>
            <dt>Wi‑Fi 型号</dt><dd id="net-wifi-type">—</dd>
            <dt>无线芯片</dt><dd id="net-wifi-chip">—</dd>
            <dt>频段 / 信道</dt><dd id="net-wifi-channel">—</dd>
            <dt>信号</dt><dd id="net-wifi-signal">—</dd>
            <dt>协商速率</dt><dd id="net-wifi-rate">—</dd>
            <dt>加密</dt><dd id="net-wifi-security">—</dd>
            <dt>接口 / MAC</dt><dd id="net-wifi-iface">—</dd>
          </dl>
          <div class="net-note">macOS 将 SSID / 信道视为位置信息，未授予“定位”权限时只显示无线硬件规格；连接状态以接口是否拿到 IP 为准。</div>
        </div>

        <div class="net-card">
          <div class="net-card-head"><b>IP 详情</b><span class="mode-tag" id="net-primary-tag">—</span></div>
          <dl class="net-kv">
            <dt>主接口</dt><dd id="net-primary-iface">—</dd>
            <dt>IPv4</dt><dd id="net-primary-ipv4">—</dd>
            <dt>IPv6</dt><dd id="net-primary-ipv6">—</dd>
            <dt>网关</dt><dd id="net-primary-gateway">—</dd>
            <dt>DNS</dt><dd id="net-primary-dns">—</dd>
            <dt>MAC</dt><dd id="net-primary-mac">—</dd>
          </dl>
        </div>
      </div>

      <div class="net-grid">
        <div class="net-card">
          <div class="net-card-head"><b>连接与设备</b><span class="mode-tag" id="net-conn-tag">实时</span></div>
          <div class="net-metrics">
            <div><b id="net-established">0</b><span>活动 TCP</span></div>
            <div><b id="net-listening">0</b><span>监听端口</span></div>
            <div><b id="net-devices">0</b><span>局域网设备</span></div>
            <div><b id="net-bridge-devices">0</b><span>USB 直连设备</span></div>
          </div>
          <div class="net-note" id="net-conn-note">正在读取连接表…</div>
        </div>

        <div class="net-card">
          <div class="net-card-head"><b>安全体检</b><span class="mode-tag" id="net-score-tag">—</span></div>
          <div class="net-score-row">
            <div class="net-score-ring" id="net-score-ring"><b id="net-score-big">—</b><span>分</span></div>
            <div class="net-score-copy"><b id="net-grade-big">等待体检</b><span id="net-score-note">防火墙、加密、监听端口与绑定地址</span></div>
          </div>
          <div class="net-checks" id="net-checks"></div>
        </div>
      </div>

      <div class="net-card">
        <div class="net-card-head"><b>接口明细</b><span class="mode-tag">含虚拟网卡</span></div>
        <div class="net-table" id="net-ifaces"><div class="net-tr net-tr-head"><span>接口</span><span>类型</span><span>IPv4</span><span>实时速率</span></div></div>
      </div>

      <div class="net-card">
        <div class="net-card-head"><b>局域网设备</b><span class="mode-tag" id="net-device-tag">ARP 邻居</span></div>
        <div class="net-table net-device-table" id="net-devices-list"><div class="net-tr net-tr-head"><span>设备 / IP</span><span>MAC</span><span>接口</span></div></div>
      </div>

      <div class="net-foot">数据来自 macOS 的 ifconfig / netstat / lsof / arp / system_profiler，本地只读；不上传、不抓包。</div>
    </div>`;

    if (S.net) updateNetwork(S.net);
    else drawNetChart([]);
  }

  function netSet(id, text) {
    const el = document.getElementById(id);
    if (el) el.textContent = text == null || text === '' ? '—' : String(text);
  }

  function netTypeLabel(kind) {
    return { wifi: 'Wi‑Fi', ethernet: '有线 / USB', thunderbolt: '雷雳', bridge: '雷雳桥接', vpn: 'VPN', virtual: '虚拟', other: '其他' }[kind] || '其他';
  }

  function signalText(rssi) {
    if (!Number.isFinite(rssi)) return '—';
    const q = rssi >= -50 ? '优秀' : rssi >= -60 ? '良好' : rssi >= -70 ? '一般' : '较弱';
    return `${rssi} dBm · ${q}`;
  }

  function updateNetwork(n) {
    if (!n || !n.ok) {
      netSet('net-chart-empty', (n && n.error) || '暂时无法读取网络信息');
      return;
    }
    const t = n.totals || {};
    netSet('net-time', netTime(n.at));
    netSet('net-rx', fmtRate(t.rxSpeed));
    netSet('net-tx', fmtRate(t.txSpeed));
    netSet('net-rx-sub', `累计 ${fmtBytes(t.rxBytes)}`);
    netSet('net-tx-sub', `累计 ${fmtBytes(t.txBytes)}`);
    netSet('net-rx-legend', fmtRate(t.rxSpeed));
    netSet('net-tx-legend', fmtRate(t.txSpeed));

    const l = n.latency || {};
    if (l.pending) {
      netSet('net-latency', '测量中');
      netSet('net-latency-sub', `网关 ${l.target || '—'}`);
    } else if (Number.isFinite(l.avg)) {
      netSet('net-latency', fmtMs(l.avg));
      netSet('net-latency-sub', `丢包 ${l.loss || 0}% · 抖动 ${fmtMs(l.stddev)} · ${l.target}`);
    } else {
      netSet('net-latency', '不可达');
      netSet('net-latency-sub', `网关 ${l.target || '—'} 无响应`);
    }

    const sec = n.security || { score: 0, grade: '—', checks: [] };
    netSet('net-score', String(sec.score));
    netSet('net-grade', `安全评级 ${sec.grade}`);
    netSet('net-score-big', String(sec.score));
    netSet('net-grade-big', `安全评级 ${sec.grade}`);
    netSet('net-score-tag', sec.grade);
    const ring = document.getElementById('net-score-ring');
    if (ring) ring.className = `net-score-ring grade-${String(sec.grade).toLowerCase()}`;
    const checks = document.getElementById('net-checks');
    if (checks) {
      checks.innerHTML = (sec.checks || [])
        .map((c) => `<div class="net-check ${c.ok ? 'ok' : 'bad'}">
          <span class="net-check-dot">${c.ok ? '✓' : '!'}</span>
          <div><b>${esc(c.label)}</b><span>${esc(c.detail)}</span></div>
        </div>`)
        .join('');
    }

    const wifi = n.wifi || {};
    const connected = Boolean(wifi.connected || wifi.active);
    netSet('net-wifi-badge', connected ? (wifi.hidden ? '已连接 · SSID 受限' : '已连接') : (wifi.type ? '未连接' : '—'));
    const badge = document.getElementById('net-wifi-badge');
    if (badge) badge.className = `mode-tag ${connected ? 'on' : ''}`;
    netSet(
      'net-wifi-ssid',
      wifi.ssid || (connected ? '已连接（macOS 未公开 SSID）' : '未关联 Wi‑Fi')
    );
    netSet(
      'net-wifi-type',
      wifi.type || (wifi.radioChip ? '规格未知' : '—')
    );
    netSet(
      'net-wifi-chip',
      wifi.radioChip ? `${wifi.radioChip}${wifi.radioSource ? `（${wifi.radioSource}）` : ''}` : 'macOS 未提供芯片型号'
    );
    netSet('net-wifi-channel', [wifi.band, wifi.channel].filter(Boolean).join(' · ') || '—');
    netSet('net-wifi-signal', signalText(wifi.rssi));
    netSet('net-wifi-rate', Number.isFinite(wifi.txRate) ? `${wifi.txRate} Mbps` : '—');
    netSet('net-wifi-security', wifi.security || (connected ? '系统未公开' : '—'));
    netSet('net-wifi-iface', [wifi.iface, wifi.mac].filter(Boolean).join(' · ') || '—');

    const p = n.primary || {};
    netSet('net-primary-tag', netTypeLabel(p.kind));
    netSet('net-primary-iface', p.device || '—');
    netSet('net-primary-ipv4', p.ipv4 || '—');
    netSet('net-primary-ipv6', p.ipv6 || '—');
    netSet('net-primary-gateway', p.gateway || '—');
    netSet('net-primary-dns', (p.dns || []).join('  ·  ') || '—');
    netSet('net-primary-mac', p.mac || '—');

    const conn = n.connections || {};
    netSet('net-established', String(conn.established || 0));
    netSet('net-listening', String(conn.listening || 0));
    netSet('net-devices', String(conn.localDevices || 0));
    const bridgeCount = (S.bridge && S.bridge.devices ? S.bridge.devices.length : 0);
    netSet('net-bridge-devices', String(bridgeCount));
    netSet('net-device-tag', `ARP 邻居 ${conn.localDevices || 0}`);
    const publicPorts = conn.publicListeners || [];
    netSet(
      'net-conn-note',
      publicPorts.length
        ? `有 ${publicPorts.length} 个端口监听所有网卡：${publicPorts.slice(0, 6).map((x) => `${x.port}${x.command ? `(${x.command})` : ''}`).join('、')}`
        : `没有端口监听 0.0.0.0；LinkBridge 通道${S.server && S.server.running ? '运行中' : '未开启'}`
    );

    const ifaces = document.getElementById('net-ifaces');
    if (ifaces) {
      const rows = (n.interfaces || [])
        .filter((i) => i.ipv4 || i.kind === 'wifi' || i.kind === 'bridge' || i.kind === 'ethernet')
        .map(
          (i) => `<div class="net-tr">
            <span class="net-if-name"><b>${esc(i.device)}</b><em>${esc(i.portName || '')}</em></span>
            <span>${netTypeLabel(i.kind)}</span>
            <span class="net-mono">${esc(i.ipv4 || '未分配')}</span>
            <span class="net-mono net-speed"><i class="down">↓</i>${fmtRate(i.rxSpeed)} <i class="up">↑</i>${fmtRate(i.txSpeed)}</span>
          </div>`
        )
        .join('');
      ifaces.innerHTML = `<div class="net-tr net-tr-head"><span>接口</span><span>类型</span><span>IPv4</span><span>实时速率</span></div>${rows || '<div class="net-empty">没有可显示的接口</div>'}`;
    }

    const devBox = document.getElementById('net-devices-list');
    if (devBox) {
      const rows = (conn.devices || [])
        .map(
          (d) => `<div class="net-tr">
            <span class="net-if-name"><b>${esc(d.name || d.ip)}</b><em>${esc(d.name ? d.ip : '未命名')}</em></span>
            <span class="net-mono">${esc(d.mac)}</span>
            <span>${esc(d.iface)}</span>
          </div>`
        )
        .join('');
      devBox.innerHTML = `<div class="net-tr net-tr-head"><span>设备 / IP</span><span>MAC</span><span>接口</span></div>${rows || '<div class="net-empty">没有 ARP 邻居；设备通信后会出现在这里</div>'}`;
    }

    const mini = document.getElementById('net-mini-sub');
    if (mini) mini.textContent = `↓ ${fmtRate(t.rxSpeed)}  ↑ ${fmtRate(t.txSpeed)}`;
    const miniDot = document.getElementById('net-mini-dot');
    if (miniDot) miniDot.className = 'dot ok';

    if (S.view === 'network') {
      const left = document.getElementById('status-left');
      const right = document.getElementById('status-right');
      if (left) left.textContent = `${p.device || '网络'} · ${p.ipv4 || '无 IPv4'}`;
      if (right) right.textContent = `↓ ${fmtRate(t.rxSpeed)}   ↑ ${fmtRate(t.txSpeed)}   ${netTime(n.at)}`;
    }

    drawNetChart(n.history || []);
  }

  function drawNetChart(history) {
    const canvas = document.getElementById('net-chart');
    if (!canvas) return;
    const width = Math.max(320, canvas.clientWidth || 640);
    const height = 132;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const styles = getComputedStyle(document.documentElement);
    const accent = styles.getPropertyValue('--accent').trim() || '#0a7aff';
    const success = styles.getPropertyValue('--success').trim() || '#34c759';
    const line = styles.getPropertyValue('--line').trim() || 'rgba(0,0,0,.08)';
    const text3 = styles.getPropertyValue('--text-3').trim() || '#8b8d94';

    const pad = { l: 8, r: 8, t: 10, b: 20 };
    const w = width - pad.l - pad.r;
    const h = height - pad.t - pad.b;

    ctx.strokeStyle = line;
    ctx.lineWidth = 1;
    for (let i = 0; i <= 3; i += 1) {
      const y = pad.t + (h / 3) * i;
      ctx.beginPath();
      ctx.moveTo(pad.l, y);
      ctx.lineTo(width - pad.r, y);
      ctx.stroke();
    }

    const empty = document.getElementById('net-chart-empty');
    if (!history.length) {
      if (empty) empty.textContent = '正在积累采样…';
      return;
    }
    if (empty) empty.textContent = history.length < 6 ? '正在积累采样…' : '';

    let max = 1024;
    for (const p of history) max = Math.max(max, p.rx || 0, p.tx || 0);
    max *= 1.12;

    const draw = (key, color) => {
      ctx.beginPath();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.8;
      ctx.lineJoin = 'round';
      history.forEach((p, i) => {
        const x = pad.l + (history.length === 1 ? w : (i / (history.length - 1)) * w);
        const y = pad.t + h - ((p[key] || 0) / max) * h;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
    };
    draw('rx', accent);
    draw('tx', success);

    ctx.fillStyle = text3;
    ctx.font = '10px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillText(fmtRate(max), pad.l, height - 6);
  }

  function stopNetPolling() {
    S.netPollGen += 1;
    if (S.netTimer) clearTimeout(S.netTimer);
    S.netTimer = null;
  }

  function startNetPolling() {
    stopNetPolling();
    const gen = S.netPollGen;
    const tick = async () => {
      if (gen !== S.netPollGen || S.view !== 'network') return;
      const res = await lb.netSnapshot();
      if (gen !== S.netPollGen) return;
      if (errText(res)) {
        netSet('net-chart-empty', errText(res));
        S.netTimer = setTimeout(tick, 3000);
        return;
      }
      S.net = res;
      updateNetwork(res);
      S.netTimer = setTimeout(tick, 1000);
    };
    tick();
  }

  function renderSettings(c) {
    const st = (S.env && S.env.settings) || {};
    const adb = (S.env && S.env.adb) || {};
    const hdc = (S.env && S.env.hdc) || {};
    c.innerHTML = `<div class="panel">
      <h2>设置</h2>
      <p class="lead">所有文件都落在本机，不上传云端。</p>
      <div class="form">
        <div class="field">
          <label>收件箱（手机 / Windows 发来的文件保存在这里）</label>
          <div class="row-inline">
            <input class="input" id="inbox-input" value="${esc(S.env ? S.env.inbox : '')}" readonly />
            <button class="btn ghost" data-action="pick-inbox">选择…</button>
            <button class="btn ghost" data-action="open-inbox">打开</button>
          </div>
        </div>

        <div class="switch">
          <span>启动 App 时自动开启 USB 通道</span>
          <button class="toggle ${st.autoStartServer ? 'on' : ''}" data-action="toggle-autostart"></button>
        </div>

        <div class="switch">
          <span>通道端口</span>
          <span class="list-meta">${esc(String(st.port || 52180))}</span>
        </div>

        <div class="section-title">工具链</div>
        <dl class="kv">
          <dt>adb</dt><dd>${adb.ok ? esc(adb.version || adb.path) : '未安装（可一键下载 Google 官方 Platform Tools）'}</dd>
          <dt>hdc</dt><dd>${hdc.ok ? esc(hdc.version || hdc.path) : '未安装（HarmonyOS SDK 自带）'}</dd>
          <dt>日志</dt><dd>${esc((S.env && S.env.logs) || '')}</dd>
        </dl>
        <div style="display:flex;gap:8px;margin-top:4px">
          <button class="btn" data-action="install-tools" ${S.tools.downloading ? 'disabled' : ''}>
            ${S.tools.downloading ? `正在下载 ${S.tools.percent}%` : '一键安装 adb'}
          </button>
          <button class="btn ghost" data-action="refresh-bins">重新检测</button>
        </div>
      </div>
    </div>`;
  }

  /* ------------------------------ 渲染：队列 ------------------------------ */

  function renderQueue() {
    const body = document.getElementById('queue-body');
    const items = [...(S.queue.items || [])].reverse();
    document.getElementById('queue-count').textContent = String(items.filter((i) => i.status === 'running' || i.status === 'queued').length);

    if (!items.length) {
      body.innerHTML = `<div class="q-empty">还没有传输任务<br />选择设备里的文件，或在浏览器里上传</div>`;
    } else {
      body.innerHTML = items
        .map((i) => {
          const total = i.totalBytes || 0;
          const done = i.doneBytes || 0;
          const pct = total ? Math.min(100, Math.round((done / total) * 100)) : Math.min(100, Math.round(i.percent || 0));
          const barClass = i.status === 'done' ? 'done' : i.status === 'error' ? 'error' : '';
          const indeterminate = i.status === 'running' && !total && !i.percent;
          const statusText =
            i.status === 'running'
              ? fmtSpeed(i.speed) || '传输中…'
              : i.status === 'done'
                ? `${ICON.check} 完成`
                : i.status === 'error'
                  ? esc(i.error || '失败')
                  : i.status === 'canceled'
                    ? '已取消'
                    : '排队中';
          return `<div class="q-item">
            <div class="q-top">
              <span class="q-dir">${i.direction === 'to-mac' ? ICON.down : ICON.up}</span>
              <div class="q-title">
                <div class="q-name">${esc(i.title)}</div>
                <div class="q-sub">${esc(i.subtitle || '')}</div>
              </div>
              <button class="q-close" data-action="${i.status === 'running' || i.status === 'queued' ? 'cancel-item' : 'remove-item'}" data-id="${esc(i.id)}" title="${i.status === 'running' || i.status === 'queued' ? '取消' : '移除'}">
                <svg viewBox="0 0 16 16" width="11" height="11"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.4"/></svg>
              </button>
            </div>
            <div class="bar ${barClass} ${indeterminate ? 'indeterminate' : ''}"><span style="width:${pct}%"></span></div>
            <div class="q-foot">
              <span>${fmtBytes(done)}${total ? ' / ' + fmtBytes(total) : ''}</span>
              <span class="sp">${statusText}</span>
            </div>
          </div>`;
        })
        .join('');
    }

    document.getElementById('queue-hint').textContent = S.queue.activeCount ? `进行中 ${S.queue.activeCount}` : '';
  }

  /* ------------------------------ 渲染：状态栏 ------------------------------ */

  function renderStatus() {
    const left = document.getElementById('status-left');
    const right = document.getElementById('status-right');
    if (!S.env) {
      left.textContent = '正在初始化…';
      right.textContent = '';
      return;
    }
    const adb = S.env.adb && S.env.adb.ok ? 'adb ✓' : 'adb ✕';
    const hdc = S.env.hdc && S.env.hdc.ok ? 'hdc ✓' : 'hdc ✕';
    left.textContent = S.view === 'device' ? `${S.path}` : `${adb}    ${hdc}    v${S.env.appVersion}`;
    const usb = (S.interfaces || []).filter((i) => i.isUSB && i.ip).length;
    const bridgeOn = Boolean(S.bridge && S.bridge.running);
    right.textContent = bridgeOn
      ? `USB 直连 :${S.bridge.port} · ${(S.bridge.devices || []).length} 台设备`
      : S.server && S.server.running
        ? `USB 通道 :${S.server.port} · ${usb} 个接口`
        : `收件箱 ${S.env.inbox}`;
  }

  function renderAll() {
    renderSidebar();
    renderToolbar();
    renderContent();
    renderQueue();
    renderStatus();
  }

  /* ------------------------------ 交互 ------------------------------ */

  const toastBox = document.getElementById('toasts');
  function toast(message, kind = 'success') {
    const el = document.createElement('div');
    el.className = `toast ${kind}`;
    el.textContent = message;
    toastBox.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity .2s';
      setTimeout(() => el.remove(), 220);
    }, 2600);
  }

  function errText(res) {
    if (!res) return '';
    return res.__error || '';
  }

  async function refreshEnv() {
    const env = await lb.env();
    if (errText(env)) return;
    S.env = env;
    S.destDir = (env.settings && env.settings.lastDestDir) || env.inbox;
    S.server = env.server;
    S.bridge = env.bridge || S.bridge;
    S.interfaces = env.interfaces || [];
    renderSidebar();
    renderStatus();
  }

  async function refreshDevices(quiet = false) {
    const data = await lb.devices();
    if (errText(data)) {
      if (!quiet) toast(errText(data), 'error');
      return;
    }
    S.devices = { adb: data.adb || [], hdc: data.hdc || [] };
    S.interfaces = data.interfaces || S.interfaces;
    S.server = data.server || S.server;
    S.bridge = data.bridge || S.bridge;
    S.env = S.env
      ? {
          ...S.env,
          adb: (data.bins && data.bins.adb) || S.env.adb,
          hdc: (data.bins && data.bins.hdc) || S.env.hdc,
          interfaces: S.interfaces,
          server: S.server,
        }
      : S.env;

    // 当前设备被拔掉时回到空状态
    if (S.view === 'device') {
      const still = [...S.devices.adb, ...S.devices.hdc].some((d) => d.id === S.target && d.channel === S.channel);
      if (!still) {
        S.view = 'empty';
        S.channel = null;
        S.target = null;
        S.entries = [];
        S.selected.clear();
      }
    }
    renderSidebar();
    renderToolbar();
    if (S.view === 'device') renderContent();
    renderStatus();
  }

  async function openDevice(channel, id) {
    const dev = [...S.devices.adb, ...S.devices.hdc].find((d) => d.id === id && d.channel === channel);
    if (dev && dev.state === 'unauthorized') {
      showHelp('unauthorized');
      return;
    }
    S.channel = channel;
    S.target = id;
    S.label = dev ? dev.model : id;
    S.path = '/';
    S.selected.clear();
    S.view = 'device';
    renderToolbar();
    renderSidebar();
    await loadPath('/');
  }

  async function loadPath(path) {
    S.loading = true;
    S.error = '';
    S.path = path;
    renderToolbar();
    renderContent();
    const res = await lb.remoteList({ channel: S.channel, target: S.target, path });
    S.loading = false;
    if (errText(res)) {
      S.error = errText(res);
      S.entries = [];
    } else {
      S.entries = res.entries || [];
      S.selected.clear();
    }
    renderContent();
    renderStatus();
  }

  async function downloadSelected() {
    const items = S.entries
      .filter((e) => S.selected.has(e.path))
      .map((e) => ({ path: e.path, name: e.name, type: e.type, size: e.size }));
    if (!items.length) return toast('先选中要下载的文件', 'error');
    const res = await lb.pull({ channel: S.channel, target: S.target, items, destDir: S.destDir });
    if (errText(res)) return toast(errText(res), 'error');
    S.selected.clear();
    renderContent();
    toast(`已加入队列：${items.length} 项`);
  }

  async function downloadOne(path) {
    const e = S.entries.find((x) => x.path === path);
    if (!e) return;
    const res = await lb.pull({
      channel: S.channel,
      target: S.target,
      items: [{ path: e.path, name: e.name, type: e.type, size: e.size }],
      destDir: S.destDir,
    });
    if (errText(res)) return toast(errText(res), 'error');
    toast('已加入队列');
  }

  async function uploadFiles(paths) {
    if (!paths || !paths.length) return toast('没有可发送的文件', 'error');
    if (S.view !== 'device') return toast('先选择一个设备', 'error');
    const res = await lb.push({ channel: S.channel, target: S.target, localPaths: paths, remoteDir: S.path });
    if (errText(res)) return toast(errText(res), 'error');
    else toast(`已发送 ${paths.length} 个文件`);
  }

  async function chooseDest() {
    const dir = await lb.pickDirectory({ defaultPath: S.destDir });
    if (dir && !errText(dir)) {
      S.destDir = dir;
      await lb.patchSettings({ lastDestDir: dir });
      renderToolbar();
      toast('保存位置已更新');
    }
  }

  async function startBridge() {
    const res = await lb.bridgeStart();
    const err = errText(res);
    if (err) {
      toast(err, 'error');
      return;
    }
    S.bridge = res;
    await refreshEnv();
    S.view = 'usb';
    renderAll();
    loadQr();
    toast(`已直连 ${(res.devices || []).length} 台设备`);
  }

  async function stopBridge() {
    const res = await lb.bridgeStop();
    const err = errText(res);
    if (err) return toast(err, 'error');
    S.bridge = res;
    await refreshEnv();
    S.qr = '';
    renderAll();
    toast('已断开 USB 直连');
  }

  async function showDiagnose() {
    const res = await lb.diagnose();
    const err = errText(res);
    if (err) return toast(err, 'error');
    const color = { ok: 'var(--good, #34c759)', warn: '#ff9f0a', error: '#ff453a', info: 'var(--text-2)' };
    modalCard.innerHTML = `<button class="icon-btn close" data-action="close-modal">✕</button>
      <h3>连接诊断</h3>
      <div class="tips">
        ${(res.checks || [])
          .map(
            (c) => `<div class="tip"><i style="color:${color[c.level] || color.info}">●</i><div><b>${esc(c.title)}</b><br><span style="color:var(--text-2)">${esc(c.detail)}</span></div></div>`
          )
          .join('') || '<div class="tip"><i>·</i><div>没有可用的检查结果</div></div>'}
      </div>
      <div style="margin-top:18px;display:flex;gap:8px">
        <button class="btn primary" data-action="close-modal">知道了</button>
        ${res.devices && (res.devices.adb || []).some((d) => d.state === 'device') ? '<button class="btn ghost" data-action="start-bridge">一键直连手机</button>' : ''}
      </div>`;
    modal.classList.add('open');
  }

  async function startUsb() {
    const res = await lb.serverStart({ mode: 'usb' });
    if (errText(res)) {
      toast(errText(res), 'error');
      showHelp('nousb');
      return;
    }
    S.server = res;
    S.qr = '';
    renderAll();
    loadQr();
  }

  async function stopUsb() {
    const res = await lb.serverStop();
    if (errText(res)) return toast(errText(res), 'error');
    await refreshEnv();
    S.qr = '';
    renderAll();
  }

  async function rotateCode() {
    const res = await lb.serverRotate();
    if (errText(res)) return toast(errText(res), 'error');
    S.server = res;
    renderAll();
    toast('配对码已更新');
  }

  async function loadQr() {
    if (!S.server || !S.server.running || !S.server.urls || !S.server.urls[0]) return;
    const res = await lb.qr(S.server.urls[0]);
    if (res && res.ok) {
      S.qr = res.dataUrl;
      if (S.view === 'usb') renderContent();
    }
  }

  /* ------------------------------ 弹窗 ------------------------------ */

  const modal = document.getElementById('modal');
  const modalCard = document.getElementById('modal-card');

  function closeModal() {
    modal.classList.remove('open');
  }

  function showHelp(kind) {
    const steps = {
      unauthorized: {
        title: '手机还没有授权这台 Mac',
        body: `<div class="tips">
          <div class="tip"><i>1</i><div>解锁手机，屏幕上会出现「允许 USB 调试吗？」弹窗。</div></div>
          <div class="tip"><i>2</i><div>勾选「始终允许使用这台计算机进行调试」，点“允许”。</div></div>
          <div class="tip"><i>3</i><div>没有弹窗：进入开发者选项 → 撤销 USB 调试授权，再重新插线。</div></div>
          <div class="tip"><i>4</i><div>HarmonyOS NEXT 请改用 hdc 调试，或直接走 USB 网络共享通道。</div></div>
        </div>`,
      },
      nousb: {
        title: '没有检测到 USB 网络接口',
        body: `<div class="tips">
          <div class="tip"><i>1</i><div>Android / HarmonyOS：打开「设置 → 连接与共享 → USB 网络共享」，等 Mac 出现新的网卡。</div></div>
          <div class="tip"><i>2</i><div>Windows：用雷雳 3/4 或 USB4 线连接，macOS 会自动建立「雷雳桥接」；Windows 端启用 Thunderbolt Networking。</div></div>
          <div class="tip"><i>3</i><div>普通 USB‑A 对 USB‑A 线无法组网，只能充电，请更换线材。</div></div>
        </div>`,
      },
      android: {
        title: 'Android 接线步骤',
        body: `<div class="tips">
          <div class="tip"><i>1</i><div>设置 → 关于手机 → 连点「版本号」7 次，打开开发者选项。</div></div>
          <div class="tip"><i>2</i><div>开发者选项 → 打开「USB 调试」，数据线连到 Mac。</div></div>
          <div class="tip"><i>3</i><div>手机上点“允许”，左侧设备列表出现机型即可浏览整机文件。</div></div>
          <div class="tip"><i>4</i><div>不想开调试：打开「USB 网络共享」，改用 USB 网络通道，零安装。</div></div>
        </div>`,
      },
      harmony: {
        title: 'HarmonyOS 接线步骤',
        body: `<div class="tips">
          <div class="tip"><i>1</i><div>设置 → 系统 → 开发者选项（需先连点版本号激活）→ 打开「USB 调试」。</div></div>
          <div class="tip"><i>2</i><div>安装 DevEco Studio 后会带 hdc，本 App 会自动从 SDK 目录里找到它。</div></div>
          <div class="tip"><i>3</i><div>HarmonyOS NEXT 对公共存储有沙盒限制，hdc 只能稳定访问调试目录。</div></div>
          <div class="tip"><i>4</i><div>日常传照片 / 文档：直接用「USB 网络共享 + 浏览器」，不受沙盒限制。</div></div>
        </div>`,
      },
      windows: {
        title: 'Windows 接线步骤',
        body: `<div class="tips">
          <div class="tip"><i>1</i><div>准备雷雳 3/4 或 USB4 数据线（两端都支持），或两端各一个 USB 网卡 + 网线。</div></div>
          <div class="tip"><i>2</i><div>连好后 macOS 出现「雷雳桥接」，Windows 设备管理器里启用 Thunderbolt Networking。</div></div>
          <div class="tip"><i>3</i><div>在 LinkBridge 里开启 USB 通道，把地址和配对码填到 Windows 浏览器。</div></div>
          <div class="tip"><i>4</i><div>之后直接把文件拖进网页即可，支持断点续传，Windows 端无需安装任何软件。</div></div>
        </div>`,
      },
    }[kind || 'android'];

    modalCard.innerHTML = `<button class="icon-btn close" data-action="close-modal">✕</button>
      <h3>${steps.title}</h3>${steps.body}
      <div style="margin-top:18px;display:flex;gap:8px">
        <button class="btn primary" data-action="close-modal">知道了</button>
        ${kind === 'nousb' ? '<button class="btn ghost" data-action="view-usb">回到 USB 通道</button>' : ''}
      </div>`;
    modal.classList.add('open');
  }

  function showHelpMenu() {
    modalCard.innerHTML = `<button class="icon-btn close" data-action="close-modal">✕</button>
      <h3>选择设备类型</h3>
      <div class="tips">
        <div class="tip"><i>·</i><div><button class="link-btn" data-action="help-kind" data-kind="android">Android（ADB 通道）</button></div></div>
        <div class="tip"><i>·</i><div><button class="link-btn" data-action="help-kind" data-kind="harmony">HarmonyOS / 鸿蒙（hdc 或网络通道）</button></div></div>
        <div class="tip"><i>·</i><div><button class="link-btn" data-action="help-kind" data-kind="windows">Windows（雷雳 / USB 网卡）</button></div></div>
        <div class="tip"><i>·</i><div><button class="link-btn" data-action="help-kind" data-kind="nousb">提示“没有 USB 接口”</button></div></div>
      </div>`;
    modal.classList.add('open');
  }

  /* ------------------------------ 事件 ------------------------------ */

  document.addEventListener('click', async (e) => {
    const el = e.target.closest('[data-action]');
    if (!el) return;
    const { action } = el.dataset;

    switch (action) {
      case 'refresh-devices':
        await refreshDevices();
        toast('设备列表已刷新');
        break;
      case 'select-device':
        stopNetPolling();
        await openDevice(el.dataset.channel, el.dataset.id);
        break;
      case 'view-usb':
        stopNetPolling();
        S.view = 'usb';
        renderAll();
        loadQr();
        break;
      case 'view-settings':
        stopNetPolling();
        S.view = 'settings';
        renderAll();
        break;
      case 'view-network':
        S.view = 'network';
        renderAll();
        startNetPolling();
        break;
      case 'net-refresh': {
        const res = await lb.netSnapshot({ force: true });
        if (errText(res)) {
          toast(errText(res), 'error');
        } else {
          S.net = res;
          updateNetwork(res);
          toast('网络信息已刷新');
        }
        break;
      }
      case 'start-usb':
        await startUsb();
        break;
      case 'start-bridge':
        await startBridge();
        break;
      case 'stop-bridge':
        await stopBridge();
        break;
      case 'diagnose':
        await showDiagnose();
        break;
      case 'stop-usb':
        await stopUsb();
        break;
      case 'rotate-code':
        await rotateCode();
        break;
      case 'copy-code':
        await lb.copy(String((S.server && S.server.code) || ''));
        toast('配对码已复制');
        break;
      case 'open-inbox':
        await lb.openInbox();
        break;
      case 'up': {
        if (S.path === '/') break;
        const parent = S.path.split('/').slice(0, -1).join('/') || '/';
        await loadPath(parent);
        break;
      }
      case 'open-dir':
        await loadPath(el.dataset.path);
        break;
      case 'refresh-list':
        await loadPath(S.path);
        break;
      case 'row':
        break;
      case 'toggle': {
        const p = el.dataset.path;
        if (S.selected.has(p)) S.selected.delete(p);
        else S.selected.add(p);
        renderContent();
        break;
      }
      case 'toggle-all': {
        if (S.selected.size === S.entries.length) S.selected.clear();
        else S.entries.forEach((en) => S.selected.add(en.path));
        renderContent();
        break;
      }
      case 'download':
        await downloadSelected();
        break;
      case 'pull-one':
        await downloadOne(el.dataset.path);
        break;
      case 'upload': {
        const paths = await lb.pickFiles();
        if (paths && paths.length) await uploadFiles(paths);
        break;
      }
      case 'choose-dest':
        await chooseDest();
        break;
      case 'help':
        showHelpMenu();
        break;
      case 'help-kind':
        showHelp(el.dataset.kind);
        break;
      case 'close-modal':
        closeModal();
        break;
      case 'cancel-item':
      case 'remove-item': {
        const res = await lb.queueAction({ id: el.dataset.id, action: action === 'cancel-item' ? 'cancel' : 'remove' });
        if (!errText(res) && res) {
          S.queue = res;
          renderQueue();
        }
        break;
      }
      case 'clear-queue': {
        const res = await lb.queueClear();
        if (res && !errText(res)) {
          S.queue = res;
          renderQueue();
        }
        break;
      }
      case 'pick-inbox': {
        const dir = await lb.pickDirectory({ defaultPath: S.env ? S.env.inbox : '' });
        if (dir && !errText(dir)) {
          await lb.patchSettings({ inbox: dir });
          await refreshEnv();
          S.view = 'settings';
          renderAll();
          toast('收件箱已更新');
        }
        break;
      }
      case 'toggle-autostart': {
        const cur = Boolean(S.env && S.env.settings && S.env.settings.autoStartServer);
        await lb.patchSettings({ autoStartServer: !cur });
        await refreshEnv();
        renderContent();
        break;
      }
      case 'install-tools': {
        S.tools.downloading = true;
        S.tools.percent = 0;
        renderContent();
        const res = await lb.installTools();
        S.tools.downloading = false;
        if (errText(res)) {
          toast(errText(res), 'error');
        } else {
          toast('adb 已安装');
          await refreshEnv();
        }
        renderContent();
        break;
      }
      case 'refresh-bins': {
        await lb.refreshBins();
        await refreshEnv();
        toast('已重新检测');
        break;
      }
      default:
        break;
    }
  });

  document.addEventListener('dblclick', async (e) => {
    const row = e.target.closest('.row[data-path]');
    if (!row) return;
    if (row.dataset.type === 'dir') {
      await loadPath(row.dataset.path);
    } else {
      await downloadOne(row.dataset.path);
    }
  });

  document.addEventListener('click', (e) => {
    const row = e.target.closest('.row[data-path]');
    if (!row) return;
    if (e.target.closest('[data-action="toggle"],[data-action="open-dir"],[data-action="pull-one"]')) return;
    if (e.detail === 1) {
      const p = row.dataset.path;
      if (S.selected.has(p)) S.selected.delete(p);
      else S.selected.add(p);
      renderContent();
    }
  });

  document.getElementById('modal').addEventListener('click', (e) => {
    if (e.target === modal) closeModal();
  });

  /* ------------------------------ 拖拽发送 ------------------------------ */

  const overlay = document.getElementById('drop-overlay');
  let dragDepth = 0;

  // 无论在哪个视图都要吃掉拖拽：否则 Electron 会把拖进来的文件直接当页面打开
  window.addEventListener('dragenter', (e) => {
    e.preventDefault();
    if (S.view !== 'device') return;
    dragDepth += 1;
    overlay.classList.add('on');
  });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('dragleave', (e) => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) overlay.classList.remove('on');
  });
  window.addEventListener('drop', async (e) => {
    e.preventDefault();
    dragDepth = 0;
    overlay.classList.remove('on');
    if (S.view !== 'device') {
      toast('先选择一个设备，再把文件拖进来', 'error');
      return;
    }
    const files = Array.from(e.dataTransfer.files || []);
    const paths = files.map((f) => lb.getPathForFile(f)).filter(Boolean);
    if (paths.length) await uploadFiles(paths);
  });

  /* ------------------------------ 主进程事件 ------------------------------ */

  lb.onEvent(({ type, payload }) => {
    if (type === 'queue:update') {
      S.queue = payload;
      renderQueue();
    } else if (type === 'server:status') {
      S.server = payload;
      renderSidebar();
      renderToolbar();
      renderStatus();
      if (S.view === 'usb') renderContent();
      loadQr();
    } else if (type === 'bridge:status') {
      S.bridge = payload;
      S.server = payload.server || S.server;
      renderSidebar();
      renderToolbar();
      renderStatus();
      if (S.view === 'usb') renderContent();
    } else if (type === 'toast') {
      toast(payload.message, payload.kind === 'error' ? 'error' : 'success');
    } else if (type === 'tools:progress') {
      S.tools.downloading = payload.phase !== 'done';
      S.tools.percent = payload.percent || 0;
      if (S.view === 'settings') renderContent();
    } else if (type === 'menu') {
      if (payload === 'refresh') refreshDevices();
      if (payload === 'settings') {
        S.view = 'settings';
        renderAll();
      }
      if (payload === 'help') showHelpMenu();
    } else if (type === 'settings:changed') {
      refreshEnv();
    }
  });

  /* ------------------------------ 启动 ------------------------------ */

  async function boot() {
    renderAll();
    await refreshEnv();
    await refreshDevices(true);
    const q = await lb.queue();
    if (q && !errText(q)) {
      S.queue = q;
      renderQueue();
    }
    if (S.server && S.server.running) loadQr();
    renderAll();

    setInterval(() => {
      if (document.hidden) return;
      refreshDevices(true);
    }, 5000);

    if (!IS_NATIVE) {
      document.querySelector('.brand-text span').textContent = '界面预览';
    }
  }

  boot();
})();
