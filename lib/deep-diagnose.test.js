import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDeepContext, parseDeepReport, formatBaseline } from './deep-diagnose.js';

const REPORT = {
  windowLabel: '24 小时以上', dataAgeText: '数据年龄 1320 分钟 · 24h+', baselineSamples: 3, baselineScope: 'account', accountSamples: 4,
  comparisons: [{ key: 'likes', baseline: 300 }, { key: 'views', baseline: 5200 }],
  funnel: { steps: [{ label: '2s 跳出', display: '21.3%', baselineDisplay: '30%', deltaText: '-8.7pt', reading: '前两秒留住了' }] },
  strengths: [{ stage: '开头', evidence: '播放为基线的 800%', reading: '第一句把人钉住了' }],
  weaknesses: [{ stage: '收尾', evidence: '结尾无互动', reading: '观众看完没有出口' }],
  rootCause: [{ chain: '数字开头 → 2s 跳出低 → 推流继续' }],
  mother: { qualified: true, criteria: '点赞 ≥ 账号内中位数 3 倍' }
};

test('深度复盘上下文：公开互动 / 账号背景 / 对标样本 / 拆解 / 逐字稿都带上', () => {
  const ctx = buildDeepContext({
    content: {
      title: '连发 17 条才明白的开头', platform: 'douyin', publish_at: '2026-12-24T08:00:00.000Z',
      caption: '我连发 17 条最高只有 2300 播放', transcript: '我上个月连发了 17 条，播放最高那条只有 2 300。',
      public_stats: JSON.stringify({ likes: 18200, favorites: 2400, comments: 860, shares: 310 })
    },
    report: REPORT,
    metrics: { views: 41200, completion: 28.4 },
    fieldLabels: { views: '播放量', completion: '完播率' },
    fieldTypes: { views: 'int', completion: 'pct' },
    account: { nickname: '小满的随拍本', meta: JSON.stringify({ followers: 1280, totalFavorited: 18600, awemeCount: 36 }) },
    accountMedian: { likes: 300 }, accountSamples: 4,
    bench: [{ title: '看！#日落', caption: '全站爆款', author: '阿柴说职场', s: { likes: 1089129, favorites: 30243, comments: 7492 }, heat: 1300000 }],
    teardown: { gist: '连发 17 条没人看，换开头到 1.8 万', hook: '我上个月连发了 17 条', structure: ['抛落差', '还原场景'], emotion: '挫败 → 被理解' }
  });
  assert.ok(ctx.includes('公开互动数据'));
  assert.ok(ctx.includes('点赞 18200') && ctx.includes('收藏 2400'));
  assert.ok(ctx.includes('收藏/点赞 13.2%'), '应算出互动结构');
  assert.ok(ctx.includes('账号：小满的随拍本') && ctx.includes('中位点赞 300'));
  assert.ok(ctx.includes('看！#日落') && ctx.includes('@阿柴说职场'));
  assert.ok(ctx.includes('在说什么：连发 17 条没人看') && ctx.includes('抛落差 → 还原场景'));
  assert.ok(ctx.includes('2s 跳出：21.3%（基线 30%，-8.7pt）') && ctx.includes('前两秒留住了'));
  assert.ok(ctx.includes('我上个月连发了 17 条'), '逐字稿要进上下文');
});

test('深度复盘上下文：没数据时不编，明确写缺什么', () => {
  const ctx = buildDeepContext({
    content: { title: '空数据作品', platform: 'douyin', publish_at: '2026-12-24T08:00:00.000Z' },
    report: { comparisons: [], baselineSamples: 0 },
    metrics: {}, fieldLabels: {}, fieldTypes: {}
  });
  assert.ok(ctx.includes('没有抓到公开互动'));
  assert.ok(ctx.includes('未回填后台数字'));
  assert.ok(ctx.includes('没有逐字稿或文案') || ctx.includes('尚未录入逐字稿'));
  assert.ok(ctx.includes('暂无对标样本'));
  assert.deepEqual(formatBaseline(REPORT), { likes: 300, views: 5200 });
});

test('解析深度复盘：新增 数据读数 / 逐句批注 / 下一条实验 / 看不到的 都能接住', () => {
  const raw = '```json\n' + JSON.stringify({
    verdict: '播放是基线 8 倍，但完播 28% 说明中段还在漏人',
    dataRead: [{ metric: '完播率', value: '28.4%', baseline: '22%', reading: '比账号平均高，但离爆款线还差', tag: '正常' }, { metric: '2s 跳出', value: '—', reading: '没回填', tag: '缺数据' }],
    whyGood: [{ evidence: '播放 41,200，为基线 8 倍', why: '第一句给数字，前两秒留住了', keep: '第一句直接扔数字' }],
    whyBad: [{ evidence: '完播 28.4%', why: '中段第三句开始讲道理', stage: '中段' }],
    lineNotes: [{ quote: '不是内容不行，是我每条都在讲道理。', issue: '抽象总结，像念稿', fix: '改成那天具体发生的事' }, { quote: '', issue: '空引用要丢掉' }],
    fixes: [{ evidence: '完播掉在中段', cause: '第三句开始解释概念', locate: '不是内容不行…', rewrite: '面试被拒那天我在楼下坐了 40 分钟', prevent: '中段不许出现「道理」二字', scope: 'voice' }],
    nextExperiments: [{ test: '把中段改成场景', how: '只改第三句，其余照旧', watch: '完播率是否 ≥35%' }],
    mother: { qualified: true, reusable: ['数字开头'], splits: [{ title: '第一次拍 vlog 没人看', evidence: '收藏率高', judgement: '先发出去再想清楚' }], gap: '' },
    honestLimits: ['没有 2h 数据，看不出早期推流']
  }) + '\n```';
  const d = parseDeepReport(raw);
  assert.equal(d.verdict.includes('基线 8 倍'), true);
  assert.equal(d.dataRead.length, 2);
  assert.equal(d.dataRead[0].tag, '正常');
  assert.equal(d.dataRead[1].tag, '缺数据');
  assert.equal(d.lineNotes.length, 1, '空 quote 的批注要丢掉');
  assert.equal(d.lineNotes[0].quote.includes('讲道理'), true);
  assert.equal(d.nextExperiments[0].watch.includes('35%'), true);
  assert.equal(d.honestLimits.length, 1);
  assert.equal(d.fixes[0].scope, 'voice');
  assert.equal(d.mother.splits.length, 1);
});

test('解析深度复盘：旧版只有 whyGood/whyBad/fixes 也能用（向后兼容）', () => {
  const d = parseDeepReport(JSON.stringify({ verdict: '还行', whyBad: [{ evidence: '点赞低', why: '没落点' }], fixes: [{ cause: '开头太慢', rewrite: '直接扔数字' }], mother: { qualified: false, gap: '差 3 倍' } }));
  assert.deepEqual(d.dataRead, []);
  assert.deepEqual(d.lineNotes, []);
  assert.deepEqual(d.nextExperiments, []);
  assert.deepEqual(d.honestLimits, []);
  assert.equal(d.fixes[0].scope, 'voice', '非法 scope 回退 voice');
  assert.equal(parseDeepReport('不是 JSON'), null);
});
