/* ============================================================
   墨记 · 个人笔记知识库  |  app.js
   前端逻辑：登录注册、笔记增删改查、标签、搜索、Markdown 预览、AI 摘要
   浏览器只与本项目的 Node.js 后端通信，不直接连接 Supabase。
   ============================================================ */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const SESSION_KEY = 'moji.session';

  const state = {
    session: null,
    notes: [],
    tags: [],
    stats: { notes: 0, words: 0, tags: 0, favorites: 0, pinned: 0 },
    view: 'all',        // all | pinned | favorite
    tag: '',
    q: '',
    currentId: null,
    draft: null,
    dirty: false,
    mode: 'edit',       // edit | preview
    authMode: 'signin', // signin | signup
    aiEnabled: false,
    aiBusy: false,
  };

  let saveTimer = null;
  let searchTimer = null;
  let refreshing = null;

  /* ----------------------------- 小工具 ----------------------------- */

  function toast(message, isError) {
    const el = $('toast');
    el.textContent = message;
    el.classList.toggle('is-error', Boolean(isError));
    el.classList.add('is-show');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.remove('is-show'), 2600);
  }

  function pad(n) { return String(n).padStart(2, '0'); }

  function fmtShort(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const now = new Date();
    const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    if (d.toDateString() === now.toDateString()) return hm;
    const y = new Date(now);
    y.setDate(now.getDate() - 1);
    if (d.toDateString() === y.toDateString()) return `昨天 ${hm}`;
    if (d.getFullYear() === now.getFullYear()) return `${d.getMonth() + 1}月${d.getDate()}日`;
    return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
  }

  function fmtFull(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function countWords(text) {
    return (text || '').replace(/\s/g, '').length;
  }

  function excerpt(text, limit) {
    const plain = String(text || '')
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/[#>*`_~\-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!plain) return '还没有正文';
    return plain.slice(0, limit || 90);
  }

  function renderMarkdown(text) {
    if (!text) return '<p class="muted">（还没有内容）</p>';
    try {
      if (window.marked) {
        window.marked.setOptions({ gfm: true, breaks: true });
        const html = window.marked.parse(text);
        return window.DOMPurify ? window.DOMPurify.sanitize(html) : html;
      }
    } catch (_) { /* 渲染失败时退回纯文本 */ }
    const div = document.createElement('div');
    div.textContent = text;
    return `<pre>${div.innerHTML}</pre>`;
  }

  /* ----------------------------- 会话管理 ----------------------------- */

  function readSession() {
    try {
      const raw = localStorage.getItem(SESSION_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  function writeSession(session) {
    state.session = session;
    if (session) localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    else localStorage.removeItem(SESSION_KEY);
  }

  function sessionValid() {
    const s = state.session;
    if (!s || !s.access_token) return false;
    if (!s.expires_at) return true;
    return s.expires_at * 1000 - Date.now() > 60 * 1000;
  }

  async function refreshSession() {
    if (refreshing) return refreshing;
    const current = state.session;
    if (!current || !current.refresh_token) throw new Error('登录已过期');

    refreshing = (async () => {
      const res = await fetch('/api/auth/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: current.refresh_token }),
      });
      if (!res.ok) throw new Error('登录已过期，请重新登录');
      const data = await res.json();
      writeSession(data.session);
      return data.session;
    })();

    try {
      return await refreshing;
    } finally {
      refreshing = null;
    }
  }

  /* ----------------------------- 接口调用 ----------------------------- */

  async function rawRequest(path, options) {
    const opts = options || {};
    const headers = {};
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    if (state.session && state.session.access_token) {
      headers.Authorization = `Bearer ${state.session.access_token}`;
    }
    const res = await fetch(`/api${path}`, {
      method: opts.method || 'GET',
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    });
    let data = {};
    try { data = await res.json(); } catch (_) { /* 空响应 */ }
    return { res, data };
  }

  async function api(path, options) {
    let { res, data } = await rawRequest(path, options);

    if (res.status === 401) {
      try {
        await refreshSession();
      } catch (_) {
        await signOut(true);
        throw new Error('登录已过期，请重新登录');
      }
      ({ res, data } = await rawRequest(path, options));
      if (res.status === 401) {
        await signOut(true);
        throw new Error('登录已过期，请重新登录');
      }
    }

    if (!res.ok) {
      const err = new Error(data.error || `请求失败（${res.status}）`);
      err.status = res.status;
      err.detail = data.detail;
      throw err;
    }
    return data;
  }

  /* ----------------------------- 启动 ----------------------------- */

  async function boot() {
    let cfg;
    try {
      cfg = await (await fetch('/api/config')).json();
    } catch (_) {
      showFatal('无法连接后端服务，请稍后刷新重试。');
      return;
    }

    state.aiEnabled = Boolean(cfg.aiEnabled);

    const saved = readSession();
    $('bootView').hidden = true;

    if (!saved || !saved.access_token) {
      showAuth();
      return;
    }

    writeSession(saved);
    try {
      if (!sessionValid()) await refreshSession();
      const me = await api('/auth/me');
      writeSession({ ...state.session, user: me.user });
      await enterApp();
    } catch (err) {
      writeSession(null);
      showAuth();
    }
  }

  function showFatal(message) {
    $('bootView').hidden = false;
    $('bootText').textContent = message;
  }

  function showAuth() {
    writeSession(null);
    $('appView').hidden = true;
    $('authView').hidden = false;
  }

  async function enterApp() {
    const user = state.session.user || {};
    $('authView').hidden = true;
    $('appView').hidden = false;
    $('userEmail').textContent = user.email || '';
    $('userAvatar').textContent = (user.email || '我').slice(0, 1).toUpperCase();
    $('btnAi').hidden = !state.aiEnabled;

    try {
      await refreshAll();
    } catch (err) {
      toast(err.message, true);
    }
  }

  async function signOut(silent) {
    try {
      // 用裸请求，避免 401 重试链路在退出时递归
      await rawRequest('/auth/logout', { method: 'POST' });
    } catch (_) { /* 忽略 */ }
    writeSession(null);
    state.notes = [];
    state.draft = null;
    state.currentId = null;
    state.dirty = false;
    $('editorView').hidden = true;
    $('emptyState').hidden = false;
    showAuth();
    if (!silent) toast('已退出登录');
  }

  /* ----------------------------- 登录 / 注册 ----------------------------- */

  function setAuthMode(mode) {
    state.authMode = mode;
    document.querySelectorAll('[data-auth-tab]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.authTab === mode);
    });
    const isSignup = mode === 'signup';
    $('authTitle').textContent = isSignup ? '注册' : '登录';
    $('authSub').textContent = isSignup ? '创建你的私人知识库' : '继续整理你的笔记';
    $('authSubmit').textContent = isSignup ? '注册并进入' : '登录';
    $('authPassword').setAttribute('autocomplete', isSignup ? 'new-password' : 'current-password');
    $('authMsg').textContent = '';
    $('authMsg').className = 'form-msg';
  }

  async function handleAuthSubmit(event) {
    event.preventDefault();
    const email = $('authEmail').value.trim();
    const password = $('authPassword').value;
    const msg = $('authMsg');
    const btn = $('authSubmit');

    if (!email || password.length < 6) {
      msg.textContent = '请填写邮箱，密码至少 6 位';
      msg.className = 'form-msg';
      return;
    }

    btn.disabled = true;
    btn.textContent = '请稍候…';
    msg.textContent = '';
    msg.className = 'form-msg';

    try {
      const path = state.authMode === 'signup' ? '/auth/signup' : '/auth/login';
      const { res, data } = await rawRequest(path, { method: 'POST', body: { email, password } });

      if (!res.ok) throw new Error(data.error || '操作失败，请重试');
      if (data.needConfirm) {
        msg.className = 'form-msg ok';
        msg.textContent = data.error || '注册成功，请先完成邮箱验证';
        setAuthMode('signin');
        return;
      }

      writeSession(data.session);
      await enterApp();
      toast(state.authMode === 'signup' ? '注册成功，欢迎使用墨记' : '欢迎回来');
    } catch (err) {
      msg.textContent = err.message;
      msg.className = 'form-msg';
    } finally {
      btn.disabled = false;
      btn.textContent = state.authMode === 'signup' ? '注册并进入' : '登录';
    }
  }

  /* ----------------------------- 数据加载 ----------------------------- */

  async function refreshAll() {
    // 三个请求互不阻塞：一个失败不影响其它区域渲染
    const results = await Promise.allSettled([loadNotes(), loadTags(), loadStats()]);
    const failed = results.find((r) => r.status === 'rejected');
    if (failed) throw failed.reason;
  }

  async function loadNotes() {
    const params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.tag) params.set('tag', state.tag);
    if (state.view === 'pinned') params.set('view', 'pinned');
    if (state.view === 'favorite') params.set('view', 'favorite');

    const data = await api(`/notes?${params.toString()}`);
    state.notes = data.notes || [];
    renderList();
  }

  async function loadTags() {
    const data = await api('/tags');
    state.tags = data.tags || [];
    renderTags();
  }

  async function loadStats() {
    const data = await api('/stats');
    state.stats = data;
    $('countAll').textContent = data.notes;
    $('countPinned').textContent = data.pinned;
    $('countFav').textContent = data.favorites;
    $('statsMini').innerHTML =
      `<span>笔记 <b>${data.notes}</b></span>` +
      `<span>字数 <b>${data.words}</b></span>` +
      `<span>标签 <b>${data.tags}</b></span>` +
      `<span>收藏 <b>${data.favorites}</b></span>`;
    $('tagTotal').textContent = data.tags;
  }

  /* ----------------------------- 渲染 ----------------------------- */

  function escapeText(s) {
    const div = document.createElement('div');
    div.textContent = s == null ? '' : String(s);
    return div.innerHTML;
  }

  function renderTags() {
    const cloud = $('tagCloud');
    cloud.innerHTML = '';

    if (!state.tags.length) {
      const p = document.createElement('p');
      p.className = 'muted small';
      p.textContent = '还没有标签';
      cloud.appendChild(p);
      return;
    }

    state.tags.forEach((t) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tag-pill' + (state.tag === t.name ? ' is-active' : '');
      btn.innerHTML = `<span>${escapeText(t.name)}</span><span class="n">${t.count}</span>`;
      btn.addEventListener('click', () => {
        state.tag = state.tag === t.name ? '' : t.name;
        updateFilterRow();
        renderTags();
        loadNotes().catch((e) => toast(e.message, true));
      });
      cloud.appendChild(btn);
    });
  }

  function renderList() {
    const listEl = $('noteList');
    listEl.innerHTML = '';

    const titles = { all: '全部笔记', pinned: '置顶', favorite: '收藏' };
    $('listTitle').textContent = state.tag ? `标签：${state.tag}` : titles[state.view];
    $('listCount').textContent = state.notes.length;

    if (!state.notes.length) {
      const p = document.createElement('p');
      p.className = 'list-empty';
      p.textContent = state.q
        ? '没有匹配的笔记，换个关键词试试'
        : (state.tag || state.view !== 'all' ? '这里还没有笔记' : '还没有笔记，点左上角新建一篇');
      listEl.appendChild(p);
      return;
    }

    state.notes.forEach((note) => {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'note-card' + (note.id === state.currentId ? ' is-active' : '');
      card.dataset.id = note.id;

      const top = document.createElement('div');
      top.className = 'note-card-top';
      const title = document.createElement('span');
      title.className = 'note-card-title';
      title.textContent = note.title || '无标题笔记';
      top.appendChild(title);
      if (note.is_pinned) {
        const f = document.createElement('span');
        f.className = 'note-card-flag';
        f.textContent = '★';
        top.appendChild(f);
      }
      if (note.is_favorite) {
        const f = document.createElement('span');
        f.className = 'note-card-flag';
        f.textContent = '♥';
        top.appendChild(f);
      }

      const ex = document.createElement('div');
      ex.className = 'note-card-excerpt';
      ex.textContent = excerpt(note.content);

      const meta = document.createElement('div');
      meta.className = 'note-card-meta';
      const time = document.createElement('span');
      time.textContent = fmtShort(note.updated_at || note.created_at);
      meta.appendChild(time);
      (note.tags || []).slice(0, 3).forEach((tag) => {
        const chip = document.createElement('span');
        chip.className = 'mini-tag';
        chip.textContent = tag;
        meta.appendChild(chip);
      });

      card.appendChild(top);
      card.appendChild(ex);
      card.appendChild(meta);
      card.addEventListener('click', () => openNote(note.id));
      listEl.appendChild(card);
    });
  }

  function updateFilterRow() {
    const row = $('filterRow');
    const hasFilter = Boolean(state.q || state.tag);
    row.hidden = !hasFilter;
    if (!hasFilter) return;
    const parts = [];
    if (state.tag) parts.push(`标签：${state.tag}`);
    if (state.q) parts.push(`关键词：${state.q}`);
    $('filterChip').textContent = parts.join(' · ');
  }

  /* ----------------------------- 编辑器 ----------------------------- */

  function setMode(mode) {
    state.mode = mode;
    document.querySelectorAll('[data-mode]').forEach((b) => {
      b.classList.toggle('is-active', b.dataset.mode === mode);
    });
    const isPreview = mode === 'preview';
    $('noteContent').hidden = isPreview;
    $('previewPane').hidden = !isPreview;
    if (isPreview) {
      $('previewPane').innerHTML = renderMarkdown($('noteContent').value);
    }
  }

  function setSaveState(text, saving) {
    const el = $('saveState');
    el.textContent = text;
    el.classList.toggle('is-saving', Boolean(saving));
  }

  function renderChips() {
    const box = $('tagChips');
    box.innerHTML = '';
    const tags = (state.draft && state.draft.tags) || [];
    tags.forEach((tag) => {
      const chip = document.createElement('span');
      chip.className = 'chip';
      chip.appendChild(document.createTextNode(tag));
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = '✕';
      btn.title = '移除标签';
      btn.addEventListener('click', () => {
        state.draft.tags = state.draft.tags.filter((t) => t !== tag);
        renderChips();
        scheduleSave();
      });
      chip.appendChild(btn);
      box.appendChild(chip);
    });
  }

  function updateEditorMeta() {
    const content = $('noteContent').value;
    $('wordCount').textContent = `${countWords(content)} 字`;
    $('updatedAt').textContent = state.draft ? fmtFull(state.draft.updated_at) : '—';
  }

  function fillEditor(note) {
    state.currentId = note.id;
    state.draft = { ...note, tags: [...(note.tags || [])] };
    state.dirty = false;

    $('noteTitle').value = note.title || '';
    $('noteContent').value = note.content || '';
    $('emptyState').hidden = true;
    $('editorView').hidden = false;
    $('aiPanel').hidden = true;
    $('btnPin').classList.toggle('is-on', Boolean(note.is_pinned));
    $('btnFav').classList.toggle('is-on', Boolean(note.is_favorite));
    $('btnAi').hidden = !state.aiEnabled;

    renderChips();
    updateEditorMeta();
    setSaveState('已保存', false);
    setMode(state.mode === 'preview' ? 'preview' : 'edit');
    renderList();
    $('workspace').classList.add('is-open');
  }

  async function openNote(id) {
    if (state.dirty) await saveNow();
    const cached = state.notes.find((n) => n.id === id);
    if (cached) {
      fillEditor(cached);
      return;
    }
    try {
      const data = await api(`/notes/${id}`);
      fillEditor(data.note);
    } catch (err) {
      toast(err.message, true);
    }
  }

  function closeEditor() {
    $('workspace').classList.remove('is-open');
  }

  function scheduleSave() {
    if (!state.draft) return;
    state.dirty = true;
    setSaveState('未保存…', true);
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { saveNow(); }, 1100);
  }

  async function saveNow() {
    if (!state.draft || !state.dirty) return;

    const payload = {
      title: $('noteTitle').value,
      content: $('noteContent').value,
      tags: state.draft.tags,
    };

    clearTimeout(saveTimer);
    setSaveState('保存中…', true);

    try {
      const data = await api(`/notes/${state.draft.id}`, { method: 'PATCH', body: payload });
      state.draft = { ...data.note, tags: [...(data.note.tags || [])] };
      state.dirty = false;

      const idx = state.notes.findIndex((n) => n.id === data.note.id);
      if (idx >= 0) state.notes[idx] = data.note;

      setSaveState('已保存', false);
      updateEditorMeta();
      renderList();
      loadTags().catch(() => {});
      loadStats().catch(() => {});
    } catch (err) {
      setSaveState('保存失败', true);
      toast(err.message, true);
    }
  }

  async function createNote() {
    if (state.dirty) await saveNow();
    try {
      const data = await api('/notes', {
        method: 'POST',
        body: { title: '无标题笔记', content: '', tags: state.tag ? [state.tag] : [] },
      });
      state.notes.unshift(data.note);
      state.view = 'all';
      syncNav();
      fillEditor(data.note);
      loadStats().catch(() => {});
      loadTags().catch(() => {});
      $('noteTitle').focus();
      $('noteTitle').select();
    } catch (err) {
      toast(err.message, true);
    }
  }

  async function toggleFlag(field) {
    if (!state.draft) return;
    const next = !state.draft[field];
    state.draft[field] = next;
    $(field === 'is_pinned' ? 'btnPin' : 'btnFav').classList.toggle('is-on', next);

    try {
      const data = await api(`/notes/${state.draft.id}`, {
        method: 'PATCH',
        body: { [field]: next },
      });
      const idx = state.notes.findIndex((n) => n.id === data.note.id);
      if (idx >= 0) state.notes[idx] = data.note;
      state.draft = { ...state.draft, ...data.note, tags: [...(data.note.tags || [])] };
      renderList();
      loadStats().catch(() => {});
      toast(next ? (field === 'is_pinned' ? '已置顶' : '已收藏') : '已取消');
    } catch (err) {
      state.draft[field] = !next;
      $(field === 'is_pinned' ? 'btnPin' : 'btnFav').classList.toggle('is-on', !next);
      toast(err.message, true);
    }
  }

  async function deleteNote() {
    if (!state.draft) return;
    const title = state.draft.title || '无标题笔记';
    if (!window.confirm(`确定删除《${title}》吗？删除后无法恢复。`)) return;

    try {
      await api(`/notes/${state.draft.id}`, { method: 'DELETE' });
      state.notes = state.notes.filter((n) => n.id !== state.draft.id);
      state.draft = null;
      state.currentId = null;
      state.dirty = false;
      $('editorView').hidden = true;
      $('emptyState').hidden = false;
      $('workspace').classList.remove('is-open');
      renderList();
      loadTags().catch(() => {});
      loadStats().catch(() => {});
      toast('已删除');
    } catch (err) {
      toast(err.message, true);
    }
  }

  /* ----------------------------- 标签输入 ----------------------------- */

  function addTag(raw) {
    if (!state.draft) return;
    const tag = String(raw || '').trim().replace(/^#+/, '').slice(0, 20);
    if (!tag) return;
    if (state.draft.tags.includes(tag)) { $('tagInput').value = ''; return; }
    if (state.draft.tags.length >= 12) { toast('最多 12 个标签', true); return; }
    state.draft.tags.push(tag);
    $('tagInput').value = '';
    renderChips();
    scheduleSave();
  }

  /* ----------------------------- AI 摘要 ----------------------------- */

  async function runAiSummary() {
    if (!state.draft || state.aiBusy) return;
    if (state.dirty) await saveNow();

    state.aiBusy = true;
    const btn = $('btnAi');
    const old = btn.textContent;
    btn.textContent = '生成中…';
    btn.disabled = true;

    try {
      const data = await api('/ai/summary', { method: 'POST', body: { id: state.draft.id } });
      $('aiText').textContent = data.summary || '（模型没有返回摘要）';
      const box = $('aiTags');
      box.innerHTML = '';
      (data.tags || []).forEach((tag) => {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'tag-pill';
        chip.textContent = `＋ ${tag}`;
        chip.addEventListener('click', () => {
          addTag(tag);
          chip.disabled = true;
          chip.style.opacity = '.5';
        });
        box.appendChild(chip);
      });
      $('aiPanel').hidden = false;
    } catch (err) {
      toast(err.message + (err.detail ? `（${err.detail}）` : ''), true);
    } finally {
      state.aiBusy = false;
      btn.textContent = old;
      btn.disabled = false;
    }
  }

  /* ----------------------------- 视图切换 ----------------------------- */

  function syncNav() {
    document.querySelectorAll('[data-view]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.view === state.view);
    });
  }

  function switchView(view) {
    state.view = view;
    state.tag = '';
    state.q = '';
    $('searchInput').value = '';
    $('btnClearSearch').hidden = true;
    syncNav();
    updateFilterRow();
    renderTags();
    loadNotes().catch((e) => toast(e.message, true));
    $('sidebar').classList.remove('is-open');
    $('drawerMask').hidden = true;
  }

  /* ----------------------------- 事件绑定 ----------------------------- */

  function bindEvents() {
    document.querySelectorAll('[data-auth-tab]').forEach((btn) => {
      btn.addEventListener('click', () => setAuthMode(btn.dataset.authTab));
    });
    $('authForm').addEventListener('submit', handleAuthSubmit);

    $('btnNew').addEventListener('click', createNote);
    $('btnNewEmpty').addEventListener('click', createNote);
    $('btnLogout').addEventListener('click', () => signOut(false));

    document.querySelectorAll('[data-view]').forEach((btn) => {
      btn.addEventListener('click', () => switchView(btn.dataset.view));
    });

    $('searchInput').addEventListener('input', (e) => {
      state.q = e.target.value.trim();
      $('btnClearSearch').hidden = !state.q;
      updateFilterRow();
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        loadNotes().catch((err) => toast(err.message, true));
      }, 240);
    });

    $('btnClearSearch').addEventListener('click', () => {
      state.q = '';
      $('searchInput').value = '';
      $('btnClearSearch').hidden = true;
      updateFilterRow();
      loadNotes().catch((err) => toast(err.message, true));
      $('searchInput').focus();
    });

    $('btnClearFilter').addEventListener('click', () => {
      state.q = '';
      state.tag = '';
      $('searchInput').value = '';
      $('btnClearSearch').hidden = true;
      updateFilterRow();
      renderTags();
      loadNotes().catch((err) => toast(err.message, true));
    });

    $('noteTitle').addEventListener('input', scheduleSave);
    $('noteContent').addEventListener('input', () => {
      updateEditorMeta();
      scheduleSave();
      if (state.mode === 'preview') {
        $('previewPane').innerHTML = renderMarkdown($('noteContent').value);
      }
    });

    $('btnPin').addEventListener('click', () => toggleFlag('is_pinned'));
    $('btnFav').addEventListener('click', () => toggleFlag('is_favorite'));
    $('btnDelete').addEventListener('click', deleteNote);
    $('btnAi').addEventListener('click', runAiSummary);
    $('btnAiClose').addEventListener('click', () => { $('aiPanel').hidden = true; });

    document.querySelectorAll('[data-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.dataset.mode === 'preview') {
          $('previewPane').innerHTML = renderMarkdown($('noteContent').value);
        }
        setMode(btn.dataset.mode);
      });
    });

    $('tagInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ',' || e.key === '，') {
        e.preventDefault();
        addTag(e.target.value);
      } else if (e.key === 'Backspace' && !e.target.value && state.draft && state.draft.tags.length) {
        state.draft.tags.pop();
        renderChips();
        scheduleSave();
      }
    });
    $('tagInput').addEventListener('blur', (e) => {
      if (e.target.value.trim()) addTag(e.target.value);
    });

    $('btnDrawer').addEventListener('click', () => {
      $('sidebar').classList.add('is-open');
      $('drawerMask').hidden = false;
    });
    $('drawerMask').addEventListener('click', () => {
      $('sidebar').classList.remove('is-open');
      $('drawerMask').hidden = true;
    });
    $('btnBack').addEventListener('click', closeEditor);

    document.addEventListener('keydown', (e) => {
      const meta = e.ctrlKey || e.metaKey;
      if (meta && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        $('searchInput').focus();
        $('searchInput').select();
      }
      if (meta && e.key.toLowerCase() === 's') {
        e.preventDefault();
        saveNow();
      }
      if (e.key === 'Escape' && document.activeElement === $('searchInput')) {
        $('searchInput').blur();
        closeEditor();
      }
    });

    window.addEventListener('beforeunload', (e) => {
      if (state.dirty) {
        e.preventDefault();
        e.returnValue = '';
      }
    });
  }

  /* ----------------------------- 入口 ----------------------------- */

  document.addEventListener('DOMContentLoaded', () => {
    bindEvents();
    setAuthMode('signin');
    boot();
  });
})();
