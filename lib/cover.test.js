import test from 'node:test';
import assert from 'node:assert/strict';

// cover.js 是挂在 window 上的 IIFE：给个 window 即可在 Node 里测模板与排版逻辑
globalThis.window = globalThis.window || {};
await import('../public/cover.js');
const CS = globalThis.window.CoverStudio;

test('封面模板按画幅筛选：竖版上字下图 / 横版左文右图，切换画幅自动回退', () => {
  const portrait = CS.templatesFor('3:4').map(t => t.key);
  assert.ok(portrait.includes('top') && portrait.includes('bar') && portrait.includes('center'));
  assert.ok(!portrait.includes('left') && !portrait.includes('right'));
  const tall = CS.templatesFor('9:16').map(t => t.key);
  assert.deepEqual(tall, portrait);
  const landscape = CS.templatesFor('4:3').map(t => t.key);
  assert.ok(landscape.includes('left') && landscape.includes('right') && landscape.includes('center'));
  assert.ok(!landscape.includes('top') && !landscape.includes('bar'));
  assert.equal(CS.normalizeTemplate('bold', '3:4'), 'top');
  assert.equal(CS.normalizeTemplate('top', '4:3'), 'left');
  assert.equal(CS.normalizeTemplate('left', '9:16'), 'top');
  assert.equal(CS.normalizeTemplate('', '4:3'), 'left');
  assert.equal(CS.defaultTemplate('9:16'), 'top');
  assert.equal(CS.defaultTemplate('4:3'), 'left');
});

test('安全区按比例内缩：文字与人物都在框内，9:16 底部留得更宽', () => {
  for (const r of ['3:4', '4:3', '9:16']) {
    const [w, h] = CS.SIZES[r];
    const s = CS.safeRect(r, w, h);
    assert.ok(s.x >= Math.round(w * 0.06), r + ' left margin');
    assert.ok(s.y >= Math.round(h * 0.07), r + ' top margin');
    assert.ok(s.x + s.w <= w - Math.round(w * 0.06), r + ' right margin');
    assert.ok(s.y + s.h <= h - Math.round(h * 0.07), r + ' bottom margin');
  }
  const tall = CS.safeRect('9:16', 900, 1600);
  assert.equal(1600 - (tall.y + tall.h), Math.round(1600 * 0.14));
});

test('三种比例 × 全部模板 × 长短标题都不抛错，画布尺寸与所选比例一致', () => {
  const ctx = new Proxy({}, {
    get(t, k) {
      if (k === 'measureText') return (s) => ({ width: Array.from(String(s)).length * 30 });
      if (k === 'createLinearGradient' || k === 'createRadialGradient') return () => ({ addColorStop() {} });
      return () => undefined;
    },
    set() { return true; }
  });
  const mkCanvas = () => ({ width: 0, height: 0, getContext: () => ctx });
  const titles = ['别急着报班', '我停更了 21 天，才想明白做自媒体最贵的是注意力而不是设备', ''];
  for (const ratio of ['3:4', '4:3', '9:16']) {
    for (const t of CS.templatesFor(ratio)) {
      for (const title of titles) {
        for (const guides of [true, false]) {
          const c = mkCanvas();
          CS.render(c, { ratio, template: t.key, title, subtitle: '一个普通本科生的随手记录', guides });
          assert.equal(c.width, CS.SIZES[ratio][0]);
          assert.equal(c.height, CS.SIZES[ratio][1]);
        }
      }
    }
  }
});

test('analyzeCopy 从真实文案识别场景 / 眉标 / 数字，不同文案产生不同主题色', () => {
  const sunset = CS.analyzeCopy('看！日落', '在海边坐了40分钟');
  const data = CS.analyzeCopy('播放1.8万那条', '后台数据复盘');
  const desk = CS.analyzeCopy('期末在图书馆', '桌面笔记和咖啡');
  assert.equal(sunset.motif, 'sunset');
  assert.equal(data.motif, 'data');
  assert.equal(desk.motif, 'desk');
  assert.equal(data.metric, '1.8万');
  assert.equal(sunset.metric, '40分钟');
  assert.ok(sunset.kicker.includes('生活随拍'));
  assert.ok(data.kicker.includes('数据复盘'));
  assert.ok(sunset.chips.includes('日落'));
  assert.notEqual(CS.hueFromText('看！日落'), CS.hueFromText('播放1.8万那条'));
  assert.equal(CS.analyzeCopy('看！日落').hue, CS.hueFromText('看！日落'));
});

test('文案驱动的场景绘制：每类场景都真实落笔，不是空白背景', () => {
  const calls = [];
  const ctx = new Proxy({}, {
    get(t, k) {
      if (k === 'measureText') return (s) => ({ width: Array.from(String(s)).length * 30 });
      if (k === 'createLinearGradient' || k === 'createRadialGradient') return () => ({ addColorStop() {} });
      if (k === 'fillText') return (s) => calls.push(String(s));
      return () => undefined;
    },
    set() { return true; }
  });
  const canvas = { width: 0, height: 0, getContext: () => ctx };
  const titles = [
    ['看！日落', '海边'], ['播放1.8万那条', '后台复盘'], ['面试被拒', '在楼下坐了40分钟'],
    ['我是怎么做自媒体的', '手机随拍'], ['凌晨的街', '下雨'], ['期末复习', '桌面笔记']
  ];
  for (const [title, subtitle] of titles) {
    calls.length = 0;
    CS.render(canvas, { title, subtitle, ratio: '3:4', template: 'top', guides: false });
    assert.ok(calls.length >= 3, `${title} 至少画出眉标、标题与场景标签`);
    assert.ok(calls.includes(CS.analyzeCopy(title, subtitle).kicker), `${title} 眉标来自文案`);
    assert.ok(calls.includes(title), `${title} 真实标题上屏`);
  }
});

