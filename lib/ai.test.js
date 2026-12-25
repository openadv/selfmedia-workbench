// 创作闭环与 AI 路由验证：真实 schema.sql + Node SQLite 模拟 D1 + mock fetch
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { onRequest } from '../functions/api/[[path]].js';
import { routeModel, buildSystemPrompt, modelStatus, callAI, setAiPrefer, __setAiSleep } from './ai.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('模型路由：轻任务走星火、重任务走 Agnes，任一缺失自动回退', () => {
  const both = { SPARK_API_KEY: 's', AGNES_API_KEY: 'a' };
  assert.equal(routeModel('topic', both).id, 'spark');
  assert.equal(routeModel('cover', both).id, 'spark');
  assert.equal(routeModel('script', both).id, 'agnes');
  assert.equal(routeModel('review', both).id, 'agnes');
  assert.equal(routeModel('script', { SPARK_API_KEY: 's' }).id, 'spark');
  assert.equal(routeModel('topic', { AGNES_API_KEY: 'a' }).id, 'agnes');
  assert.equal(routeModel('script', {}), null);
  assert.equal(routeModel('topic', both).baseUrl, 'https://spark-api-open.xf-yun.com/v1');
  assert.equal(routeModel('topic', both).model, 'lite');
  assert.equal(routeModel('script', both).baseUrl, 'https://api.agnes-ai.cn/v1');
  assert.equal(routeModel('script', both).model, 'agnes-3.0-flash');
  assert.equal(modelStatus({}).agnesBaseUrl, 'https://api.agnes-ai.cn/v1');
  assert.deepEqual({ spark: modelStatus({}).spark, agnes: modelStatus({}).agnes }, { spark: false, agnes: false });
});

test('Spark Lite 上下文超限时自动切换 Agnes', async () => {
  const urls = [];
  globalThis.fetch = async (url) => {
    urls.push(url);
    return new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), { status: 200 });
  };
  const res = await callAI({
    env: { SPARK_API_KEY: 's', AGNES_API_KEY: 'a' },
    stage: 'topic',
    messages: [{ role: 'user', content: '字'.repeat(10000) }]
  });
  assert.equal(res.model, 'Agnes 3.0-flash');
  assert.equal(urls[0], 'https://api.agnes-ai.cn/v1/chat/completions');
});

test('系统提示词挂载判据、档案与素材', () => {
  const p = buildSystemPrompt('script', { criteria: '三道门槛', about: '本科在读', fingerprint: '倒装句', corpus: '原文一' }, [{ kind: 'fact', text: '3 小时 260 播放', source: '抖音后台' }]);
  assert.ok(p.includes('三道门槛'));
  assert.ok(p.includes('本科在读'));
  assert.ok(p.includes('倒装句'));
  assert.ok(p.includes('原文一'));
  assert.ok(p.includes('3 小时 260 播放'));
  assert.ok(p.includes('4.7 字/秒'));
});

test('创作闭环：素材 → 项目 → 对话存档 → 版本 → 封面文字 → 档案保存', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(path.join(root, 'schema.sql'), 'utf8'));
  const db = {
    prepare(sql) {
      const stmt = sqlite.prepare(sql);
      const make = (args) => ({
        async all() { return { results: stmt.all(...args) }; },
        async first() { return stmt.get(...args) || null; },
        async run() { return stmt.run(...args); }
      });
      return { ...make([]), bind(...args) { return make(args); } };
    }
  };
  const env = { DB: db, ACCESS_CODE: 'c', AGNES_API_KEY: 'a', SPARK_API_KEY: 's' };
  const calls = [];
  globalThis.fetch = async (url, opts) => {
    const body = JSON.parse(opts.body);
    calls.push({ url, model: body.model, system: body.messages[0].content });
    return new Response(JSON.stringify({ choices: [{ message: { content: 'AI 生成的产物内容' } }] }), { status: 200 });
  };
  async function call(p, method = 'GET', body) {
    const res = await onRequest({
      request: new Request('https://workbench.example' + p, {
        method, headers: { 'Content-Type': 'application/json', 'X-Access-Code': 'c' },
        body: body ? JSON.stringify(body) : undefined
      }), env
    });
    return { status: res.status, data: await res.json() };
  }

  const note = await call('/api/notes', 'POST', { kind: 'fact', text: '3 小时 260 播放', source: '抖音后台' });
  assert.equal(note.status, 201);

  const proj = await call('/api/projects', 'POST', { title: '开头失手那期', source: 'material' });
  assert.equal(proj.status, 201);

  const ai1 = await call(`/api/projects/${proj.data.id}/ai`, 'POST', { stage: 'script', message: '写逐字稿' });
  assert.equal(ai1.status, 200);
  assert.equal(ai1.data.model, 'Agnes 3.0-flash');
  assert.ok(calls[0].system.includes('3 小时 260 播放'));

  const ai2 = await call(`/api/projects/${proj.data.id}/ai`, 'POST', { stage: 'cover', message: '给封面文字' });
  assert.equal(ai2.status, 200);
  assert.equal(ai2.data.model, '讯飞星火 Spark Lite');

  const detail = await call(`/api/projects/${proj.data.id}`);
  assert.equal(detail.data.script, 'AI 生成的产物内容');
  assert.equal(detail.data.cover_texts.length, 1);
  assert.equal(detail.data.chats.length, 4);
  assert.equal(detail.data.versions.length, 2);

  const boot = await call('/api/bootstrap');
  assert.equal(boot.data.notes.length, 1);
  assert.equal(boot.data.projects.length, 1);
  assert.equal(boot.data.aiStatus.agnes, true);
  assert.equal(boot.data.aiStatus.spark, true);

  await call('/api/profile', 'PUT', { about: '网络与新媒体本科在读' });
  const boot2 = await call('/api/bootstrap');
  assert.equal(boot2.data.profile.about, '网络与新媒体本科在读');
  assert.ok(boot2.data.profile.criteria.includes('三道门槛'));

  await call('/api/notes/' + note.data.id, 'DELETE');
  await call('/api/projects/' + proj.data.id, 'DELETE');
  const boot3 = await call('/api/bootstrap');
  assert.equal(boot3.data.notes.length, 0);
  assert.equal(boot3.data.projects.length, 0);
});

