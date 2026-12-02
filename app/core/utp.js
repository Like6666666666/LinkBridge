'use strict';

/**
 * UTP = USB Transfer Protocol（本项目自定义）
 * 在 USB 虚拟网卡上跑一个极小的 HTTP 服务：
 *  - 手机 / Windows 用浏览器打开即可收发文件，零安装、不要求 USB 调试
 *  - 首屏用 6 位配对码建立会话，之后用 HttpOnly Cookie
 *  - 上传走分片 PUT 断点续传，下载支持 Range
 *  - 所有路径都被锁在收件箱目录内
 */

const http = require('http');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { EventEmitter } = require('events');

const P = require('./paths');

const TOKEN_COOKIE = 'lb_token';
const MAX_JSON = 64 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
};

const STATIC_FILES = {
  '/': 'index.html',
  '/index.html': 'index.html',
  '/web.js': 'web.js',
  '/web.css': 'web.css',
  '/favicon.svg': 'favicon.svg',
};

function parseCookies(req) {
  const map = {};
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const key = part.slice(0, i).trim();
    try {
      map[key] = decodeURIComponent(part.slice(i + 1).trim());
    } catch (_) {
      map[key] = part.slice(i + 1).trim();
    }
  }
  return map;
}

function json(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(data),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(data);
}

function fail(res, status, message) {
  json(res, status, { ok: false, error: message });
}

class UtpServer extends EventEmitter {
  constructor({ root, port = 52180, logger, appName = 'LinkBridge' } = {}) {
    super();
    this.root = path.resolve(root || P.defaultInbox());
    this.incoming = path.join(this.root, '.incoming');
    this.port = port;
    this.logger = logger || { info() {}, warn() {}, error() {} };
    this.appName = appName;
    this.webDir = path.join(__dirname, '..', '..', 'web');
    this.code = this.newCode();
    this.tokens = new Set();
    this.servers = [];
    this.addresses = [];
    this.portActual = 0;
    this.startedAt = 0;
    this.pairAttempts = new Map();
    this.active = new Map();
    this.hostName =
      (os.hostname() || '').replace(/\.local.*$/i, '').replace(/[-_]/g, ' ').trim() ||
      os.userInfo().username ||
      'Mac';
  }

  newCode() {
    return String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  }

  rotateCode() {
    this.code = this.newCode();
    this.tokens.clear();
    return this.code;
  }

  get running() {
    return this.servers.length > 0;
  }

  urls() {
    return this.addresses.map((a) => `http://${a.ip}:${this.portActual}`);
  }

  status() {
    return {
      running: this.running,
      port: this.portActual,
      code: this.code,
      addresses: this.addresses,
      urls: this.urls(),
      hostName: this.hostName,
      inbox: this.root,
      startedAt: this.startedAt,
      activeTransfers: this.active.size,
    };
  }

  async start(addresses) {
    await P.ensureDir(this.root);
    await P.ensureDir(this.incoming);
    if (this.running) await this.stop();

    const wanted = (addresses && addresses.length ? addresses : [{ ip: '127.0.0.1', label: '仅本机' }]).filter((a) => a && a.ip);

    let port = this.port;
    const bindAll = async (p) => {
      const created = [];
      try {
        for (const addr of wanted) {
          const server = await new Promise((resolve, reject) => {
            const s = http.createServer((req, res) => this.handle(req, res));
            s.once('error', reject);
            s.listen({ host: addr.ip, port: p, exclusive: true }, () => resolve(s));
          });
          created.push({ server, addr });
        }
        return created;
      } catch (err) {
        await Promise.all(
          created.map(({ server }) => new Promise((r) => { try { server.close(() => r()); } catch (_) { r(); } }))
        );
        throw err;
      }
    };

    let lastErr = null;
    let bound = null;
    for (let i = 0; i < 20; i += 1) {
      try {
        bound = await bindAll(port + i);
        break;
      } catch (err) {
        lastErr = err;
        if (err.code !== 'EADDRINUSE' && err.code !== 'EACCES') throw err;
      }
    }
    if (!bound) throw lastErr || new Error('端口被占用');

    this.servers = bound.map((b) => b.server);
    this.addresses = bound.map((b) => ({ ip: b.addr.ip, label: b.addr.label }));
    this.portActual = this.servers[0].address().port;
    this.port = this.portActual;
    this.startedAt = Date.now();

    for (const s of this.servers) {
      s.on('error', (err) => this.logger.warn('server error', err.message));
    }
    this.logger.info(`UTP 服务已启动：${this.urls().join(' ')}`);
    this.emit('status', this.status());
    return this.status();
  }

