import test from 'node:test';
import assert from 'node:assert/strict';
import { extractVideoUrl, detectPlatformFromUrl, normalizeParsed, parseVideoLink } from './ingest.js';

test('从分享口令中提取链接并识别平台', () => {
  assert.equal(extractVideoUrl('8.72 复制打开抖音，看看 https://v.douyin.com/abc123/ 的作品'), 'https://v.douyin.com/abc123/');
  assert.equal(extractVideoUrl('没有链接的一段文案'), '');
  assert.equal(detectPlatformFromUrl('https://v.douyin.com/abc123/'), 'douyin');
  assert.equal(detectPlatformFromUrl('https://www.xiaohongshu.com/explore/123'), 'xiaohongshu');
  assert.equal(detectPlatformFromUrl('https://b23.tv/abcd'), 'bilibili');
  assert.equal(detectPlatformFromUrl('https://channels.weixin.qq.com/post/1'), 'shipinhao');
  assert.equal(detectPlatformFromUrl('https://example.com'), '');
});

test('归一化 douyin.wtf 风格字段', () => {
  const raw = {
    data: {
      aweme_detail: {
        desc: '今天在面馆门口站了三分钟',
        create_time: 1700000000,
        author: { nickname: '小张' },
        cover: { url_list: ['https://cdn.example/cover.jpg'] },
        statistics: { digg_count: 120, comment_count: 9, collect_count: 15, share_count: 3, play_count: 2400 },
        transcript: '我在面馆门口站了三分钟。'
      }
    }
  };
  const p = normalizeParsed(raw, 'https://v.douyin.com/x/');
  assert.equal(p.caption, '今天在面馆门口站了三分钟');
  assert.equal(p.title, '今天在面馆门口站了三分钟');
  assert.equal(p.transcript, '我在面馆门口站了三分钟。');
  assert.equal(p.author, '小张');
  assert.equal(p.cover_url, 'https://cdn.example/cover.jpg');
  assert.equal(p.stats.likes, 120);
  assert.equal(p.stats.views, 2400);
  assert.equal(p.publish_at, new Date(1700000000 * 1000).toISOString());
});

test('未配置解析服务时明确返回 NO_PARSER，不假装抓到数据', async () => {
  const r = await parseVideoLink({ url: 'https://v.douyin.com/x/', env: {} });
  assert.equal(r.ok, false);
  assert.equal(r.code, 'NO_PARSER');
  assert.ok(r.reason.includes('PARSE_API_BASE'));
});

test('配置解析服务后按 dtk 模式请求并归一化', async () => {
  const orig = globalThis.fetch;
  let hit = '';
  globalThis.fetch = async (url, opts) => {
    hit = url;
    assert.equal(opts.headers.Cookie, 'session=demo');
    return new Response(JSON.stringify({ data: { title: '测试标题', caption: '公开文案', transcript: '逐字稿内容', stats: { likes: 88 } } }), { status: 200 });
  };
  try {
    const r = await parseVideoLink({ url: 'https://v.douyin.com/x/', env: { PARSE_API_BASE: 'https://parser.example/', PARSE_API_TOKEN: 'session=demo' } });
    assert.equal(r.ok, true);
    assert.equal(r.parsed.title, '测试标题');
    assert.equal(r.parsed.transcript, '逐字稿内容');
    assert.equal(r.parsed.stats.likes, 88);
    assert.equal(hit, 'https://parser.example/api/v1/parse?wait=25');
  } finally {
    globalThis.fetch = orig;
  }
});
