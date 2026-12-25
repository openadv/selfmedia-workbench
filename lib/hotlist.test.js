import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { onRequest } from '../functions/api/[[path]].js';
import { normalizeItems, fetchHotlists, parseVerdicts, HOT_SOURCES, resolveIsasToken, envDiagnostics } from './hotlist.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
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
const env = {
  DB: db, ACCESS_CODE: 't', ISAS_TOKEN: 'test-token',
  SPARK_API_KEY: 'spark-key', AGNES_API_KEY: 'agnes-key'
};

async function call(p, method = 'GET', body) {
  const res = await onRequest({
    request: new Request('https://workbench.example' + p, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Access-Code': 't' },
      body: body ? JSON.stringify(body) : undefined
    }),
    env
  });
  return { status: res.status, data: await res.json() };
}

const RAW = {
  '/resource/v1/douyin/top': { code: 200, data: [{ rank: 1, title: '抖音热榜甲', hot: '123', hot_value: '456', url: 'https://dy/1' }] },
  '/resource/v1/toutiao/top': { code: 200, data: [{ rank: 1, title: '头条热榜乙', tag: '社会', hot: '789', url: 'https://tt/1' }] },
  '/resource/v1/bilibili/search/top': { code: 200, data: [{ rank: 1, title: 'B站热榜丙', url: 'https://bili/1' }] },
  '/resource/v1/tencent/news/top': { code: 200, data: [{ ranking: 1, longtitle: '腾讯新闻丁', title: '', readCount: '999', url: 'https://qq/1' }] },
  '/resource/v1/news/163/hot': { code: 200, data: [{ rank: 1, title: '网易新闻戊', source: '网易', url: 'https://163/1' }] }
};

const origFetch = globalThis.fetch;
test.before(() => {
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (u.startsWith('https://api.istero.com')) {
      const p = u.replace('https://api.istero.com', '');
      return new Response(JSON.stringify(RAW[p] || { code: 500 }), { status: 200 });
    }
    if (u.includes('/chat/completions')) {
      const body = JSON.parse(opts.body);
      const system = body.messages.find(m => m.role === 'system')?.content || '';
      const user = body.messages.find(m => m.role === 'user')?.content || '';
      let content = '[]';
      if (system.includes('热榜条目当')) {
        const payload = JSON.parse(user.split('：\n')[1]);
        content = JSON.stringify(payload.map(x => x.platform === 'douyin' ? {
          id: x.id, verdict: 'fit', evidence: '面馆那口从早上没停过的锅',
          judgement: '我为什么没跟这条热榜', path: '反面教材我为什么没跟', reason: '能落回真实素材'
        } : {
          id: x.id, verdict: 'reference', evidence: '无真实落点', judgement: '',
          path: '仅参考', reason: '资讯榜传播案例'
        }));
      } else if (system.includes('从已入母体的视频裂变')) {
        content = JSON.stringify([{
          title: '同一判断换生活场景：下班路上的那一幕',
          evidence: '真实下班见闻', judgement: '没跟不是清高，是没有落点', note: '换场景'
        }]);
      } else if (system.includes('主动替这个账号筛出')) {
        content = JSON.stringify([{
          title: 'AI 主动筛出的选题', evidence: '面馆那口锅', judgement: '慢不是笨',
          source: 'material', note: '真实落点足'
        }]);
      } else if (system.includes('创作方向 + 完整逐字稿')) {
        content = '【创作方向】\n一句核心判断\n【逐字稿】\n我没跟这条热榜，因为手里没有一件真事撑得住。\n【审稿】\n三门槛都过。\n【封面文字】\n没跟｜不是清高｜大字报';
      }
      return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
    }
    return new Response('not found', { status: 404 });
  };
});
test.after(() => { globalThis.fetch = origFetch; });

test('五家热榜字段归一，腾讯用 longtitle / ranking', () => {
  assert.equal(HOT_SOURCES.length, 5);
  const dy = normalizeItems('douyin', RAW['/resource/v1/douyin/top']);
  assert.equal(dy[0].title, '抖音热榜甲');
  assert.equal(dy[0].hot, '456');
  const qq = normalizeItems('tencent', RAW['/resource/v1/tencent/news/top']);
  assert.equal(qq[0].title, '腾讯新闻丁');
  assert.equal(qq[0].rank, 1);
  assert.equal(qq[0].isNews, 1);
  const bili = normalizeItems('bilibili', RAW['/resource/v1/bilibili/search/top']);
  assert.equal(bili[0].hot, '');
});

test('串行拉取 + 429 退避 + 单源失败不阻塞', async () => {
  let calls = [];
  const res = await fetchHotlists({
    env: { ISAS_TOKEN: 'tok' },
    gap: 0,
    wait: async () => {},
    fetchImpl: async (url) => {
      calls.push(url);
      if (url.endsWith('/resource/v1/toutiao/top') && calls.length === 2) {
        return new Response('rate', { status: 429 });
      }
      const p = url.replace('https://api.istero.com', '');
      return new Response(JSON.stringify(RAW[p] || { code: 500 }), { status: 200 });
    }
  });
  assert.equal(res.configured, true);
  assert.equal(res.items.length, 5);
  assert.equal(res.sources.length, 5);
  assert.ok(res.sources.every(s => s.ok));
  assert.equal(calls.length, 6, '头条 429 后应重试一次');
});