test('ensureSchema 自动建表：即使数据库只执行旧版建表语句也能跑通新接口', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync(path.join(root, 'schema.sql'), 'utf8').split('CREATE TABLE IF NOT EXISTS notes')[0]);
  const db = {
    prepare(sql) {
      const stmt = sqlite.prepare(sql);
      const make = (args) => ({
        async all() { return { results: stmt.all(...args) }; },
        async first() { return stmt.get(...args) || null; },
        async run() { return stmt.run(...args); }
      });
      return { ...make([]), bind(...args) { return make(args); } };
    }
  };
  const res = await onRequest({ request: new Request('https://workbench.example/api/bootstrap'), env: { DB: db } });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.deepEqual(data.notes, []);
  assert.deepEqual(data.projects, []);
});

test('首选模型 1015 限流时自动切换到另一家', async () => {
  __setAiSleep(async () => {});
  const urls = [];
  globalThis.fetch = async (url) => {
    urls.push(String(url));
    if (String(url).includes('agnes-ai.cn')) {
      return new Response(JSON.stringify({ error: { message: 'error code: 1015' } }), { status: 429 });
    }
    return new Response(JSON.stringify({ choices: [{ message: { content: 'spark ok' } }] }), { status: 200 });
  };
  const res = await callAI({
    env: { SPARK_API_KEY: 's', AGNES_API_KEY: 'a' },
    stage: 'script',
    messages: [{ role: 'user', content: '写一段' }]
  });
  assert.equal(res.model, '讯飞星火 Spark Lite');
  assert.equal(res.fallback, true);
  assert.equal(res.fallbackFrom, 'Agnes 3.0-flash');
  assert.ok(urls.some(u => u.includes('agnes-ai.cn')));
  assert.ok(urls.some(u => u.includes('spark-api-open')));
});

test('手动优先级可切换：优先 Spark 时重任务也先走 Spark', () => {
  const both = { SPARK_API_KEY: 's', AGNES_API_KEY: 'a' };
  setAiPrefer('spark');
  assert.equal(routeModel('script', both).id, 'spark');
  setAiPrefer('agnes');
  assert.equal(routeModel('topic', both).id, 'agnes');
  setAiPrefer('auto');
  assert.equal(routeModel('script', both).id, 'agnes');
  assert.equal(routeModel('topic', both).id, 'spark');
});

test('两家都失败时错误信息列出两家，不假装成功', async () => {
  __setAiSleep(async () => {});
  globalThis.fetch = async () => new Response(JSON.stringify({ error: { message: 'error code: 1015' } }), { status: 429 });
  await assert.rejects(
    () => callAI({ env: { SPARK_API_KEY: 's', AGNES_API_KEY: 'a' }, stage: 'script', messages: [{ role: 'user', content: '写一段' }] }),
    (e) => /两家模型都不可用/.test(e.message) && /Agnes/.test(e.message) && /Spark/.test(e.message)
  );
  setAiPrefer('auto');
});
