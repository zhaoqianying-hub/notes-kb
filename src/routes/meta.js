/**
 * 元数据接口：标签云、统计面板
 *  GET /api/tags   每个标签及其笔记数
 *  GET /api/stats  笔记总数 / 总字数 / 标签数 / 收藏数
 */
const express = require('express');
const { requireUser } = require('../middleware/auth');

const router = express.Router();

router.get('/tags', requireUser, async (req, res, next) => {
  try {
    const { data, error } = await req.db.from('notes').select('tags');
    if (error) return res.status(400).json({ error: error.message });

    const counter = new Map();
    for (const row of data || []) {
      for (const tag of row.tags || []) {
        counter.set(tag, (counter.get(tag) || 0) + 1);
      }
    }

    const tags = [...counter.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh-CN'));

    res.json({ tags });
  } catch (err) {
    next(err);
  }
});

router.get('/stats', requireUser, async (req, res, next) => {
  try {
    const { data, error } = await req.db.from('notes').select('content,tags,is_favorite,is_pinned');
    if (error) return res.status(400).json({ error: error.message });

    const rows = data || [];
    const tagSet = new Set();
    let words = 0;

    for (const row of rows) {
      words += (row.content || '').replace(/\s/g, '').length;
      (row.tags || []).forEach((t) => tagSet.add(t));
    }

    res.json({
      notes: rows.length,
      words,
      tags: tagSet.size,
      favorites: rows.filter((r) => r.is_favorite).length,
      pinned: rows.filter((r) => r.is_pinned).length,
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
