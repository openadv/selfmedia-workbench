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
