// 端到端验证：真实 schema.sql + Node SQLite 模拟 D1，直接调用 Pages Functions 的 onRequest
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { onRequest } from '../functions/api/[[path]].js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sqlite = new DatabaseSync(':memory:');
sqlite.exec(fs.readFileSync(path.join(root, 'schema.sql'), 'utf8'));

// 最小 D1 适配器：prepare(sql).bind(...).all()/first()/run()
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
const env = { DB: db, ACCESS_CODE: 'test-code' };

async function call(p, method = 'GET', body, code = 'test-code') {
  const res = await onRequest({
    request: new Request('https://workbench.example' + p, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Access-Code': code },
      body: body ? JSON.stringify(body) : undefined
    }),
    env
  });
  return { status: res.status, data: await res.json() };
}

const iso = (offsetMs) => new Date(Date.now() + offsetMs).toISOString();
const H = 3600000, D = 24 * H;
const baseMetrics = {
  views: 1379, likes: 60, favorites: 20, comments: 8,
  bounce2s: 28.4, finish5s: 46.2, completion: 22.5,
  avg_duration: 42, economic_views_ratio: 61, followers_gained: 3
};

test('访问口令校验生效，且忽略口令首尾空格或换行', async () => {
  const r = await call('/api/bootstrap', 'GET', null, 'wrong');
  assert.equal(r.status, 401);
  const padded = await onRequest({
    request: new Request('https://workbench.example/api/bootstrap', {
      headers: { 'X-Access-Code': '  test-code\n' }
    }),
    env: { DB: db, ACCESS_CODE: ' test-code\n' }
  });
  assert.equal(padded.status, 200);
});

test('bootstrap 返回五平台与抖音十项定稿字段', async () => {
  const r = await call('/api/bootstrap');
  assert.equal(r.status, 200);
  assert.equal(r.data.platforms.length, 5);
  assert.equal(r.data.platforms.find(p => p.id === 'douyin').fields.length, 10);
  assert.equal(r.data.platforms.find(p => p.id === 'douyin').fields[4].label, '2s 跳出率');
});

test('完整链路：新增 → 多次回填 → 数据年龄与基线诊断 → 母体判定', async () => {
  // 3 条 2–24h 窗口的历史内容，用来建立基线
  const histIds = [];
  for (let i = 0; i < 3; i++) {
    const c = await call('/api/contents', 'POST', {
      title: `基线内容 ${i + 1}`, platform: 'douyin', publish_at: iso(-6 * H)
    });
    assert.equal(c.status, 201);
    histIds.push(c.data.id);
    const s = await call(`/api/contents/${c.data.id}/snapshots`, 'POST', {
      filled_at: iso(-3 * H),
      metrics: { ...baseMetrics, views: 1300 + i * 80, bounce2s: 28 + i * 0.4 }
    });
    assert.equal(s.status, 201);
    assert.equal(s.data.report.window, '2-24h');
    assert.equal(s.data.report.baselineReady, false);
  }

  // 第 4 条：开头失手，基线已启用
  const c4 = await call('/api/contents', 'POST', {
    title: '开头失手那期', platform: 'douyin', publish_at: iso(-6 * H)
  });
  const s4 = await call(`/api/contents/${c4.data.id}/snapshots`, 'POST', {
    filled_at: iso(-2 * H),
    metrics: { ...baseMetrics, views: 260, bounce2s: 36.5 }
  });
  assert.equal(s4.status, 201);
  assert.equal(s4.data.report.baselineReady, true);
  assert.equal(s4.data.report.baselineSamples, 3);
  assert.ok(s4.data.report.issues.some(i => i.title === '问题落在开头第一句'));
  assert.ok(s4.data.report.actions[0].includes('22 字'));

  // 同一条视频当晚再回填一次，形成时间轴且不覆盖历史
  const s4b = await call(`/api/contents/${c4.data.id}/snapshots`, 'POST', {
    filled_at: iso(-H),
    metrics: { ...baseMetrics, views: 1800, bounce2s: 29.0, completion: 38 }
  });
  assert.equal(s4b.status, 201);
  assert.ok(s4b.data.snapshot.data_age_minutes > s4.data.snapshot.data_age_minutes);
  const detail = await call(`/api/contents/${c4.data.id}`);
  assert.equal(detail.data.snapshots.length, 2);

  // 24h+ 窗口建立 3 条基线，再发一条达标内容 → 入母体
  for (let i = 0; i < 3; i++) {
    const old = await call('/api/contents', 'POST', {
      title: `24h基线 ${i + 1}`, platform: 'douyin', publish_at: iso(-3 * D)
    });
    const s = await call(`/api/contents/${old.data.id}/snapshots`, 'POST', {
      filled_at: iso(-1 * D),
      metrics: { ...baseMetrics, completion: 20 + i, bounce2s: 28 + i * 0.5 }
    });
    assert.equal(s.data.report.window, '24h+');
  }
  const hit = await call('/api/contents', 'POST', {
    title: '爆款那期', platform: 'douyin', publish_at: iso(-3 * D)
  });
  const sHit = await call(`/api/contents/${hit.data.id}/snapshots`, 'POST', {
    filled_at: iso(-1 * D),
    metrics: { ...baseMetrics, completion: 40, bounce2s: 27 }
  });
  assert.equal(sHit.data.report.mother.qualified, true);
  assert.ok(sHit.data.report.mother.reason.includes('同一判断换生活场景'));

  const boot = await call('/api/bootstrap');
  assert.ok(boot.data.contents.some(c => c.latest_report?.mother?.qualified));
  assert.equal(boot.data.overview.find(p => p.id === 'douyin').content_count_30d, 8);
});

