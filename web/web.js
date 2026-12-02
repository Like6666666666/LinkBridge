'use strict';

(() => {
  const $ = (id) => document.getElementById(id);
  const CHUNK = 4 * 1024 * 1024;
  const CONCURRENCY = 2;

  const state = { path: '', info: null, pending: [], running: 0, downloads: 0 };

  /* ---------------------------- 基础请求 ---------------------------- */

  function showPair() {
    $('pair-view').classList.remove('hidden');
    $('app-view').classList.add('hidden');
  }

  function showApp() {
    $('pair-view').classList.add('hidden');
    $('app-view').classList.remove('hidden');
  }

  function toast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.remove('show'), 2400);
  }

  async function api(path, opts = {}) {
    const res = await fetch(path, { credentials: 'same-origin', cache: 'no-store', ...opts });
    if (res.status === 401) {
      showPair();
      throw new Error('unauthorized');
    }
    const ct = res.headers.get('content-type') || '';
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      if (ct.includes('json')) {
        try {
          const j = await res.json();
          msg = j.error || msg;
        } catch (_) {}
      }
      const err = new Error(msg);
      err.status = res.status;
      throw err;
    }
    if (ct.includes('json')) return res.json();
    return res;
  }

  const fmt = (n) => {
    if (!n) return '0 B';
    const u = ['B', 'KB', 'MB', 'GB', 'TB'];
    let i = 0;
    let v = n;
    while (v >= 1024 && i < u.length - 1) {
      v /= 1024;
      i += 1;
    }
    return `${v >= 100 ? Math.round(v) : v.toFixed(1)} ${u[i]}`;
  };

  const esc = (s) =>
    String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  /* ---------------------------- 配对 ---------------------------- */

  $('pair-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const code = ($('code-input').value || '').replace(/\D/g, '').slice(0, 6);
    if (code.length !== 6) {
      $('pair-error').textContent = '请输入 6 位数字';
      return;
    }
    const btn = $('pair-btn');
    btn.disabled = true;
    $('pair-error').textContent = '';
    try {
      const res = await fetch('/api/pair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code }),
        credentials: 'same-origin',
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j.ok) throw new Error(j.error || '配对失败');
      await boot();
    } catch (err) {
      $('pair-error').textContent = err.message;
      $('code-input').value = '';
    } finally {
      btn.disabled = false;
    }
  });

  $('code-input').addEventListener('input', (e) => {
    e.target.value = e.target.value.replace(/\D/g, '').slice(0, 6);
  });

  $('logout-btn').addEventListener('click', async () => {
    try {
      await api('/api/logout', { method: 'POST' });
    } catch (_) {}
    showPair();
    $('code-input').value = '';
  });

  /* ---------------------------- 文件列表 ---------------------------- */

  const ICONS = {
    dir: '<svg viewBox="0 0 16 16" width="18" height="18"><path d="M1.9 4.3a1.2 1.2 0 0 1 1.2-1.2h3.2l1.5 1.5h5.2a1.2 1.2 0 0 1 1.2 1.2v6a1.2 1.2 0 0 1-1.2 1.2H3.1A1.2 1.2 0 0 1 1.9 11.8z" fill="currentColor"/></svg>',
    file: '<svg viewBox="0 0 16 16" width="18" height="18"><path d="M4 1.9h5.4l3.4 3.5v8.7H4z" fill="none" stroke="currentColor" stroke-width="1.1"/><path d="M9.3 2.2v3.5h3.4" fill="none" stroke="currentColor" stroke-width="1.1"/></svg>',
  };

  async function refreshInfo() {
    try {
      const info = await api('/api/info');
      state.info = info;
      $('host-name').textContent = info.hostName || 'Mac';
      $('free-space').textContent = info.freeBytes ? `剩余 ${fmt(info.freeBytes)}` : `${info.fileCount || 0} 个文件`;
    } catch (_) {}
  }

  async function loadList(path = '') {
    const listEl = $('file-list');
    listEl.innerHTML = '<div class="empty">读取中…</div>';
    let data;
    try {
      data = await api(`/api/list?path=${encodeURIComponent(path)}`);
    } catch (err) {
      if (err.message !== 'unauthorized') listEl.innerHTML = `<div class="empty">${esc(err.message)}</div>`;
      return;
    }
    state.path = data.path || '';
    $('current-path').textContent = state.path || '收件箱';
    $('up-btn').disabled = !state.path;

    const entries = data.entries || [];
    if (!entries.length) {
      listEl.innerHTML = '<div class="empty">这里还没有文件<br />从手机发一个过来试试</div>';
      return;
    }

    listEl.innerHTML = entries
      .map((e) => {
        const isDir = e.type === 'dir';
        return `<div class="file-row" data-name="${esc(e.name)}" data-type="${e.type}">
          <div class="file-ico ${isDir ? '' : 'doc'}">${isDir ? ICONS.dir : ICONS.file}</div>
          <div class="file-main">
            <div class="file-name">${esc(e.name)}</div>
            <div class="file-sub">${isDir ? '文件夹' : fmt(e.size)}${e.mtime ? ' · ' + new Date(e.mtime).toLocaleString('zh-CN', { hour12: false }) : ''}</div>
          </div>
          <div class="file-act">${isDir ? '打开' : '下载'}</div>
        </div>`;
      })
      .join('');
  }

  $('up-btn').addEventListener('click', () => {
    if (!state.path) return;
    const parent = state.path.split('/').slice(0, -1).join('/');
    loadList(parent);
  });

  $('file-list').addEventListener('click', (e) => {
    const row = e.target.closest('.file-row');
    if (!row) return;
    const name = row.dataset.name;
    const full = state.path ? `${state.path}/${name}` : name;
    if (row.dataset.type === 'dir') {
      loadList(full);
    } else {
      const a = document.createElement('a');
      a.href = `/api/download?path=${encodeURIComponent(full)}`;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      toast('开始下载到本机');
    }
  });

  /* ---------------------------- 上传 ---------------------------- */

  function newTask(file) {
    const el = document.createElement('div');
    el.className = 'task';
    el.innerHTML = `
      <div class="task-top">
        <div class="task-name">${esc(file.name)}</div>
        <div class="task-size">${fmt(file.size)}</div>
        <button class="task-cancel" aria-label="取消">
          <svg viewBox="0 0 16 16" width="12" height="12"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.5"/></svg>
        </button>
      </div>
      <div class="bar"><i></i></div>
      <div class="task-foot"><span class="left">等待中</span><span class="right">0%</span></div>`;
    $('task-list').appendChild(el);
    $('tasks').classList.remove('hidden');

    const task = {
      file,
      el,
      aborted: false,
      xhr: null,
      bar: el.querySelector('.bar'),
      fill: el.querySelector('.bar > i'),
      left: el.querySelector('.left'),
      right: el.querySelector('.right'),
      setProgress(bytes, note) {
        const pct = file.size ? Math.min(100, Math.round((bytes / file.size) * 100)) : 0;
        this.fill.style.width = pct + '%';
        this.right.textContent = pct + '%';
        this.left.textContent = note || `${fmt(bytes)} / ${fmt(file.size)}`;
      },
      done(name, skipped) {
        this.bar.classList.add('done');
        this.fill.style.width = '100%';
        this.right.textContent = '100%';
        this.left.textContent = skipped ? 'Mac 上已有同名文件，跳过' : `已保存 · ${name || ''}`;
        el.querySelector('.task-cancel').style.visibility = 'hidden';
      },
      fail(msg) {
        this.bar.classList.add('fail');
        this.fill.style.width = '100%';
        this.left.textContent = msg;
        this.right.textContent = '失败';
      },
      cancel() {
        this.aborted = true;
        if (this.xhr) this.xhr.abort();
        this.fail('已取消');
      },
    };

    el.querySelector('.task-cancel').addEventListener('click', () => task.cancel());
    updateTaskCount();
    return task;
  }

  function updateTaskCount() {
    const n = $('task-list').querySelectorAll('.task').length;
    $('task-count').textContent = n ? `${n} 个文件` : '';
  }

  function putChunk(task, offset, total, blob, onProgress) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open(
        'PUT',
        `/api/upload?name=${encodeURIComponent(task.file.name)}&offset=${offset}&size=${total}`
      );
      xhr.setRequestHeader('Content-Type', 'application/octet-stream');
      xhr.timeout = 120000;
      task.xhr = xhr;
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) onProgress(e.loaded);
      };
      xhr.onload = () => {
        task.xhr = null;
        let json = {};
        try {
          json = JSON.parse(xhr.responseText || '{}');
        } catch (_) {}
        if (xhr.status >= 200 && xhr.status < 300) resolve(json);
        else {
          const err = new Error(json.error || `HTTP ${xhr.status}`);
          err.status = xhr.status;
          reject(err);
        }
      };
      xhr.onerror = () => {
        task.xhr = null;
        reject(new Error('连接中断'));
      };
      xhr.ontimeout = () => {
        task.xhr = null;
        reject(new Error('连接超时'));
      };
      xhr.onabort = () => {
        task.xhr = null;
        const err = new Error('已取消');
        err.aborted = true;
        reject(err);
      };
      xhr.send(blob);
    });
  }

  async function uploadOne(task) {
    const file = task.file;
    let offset = 0;
    let complete = false;
    try {
      const stat = await api(`/api/upload/stat?name=${encodeURIComponent(file.name)}`);
      complete = Boolean(stat.complete);
      if (!complete) offset = stat.offset || 0;
    } catch (_) {}

    // Mac 上已经有同名文件，不再重复传一份
    if (complete) {
      task.setProgress(file.size, '已在 Mac 上，跳过');
      return { complete: true, skipped: true, name: file.name };
    }

    // 0 字节文件也要在 Mac 上真的创建一个空文件
    if (file.size === 0) {
      const result = await putChunk(task, 0, 0, new Blob([]), () => {});
      return { complete: true, name: (result && result.name) || file.name };
    }

    if (offset > 0) task.setProgress(offset, `续传 ${fmt(offset)} / ${fmt(file.size)}`);

    while (offset < file.size) {
      if (task.aborted) throw new Error('已取消');
      const end = Math.min(file.size, offset + CHUNK);
      const blob = file.slice(offset, end);

      let attempt = 0;
      let result = null;
      while (!result) {
        try {
          result = await putChunk(task, offset, file.size, blob, (loaded) => {
            task.setProgress(offset + loaded, '发送中');
          });
        } catch (err) {
          if (err.aborted || task.aborted) throw err;
          if (err.status === 409) {
            const stat = await api(`/api/upload/stat?name=${encodeURIComponent(file.name)}`);
            offset = stat.offset || 0;
            break;
          }
          attempt += 1;
          if (attempt >= 3) throw err;
          await sleep(300 * attempt);
        }
      }

      if (!result) continue;
      if (result.complete) return result;
      offset = typeof result.nextOffset === 'number' ? result.nextOffset : end;
      task.setProgress(offset, '发送中');
    }
    return { complete: true };
  }

  async function runTask(task) {
    try {
      const res = await uploadOne(task);
      task.done(res.name, res.skipped);
      toast(res.skipped ? `${task.file.name} 已在 Mac 上，未重复传输` : `${task.file.name} 已发送`);
      refreshInfo();
      if (!state.path) loadList('');
      setTimeout(() => {
        task.el.remove();
        updateTaskCount();
        if (!$('task-list').querySelectorAll('.task').length) $('tasks').classList.add('hidden');
      }, 2200);
    } catch (err) {
      task.fail(err.message || '发送失败');
    }
  }

  function pump() {
    while (state.running < CONCURRENCY && state.pending.length) {
      const file = state.pending.shift();
      const task = newTask(file);
      state.running += 1;
      task.setProgress(0, '准备发送');
      runTask(task).finally(() => {
        state.running -= 1;
        pump();
      });
    }
  }

  function enqueue(files) {
    const list = Array.from(files || []).filter((f) => f && f.size >= 0);
    if (!list.length) return;
    for (const f of list) state.pending.push(f);
    pump();
    toast(`已加入 ${list.length} 个文件`);
  }

  $('file-input').addEventListener('change', (e) => {
    enqueue(e.target.files);
    e.target.value = '';
  });
  $('photo-input').addEventListener('change', (e) => {
    enqueue(e.target.files);
    e.target.value = '';
  });

  const dz = $('drop-zone');
  ['dragenter', 'dragover'].forEach((evt) =>
    dz.addEventListener(evt, (e) => {
      e.preventDefault();
      dz.classList.add('drag');
    })
  );
  ['dragleave', 'drop'].forEach((evt) =>
    dz.addEventListener(evt, (e) => {
      e.preventDefault();
      dz.classList.remove('drag');
    })
  );
  dz.addEventListener('drop', (e) => {
    if (e.dataTransfer && e.dataTransfer.files) enqueue(e.dataTransfer.files);
  });

  /* ---------------------------- 启动 ---------------------------- */

  async function boot() {
    try {
      const hello = await (await fetch('/api/hello', { credentials: 'same-origin', cache: 'no-store' })).json();
      if (!hello || !hello.paired) {
        showPair();
        return;
      }
      const info = await api('/api/info');
      state.info = info;
      showApp();
      $('host-name').textContent = info.hostName || 'Mac';
      $('free-space').textContent = info.freeBytes ? `剩余 ${fmt(info.freeBytes)}` : '';
      $('upload-sub').textContent = `文件会保存到 ${info.inbox || 'Mac 的收件箱'}`;
      await loadList('');
      refreshInfo();
    } catch (err) {
      if (err.message !== 'unauthorized') showPair();
      $('pair-error').textContent = err.message === 'unauthorized' ? '' : err.message;
    }
  }

  boot();

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && state.info) refreshInfo();
  });
})();
