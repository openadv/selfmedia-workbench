import test from 'node:test';
import assert from 'node:assert/strict';
import { diagnose, getWindow, median, formatDataAge, DEFAULT_CONFIG } from './diagnose.js';

const base = {
  views: 1379, likes: 60, favorites: 20, comments: 8,
  bounce2s: 28.4, finish5s: 46.2, completion: 22.5,
  avg_duration: 42, economic_views_ratio: 61, followers_gained: 3
};

test('窗口按数据年龄分档', () => {
  assert.equal(getWindow(30), '0-2h');
  assert.equal(getWindow(120), '0-2h');
  assert.equal(getWindow(192), '2-24h');
  assert.equal(getWindow(1440), '2-24h');
  assert.equal(getWindow(1441), '24h+');
  assert.equal(formatDataAge(192), '发布后 3 小时 12 分');
});

test('中位数对奇数与偶数样本正确', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  assert.equal(median([]), null);
});

test('基线样本不足时不启用基线对比', () => {
  const r = diagnose({
    platform: 'douyin',
    metrics: { views: 260, bounce2s: 30.9 },
    dataAgeMinutes: 192,
    historicalMetrics: [base, base]
  });
  assert.equal(r.baselineReady, false);
  assert.equal(r.baselineSamples, 2);
  assert.ok(r.notes.some(n => n.includes('同窗口历史样本')));
  assert.equal(r.baselineReady, false);
  assert.equal(r.mother.qualified, false);
});

test('0–2 小时播放低不算失败，2s 跳出高定位到开头', () => {
  const hist = [0, 1, 2].map(i => ({ ...base, bounce2s: 28 + i * 0.4, finish5s: 46 }));
  const r = diagnose({
    platform: 'douyin',
    metrics: { ...base, views: 120, bounce2s: 35.2, finish5s: 45.5 },
    dataAgeMinutes: 90,
    historicalMetrics: hist,
    fieldLabels: { bounce2s: '2s 跳出率' }
  });
  assert.equal(r.window, '0-2h');
  assert.equal(r.issues[0].title, '问题落在开头第一句');
  assert.ok(r.notes.some(n => n.includes('不据此判失败')));
  assert.ok(r.actions[0].includes('22 字'));
});

test('2–24 小时完播低定位到中段', () => {
  const hist = [0, 1, 2].map(i => ({ ...base, completion: 22 + i * 0.5 }));
  const r = diagnose({
    platform: 'douyin',
    metrics: { ...base, completion: 10.2 },
    dataAgeMinutes: 600,
    historicalMetrics: hist
  });
  assert.equal(r.window, '2-24h');
  assert.ok(r.issues.some(i => i.title === '中段掉人'));
});

test('24 小时后完播达标且跳出不高于基线才入母体', () => {
  const hist = [0, 1, 2].map(i => ({ ...base, completion: 20 + i, bounce2s: 28 + i * 0.5 }));
  const ok = diagnose({
    platform: 'douyin',
    metrics: { ...base, completion: 40, bounce2s: 28 },
    dataAgeMinutes: 2880,
    historicalMetrics: hist
  });
  assert.equal(ok.mother.qualified, true);
  assert.ok(ok.mother.reason.includes('同一判断换生活场景'));
  assert.ok(ok.funnel.steps.length >= 4);
  assert.ok(ok.mother.splitHints.length >= 1);
  assert.ok(ok.strengths.some(s => s.key === 'completion'));
  assert.ok(ok.strengths.length >= 1);

  const bounceBad = diagnose({
    platform: 'douyin',
    metrics: { ...base, completion: 40, bounce2s: 36 },
    dataAgeMinutes: 2880,
    historicalMetrics: hist
  });
  assert.equal(bounceBad.mother.qualified, false);
  assert.ok(bounceBad.mother.reason.includes('2s 跳出'));
  assert.ok(bounceBad.mother.gap.includes('2s 跳出还需降'));
  assert.ok(bounceBad.weaknesses.some(w => w.key === 'bounce2s'));
  assert.ok(bounceBad.funnel.worst);
});

test('配置可调，母体倍率生效', () => {
  const hist = [0, 1, 2].map(() => ({ ...base }));
  const cfg = { ...DEFAULT_CONFIG, motherCompletionMultiplier: 2 };
  const r = diagnose({
    platform: 'douyin',
    metrics: { ...base, completion: 35, bounce2s: 20 },
    dataAgeMinutes: 3000,
    historicalMetrics: hist,
    config: cfg
  });
  assert.equal(r.mother.qualified, false);
  assert.ok(r.mother.criteria.includes('× 2'));
});
