import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { onRequest } from '../functions/api/[[path]].js';
import { ruleCheck, cleanScript } from './pipeline.js';

// 内存 D1 替身（同 api.test.js 的写法）
const sqlite = new DatabaseSync(':memory:');
sqlite.exec(`
CREATE TABLE platforms (id TEXT PRIMARY KEY, name TEXT NOT NULL, fields_json TEXT NOT NULL DEFAULT '[]', followers INTEGER NOT NULL DEFAULT 0, total_likes INTEGER NOT NULL DEFAULT 0, overview_updated_at TEXT, updated_at TEXT NOT NULL);
CREATE TABLE contents (id TEXT PRIMARY KEY, title TEXT NOT NULL, platform TEXT NOT NULL, publish_at TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'published', note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE snapshots (id TEXT PRIMARY KEY, content_id TEXT NOT NULL, platform TEXT NOT NULL, filled_at TEXT NOT NULL, data_age_minutes INTEGER NOT NULL, window TEXT NOT NULL, metrics_json TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE diagnoses (id TEXT PRIMARY KEY, snapshot_id TEXT NOT NULL, content_id TEXT NOT NULL, report_json TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE topics (id TEXT PRIMARY KEY, title TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'dialogue', status TEXT NOT NULL DEFAULT 'pooled', evidence TEXT NOT NULL DEFAULT '', judgement TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', platform TEXT NOT NULL DEFAULT '', hot_id TEXT NOT NULL DEFAULT '', project_id TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
`);
sqlite.exec(`INSERT OR IGNORE INTO platforms (id, name, fields_json, updated_at) VALUES ('douyin', '抖音', '[{"key":"likes","label":"点赞","type":"int"}]', '2026-12-24T00:00:00.000Z');`);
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
      method, headers: { 'Content-Type': 'application/json', 'X-Access-Code': 't' },
      body: body ? JSON.stringify(body) : undefined
    }), env
  });
  return { status: res.status, data: await res.json() };
}

const GOOD_SCRIPT = `我上个月连发了 17 条，播放最高那条只有 2 300。
不是内容不行，是我每条都在讲道理。
后来我把开头改成那天真实发生的事：面试被拒，我在楼下坐了 40 分钟，手机只剩 12% 的电。
那条播放到了 1.8 万，还有 60 多个人在评论里说自己也这样坐在楼下过。
我才明白，观众不缺道理，缺的是一个人真的站在那里。`;

const CRITIQUE_PASS = JSON.stringify({
  gates: { action: { pass: true, evidence: '我在楼下坐了 40 分钟' }, takeaway: { pass: true, evidence: '先讲真实发生的事' }, unique: { pass: true, evidence: '观众不缺道理，缺的是一个人真的站在那里' } },
  checks: [{ id: 1, name: '第一句交代位置', pass: true, evidence: '我上个月连发了 17 条', fix: '' }],
  verdicts: [{ quote: '不是内容不行，是我每条都在讲道理。', why: '略抽象', direction: '换成具体场景' }],
  score: 84, summary: '结构与素材都立得住，可以交'
});
const PACKAGE_JSON = JSON.stringify({
  titles: ['连发 17 条才明白的事', '播放最高那条，我只改了开头'],
  summary: '我连发 17 条最高只有 2 300 播放，改了开头那条到了 1.8 万。',
  tags: ['自媒体', '口播', '真实经历'],
  pinned_comment: '你有没有哪条是「讲道理没人听，讲事才有人听」的？',
  publish_time_hint: '晚上 9 点，睡前刷手机时段',
  cover_notes: '上方两排标题，下方用书桌那盏灯的画面'
});

let critiqueRound = 0;
const origFetch = globalThis.fetch;
test.before(() => {
  globalThis.fetch = async (url, opts = {}) => {
    if (!String(url).includes('/chat/completions')) return new Response('not found', { status: 404 });
    const system = JSON.parse(opts.body).messages.find(m => m.role === 'system')?.content || '';
    let content = '{}';
    if (system.includes('动笔前做一次「对标研究」')) content = '可借结构：一条具体事开头。我的差异：我在校生视角。要避的坑：别升华。';
    else if (system.includes('把选定选题收窄成一个角度')) content = '核心判断：观众不缺道理，缺的是一个人真的站在那里。\n三层：事→因→理。\n位置句：我上个月连发了 17 条。\n骨架：有事型五段。';
    else if (system.includes('第一句不超过 22 字')) content = '【逐字稿】\n' + GOOD_SCRIPT + '\n\n字数：约 200 字';
    else if (system.includes('你是审稿人')) { critiqueRound++; content = CRITIQUE_PASS; }
    else if (system.includes('产出发布包')) content = PACKAGE_JSON;
    else if (system.includes('从指定源头改起')) content = '【逐字稿】\n我上个月连发了 17 条，最高那条只有 2 300 播放。\n后来我把开头改成面试被拒那天在楼下坐了 40 分钟，那条到了 1.8 万。\n不是内容不行，是我以前每条都在讲道理，观众不缺口号。\n还有 60 多个人在评论里说自己也这样坐在楼下过，我才明白他们等的不是方法，是一个真的站在那里的人。\n下一次我还会先讲那天发生的事，再讲我后来怎么改的。';
    return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
  };
});
test.after(() => { globalThis.fetch = origFetch; });

