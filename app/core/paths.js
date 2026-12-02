'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

class PathEscapeError extends Error {
  constructor(message) {
    super(message || '非法路径');
    this.code = 'PATH_ESCAPE';
  }
}

/** 默认收件箱：~/Downloads/LinkBridge */
function defaultInbox() {
  return path.join(os.homedir(), 'Downloads', 'LinkBridge');
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/** 把用户/网页传来的名字压成安全文件名（不含路径分隔符） */
function safeName(raw, fallback = '未命名文件') {
  let name = String(raw == null ? '' : raw);
  name = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^\.+/, '').trim();
  if (!name || name === '.' || name === '..') name = fallback;
  if (Buffer.byteLength(name, 'utf8') > 200) {
    const ext = path.extname(name).slice(0, 16);
    const base = path.basename(name, path.extname(name)).slice(0, 160);
    name = base + ext;
  }
  return name;
}

/**
 * 把相对路径解析到 root 内部，任何越界（../、绝对路径、盘符）都抛错。
 * 空字符串代表 root 自身。
 */
function resolveInside(root, rel) {
  const rootAbs = path.resolve(root);
  let cleaned = String(rel == null ? '' : rel).replace(/\\/g, '/');
  cleaned = cleaned.replace(/^\/+/, '');
  if (/^[a-zA-Z]:/.test(cleaned)) throw new PathEscapeError();
  if (cleaned.split('/').some((seg) => seg === '..' || seg.startsWith('.'))) throw new PathEscapeError();

  const target = path.resolve(rootAbs, cleaned);
  const relative = path.relative(rootAbs, target);
  if (relative.startsWith('..') || path.isAbsolute(relative)) throw new PathEscapeError();
  return target;
}

/** /a/b/c -> a/b，用于网页端的“上一级” */
function parentRelative(rel) {
  const cleaned = String(rel || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!cleaned) return '';
  const parts = cleaned.split('/');
  parts.pop();
  return parts.join('/');
}

/** 目标已存在时生成 “名字 (1).ext” */
function uniquePath(dir, name) {
  const ext = path.extname(name);
  const base = path.basename(name, ext);
  let candidate = path.join(dir, name);
  if (!fs.existsSync(candidate)) return candidate;
  for (let i = 1; i < 500; i += 1) {
    candidate = path.join(dir, `${base} (${i})${ext}`);
    if (!fs.existsSync(candidate)) return candidate;
  }
  return path.join(dir, `${base} (${Date.now()})${ext}`);
}

/** 粗略校验：解析后仍在 root 内（对已存在的符号链接也生效） */
function assertRealInside(root, target) {
  const rootReal = fs.realpathSync(root);
  let targetReal;
  try {
    targetReal = fs.realpathSync(target);
  } catch (_) {
    return; // 不存在时由 resolveInside 的字符串校验兜底
  }
  const rel = path.relative(rootReal, targetReal);
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw new PathEscapeError();
}

function humanBytes(n) {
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

module.exports = {
  PathEscapeError,
  defaultInbox,
  ensureDir,
  safeName,
  resolveInside,
  parentRelative,
  uniquePath,
  assertRealInside,
  humanBytes,
};
