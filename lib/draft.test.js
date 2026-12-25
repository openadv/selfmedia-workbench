import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { onRequest } from '../functions/api/[[path]].js';
import { parseDraft, parseRevision, parseTopicList, scriptStats, parseCoverSpec, firstCover, formatCoverSpec, patchSentence } from './draft.js';

// 故意只建 V1 的老表，验证 ensureSchema 能补上新列
const sqlite = new DatabaseSync(':memory:');
sqlite.exec(`
CREATE TABLE platforms (id TEXT PRIMARY KEY, name TEXT NOT NULL, fields_json TEXT NOT NULL DEFAULT '[]', followers INTEGER NOT NULL DEFAULT 0, total_likes INTEGER NOT NULL DEFAULT 0, overview_updated_at TEXT, updated_at TEXT NOT NULL);
CREATE TABLE contents (id TEXT PRIMARY KEY, title TEXT NOT NULL, platform TEXT NOT NULL, publish_at TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'published', note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE snapshots (id TEXT PRIMARY KEY, content_id TEXT NOT NULL, platform TEXT NOT NULL, filled_at TEXT NOT NULL, data_age_minutes INTEGER NOT NULL, window TEXT NOT NULL, metrics_json TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE diagnoses (id TEXT PRIMARY KEY, snapshot_id TEXT NOT NULL, content_id TEXT NOT NULL, report_json TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE topics (id TEXT PRIMARY KEY, title TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'dialogue', status TEXT NOT NULL DEFAULT 'pooled', evidence TEXT NOT NULL DEFAULT '', judgement TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', platform TEXT NOT NULL DEFAULT '', hot_id TEXT NOT NULL DEFAULT '', project_id TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
`);
sqlite.exec(`INSERT OR IGNORE INTO platforms (id, name, fields_json, updated_at) VALUES
('douyin', '抖音', '[{"key":"views","label":"播放量","type":"int"},{"key":"likes","label":"点赞","type":"int"},{"key":"favorites","label":"收藏","type":"int"},{"key":"comments","label":"评论","type":"int"},{"key":"bounce2s","label":"2s 跳出率","type":"pct"},{"key":"finish5s","label":"5s 完播率","type":"pct"},{"key":"completion","label":"完播率","type":"pct"},{"key":"avg_duration","label":"平均播放时长","type":"sec"},{"key":"economic_views_ratio","label":"经济播放占比","type":"pct"},{"key":"followers_gained","label":"吸粉量","type":"int"}]', '2026-12-24T00:00:00.000Z');`);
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
const env = { DB: db, ACCESS_CODE: 't', AGNES_API_KEY: 'agnes-key', SPARK_API_KEY: 'spark-key' };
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

const origFetch = globalThis.fetch;
const REVISE_TEXT = `【变更说明】
换成我真实经历的那句，去掉教学腔
【选题】
我在面馆门口站了三分钟
【真实落点】
面馆老板早上没停过的那口锅
【要逼出的判断】
站住不是犹豫，是手里有真事
【创作方向】
一句核心判断：站住不是犹豫，是手里有真事。三层：事→因→理。
【逐字稿】
我在面馆门口站了三分钟。
不是没想好，是那口锅从早上没停过。
【审稿】
三道门槛过，九条软检查过八条。
【封面文字】
站了三分钟｜不是没想好，是有真事｜底部横条｜9:16
备选封面｜第二组｜居中留白｜3:4`;
const DRAFT_TEXT = `【创作方向】
一句核心判断：慢不是笨，是手里没真事。
【逐字稿】
我没跟今天的热榜。
不是清高，是翻了一圈，手里没有一件真事撑得住。
【审稿】
三道门槛都过；第一句可以直接扔判断，更利落。
【封面文字】
没跟｜不是清高，是没有落点｜大字报
一条没跟的热榜｜我为什么没碰｜居中留白`;
const DEEP_JSON = JSON.stringify({
  verdict: '2s 跳出比基线高 8 个百分点，开头没接住人，后面再好也进不了推荐池',
  whyGood: [{ evidence: '完播率 32%（基线 22.5%）', why: '中段结构撑住了', keep: '保留三段式' }],
  whyBad: [{ evidence: '2s 跳出率 36.4%（基线 28.4%）', why: '第一句铺垫太久', stage: '开头' }],
  fixes: [{ evidence: '2s 跳出率 36.4%', cause: '第一句交代背景', locate: '我在面馆门口站了三分钟。', rewrite: '面馆那口锅从早上没停过。', prevent: '第一句直接扔数字或动作，不铺垫', scope: 'voice' }],
  mother: { qualified: true, reusable: ['第一句直接扔动作'], splits: [{ title: '我在面馆站了三分钟', evidence: '完播率高', judgement: '站住不是犹豫' }], gap: '' }
});
let lastSystem = '';
test.before(() => {
  globalThis.fetch = async (url, opts = {}) => {
    if (!String(url).includes('/chat/completions')) return new Response('not found', { status: 404 });
    const body = JSON.parse(opts.body);
    const system = body.messages.find(m => m.role === 'system')?.content || '';
    lastSystem = system;
    let content = '[]';
    if (system.includes('做一次能直接指导下一条的复盘')) {
      content = DEEP_JSON;
    } else if (system.includes('从指定源头改起')) {
      content = REVISE_TEXT;
    } else if (system.includes('主动替这个账号筛出')) {
      content = JSON.stringify([
        { title: '我为什么没跟今天的热榜', evidence: '面馆那口从早上没停过的锅', judgement: '没跟不是清高，是没有落点', source: 'hot', note: '真实落点足' },
        { title: '下班路上的那句对话', evidence: '公交上听见的一句话', judgement: '生活不需要结论', source: 'material', note: '闲话型补位' },
        { title: '第三个排队选题', evidence: '真实经历', judgement: '判断三', source: 'dialogue', note: '待补成稿' }
      ]);
    } else if (system.includes('创作方向 + 完整逐字稿')) {
      content = DRAFT_TEXT;
    }
    return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
  };
});
test.after(() => { globalThis.fetch = origFetch; });

