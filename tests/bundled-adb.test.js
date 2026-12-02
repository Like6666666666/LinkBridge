'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const adbPath = path.join(root, 'vendor', 'platform-tools', 'adb');

test('内置 adb 存在且可执行', () => {
  assert.ok(fs.existsSync(adbPath), '缺少 vendor/platform-tools/adb');
  const stat = fs.statSync(adbPath);
  assert.ok(stat.size > 1024 * 1024, 'adb 体积异常，可能是占位文件');
  assert.ok(stat.mode & 0o111, 'adb 没有可执行权限');
});

test('打包配置把 adb 放进 Resources/tools', () => {
  const yml = fs.readFileSync(path.join(root, 'electron-builder.yml'), 'utf8');
  assert.match(yml, /extraResources:/);
  assert.match(yml, /from:\s*vendor\/platform-tools/);
  assert.match(yml, /to:\s*tools\/platform-tools/);
});
