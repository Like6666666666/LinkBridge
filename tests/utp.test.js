'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { UtpServer } = require('../app/core/utp');

function cookieFrom(res) {
  const raw = res.headers.get('set-cookie') || '';
  const m = /lb_token=([^;]+)/.exec(raw);
  return m ? `lb_token=${m[1]}` : '';
}

test('UTP 服务：配对、分片上传、列表、Range 下载、越界拦截', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lb-utp-'));
  const server = new UtpServer({ root, port: 52999 });
  const st = await server.start([{ ip: '127.0.0.1', label: 'test' }]);
  const base = `http://127.0.0.1:${st.port}`;
  t.after(async () => {
    await server.stop();
    fs.rmSync(root, { recursive: true, force: true });
  });

  // 静态页可访问
  const home = await fetch(base + '/');
  assert.equal(home.status, 200);
  assert.match(await home.text(), /LinkBridge/);

  // 未配对访问 API
  const denied = await fetch(base + '/api/list');
  assert.equal(denied.status, 401);

  // 二维码直登：错误/超长 code 不能把进程打挂
  const badK = await fetch(base + '/?k=' + '9'.repeat(9));
  assert.equal(badK.status, 200);

  // 错误配对码
  const wrong = await fetch(base + '/api/pair', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: '000000' === server.code ? '111111' : '000000' }),
  });
  assert.equal(wrong.status, 403);

  // 正确配对码
  const ok = await fetch(base + '/api/pair', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: server.code }),
  });
  assert.equal(ok.status, 200);
  const cookie = cookieFrom(ok);
  assert.ok(cookie, '应下发配对 Cookie');

  // 空列表
  const list0 = await fetch(base + '/api/list?path=', { headers: { cookie } });
  const json0 = await list0.json();
  assert.equal(json0.path, '');
  assert.deepEqual(json0.entries, []);

  // 分片上传：第一片
  const part1 = await fetch(base + '/api/upload?name=' + encodeURIComponent('你好 world.txt') + '&offset=0&size=10', {
    method: 'PUT',
    headers: { cookie },
    body: 'hello',
  });
  const j1 = await part1.json();
  assert.equal(j1.complete, false);
  assert.equal(j1.nextOffset, 5);

  // 续传位置：应返回 5
  const statRes = await fetch(base + '/api/upload/stat?name=' + encodeURIComponent('你好 world.txt'), {
    headers: { cookie },
  });
  const statJson = await statRes.json();
  assert.equal(statJson.offset, 5);

  // 第二片完成
  const part2 = await fetch(base + '/api/upload?name=' + encodeURIComponent('你好 world.txt') + '&offset=5&size=10', {
    method: 'PUT',
    headers: { cookie },
    body: 'world',
  });
  const j2 = await part2.json();
  assert.equal(j2.complete, true);
  assert.equal(fs.readFileSync(path.join(root, '你好 world.txt'), 'utf8'), 'helloworld');

  // 列表出现文件
  const list1 = await (await fetch(base + '/api/list?path=', { headers: { cookie } })).json();
  assert.equal(list1.entries.length, 1);
  assert.equal(list1.entries[0].name, '你好 world.txt');
  assert.equal(list1.entries[0].size, 10);

  // Range 下载
  const ranged = await fetch(base + '/api/download?path=' + encodeURIComponent('你好 world.txt'), {
    headers: { cookie, Range: 'bytes=2-5' },
  });
  assert.equal(ranged.status, 206);
  assert.equal(await ranged.text(), 'llow');

  // 目录穿越
  const escape = await fetch(base + '/api/list?path=' + encodeURIComponent('../'), { headers: { cookie } });
  assert.equal(escape.status, 400);

  // 未授权不可上传
  const noAuth = await fetch(base + '/api/upload?name=x&offset=0&size=1', { method: 'PUT', body: 'x' });
  assert.equal(noAuth.status, 401);

  // 删除内部临时目录应被拒绝
  const delIncoming = await fetch(base + '/api/delete', {
    method: 'POST',
    headers: { cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: '.incoming' }),
  });
  assert.equal(delIncoming.status, 400);

  // 同一个文件的分片要落在同一个队列条目上
  const ids = [];
  server.on('transfer', (evt) => evt.type === 'start' && ids.push(evt.id));
  await fetch(base + '/api/upload?name=stable.bin&offset=0&size=4', { method: 'PUT', headers: { cookie }, body: 'ab' });
  await fetch(base + '/api/upload?name=stable.bin&offset=2&size=4', { method: 'PUT', headers: { cookie }, body: 'cd' });
  assert.equal(ids.length, 2);
  assert.equal(ids[0], ids[1]);

  // 0 字节文件也要真正创建
  const empty = await fetch(base + '/api/upload?name=empty.txt&offset=0&size=0', {
    method: 'PUT',
    headers: { cookie },
    body: '',
  });
  assert.equal((await empty.json()).complete, true);
  assert.equal(fs.statSync(path.join(root, 'empty.txt')).size, 0);

  // 配对码轮换后旧 token 失效
  server.rotateCode();
  const afterRotate = await fetch(base + '/api/list', { headers: { cookie } });
  assert.equal(afterRotate.status, 401);
});