test('四段标记解析与字数统计', () => {
  const d = parseDraft(DRAFT_TEXT);
  assert.ok(d.angle.includes('慢不是笨'));
  assert.ok(d.script.includes('我没跟今天的热榜'));
  assert.ok(d.review.includes('三道门槛'));
  assert.equal(d.cover.split('\n').length, 2);
  assert.equal(parseDraft('没有标记的文本'), null);
  assert.equal(parseTopicList('```json\n[{"title":"A"}]\n```').length, 1);
  assert.deepEqual(scriptStats('我 没 跟'), { chars: 3, seconds: 1 });
});

test('端到端：AI 主动出题 → 自动成稿 → 点开看完整稿 → 转创作预填', async () => {
  const boot0 = await call('/api/bootstrap');
  assert.equal(boot0.status, 200);
  assert.deepEqual(boot0.data.topics, []);

  const auto = await call('/api/topics/auto', 'POST', {});
  assert.equal(auto.status, 201);
  assert.equal(auto.data.created, 3);
  assert.equal(auto.data.queued, 3, '出题只入队全自动流水线，不再同步阻塞生成');

  const bootEarly = await call('/api/bootstrap');
  assert.equal(bootEarly.data.topics.length, 3);
  assert.equal(bootEarly.data.runs.length, 3);
  assert.ok(bootEarly.data.runs.every(r => r.status === 'queued'), '流水线任务排队等待推进');
  assert.equal(bootEarly.data.pendingDrafts, 3);

  // 手动兜底：一次性成稿接口仍然可用（每次最多 2 条，避免 Worker 超时）
  const batch1 = await call('/api/topics/draft-batch', 'POST', {});
  assert.equal(batch1.status, 200);
  assert.equal(batch1.data.done, 2);
  assert.equal(batch1.data.remaining, 1);

  const boot1 = await call('/api/bootstrap');
  assert.equal(boot1.data.topics.length, 3);
  assert.equal(boot1.data.pendingDrafts, 1);
  const ready = boot1.data.topics.filter(t => t.draft_status === 'ready');
  assert.equal(ready.length, 2);
  for (const t of ready) {
    assert.ok(t.angle && t.script && t.review);
    assert.equal(t.cover_texts.length, 2);
  }

  const detail = await call(`/api/topics/${ready[0].id}`);
  assert.equal(detail.status, 200);
  assert.ok(detail.data.script.includes('手里没有一件真事'));

  const batch = await call('/api/topics/draft-batch', 'POST', {});
  assert.equal(batch.status, 200);
  assert.equal(batch.data.done, 1);
  assert.equal(batch.data.remaining, 0);

  await call(`/api/topics/${ready[0].id}`, 'PATCH', { script: '我自己改过的一句逐字稿。' });
  const started = await call(`/api/topics/${ready[0].id}/start`, 'POST', {});
  assert.equal(started.status, 201);
  assert.equal(started.data.prefilled, true);
  assert.equal(started.data.stage, 'script');
  const project = await call(`/api/projects/${started.data.projectId}`);
  assert.equal(project.data.script, '我自己改过的一句逐字稿。');
  assert.ok(project.data.angle.includes('慢不是笨'));
  assert.equal(project.data.cover_texts.length, 2);
  assert.ok(project.data.chats.length >= 1);
});