test('AI 筛选结果解析容错代码围栏与坏 JSON', () => {
  const good = '```json\n[{"id":"a","verdict":"fit","evidence":"真实","judgement":"判断"}]\n```';
  const parsed = parseVerdicts(good);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].verdict, 'fit');
  assert.deepEqual(parseVerdicts('不是 JSON'), []);
});

test('端到端：拉热榜 → AI 筛选 → 入选题库 → 转创作项目 → 没跟记录', async () => {
  const boot0 = await call('/api/bootstrap');
  assert.equal(boot0.data.hotlist.configured, true);
  assert.deepEqual(boot0.data.topics, []);

  const hot = await call('/api/hotlist?refresh=1');
  assert.equal(hot.status, 200);
  assert.equal(hot.data.items.length, 5);
  assert.equal(hot.data.sources.filter(s => s.ok).length, 5);
  assert.equal(hot.data.fetchedAt.length > 0, true);

  const screened = await call('/api/hotlist/screen', 'POST', {});
  assert.equal(screened.status, 200);
  assert.equal(screened.data.screened, 5);
  assert.equal(screened.data.fit, 1);
  assert.equal(screened.data.added, 1, '过两关的热榜条目自动入选题库');
  assert.equal(screened.data.draftDone, 1, '自动写完方向与逐字稿');
  const fitItem = screened.data.state.items.find(i => i.verdict === 'pooled');
  assert.equal(fitItem.judgement, '我为什么没跟这条热榜');
  const autoTopic = (await call('/api/topics')).data.topics[0];
  assert.equal(autoTopic.draft_status, 'ready');
  assert.ok(autoTopic.angle && autoTopic.script && autoTopic.review);
  assert.equal(autoTopic.cover_texts.length, 1);

  const manual = await call('/api/topics', 'POST', { title: '自己想到的题', source: 'dialogue', evidence: '真实数字' });
  assert.equal(manual.status, 201);
  const manualTopic = (await call(`/api/topics/${manual.data.id}`)).data;
  assert.equal(manualTopic.draft_status, 'ready');

  const started = await call(`/api/topics/${autoTopic.id}/start`, 'POST', {});
  assert.equal(started.status, 201);
  assert.equal(started.data.title, fitItem.title);
  assert.equal(started.data.prefilled, true);
  const project = await call(`/api/projects/${started.data.projectId}`);
  assert.equal(project.data.source, 'hot');
  assert.equal(project.data.stage, 'script');
  assert.ok(project.data.script.includes('我没跟这条热榜'));

  const other = screened.data.state.items.find(i => i.platform === 'toutiao');
  await call('/api/hotlist/decision', 'POST', { id: other.id, action: 'skip', reason: '没有真实落点' });
  const boot = await call('/api/bootstrap');
  assert.equal(boot.data.topics.length, 2);
  assert.equal(boot.data.topics.find(t => t.id === autoTopic.id).status, 'used');
  assert.equal(boot.data.hotlist.items.filter(i => i.verdict === 'skipped').length, 1);
});

