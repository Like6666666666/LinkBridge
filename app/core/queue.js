'use strict';

/**
 * 统一传输队列：ADB / HDC / 网页(UTP) 三个通道共用一个进度面板。
 * 并发默认 2，任何一项都可单独取消。
 */

const crypto = require('crypto');
const { EventEmitter } = require('events');

function newId(prefix) {
  return `${prefix}-${crypto.randomBytes(5).toString('hex')}`;
}

class TransferQueue extends EventEmitter {
  constructor({ concurrency = 2, logger } = {}) {
    super();
    this.concurrency = concurrency;
    this.logger = logger || { info() {}, error() {} };
    this.items = new Map();
    this.order = [];
    this.timer = null;
    this.activeCount = 0;
  }

  add(task) {
    const id = task.id || newId(task.channel || 'task');
    const item = {
      id,
      title: task.title || '未命名',
      subtitle: task.subtitle || '',
      direction: task.direction || 'to-mac',
      channel: task.channel || 'adb',
      status: 'queued',
      totalBytes: Number.isFinite(task.totalBytes) ? task.totalBytes : null,
      doneBytes: 0,
      percent: 0,
      speed: 0,
      currentFile: '',
      filesDone: 0,
      filesTotal: Number.isFinite(task.filesTotal) ? task.filesTotal : null,
      error: '',
      external: Boolean(task.external),
      createdAt: Date.now(),
      startedAt: 0,
      finishedAt: 0,
      runner: task.runner || null,
      meta: task.meta || {},
    };
    this.items.set(id, item);
    this.order.push(id);
    this.touch();
    if (!item.external) this.pump();
    return item;
  }

  /** 网页通道由 UTP 服务器推送状态，直接映射成队列条目 */
  upsertExternal({ id, title, direction, bytes = 0, total = null, status = 'running', error = '', speed = 0 }) {
    let item = this.items.get(id);
    if (!item) {
      item = {
        id,
        title: title || '网页传输',
        subtitle: 'USB 网络通道',
        direction,
        channel: 'web',
        status,
        totalBytes: Number.isFinite(total) && total >= 0 ? total : null,
        doneBytes: bytes || 0,
        percent: 0,
        speed,
        currentFile: '',
        filesDone: 0,
        filesTotal: null,
        error: '',
        external: true,
        createdAt: Date.now(),
        startedAt: status === 'running' ? Date.now() : 0,
        finishedAt: 0,
        runner: null,
        meta: {},
      };
      this.items.set(id, item);
      this.order.push(id);
    } else {
      const wasFinished = ['done', 'error', 'canceled'].includes(item.status);
      if (title) item.title = title;
      if (status === 'running' && wasFinished) {
        // 同名文件重新开始（例如网页端补传），进度要回到起点
        item.doneBytes = Number.isFinite(bytes) ? Math.max(0, bytes) : 0;
        item.percent = 0;
        item.speed = 0;
        item.finishedAt = 0;
        item.startedAt = Date.now();
      } else if (Number.isFinite(bytes)) {
        item.doneBytes = Math.max(item.doneBytes, bytes);
      }
      if (Number.isFinite(total) && total >= 0) item.totalBytes = total;
      if (status) item.status = status;
      if (error) item.error = error;
      if (speed) item.speed = speed;
      if (status === 'running' && !item.startedAt) item.startedAt = Date.now();
      if (status === 'done' || status === 'error' || status === 'canceled') {
        item.finishedAt = Date.now();
        if (status === 'done') {
          item.percent = 100;
          if (item.totalBytes) item.doneBytes = item.totalBytes;
        }
      }
    }
    // 网页通道的进度由这里换算，否则条形图一直停在 0%
    if (!item.percent && item.totalBytes && item.doneBytes) {
      item.percent = Math.min(100, (item.doneBytes / item.totalBytes) * 100);
    }
    this.touch();
    return item;
  }