test('单条重新生成整稿', async () => {
  const topics = (await call('/api/topics')).data.topics;
  const r = await call(`/api/topics/${topics[0].id}/draft`, 'POST', {});
  assert.equal(r.status, 200);
  assert.equal(r.data.topic.draft_status, 'ready');
  assert.ok(r.data.topic.script.includes('我没跟今天的热榜'));
});

test('封面规格解析、修订标记解析与逐句局部替换', () => {
  const spec = parseCoverSpec('站了三分钟｜不是没想好｜底部横条｜9:16');
  assert.deepEqual(spec, { title: '站了三分钟', subtitle: '不是没想好', template: 'bar', ratio: '9:16' });
  assert.equal(firstCover(['站了三分钟｜｜大字报｜3:4']).template, 'top');
  assert.equal(parseCoverSpec('横版一条｜副标题｜左文右图｜4:3').template, 'left');
  // 模板与画幅不匹配时自动回退到该画幅默认模板
  assert.equal(parseCoverSpec('横版一条｜｜左文右图｜3:4').template, 'top');
  assert.equal(parseCoverSpec('竖版一条｜｜上字下图｜4:3').template, 'left');
  assert.equal(parseCoverSpec('竖版一条｜｜上字下图｜9:16').ratio, '9:16');
  assert.equal(formatCoverSpec(spec), '站了三分钟｜不是没想好｜bar｜9:16');
  const r = patchSentence('第一句。\n第二句。', '第二句。', '改过的第二句。');
  assert.equal(r.script, '第一句。\n改过的第二句。');
  assert.equal(r.changed, true);
  assert.equal(patchSentence('第一句。', '不存在', '换掉').matched, false);
  const rev = parseRevision(REVISE_TEXT);
  assert.ok(rev.summary.includes('教学腔'));
  assert.equal(rev.title, '我在面馆门口站了三分钟');
});

test('源头对话纠偏：按级别只重算受影响的下游，并沉淀偏好', async () => {
  const topics = (await call('/api/topics')).data.topics;
  const tid = topics.find(t => t.draft_status === 'ready').id;
  const before = (await call(`/api/topics/${tid}`)).data;

  // voice：只重算逐字稿/审稿/封面，选题和方向一动不动
  const v = await call(`/api/topics/${tid}/revise`, 'POST', { level: 'voice', message: '说话别像教程，口语一点' });
  assert.equal(v.status, 200);
  assert.deepEqual(v.data.recomputed, ['逐字稿', '审稿', '封面']);
  assert.equal(v.data.topic.title, before.title);
  assert.equal(v.data.topic.angle, before.angle);
  assert.ok(v.data.topic.script.includes('我在面馆门口站了三分钟'));
  assert.equal(v.data.topic.cover_template, 'bar');
  assert.equal(v.data.topic.cover_ratio, '9:16');
  assert.equal(v.data.topic.revision_count, 1);

  // angle：方向也重算，但选题仍不动；上一轮纠偏规则要注入这次 prompt
  const a = await call(`/api/topics/${tid}/revise`, 'POST', { level: 'angle', message: '方向换成生活感悟，别讲方法' });
  assert.equal(a.status, 200);
  assert.equal(a.data.topic.title, before.title);
  assert.ok(a.data.topic.angle.includes('站住不是犹豫'));
  assert.ok(lastSystem.includes('说话别像教程'), '纠偏规则要注入后续 prompt');

  // topic：选题源头全链路重算
  const t = await call(`/api/topics/${tid}/revise`, 'POST', { level: 'topic', message: '选题换成面馆那件事' });
  assert.equal(t.status, 200);
  assert.equal(t.data.topic.title, '我在面馆门口站了三分钟');
  assert.equal(t.data.topic.evidence, '面馆老板早上没停过的那口锅');
  assert.deepEqual(t.data.recomputed, ['选题', '创作方向', '逐字稿', '审稿', '封面']);

  const prefs = (await call('/api/preferences')).data.preferences;
  assert.ok(prefs.some(p => p.scope === 'voice' && p.rule.includes('口语一点')));
  assert.ok(prefs.some(p => p.scope === 'angle' && p.rule.includes('生活感悟')));
  assert.ok(prefs.some(p => p.scope === 'topic' && p.rule.includes('面馆')));
  const boot = await call('/api/bootstrap');
  assert.equal(boot.data.topicChats[tid].length, 6, '每条纠偏都留一问一答');
});

