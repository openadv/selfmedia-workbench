import test from 'node:test';
import assert from 'node:assert/strict';
import { generateCoverImage, buildCoverPrompt, coverImageRatio, sceneCueFromCopy, DEFAULT_IMAGE_MODEL } from './image.js';

const env = { AGNES_API_KEY: 'k' };
const wait = async () => {};

test('buildCoverPrompt 明确禁止生图模型写文字，并带上标题与尺寸', () => {
  const p = buildCoverPrompt({ title: '我怎么做自媒体', subtitle: '第一条', ratio: '9:16' });
  assert.ok(p.includes('我怎么做自媒体'));
  assert.ok(p.includes('竖版短视频封面'));
  assert.ok(p.includes('严禁'));
  assert.ok(p.includes('文字'));
});

test('buildCoverPrompt 按模板给构图，竖版上字下图与横版左右分图不同', () => {
  const top = buildCoverPrompt({ title: '我怎么做自媒体', ratio: '9:16', template: 'top' });
  assert.ok(top.includes('头部与肩部'));
  assert.ok(top.includes('安全范围'));
  const left = buildCoverPrompt({ title: 'T', ratio: '4:3', template: 'left' });
  assert.ok(left.includes('左侧'));
  const right = buildCoverPrompt({ title: 'T', ratio: '4:3', template: 'right' });
  assert.ok(right.includes('右侧'));
});

test('buildCoverPrompt 按真实文案给出具体场景，日落与数据复盘不是同一张图', () => {
  const sunset = buildCoverPrompt({ title: '看！日落', subtitle: '海边' });
  const data = buildCoverPrompt({ title: '播放1.8万那条', subtitle: '后台复盘' });
  assert.ok(sunset.includes('黄昏海边'));
  assert.ok(data.includes('复盘数据'));
  assert.ok(sceneCueFromCopy('凌晨的街，下雨').includes('雨后的夜晚街头'));
  assert.notEqual(sunset, data);
});

test('coverImageRatio 按模板换算底图比例，避免横图裁进竖框', () => {
  assert.equal(coverImageRatio('3:4', 'top'), '4:3');
  assert.equal(coverImageRatio('9:16', 'top'), '1:1');
  assert.equal(coverImageRatio('4:3', 'left'), '3:4');
  assert.equal(coverImageRatio('4:3', 'right'), '3:4');
  assert.equal(coverImageRatio('3:4', 'bar'), '3:4');
  assert.equal(coverImageRatio('bad', 'center'), '3:4');
});

test('generateCoverImage 用 b64_json 返回 data URI，默认 agnes-image-2.5-flash', async () => {
  let seen = null;
  const fetchImpl = async (u, o) => {
    seen = { u, o };
    return { ok: true, status: 200, text: async () => JSON.stringify({ data: [{ b64_json: 'QUJD', url: null }] }) };
  };
  const r = await generateCoverImage({ env, prompt: 'p', ratio: '3:4', fetchImpl, wait });
  assert.equal(r.image, 'data:image/png;base64,QUJD');
  assert.equal(r.model, DEFAULT_IMAGE_MODEL);
  assert.equal(r.ratio, '3:4');
  assert.equal(r.size, '1K');
  assert.ok(seen.u.endsWith('/v1/images/generations'));
  const body = JSON.parse(seen.o.body);
  assert.equal(body.model, 'agnes-image-2.5-flash');
  assert.equal(body.return_base64, true);
  assert.equal(body.ratio, '3:4');
  assert.equal(seen.o.headers.Authorization, 'Bearer k');
  assert.ok(!('response_format' in body));
});

test('generateCoverImage 遇到 1015 限流会退避重试', async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls++;
    if (calls < 3) return { ok: false, status: 429, text: async () => JSON.stringify({ error: { message: 'error code: 1015' } }) };
    return { ok: true, status: 200, text: async () => JSON.stringify({ data: [{ b64_json: 'T0s=' }] }) };
  };
  const r = await generateCoverImage({ env, prompt: 'p', fetchImpl, wait });
  assert.equal(calls, 3);
  assert.equal(r.image, 'data:image/png;base64,T0s=');
});

test('generateCoverImage 支持 AGNES_IMAGE_MODEL 覆盖与自定义 baseUrl', async () => {
  let seen = null;
  const fetchImpl = async (u, o) => {
    seen = { u, o };
    return { ok: true, status: 200, text: async () => JSON.stringify({ data: [{ b64_json: 'WA==' }] }) };
  };
  const r = await generateCoverImage({ env: { ...env, AGNES_IMAGE_MODEL: 'agnes-image-2.0-flash', AGNES_BASE_URL: 'https://x.example/v1/' }, prompt: 'p', fetchImpl, wait });
  assert.equal(r.model, 'agnes-image-2.0-flash');
  assert.ok(seen.u.startsWith('https://x.example/v1/images/generations'));
});

test('generateCoverImage 上游给 url 时后端转 data URI，避免前端 canvas 跨域污染', async () => {
  const fetchImpl = async (u) => {
    if (u.includes('/images/generations')) return { ok: true, status: 200, text: async () => JSON.stringify({ data: [{ url: 'https://cdn/x.png' }] }) };
    return { ok: true, status: 200, headers: { get: () => 'image/png' }, arrayBuffer: async () => new Uint8Array([65, 66]).buffer };
  };
  const r = await generateCoverImage({ env, prompt: 'p', fetchImpl, wait });
  assert.equal(r.image, 'data:image/png;base64,QUI=');
});

test('generateCoverImage 无 AGNES_API_KEY 时给出明确提示', async () => {
  await assert.rejects(
    () => generateCoverImage({ env: {}, prompt: 'p', fetchImpl: async () => ({ ok: true }), wait }),
    /AGNES_API_KEY/
  );
});

test('generateCoverImage 非限流错误不重试，原样报出', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls++; return { ok: false, status: 400, text: async () => JSON.stringify({ error: { message: 'bad prompt' } }) }; };
  await assert.rejects(() => generateCoverImage({ env, prompt: 'p', fetchImpl, wait }), /bad prompt/);
  assert.equal(calls, 1);
});