  pump() {
    if (this.activeCount >= this.concurrency) return;
    for (const id of this.order) {
      if (this.activeCount >= this.concurrency) break;
      const item = this.items.get(id);
      if (!item || item.external) continue;
      if (item.status !== 'queued') continue;
      this.run(item);
    }
  }

  async run(item) {
    const ac = new AbortController();
    item._ac = ac;
    item.status = 'running';
    item.startedAt = Date.now();
    this.activeCount += 1;
    this.touch();

    let lastBytes = item.doneBytes;
    let lastTime = Date.now();

    const report = (payload) => {
      if (ac.signal.aborted) return;
      let byteBased = false;
      if (typeof payload === 'number') {
        item.doneBytes = Math.max(item.doneBytes, payload);
        byteBased = true;
      } else if (payload && typeof payload === 'object') {
        if (Number.isFinite(payload.bytes)) {
          item.doneBytes = Math.max(item.doneBytes, payload.bytes);
          byteBased = true;
        }
        if (Number.isFinite(payload.total) && payload.total > 0) item.totalBytes = payload.total;
        if (Number.isFinite(payload.percent)) item.percent = Math.min(100, Math.max(0, payload.percent));
        if (payload.currentFile) item.currentFile = payload.currentFile;
        if (Number.isFinite(payload.filesDone)) item.filesDone = payload.filesDone;
        if (Number.isFinite(payload.filesTotal)) item.filesTotal = payload.filesTotal;
      }
      const now = Date.now();
      const dt = (now - lastTime) / 1000;
      if (dt > 0.25) {
        const inst = Math.max(0, (item.doneBytes - lastBytes) / dt);
        item.speed = item.speed ? item.speed * 0.65 + inst * 0.35 : inst;
        lastBytes = item.doneBytes;
        lastTime = now;
      }
      if (byteBased && item.totalBytes) item.percent = Math.min(100, (item.doneBytes / item.totalBytes) * 100);
      this.touch();
    };

    try {
      await item.runner(report, { signal: ac.signal });
      item.status = 'done';
      item.percent = 100;
      if (item.totalBytes) item.doneBytes = item.totalBytes;
      this.logger.info(`传输完成：${item.title}`);
    } catch (err) {
      if (ac.signal.aborted) {
        item.status = 'canceled';
        item.error = '已取消';
      } else {
        item.status = 'error';
        item.error = (err && err.message) || '传输失败';
        this.logger.error(`传输失败：${item.title}`, err);
      }
    } finally {
      item.finishedAt = Date.now();
      item.speed = 0;
      item._ac = null;
      this.activeCount = Math.max(0, this.activeCount - 1);
      this.touch();
      this.pump();
    }
  }

  cancel(id) {
    const item = this.items.get(id);
    if (!item) return false;
    if (item._ac) item._ac.abort();
    else if (item.status === 'queued') {
      item.status = 'canceled';
      item.error = '已取消';
    }
    if (item.external) item.status = 'canceled';
    this.touch();
    return true;
  }

  remove(id) {
    const item = this.items.get(id);
    if (!item) return false;
    if (item._ac) item._ac.abort();
    this.items.delete(id);
    this.order = this.order.filter((x) => x !== id);
    this.touch();
    return true;
  }

  clearFinished() {
    for (const id of [...this.order]) {
      const item = this.items.get(id);
      if (item && ['done', 'error', 'canceled'].includes(item.status)) {
        this.items.delete(id);
        this.order = this.order.filter((x) => x !== id);
      }
    }
    this.touch();
  }

  hasActive() {
    return [...this.items.values()].some((i) => i.status === 'running');
  }

  snapshot() {
    const items = this.order.map((id) => this.items.get(id)).filter(Boolean).map((i) => {
      const { _ac, runner, ...rest } = i;
      return rest;
    });
    return {
      items,
      activeCount: this.activeCount,
      pending: items.filter((i) => i.status === 'queued').length,
    };
  }

  touch() {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.emit('update', this.snapshot());
    }, 120);
  }
}

module.exports = { TransferQueue };
