'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ur = require('../app/core/usbreverse');

test('adb reverse：解析 --list 的两种输出', () => {
  assert.deepEqual(ur.parseList('tcp:52180 tcp:52180\n'), [
    { serial: '', localPort: 52180, remotePort: 52180, raw: 'tcp:52180 tcp:52180' },
  ]);
  assert.deepEqual(ur.parseList('host-ABC123 tcp:52180 tcp:52180\nno reverse listeners\n'), [
    { serial: 'host-ABC123', localPort: 52180, remotePort: 52180, raw: 'host-ABC123 tcp:52180 tcp:52180' },
  ]);
});

test('adb reverse：端口与序列号校验', () => {
  assert.equal(ur.assertPort('52180'), 52180);
  assert.throws(() => ur.assertPort('80'));
  assert.throws(() => ur.assertPort(65536));
  assert.throws(() => ur.assertPort('abc'));
  assert.throws(() => ur.assertSerial('-s'));
  assert.throws(() => ur.assertSerial('a b'));
  assert.equal(ur.assertSerial(' ABC123 '), 'ABC123');
});

test('adb reverse：命令参数正确', () => {
  assert.deepEqual(ur.argsForAdd('ABC', 52180), ['-s', 'ABC', 'reverse', 'tcp:52180', 'tcp:52180']);
  assert.deepEqual(ur.argsForRemove('ABC', 52180), ['-s', 'ABC', 'reverse', '--remove', 'tcp:52180']);
  assert.deepEqual(ur.argsForList('ABC'), ['-s', 'ABC', 'reverse', '--list']);
});

test('adb reverse：调用真实子进程并逐台容错', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lb-rev-'));
  const log = path.join(dir, 'args.log');
  const bin = path.join(dir, 'adb');
  fs.writeFileSync(
    bin,
    `#!/bin/sh\necho "$@" >> "${log}"\ncase "$*" in\n  *"bad reverse"*) echo "error: device offline" >&2; exit 1;;\nesac\nexit 0\n`,
    { mode: 0o755 }
  );

  const one = await ur.add(bin, 'GOOD1', 52180);
  assert.equal(one.port, 52180);

  const res = await ur.establish(bin, ['GOOD1', 'bad'], 52180);
  assert.equal(res.ok.length, 1);
  assert.equal(res.failed.length, 1);
  assert.match(res.failed[0].message, /offline/);

  await ur.remove(bin, 'GOOD1', 52180);
  const calls = fs.readFileSync(log, 'utf8').trim().split('\n');
  assert.ok(calls.some((c) => c === '-s GOOD1 reverse tcp:52180 tcp:52180'));
  assert.ok(calls.some((c) => c === '-s GOOD1 reverse --remove tcp:52180'));

  fs.rmSync(dir, { recursive: true, force: true });
});
