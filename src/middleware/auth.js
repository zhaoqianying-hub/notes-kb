/**
 * 身份校验中间件
 * 前端登录后把 supabase 的 access_token 放进 Authorization 头，
 * 后端用它向 Supabase 校验用户，并创建一个“带身份”的数据库客户端。
 */
const { anonClient, userClient } = require('../supabase');

async function requireUser(req, res, next) {
  try {
    const header = req.headers.authorization || '';
    const token = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : '';

    if (!token) {
      return res.status(401).json({ error: '未登录，请先登录后再操作' });
    }

    const { data, error } = await anonClient().auth.getUser(token);
    if (error || !data || !data.user) {
      return res.status(401).json({ error: '登录状态已失效，请重新登录' });
    }

    req.user = data.user;
    req.db = userClient(token);
    return next();
  } catch (err) {
    return next(err);
  }
}

module.exports = { requireUser };