test('母体裂变：仅对诊断判定够格的视频生成新选题', async () => {
  const empty = await call('/api/topics/mother', 'POST', {});
  assert.equal(empty.status, 400);
  const t = new Date().toISOString();
  sqlite.prepare('INSERT INTO contents (id, title, platform, publish_at, status, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run('m1', '已入母体的那期', 'douyin', t, 'published', '', t, t);
  const report = { mother: { qualified: true, reason: '完播率高于基线 1.8 倍' }, actions: ['开头再短一点'], issues: [] };
  sqlite.prepare('INSERT INTO snapshots (id, content_id, platform, filled_at, data_age_minutes, window, metrics_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run('s1', 'm1', 'douyin', t, 180, '0-2h', '{"views":9000}', t);
  sqlite.prepare('INSERT INTO diagnoses (id, snapshot_id, content_id, report_json, created_at) VALUES (?, ?, ?, ?, ?)')
    .run('d1', 's1', 'm1', JSON.stringify(report), t);
  const r = await call('/api/topics/mother', 'POST', {});
  assert.equal(r.status, 201);
  assert.equal(r.data.created.length, 1);
  const boot = await call('/api/bootstrap');
  assert.equal(boot.data.topics.find(t => t.id === r.data.created[0].id).source, 'mother');
});

test('resolveIsasToken 支持别名、去引号与 trim', () => {
  assert.deepEqual(resolveIsasToken({ ISAS_TOKEN: '  abc  ' }), { token: 'abc', key: 'ISAS_TOKEN' });
  assert.deepEqual(resolveIsasToken({ ISAS_TOKEN: '"abc"' }), { token: 'abc', key: 'ISAS_TOKEN' });
  assert.deepEqual(resolveIsasToken({ ISAS_API_TOKEN: 'xyz' }), { token: 'xyz', key: 'ISAS_API_TOKEN' });
  assert.equal(resolveIsasToken({ ISAS_TOKEN: '   ' }).token, '');
  assert.equal(resolveIsasToken({}).token, '');
});

test('envDiagnostics 只暴露变量名与布尔状态，不泄露值', () => {
  const d = envDiagnostics({ DB: {}, ISAS_TOKEN: 'secret-value', AGNES_API_KEY: 'k' });
  assert.equal(d.isas, true);
  assert.equal(d.isasKey, 'ISAS_TOKEN');
  assert.equal(d.agnes, true);
  assert.equal(d.d1, true);
  assert.ok(d.keys.includes('ISAS_TOKEN'));
  assert.ok(!JSON.stringify(d).includes('secret-value'));
});

test('GET /api/env-check 返回后端可见变量体检', async () => {
  const r = await call('/api/env-check');
  assert.equal(r.status, 200);
  assert.equal(r.data.isas, true);
  assert.ok(Array.isArray(r.data.keys));
  assert.ok(r.data.keys.includes('ISAS_TOKEN'));
  assert.ok(!JSON.stringify(r.data).includes('test-token'));
});

test('POST /api/cover/generate 调 Agnes 免费图像模型返回底图', async () => {
  const orig = globalThis.fetch;
  globalThis.fetch = async (u) => {
    if (String(u).includes('/images/generations')) {
      return new Response(JSON.stringify({ data: [{ b64_json: 'QUJD', url: null }] }), { status: 200 });
    }
    throw new Error('unexpected fetch: ' + u);
  };
  try {
    const r = await call('/api/cover/generate', 'POST', { title: '我是如何做自媒体的', subtitle: '第一条', ratio: '3:4' });
    assert.equal(r.status, 200);
    assert.equal(r.data.image, 'data:image/png;base64,QUJD');
    assert.equal(r.data.model, 'agnes-image-2.5-flash');
    assert.ok(r.data.prompt.includes('严禁'));
  } finally { globalThis.fetch = orig; }
});

test('POST /api/cover/generate 横版左文右图按竖版底图生成（适配右侧竖长画面卡片）', async () => {
  const orig = globalThis.fetch;
  let sent = null;
  globalThis.fetch = async (u, o) => {
    if (String(u).includes('/images/generations')) {
      sent = JSON.parse(o.body);
      return new Response(JSON.stringify({ data: [{ b64_json: 'QUJD', url: null }] }), { status: 200 });
    }
    throw new Error('unexpected fetch: ' + u);
  };
  try {
    const r = await call('/api/cover/generate', 'POST', { title: '横版标题', ratio: '4:3', template: 'left' });
    assert.equal(r.status, 200);
    assert.equal(sent.ratio, '3:4');
    assert.equal(r.data.canvasRatio, '4:3');
    assert.ok(r.data.prompt.includes('左侧'));
  } finally { globalThis.fetch = orig; }
});

test('ISAS_TOKEN 变量在但值为空白时 configured=false（可区分「值为空」与「没注入」）', async () => {
  const orig = globalThis.fetch;
  globalThis.fetch = async () => new Response('{}', { status: 500 });
  try {
    const res = await onRequest({
      request: new Request('https://workbench.example/api/hotlist', { headers: { 'X-Access-Code': 't' } }),
      env: { ...env, ISAS_TOKEN: '   ' }
    });
    const data = await res.json();
    assert.equal(data.configured, false);
  } finally { globalThis.fetch = orig; }
});

test('环境变量读不到时，用设置页存入 D1 的 isas_token 兜底生效', async () => {
  const orig = globalThis.fetch;
  globalThis.fetch = async () => new Response('{}', { status: 500 });
  const noTok = { ...env, ISAS_TOKEN: '' };
  try {
    const put = await onRequest({
      request: new Request('https://workbench.example/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'X-Access-Code': 't' },
        body: JSON.stringify({ isas_token: 'db-token-123' })
      }),
      env: noTok
    });
    assert.equal(put.status, 200);
    const h = await onRequest({ request: new Request('https://workbench.example/api/hotlist', { headers: { 'X-Access-Code': 't' } }), env: noTok });
    const data = await h.json();
    assert.equal(data.configured, true);
    // bootstrap 里也要能看到 isas 已就绪，并标注来自数据库
    const boot = await onRequest({ request: new Request('https://workbench.example/api/bootstrap', { headers: { 'X-Access-Code': 't' } }), env: noTok });
    const bd = await boot.json();
    assert.equal(bd.aiStatus.isas, true);
    assert.equal(bd.aiStatus.isasFromDb, true);
  } finally {
    globalThis.fetch = orig;
    sqlite.prepare("DELETE FROM settings WHERE key = 'isas_token'").run();
  }
});

test('PUT /api/settings 保存模型优先级并回显', async () => {
  const put = await onRequest({
    request: new Request('https://workbench.example/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-Access-Code': 't' },
      body: JSON.stringify({ ai_prefer: 'spark' })
    }),
    env
  });
  const data = await put.json();
  assert.equal(data.prefer, 'spark');
});
