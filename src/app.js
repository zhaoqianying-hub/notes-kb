/**
 * Express 应用装配
 * - 静态页面（public/）
 * - /api/health 健康检查
 * - /api/notes  笔记增删改查
 * - /api/tags   标签统计
 * - /api/stats  数据统计
 * - /api/ai     可选：AI 摘要与标签建议
 */
const path = require('path');
const express = require('express');

const authRouter = require('./routes/auth');
const notesRouter = require('./routes/notes');
const metaRouter = require('./routes/meta');
const aiRouter = require('./routes/ai');

const app = express();

app.disable('x-powered-by');
app.use(express.json({ limit: '2mb' }));

// ---------- 健康检查 ----------
app.get('/api/health', (req, res) => {
  const supabaseReady = Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_ANON_KEY);
  res.json({
    ok: true,
    service: 'notes-kb',
    supabase: supabaseReady,
    ai: Boolean(process.env.AI_API_KEY),
    time: new Date().toISOString(),
  });
});

// ---------- 前端运行时配置 ----------
// 浏览器只需要知道「AI 功能开没开」，Supabase 的连接由后端持有，不暴露给前端。
app.get('/api/config', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ aiEnabled: Boolean(process.env.AI_API_KEY) });
});

// ---------- 业务接口 ----------
app.use('/api/auth', authRouter);
app.use('/api/notes', notesRouter);
app.use('/api', metaRouter);
app.use('/api/ai', aiRouter);

// ---------- 静态资源 ----------
app.use(express.static(path.join(__dirname, '..', 'public'), { extensions: ['html'] }));

// SPA 兜底：非 /api 的路径回首页
app.get(/^\/(?!api\/).*/, (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
});

// ---------- 404 / 错误处理 ----------
app.use('/api', (req, res) => {
  res.status(404).json({ error: `接口不存在：${req.method} ${req.originalUrl}` });
});

app.use((err, req, res, next) => {
  console.error('[server error]', err);
  res.status(err.status || 500).json({ error: err.message || '服务器内部错误' });
});

module.exports = app;
