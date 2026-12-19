/**
 * 鉴权代理接口
 * 浏览器不直接连接 Supabase（避免跨域与网络不稳定），
 * 由 Node.js 后端代调用 Supabase Auth，只把令牌返回给前端。
 *
 *  POST /api/auth/signup   { email, password }
 *  POST /api/auth/login    { email, password }
 *  POST /api/auth/refresh  { refresh_token }
 *  POST /api/auth/logout   头部带 Bearer token
 *  GET  /api/auth/me       头部带 Bearer token
 */
const express = require('express');
const { anonClient } = require('../supabase');

const router = express.Router();

const MESSAGES = [
  ['Invalid login credentials', '邮箱或密码不正确'],
  ['User already registered', '这个邮箱已经注册过了，请直接登录'],
  ['Password should be at least 6 characters', '密码至少 6 位'],
  ['Email not confirmed', '邮箱还没有验证，请先到邮箱点击确认链接'],
  ['Email address', '邮箱格式不正确（请用 QQ / 163 / Gmail 等常见邮箱）'],
  ['Signups not allowed', '当前项目关闭了注册，请到 Supabase 后台开启'],
  ['over_email_send_rate_limit', '发送太频繁，请稍后再试'],
];

function translate(message) {
  const hit = MESSAGES.find(([key]) => String(message).includes(key));
  return hit ? hit[1] : message;
}

function packSession(session) {
  if (!session) return null;
  return {
    access_token: session.access_token,
    refresh_token: session.refresh_token,
    expires_at: session.expires_at,
    user: {
      id: session.user.id,
      email: session.user.email,
      created_at: session.user.created_at,
    },
  };
}

function readCredentials(body) {
  const email = String((body && body.email) || '').trim().toLowerCase();
  const password = String((body && body.password) || '');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return { error: '请填写正确的邮箱地址' };
  if (password.length < 6) return { error: '密码至少 6 位' };
  return { email, password };
}

router.post('/signup', async (req, res, next) => {
  try {
    const { email, password, error } = readCredentials(req.body);
    if (error) return res.status(400).json({ error });

    const { data, error: authError } = await anonClient().auth.signUp({ email, password });
    if (authError) return res.status(400).json({ error: translate(authError.message) });

    // 项目关闭了邮箱验证时会直接返回 session
    if (!data.session) {
      return res.status(200).json({ needConfirm: true, error: '注册成功，但该项目要求邮箱验证，请到邮箱确认后再登录' });
    }
    return res.status(201).json({ session: packSession(data.session) });
  } catch (err) {
    next(err);
  }
});

router.post('/login', async (req, res, next) => {
  try {
    const { email, password, error } = readCredentials(req.body);
    if (error) return res.status(400).json({ error });

    const { data, error: authError } = await anonClient().auth.signInWithPassword({ email, password });
    if (authError) return res.status(400).json({ error: translate(authError.message) });

    return res.json({ session: packSession(data.session) });
  } catch (err) {
    next(err);
  }
});

router.post('/refresh', async (req, res, next) => {
  try {
    const refreshToken = String((req.body && req.body.refresh_token) || '').trim();
    if (!refreshToken) return res.status(400).json({ error: '缺少 refresh_token' });

    const { data, error } = await anonClient().auth.refreshSession({ refresh_token: refreshToken });
    if (error || !data.session) {
      return res.status(401).json({ error: '登录已过期，请重新登录' });
    }
    return res.json({ session: packSession(data.session) });
  } catch (err) {
    next(err);
  }
});

router.post('/logout', async (req, res) => {
  const header = req.headers.authorization || '';
  const token = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : '';
  if (token) {
    try {
      // 让 Supabase 主动吊销该 access_token 对应的会话
      await fetch(`${process.env.SUPABASE_URL.replace(/\/+$/, '')}/auth/v1/logout`, {
        method: 'POST',
        headers: {
          apikey: process.env.SUPABASE_ANON_KEY,
          Authorization: `Bearer ${token}`,
        },
      });
    } catch (_) { /* 服务不可达时忽略，前端依旧会清掉本地令牌 */ }
  }
  res.json({ ok: true });
});

router.get('/me', async (req, res, next) => {
  try {
    const header = req.headers.authorization || '';
    const token = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : '';
    if (!token) return res.status(401).json({ error: '未登录' });

    const { data, error } = await anonClient().auth.getUser(token);
    if (error || !data.user) return res.status(401).json({ error: '登录已过期，请重新登录' });

    return res.json({ user: { id: data.user.id, email: data.user.email, created_at: data.user.created_at } });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
