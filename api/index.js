/**
 * Vercel Serverless 入口
 * 所有 /api/* 请求都会重写到这个函数（见 vercel.json）
 */
const app = require('../src/app');

module.exports = app;