test('平台字段模板与诊断阈值可编辑并生效', async () => {
  const patch = await call('/api/platforms/xiaohongshu', 'PATCH', {
    followers: 1234,
    total_likes: 5678,
    fields: [
      { key: 'views', label: '浏览量', type: 'int' },
      { key: 'collect_rate', label: '收藏率', type: 'pct' }
    ]
  });
  assert.equal(patch.status, 200);
  assert.equal(patch.data.followers, 1234);

  const cfg = await call('/api/settings', 'PUT', { diagnose_config: { motherCompletionMultiplier: 2 } });
  assert.equal(cfg.data.diagnoseConfig.motherCompletionMultiplier, 2);

  const c = await call('/api/contents', 'POST', {
    title: '小红书自定义字段', platform: 'xiaohongshu', publish_at: iso(-H)
  });
  const s = await call(`/api/contents/${c.data.id}/snapshots`, 'POST', {
    metrics: { views: 500, collect_rate: 12.5, bounce2s: 99 }
  });
  assert.equal(s.status, 201);
  assert.equal(s.data.report.comparisons.find(x => x.key === 'collect_rate')?.display, '12.5%');
  // bounce2s 不在小红书模板内，应被忽略，不能硬套抖音字段
  assert.equal(s.data.report.comparisons.some(x => x.key === 'bounce2s'), false);
});

test('账号分型、封面生成与流水线状态接口可正常响应', async () => {
  const mine = await call('/api/accounts', 'POST', {
    platform: 'douyin', url: 'https://www.douyin.com/user/MS4wLjABAAAA', nickname: '我的号',
    kind: 'mine', defer_fetch: true
  });
  assert.equal(mine.status, 201);
  assert.equal(mine.data.account.kind, 'mine');
  const bench = await call('/api/accounts', 'POST', {
    platform: 'douyin', url: 'https://www.douyin.com/user/MS4wLjABBBBB', nickname: '对标号',
    kind: 'benchmark', defer_fetch: true
  });
  assert.equal(bench.status, 201);
  assert.equal(bench.data.account.kind, 'benchmark');
  const patched = await call(`/api/accounts/${bench.data.account.id}`, 'PATCH', { kind: 'mine', nickname: '改成我的号' });
  assert.equal(patched.status, 200);
  assert.equal(patched.data.account.kind, 'mine');
  assert.equal(patched.data.account.nickname, '改成我的号');

  const boot = await call('/api/bootstrap');
  assert.ok(boot.data.accounts.some(a => a.nickname === '我的号' && a.kind === 'mine'));

  const cover = await call('/api/cover/generate', 'POST', { title: '看！日落', ratio: '3:4', template: 'top' });
  assert.equal(cover.status, 400);
  assert.ok(cover.data.error.includes('AGNES_API_KEY'));

  const pipe = await call('/api/pipeline/status');
  assert.equal(pipe.status, 200);
  assert.ok(Array.isArray(pipe.data.runs));
});