  async stop() {
    const servers = this.servers;
    this.servers = [];
    this.addresses = [];
    this.tokens.clear();
    this.pairAttempts.clear();
    await Promise.all(
      servers.map(
        (s) =>
          new Promise((resolve) => {
            try {
              s.close(() => resolve());
              if (typeof s.closeAllConnections === 'function') s.closeAllConnections();
            } catch (_) {
              resolve();
            }
          })
      )
    );
    this.startedAt = 0;
    this.emit('status', this.status());
  }

  isAuthed(req) {
    const token = parseCookies(req)[TOKEN_COOKIE];
    return Boolean(token && this.tokens.has(token));
  }

  /** 配对成功后发 Cookie；token 只存在内存里，App 重启即失效 */
  grant(res) {
    const token = crypto.randomBytes(24).toString('hex');
    this.tokens.add(token);
    res.setHeader(
      'Set-Cookie',
      `${TOKEN_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400`
    );
    return token;
  }

  rateLimited(ip) {
    const now = Date.now();
    const rec = this.pairAttempts.get(ip) || { count: 0, resetAt: now + 10 * 60 * 1000 };
    if (now > rec.resetAt) {
      rec.count = 0;
      rec.resetAt = now + 10 * 60 * 1000;
    }
    rec.count += 1;
    this.pairAttempts.set(ip, rec);
    if (this.pairAttempts.size > 500) this.pairAttempts.clear();
    return rec.count > 12;
  }

  async handle(req, res) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');

    let url;
    try {
      url = new URL(req.url, 'http://localhost');
    } catch (_) {
      return fail(res, 400, 'bad url');
    }
    let pathname;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch (_) {
      return fail(res, 400, 'bad path');
    }

    // 扫码/短链：?k=配对码 直接登录
    if (pathname === '/' && (url.searchParams.get('k') || url.searchParams.get('code'))) {
      const ip = req.socket.remoteAddress || '?';
      if (this.rateLimited(ip)) return fail(res, 429, '尝试太频繁，请稍后再试');
      const raw = String(url.searchParams.get('k') || url.searchParams.get('code') || '').replace(/\D/g, '');
      const ok = raw.length === 6 ? crypto.timingSafeEqual(Buffer.from(raw), Buffer.from(this.code)) : false;
      if (ok) {
        this.grant(res);
        res.writeHead(302, { Location: '/' });
        return res.end();
      }
      return this.serveStatic('index.html', res);
    }

    if (pathname === '/api/hello') {
      return json(res, 200, {
        ok: true,
        paired: this.isAuthed(req),
        appName: this.appName,
        hostName: this.hostName,
      });
    }
    if (pathname === '/api/pair') return this.handlePair(req, res);
    if (pathname === '/api/ping') return json(res, 200, { ok: true, name: this.appName });

    const authed = this.isAuthed(req);
    if (pathname.startsWith('/api/')) {
      if (!authed) return fail(res, 401, '未配对');
    }

    if (Object.prototype.hasOwnProperty.call(STATIC_FILES, pathname)) {
      return this.serveStatic(STATIC_FILES[pathname], res);
    }

    if (pathname === '/' && !authed) return this.serveStatic('index.html', res);

