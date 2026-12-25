import test from 'node:test';
import assert from 'node:assert/strict';
import { asrReady, transcribeVideoUrl } from './asr.js';

const realFetch = globalThis.fetch;
const withFetch = async (impl, fn) => {
  globalThis.fetch = impl;
  try { return await fn(); } finally { globalThis.fetch = realFetch; }
};
const bytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);

test('没配 key 也没有 AI 绑定时明确返回 NO_ASR_KEY，不假装', async () => {
  assert.equal(asrReady({}), false);
  const r = await transcribeVideoUrl({ env: {}, videoUrl: 'https://v11-weba.douyinvod.com/x.mp4' });
  assert.equal(r.ok, false);
  assert.equal(r.code, 'NO_ASR_KEY');
  assert.match(r.reason, /AI 绑定|ASR_API_KEY/);
});

test('配了 ASR_API_KEY：取视频（带 Referer）→ 调 /audio/transcriptions → 返回文本', async () => {
  const seen = [];
  const r = await withFetch(async (url, init) => {
    seen.push({ url: String(url), headers: init?.headers || {}, method: init?.method || 'GET' });
    if (String(url).includes('douyinvod')) {
      return new Response(bytes, { status: 200, headers: { 'content-type': 'video/mp4', 'content-length': String(bytes.length) } });
    }
    return new Response(JSON.stringify({ text: ' 大家好，今天聊怎么拍第一条视频。 ' }), { status: 200, headers: { 'content-type': 'application/json' } });
  }, () => transcribeVideoUrl({ env: { ASR_API_KEY: 'k-test' }, videoUrl: 'https://v11-weba.douyinvod.com/x.mp4' }));

  assert.equal(r.ok, true);
  assert.equal(r.text, '大家好，今天聊怎么拍第一条视频。');
  assert.equal(r.provider, 'openai-compatible');
  assert.equal(seen.length, 2);
  assert.equal(seen[0].headers.Referer, 'https://www.douyin.com/');
  assert.equal(seen[1].method, 'POST');
  assert.equal(seen[1].headers.Authorization, 'Bearer k-test');
  assert.match(seen[1].url, /\/audio\/transcriptions$/);
});

test('只配了 Workers AI 绑定（env.AI）：走 AI.run 出逐字稿', async () => {
  assert.equal(asrReady({ AI: { run: async () => ({}) } }), true);
  const r = await withFetch(async () => new Response(bytes, { status: 200, headers: { 'content-type': 'video/mp4' } }), async () => {
    const env = { AI: { run: async (model, input) => ({ text: `model=${model};b64len=${String(input.audio).length}` }) } };
    return transcribeVideoUrl({ env, videoUrl: 'https://v11-weba.douyinvod.com/x.mp4' });
  });
  assert.equal(r.ok, true);
  assert.equal(r.provider, 'workers-ai');
  assert.match(r.text, /^model=@cf\/openai\/whisper-large-v3-turbo/);
});

test('视频过大 / 取视频失败 / 转写服务报错，都返回明确原因', async () => {
  const big = await withFetch(async () => new Response(new Uint8Array(0), { status: 200, headers: { 'content-length': String(30 * 1024 * 1024) } }),
    () => transcribeVideoUrl({ env: { ASR_API_KEY: 'k' }, videoUrl: 'https://v11-weba.douyinvod.com/x.mp4' }));
  assert.equal(big.code, 'VIDEO_TOO_BIG');
  assert.match(big.reason, /30\.0MB/);

  const noUrl = await transcribeVideoUrl({ env: { ASR_API_KEY: 'k' }, videoUrl: '' });
  assert.equal(noUrl.code, 'NO_VIDEO');

  const bad = await withFetch(async (url) => {
    if (String(url).includes('douyinvod')) return new Response(bytes, { status: 200, headers: { 'content-type': 'video/mp4' } });
    return new Response(JSON.stringify({ error: { message: 'invalid api key' } }), { status: 401 });
  }, () => transcribeVideoUrl({ env: { ASR_API_KEY: 'bad' }, videoUrl: 'https://v11-weba.douyinvod.com/x.mp4' }));
  assert.equal(bad.ok, false);
  assert.equal(bad.code, 'ASR_FAILED');
  assert.match(bad.reason, /401/);
});
