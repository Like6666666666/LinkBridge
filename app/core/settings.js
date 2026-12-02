'use strict';

const fs = require('fs');
const path = require('path');

/**
 * 简易 JSON 配置存储（写入用户目录，不污染项目文件）。
 * 任何读写失败都回退到默认值，保证 App 永远能启动。
 */
const DEFAULTS = {
  inbox: '', // 空表示使用 ~/Downloads/LinkBridge
  port: 52180,
  autoStartServer: true,
  bindLoopback: false,
  lastDevice: null,
  lastDestDir: '',
  accent: 'blue',
};

class Settings {
  constructor(file) {
    this.file = file;
    this.data = { ...DEFAULTS };
    this.load();
  }

  load() {
    try {
      const raw = fs.readFileSync(this.file, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') this.data = { ...DEFAULTS, ...parsed };
    } catch (_) {
      /* 首次启动或文件损坏 */
    }
    return this.data;
  }

  save() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2));
    } catch (_) {}
  }

  get(key) {
    return this.data[key];
  }

  all() {
    return { ...this.data };
  }

  set(key, value) {
    this.data[key] = value;
    this.save();
    return this.data[key];
  }

  patch(obj) {
    this.data = { ...this.data, ...obj };
    this.save();
    return this.all();
  }
}

module.exports = { Settings, DEFAULTS };
