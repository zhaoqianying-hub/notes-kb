/**
 * 墨记 · 个人笔记知识库
 * 本地开发入口：node server.js
 */
require('dotenv').config();

const app = require('./src/app');

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log('');
  console.log('  墨记 · 个人笔记知识库');
  console.log(`  本地地址：http://localhost:${PORT}`);
  console.log(`  Supabase：${process.env.SUPABASE_URL ? '已配置' : '未配置（请先填写 .env）'}`);
  console.log('');
});