test('硬规则预检：缺口数字 / 禁用词 / 长开头 / 结尾要赞 都能抓到', () => {
  const bad = ruleCheck('大家好，今天想跟大家聊聊关于自媒体涨粉的一件特别重要的事情。\n这个话题其实很多人都很关心，包括我身边的一些朋友。\n希望内容对你有帮助，记得点赞关注收藏。');
  const codes = bad.issues.map(i => i.code);
  assert.ok(codes.includes('opening_long'));
  assert.ok(codes.includes('no_l1'));
  assert.ok(codes.includes('banned'));
  assert.ok(codes.includes('ending_ask'));
  const good = ruleCheck(GOOD_SCRIPT);
  assert.equal(good.issues.length, 0, JSON.stringify(good.issues));
  assert.ok(good.chars > 120 && good.seconds > 0);
});

test('cleanScript 砍掉字数统计与说明，只留正文', () => {
  const s = cleanScript('【逐字稿】\n第一句在这里。\n第二句在这里，有一点内容了。\n\n字数：200 字\n预计：42 秒');
  assert.ok(s.startsWith('第一句在这里。'));
  assert.ok(!s.includes('字数'));
});

test('全自动流水线：出题 → 分阶段推进 → 待验收 → 通过写回选题', async () => {
  const manual = await call('/api/topics', 'POST', {
    title: '我连发 17 条才明白的开头', source: 'material', evidence: '上个月连发 17 条，最高 2300 播放，改开头那条 1.8 万', judgement: '观众不缺道理，缺的是一个人真的站在那里'
  });
  assert.equal(manual.status, 201);
  const tid = manual.data.id;

  // 入队了，但这一步没有阻塞成稿
  let boot = await call('/api/bootstrap');
  assert.equal(boot.data.runs.length, 1);
  assert.equal(boot.data.runs[0].stage, 'gather');
  assert.equal(boot.data.topics.find(t => t.id === tid).script, '');

  // 一步一个阶段地推，直到待验收
  let guard = 0, run = null;
  while (guard++ < 15) {
    const r = await call('/api/pipeline/tick', 'POST', {});
    run = r.data.run;
    if (!run || run.status === 'awaiting_review' || run.status === 'failed') break;
  }
  assert.equal(run.status, 'awaiting_review', JSON.stringify(run.state?.log));
  const a = run.state.artifacts;
  assert.ok(a.research && a.angle && a.script.includes('面试被拒'));
  assert.equal(a.critique.pass, true);
  assert.equal(a.critique.score, 84);
  assert.ok(a.package.titles.length >= 2);
  // 机器预检结果也挂在流水线里
  assert.ok(a.finalCheck.chars > 100);
  // 阶段日志完整可回溯
  const stages = run.state.log.map(l => l.stage);
  for (const st of ['gather', 'research', 'angle', 'script', 'critique', 'package']) assert.ok(stages.includes(st), '缺阶段日志：' + st);
  // 验收前不写回选题
  boot = await call('/api/bootstrap');
  assert.equal(boot.data.topics.find(t => t.id === tid).script, '');

  // 验收通过 → 写回选题 + confirmed + 进日历待发
  const ok = await call(`/api/pipeline/runs/${run.id}/review`, 'POST', { action: 'approve' });
  assert.equal(ok.status, 200);
  const topic = (await call(`/api/topics/${tid}`)).data;
  assert.equal(topic.confirmed, 1);
  assert.equal(topic.draft_status, 'ready');
  assert.ok(topic.script.includes('面试被拒'));
  assert.ok(topic.review.includes('84'));
});

test('打回重跑：记成长期偏好，从指定层重算，再跑能回到待验收', async () => {
  const t = await call('/api/topics', 'POST', { title: '打回测试题', source: 'dialogue', evidence: '真实数字 17 条', judgement: '判断句' });
  const tid = t.data.id;
  let run = null;
  for (let i = 0; i < 15; i++) {
    const r = await call('/api/pipeline/tick', 'POST', {});
    run = r.data.run;
    if (!run || run.status === 'awaiting_review' || run.status === 'failed') break;
  }
  // 可能先跑的是上一个测试残留的 run，一直 tick 到当前 topic 的 run 待验收
  for (let i = 0; i < 30 && (!run || run.topic_id !== tid || run.status !== 'awaiting_review'); i++) {
    const r = await call('/api/pipeline/tick', 'POST', {});
    if (!r.data.run) break;
    if (r.data.run.topic_id === tid) run = r.data.run;
  }
  assert.equal(run.status, 'awaiting_review');
  const rej = await call(`/api/pipeline/runs/${run.id}/review`, 'POST', { action: 'reject', level: 'voice', message: '第一句别用「我上个月」，直接扔数字' });
  assert.equal(rej.data.run.status, 'running');
  assert.equal(rej.data.run.stage, 'revise');
  const prefs = (await call('/api/preferences')).data.preferences;
  assert.ok(prefs.some(p => p.rule.includes('第一句别用')));
  for (let i = 0; i < 12; i++) {
    const r = await call('/api/pipeline/tick', 'POST', { runId: run.id });
    run = r.data.run;
    if (run.status === 'awaiting_review' || run.status === 'failed') break;
  }
  assert.equal(run.status, 'awaiting_review');
  assert.ok(run.state.artifacts.script.includes('面试被拒'));
});
