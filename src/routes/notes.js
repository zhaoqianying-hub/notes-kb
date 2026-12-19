/**
 * 笔记接口
 *  GET    /api/notes          列表（支持 q 搜索 / tag 标签 / view 视图）
 *  POST   /api/notes          新建
 *  GET    /api/notes/:id      详情
 *  PATCH  /api/notes/:id      更新（标题、正文、标签、置顶、收藏）
 *  DELETE /api/notes/:id      删除
 */
const express = require('express');
const { requireUser } = require('../middleware/auth');

const router = express.Router();

const LIST_FIELDS = 'id,title,content,tags,is_pinned,is_favorite,created_at,updated_at';
const MAX_TAGS = 12;
const MAX_TAG_LEN = 20;
const MAX_TITLE = 120;
const MAX_CONTENT = 100000;

/** 标签清洗：去空白、去重、限长限数量 */
function normalizeTags(input) {
  if (!Array.isArray(input)) return [];
  const seen = new Set();
  const out = [];
  for (const raw of input) {
    const tag = String(raw == null ? '' : raw).trim().replace(/^#+/, '').slice(0, MAX_TAG_LEN);
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    out.push(tag);
    if (out.length >= MAX_TAGS) break;
  }
  return out;
}

function normalizeTitle(input) {
  const title = String(input == null ? '' : input).trim().slice(0, MAX_TITLE);
  return title || '无标题笔记';
}

function normalizeContent(input) {
  return String(input == null ? '' : input).slice(0, MAX_CONTENT);
}

function fail(res, status, message) {
  return res.status(status).json({ error: message });
}

// ---------- 列表 ----------
router.get('/', requireUser, async (req, res, next) => {
  try {
    const { q = '', tag = '', view = 'all' } = req.query;
    const limit = Math.min(Number(req.query.limit) || 500, 1000);

    let query = req.db
      .from('notes')
      .select(LIST_FIELDS)
      .order('is_pinned', { ascending: false })
      .order('updated_at', { ascending: false })
      .limit(limit);

    if (view === 'pinned') query = query.eq('is_pinned', true);
    if (view === 'favorite') query = query.eq('is_favorite', true);
    if (tag) query = query.contains('tags', [tag]);

    const { data, error } = await query;
    if (error) return fail(res, 400, error.message);

    let notes = data || [];
    const keyword = String(q).trim().toLowerCase();
    if (keyword) {
      notes = notes.filter((n) => {
        const haystack = `${n.title}\n${n.content}\n${(n.tags || []).join(' ')}`.toLowerCase();
        return haystack.includes(keyword);
      });
    }

    res.json({ notes, total: notes.length });
  } catch (err) {
    next(err);
  }
});

// ---------- 新建 ----------
router.post('/', requireUser, async (req, res, next) => {
  try {
    const body = req.body || {};
    const payload = {
      title: normalizeTitle(body.title),
      content: normalizeContent(body.content),
      tags: normalizeTags(body.tags),
      is_pinned: Boolean(body.is_pinned),
      is_favorite: Boolean(body.is_favorite),
    };

    const { data, error } = await req.db.from('notes').insert(payload).select(LIST_FIELDS).single();
    if (error) return fail(res, 400, error.message);

    res.status(201).json({ note: data });
  } catch (err) {
    next(err);
  }
});

// ---------- 详情 ----------
router.get('/:id', requireUser, async (req, res, next) => {
  try {
    const { data, error } = await req.db
      .from('notes')
      .select(LIST_FIELDS)
      .eq('id', req.params.id)
      .maybeSingle();

    if (error) return fail(res, 400, error.message);
    if (!data) return fail(res, 404, '笔记不存在或无权访问');
    res.json({ note: data });
  } catch (err) {
    next(err);
  }
});

// ---------- 更新 ----------
router.patch('/:id', requireUser, async (req, res, next) => {
  try {
    const body = req.body || {};
    const patch = {};

    if ('title' in body) patch.title = normalizeTitle(body.title);
    if ('content' in body) patch.content = normalizeContent(body.content);
    if ('tags' in body) patch.tags = normalizeTags(body.tags);
    if ('is_pinned' in body) patch.is_pinned = Boolean(body.is_pinned);
    if ('is_favorite' in body) patch.is_favorite = Boolean(body.is_favorite);

    if (!Object.keys(patch).length) return fail(res, 400, '没有需要更新的字段');

    const { data, error } = await req.db
      .from('notes')
      .update(patch)
      .eq('id', req.params.id)
      .select(LIST_FIELDS)
      .maybeSingle();

    if (error) return fail(res, 400, error.message);
    if (!data) return fail(res, 404, '笔记不存在或无权访问');
    res.json({ note: data });
  } catch (err) {
    next(err);
  }
});

// ---------- 删除 ----------
router.delete('/:id', requireUser, async (req, res, next) => {
  try {
    const { data, error } = await req.db
      .from('notes')
      .delete()
      .eq('id', req.params.id)
      .select('id')
      .maybeSingle();

    if (error) return fail(res, 400, error.message);
    if (!data) return fail(res, 404, '笔记不存在或无权访问');
    res.json({ ok: true, id: data.id });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