    try {
      if (pathname === '/api/info') return await this.handleInfo(res);
      if (pathname === '/api/list') return await this.handleList(res, url);
      if (pathname === '/api/upload/stat') return await this.handleUploadStat(res, url);
      if (pathname === '/api/upload' && req.method === 'PUT') return await this.handleUpload(req, res, url);
      if (pathname === '/api/download') return await this.handleDownload(req, res, url);
      if (pathname === '/api/mkdir' && req.method === 'POST') return await this.handleMkdir(req, res);
      if (pathname === '/api/delete' && req.method === 'POST') return await this.handleDelete(req, res);
      if (pathname === '/api/logout' && req.method === 'POST') {
        const token = parseCookies(req)[TOKEN_COOKIE];
        this.tokens.delete(token);
        res.setHeader('Set-Cookie', `${TOKEN_COOKIE}=; Path=/; Max-Age=0`);
        return json(res, 200, { ok: true });
      }
      return fail(res, 404, '没有这个接口');
    } catch (err) {
      this.logger.error('utp handler', err);
      if (res.headersSent) return res.end();
      if (err && err.code === 'PATH_ESCAPE') return fail(res, 400, '路径非法');
      return fail(res, 500, err.message || '服务器错误');
    }
  }

  serveStatic(name, res) {
    const file = path.join(this.webDir, name);
    fs.readFile(file, (err, buf) => {
      if (err) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('资源缺失');
      }
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(name)] || 'application/octet-stream',
        'Content-Length': buf.length,
        'Cache-Control': name === 'index.html' ? 'no-store' : 'public, max-age=300',
      });
      res.end(buf);
    });
  }

  async readJson(req) {
    if (Number(req.headers['content-length'] || 0) > MAX_JSON) throw new Error('请求体过大');
    let raw = '';
    for await (const chunk of req) {
      raw += chunk.toString('utf8');
      if (raw.length > MAX_JSON) throw new Error('请求体过大');
    }
    if (!raw) return {};
    try {
      return JSON.parse(raw);
    } catch (_) {
      return {};
    }
  }

  async handlePair(req, res) {
    if (req.method !== 'POST') return fail(res, 405, 'method not allowed');
    const ip = req.socket.remoteAddress || '?';
    if (this.rateLimited(ip)) return fail(res, 429, '尝试太频繁，请稍后再试');

    const body = await this.readJson(req);
    const code = String(body.code || '').replace(/\D/g, '').slice(0, 6);
    if (code.length !== 6) return fail(res, 400, '请输入 6 位配对码');

    const ok = crypto.timingSafeEqual(Buffer.from(code), Buffer.from(this.code));
    if (!ok) return fail(res, 403, '配对码不正确');
    this.grant(res);
    return json(res, 200, { ok: true });
  }

  async handleInfo(res) {
    let free = null;
    try {
      const st = await fsp.statfs(this.root);
      free = Number(st.bavail) * Number(st.bsize);
    } catch (_) {}
    const count = await this.countFiles(this.root, 2).catch(() => 0);
    json(res, 200, {
      ok: true,
      hostName: this.hostName,
      appName: this.appName,
      inbox: this.root,
      freeBytes: free,
      fileCount: count,
      platform: process.platform,
    });
  }

  async countFiles(dir, depth) {
    if (depth < 0) return 0;
    let total = 0;
    const items = await fsp.readdir(dir, { withFileTypes: true });
    for (const it of items) {
      if (it.name === '.incoming' || it.name.startsWith('.')) continue;
      if (it.isDirectory()) total += await this.countFiles(path.join(dir, it.name), depth - 1);
      else total += 1;
    }
    return total;
  }

  async listEntries(relPath) {
    const dir = P.resolveInside(this.root, relPath);
    P.assertRealInside(this.root, dir);
    const stat = await fsp.stat(dir);
    if (!stat.isDirectory()) throw new Error('不是文件夹');

    const items = await fsp.readdir(dir, { withFileTypes: true });
    const entries = [];
    for (const it of items) {
      if (it.name === '.incoming' || it.name.startsWith('.')) continue;
      const full = path.join(dir, it.name);
      let st;
      try {
        st = await fsp.lstat(full);
      } catch (_) {
        continue;
      }
      entries.push({
        name: it.name,
        type: it.isDirectory() ? 'dir' : 'file',
        size: it.isDirectory() ? 0 : st.size,
        mtime: st.mtimeMs,
      });
    }
    entries.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name, 'zh-Hans-CN', { numeric: true }) : a.type === 'dir' ? -1 : 1));
    const rel = path.relative(this.root, dir).split(path.sep).join('/');
    return { path: rel, parent: P.parentRelative(rel), entries };
  }

  async handleList(res, url) {
    const list = await this.listEntries(url.searchParams.get('path') || '');
    json(res, 200, { ok: true, ...list });
  }

  async handleUploadStat(res, url) {
    const name = P.safeName(url.searchParams.get('name') || '');
    const part = path.join(this.incoming, name + '.part');
    let offset = 0;
    try {
      offset = (await fsp.stat(part)).size;
    } catch (_) {}
    let complete = false;
    try {
      const final = path.join(this.root, name);
      const st = await fsp.stat(final);
      complete = st.isFile();
    } catch (_) {}
    json(res, 200, { ok: true, offset, complete });
  }

  async handleUpload(req, res, url) {
    const name = P.safeName(url.searchParams.get('name') || '');
    if (!name) return fail(res, 400, '文件名无效');
    const offset = Number(url.searchParams.get('offset') || 0);
    const size = Number(url.searchParams.get('size') || -1);
    if (!Number.isFinite(offset) || offset < 0) return fail(res, 400, 'offset 无效');

    const part = path.join(this.incoming, name + '.part');
    if (offset > 0) {
      try {
        const st = await fsp.stat(part);
        if (st.size !== offset) return fail(res, 409, `续传位置不匹配（服务器已有 ${st.size} 字节）`);
      } catch (_) {
        return fail(res, 409, '没有可续传的临时文件');
      }
    }

    const started = Date.now();
    // 同一个文件的分片 / 续传必须落到同一个队列条目上
    const id = 'up-' + crypto.createHash('sha1').update(`${name}|${size}`).digest('hex').slice(0, 10);
    this.active.set(id, { id, direction: 'to-mac', name, size, offset });
    this.emit('transfer', { type: 'start', id, direction: 'to-mac', name, bytes: offset, total: size });

    let written = 0;
    let lastEmit = 0;

    req.on('data', (chunk) => {
      written += chunk.length;
      const now = Date.now();
      if (now - lastEmit > 200) {
        lastEmit = now;
        this.emit('transfer', {
          type: 'progress',
          id,
          direction: 'to-mac',
          name,
          bytes: offset + written,
          total: size,
          speed: written / Math.max(0.2, (now - started) / 1000),
        });
      }
    });

    const ws = fs.createWriteStream(part, { flags: offset === 0 ? 'w' : 'r+', start: offset });
    const cleanup = () => {
      try {
        ws.destroy();
      } catch (_) {}
    };
    req.on('aborted', () => {
      cleanup();
      this.active.delete(id);
      this.emit('transfer', { type: 'error', id, direction: 'to-mac', name, error: '连接中断' });
    });

    ws.on('error', (err) => {
      this.logger.error('upload stream', err);
      this.active.delete(id);
      this.emit('transfer', { type: 'error', id, direction: 'to-mac', name, error: err.message });
      if (!res.headersSent) fail(res, 500, err.message);
    });

    ws.on('finish', async () => {
      this.active.delete(id);
      try {
        const total = offset + written;
        if (size >= 0 && total !== size) {
          if (!res.headersSent) json(res, 200, { ok: true, complete: false, nextOffset: total });
          return;
        }
        const final = P.uniquePath(this.root, name);
        await fsp.rename(part, final);
        this.emit('transfer', {
          type: 'done',
          id,
          direction: 'to-mac',
          name: path.basename(final),
          bytes: total,
          total,
          elapsed: Date.now() - started,
        });
        if (!res.headersSent) json(res, 200, { ok: true, complete: true, name: path.basename(final), size: total });
      } catch (err) {
        this.logger.error('upload finish', err);
        if (!res.headersSent) fail(res, 500, err.message);
      }
    });

    req.pipe(ws);
  }

  async handleDownload(req, res, url) {
    const rel = url.searchParams.get('path') || '';
    const file = P.resolveInside(this.root, rel);
    P.assertRealInside(this.root, file);
    const st = await fsp.stat(file);
    if (!st.isFile()) return fail(res, 400, '只能下载文件');

    const name = path.basename(file);
    const total = st.size;
    let start = 0;
    let end = total - 1;
    let status = 200;
    const range = req.headers.range;
    if (range) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
      if (m) {
        if (m[1]) start = Number(m[1]);
        if (m[2]) end = Number(m[2]);
        if (!m[1] && m[2]) {
          start = Math.max(0, total - Number(m[2]));
          end = total - 1;
        }
        if (start > end || start >= total) {
          res.writeHead(416, { 'Content-Range': `bytes */${total}` });
          return res.end();
        }
        status = 206;
      }
    }

    const headers = {
      'Content-Type': 'application/octet-stream',
      'Accept-Ranges': 'bytes',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
      'Content-Length': end - start + 1,
      'Cache-Control': 'no-store',
    };
    if (status === 206) headers['Content-Range'] = `bytes ${start}-${end}/${total}`;
    res.writeHead(status, headers);

    const id = 'down-' + crypto.randomBytes(6).toString('hex');
    this.active.set(id, { id, direction: 'from-mac', name, size: total });
    this.emit('transfer', { type: 'start', id, direction: 'from-mac', name, bytes: start, total });

    let sent = 0;
    let lastEmit = 0;
    const rs = fs.createReadStream(file, { start, end });
    rs.on('data', (chunk) => {
      sent += chunk.length;
      const now = Date.now();
      if (now - lastEmit > 200) {
        lastEmit = now;
        this.emit('transfer', { type: 'progress', id, direction: 'from-mac', name, bytes: start + sent, total });
      }
    });
    rs.on('error', () => {
      this.active.delete(id);
      res.end();
    });
    rs.on('end', () => {
      this.active.delete(id);
      this.emit('transfer', { type: 'done', id, direction: 'from-mac', name, bytes: total, total });
    });
    res.on('close', () => {
      rs.destroy();
      this.active.delete(id);
    });
    rs.pipe(res);
  }

  async handleMkdir(req, res) {
    const body = await this.readJson(req);
    const rel = String(body.path || '');
    const dir = P.resolveInside(this.root, rel);
    if (dir === this.root) return fail(res, 400, '不能重建根目录');
    if (dir === this.incoming) return fail(res, 400, '不能创建内部临时目录');
    await P.ensureDir(dir);
    json(res, 200, { ok: true });
  }

  async handleDelete(req, res) {
    const body = await this.readJson(req);
    const rel = String(body.path || '');
    if (!rel) return fail(res, 400, '不能删除根目录');
    const target = P.resolveInside(this.root, rel);
    if (target === this.root || target === this.incoming) return fail(res, 400, '不能删除该目录');
    await fsp.rm(target, { recursive: true, force: true });
    json(res, 200, { ok: true });
  }
}

module.exports = { UtpServer, STATIC_FILES };
