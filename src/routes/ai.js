/**
 * AI 辅助接口（可选能力）
 *  POST /api/ai/summary  { id }  或  { title, content }
 *  → 生成摘要 + 标签建议，兼容任何 OpenAI 协议的大模型服务
 *
 *  环境变量：AI_BASE_URL / AI_API_KEY / AI_MODEL
 *  未配置 AI_API_KEY 时接口返回 503，前端会自动隐藏该按钮。
 */
const express = require('express');
const { requireUser } = require('../middleware/auth');

const router = express.Router();

const AI_BASE_URL = (process.env.AI_BASE_URL || 'https://api.deepseek.com/v1').replace(/\/+$/, '');
const AI_MODEL = process.env.AI_MODEL || 'deepseek-chat';
const AI_TIMEOUT = 30000;

const SYSTEM_PROMPT = [
  '你是一位严谨的中文笔记整理助手。',
  '请阅读用户提供的笔记，提炼要点并给出标签。',
  '只输出一个 JSON 对象，格式为：',
  '{"summary":"120 字以内的中文摘要","tags":["标签1","标签2","标签3"]}',
  '标签要求：3 到 5 个，每个 2 到 6 个字，是名词或名词短语，不要带 # 号。',
  '不要输出 JSON 之外的任何文字。',
].join('\n');

function extractJson(text) {
  if (!text) return null;
  const cleaned = String(text).replace(/```json/gi, '').replace(/```/g, '').trim();
  try {
    return JSON.parse(cleaned);
  } catch (_) {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1));
      } catch (__) {
        return null;
      }
    }
    return null;
  }
}

router.get('/status', (req, res) => {
  res.json({ enabled: Boolean(process.env.AI_API_KEY), model: process.env.AI_API_KEY ? AI_MODEL : null });
});

router.post('/summary', requireUser, async (req, res, next) => {
  try {
    if (!process.env.AI_API_KEY) {
      return res.status(503).json({ error: '未配置 AI_API_KEY，AI 摘要功能未启用' });
    }

    const { id, title: rawTitle, content: rawContent } = req.body || {};
    let title = String(rawTitle || '').trim();
    let content = String(rawContent || '').trim();

    if (id) {
      const { data, error } = await req.db
        .from('notes')
        .select('title,content')
        .eq('id', id)
        .maybeSingle();
      if (error) return res.status(400).json({ error: error.message });
      if (!data) return res.status(404).json({ error: '笔记不存在或无权访问' });
      title = data.title;
      content = data.content;
    }

    if (!content) return res.status(400).json({ error: '笔记内容为空，无法生成摘要' });

    const userPrompt = `标题：${title || '无'}\n\n正文：\n${content.slice(0, 6000)}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), AI_TIMEOUT);

    let upstream;
    try {
      upstream = await fetch(`${AI_BASE_URL}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${process.env.AI_API_KEY}`,
        },
        body: JSON.stringify({
          model: AI_MODEL,
          temperature: 0.3,
          messages: [
            { role: 'system', content: SYSTEM_PROMPT },
            { role: 'user', content: userPrompt },
          ],
        }),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }

    if (!upstream.ok) {
      const detail = await upstream.text().catch(() => '');
      return res.status(502).json({
        error: `大模型接口返回 ${upstream.status}`,
        detail: detail.slice(0, 300),
      });
    }

    const payload = await upstream.json();
    const text = payload?.choices?.[0]?.message?.content || '';
    const parsed = extractJson(text);

    if (!parsed) {
      return res.status(502).json({ error: '大模型返回内容无法解析为 JSON', raw: String(text).slice(0, 300) });
    }

    res.json({
      summary: String(parsed.summary || '').trim(),
      tags: Array.isArray(parsed.tags)
        ? parsed.tags.map((t) => String(t).replace(/^#+/, '').trim()).filter(Boolean).slice(0, 5)
        : [],
      model: AI_MODEL,
    });
  } catch (err) {
    if (err.name === 'AbortError') return res.status(504).json({ error: '大模型响应超时，请稍后重试' });
    next(err);
  }
});

module.exports = router;
