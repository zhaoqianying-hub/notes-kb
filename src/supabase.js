/**
 * Supabase 客户端工厂
 * 后端只使用 publishable / anon key，真正的数据权限由数据库的 RLS 策略控制；
 * 用户身份通过请求头里的 access_token 传递给 PostgREST。
 */
const { createClient } = require('@supabase/supabase-js');

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_ANON_KEY;

function assertConfigured() {
  if (!SUPABASE_URL || !SUPABASE_KEY) {
    const err = new Error('服务端未配置 SUPABASE_URL / SUPABASE_ANON_KEY');
    err.status = 500;
    throw err;
  }
}

/** 匿名客户端：只用来校验用户 token */
function anonClient() {
  assertConfigured();
  return createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

/** 带用户身份的客户端：所有读写都会走 RLS */
function userClient(accessToken) {
  assertConfigured();
  return createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
}

module.exports = { anonClient, userClient };