test('局部改句与封面文字直改：精确替换、不重跑 AI、沉淀偏好', async () => {
  const topics = (await call('/api/topics')).data.topics;
  const tid = topics.find(t => t.draft_status === 'ready').id;
  const before = (await call(`/api/topics/${tid}`)).data;
  const target = before.script.split('\n').find(Boolean);
  const replacement = '我在面馆门口停了一下。';
  const r = await call(`/api/topics/${tid}`, 'PATCH', {
    scriptPatch: { original: target, replacement }
  });
  assert.equal(r.status, 200);
  assert.equal(r.data.learned, true);
  assert.ok(r.data.topic.script.includes(replacement));
  assert.equal(r.data.topic.script.includes('我在面馆门口站了三分钟。'), false);
  assert.ok(r.data.topic.script.includes('不是没想好'), '其余句子原样保留');

  const c = await call(`/api/topics/${tid}`, 'PATCH', {
    cover_texts: ['站三分钟｜有真事｜bar｜9:16'],
    cover_template: 'bar', cover_ratio: '9:16',
    coverPatch: { before: '站了三分钟', after: '站三分钟' }
  });
  assert.equal(c.status, 200);
  assert.equal(c.data.topic.cover_texts[0], '站三分钟｜有真事｜bar｜9:16');
  const prefs = (await call('/api/preferences')).data.preferences;
  assert.ok(prefs.some(p => p.scope === 'sentence' && p.rule === target && p.replacement === replacement));
  assert.ok(prefs.some(p => p.scope === 'cover' && p.rule.includes('站三分钟')));

  const del = await call(`/api/preferences/${prefs[0].id}`, 'DELETE');
  assert.equal(del.status, 200);
  const after = (await call('/api/preferences')).data.preferences;
  assert.equal(after.length, prefs.length - 1);
});

test('导入文案/链接 → 回填 → AI 深度复盘 → 母体裂变全链路', async () => {
  const ing = await call('/api/ingest', 'POST', {
    url: 'https://v.douyin.com/abc123/',
    platform: 'douyin',
    transcript: '我在面馆门口站了三分钟。\n不是没想好，是那口锅从早上没停过。',
    title: '面馆门口站了三分钟'
  });
  assert.equal(ing.status, 201);
  assert.equal(ing.data.content.video_url, 'https://v.douyin.com/abc123/');
  assert.ok(ing.data.content.transcript.includes('面馆门口站了三分钟'));
  assert.ok(ing.data.warning && ['直采', 'PARSE_API_BASE'].some(k => ing.data.warning.includes(k)), '抓取失败时诚实提示，不假装成功');
  const cid = ing.data.content.id;

  const patch = await call(`/api/contents/${cid}`, 'PATCH', { transcript: '我在面馆门口站了三分钟，那口锅从早上没停过。' });
  assert.equal(patch.status, 200);

  const snap = await call(`/api/contents/${cid}/snapshots`, 'POST', {
    metrics: { views: 2400, likes: 120, favorites: 20, comments: 8, bounce2s: 36.4, finish5s: 42, completion: 32, avg_duration: 45, economic_views_ratio: 63, followers_gained: 5 }
  });
  assert.equal(snap.status, 201);
  assert.ok(snap.data.report.funnel.steps.length >= 4);

  const deep = await call(`/api/contents/${cid}/deep-diagnose`, 'POST', {});
  assert.equal(deep.status, 200, JSON.stringify(deep.data));
  assert.ok(deep.data.deep.verdict.includes('2s 跳出'));
  assert.equal(deep.data.deep.fixes[0].prevent, '第一句直接扔数字或动作，不铺垫');
  assert.ok(lastSystem.includes('使用者亲自纠正过的偏好') && lastSystem.includes('口语一点'), '深度复盘也带上纠偏记忆');

  const boot = await call('/api/bootstrap');
  const c = boot.data.contents.find(x => x.id === cid);
  assert.equal(c.latest_report.deep.whyGood.length, 1);

  const split = await call(`/api/contents/${cid}/mother-split`, 'POST', {});
  assert.equal(split.status, 200);
  assert.equal(split.data.created.length, 1);
  assert.equal(split.data.done, 1);
  const topics = (await call('/api/topics')).data.topics;
  assert.ok(topics.some(t => t.title === '我在面馆站了三分钟' && t.draft_status === 'ready'));
});
