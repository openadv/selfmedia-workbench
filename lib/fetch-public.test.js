import test from 'node:test';
import assert from 'node:assert/strict';
import { extractAwemeId, extractBvid, extractSecUid, fetchDouyinPublic, fetchBilibiliPublic, fetchDouyinUserFeed, fetchDouyinUserInfo, fetchAccountWorks, fetchPublicData } from './fetch-public.js';

test('从链接中提取 aweme_id 与 bvid', () => {
  assert.equal(extractAwemeId('https://www.douyin.com/video/7697926023714737408'), '7697926023714737408');
  assert.equal(extractAwemeId('https://v.douyin.com/abc/?aweme_id=7697926023714737408'), '7697926023714737408');
  assert.equal(extractAwemeId('7697926023714737408'), '7697926023714737408');
  assert.equal(extractBvid('https://www.bilibili.com/video/BV1xx411c7mD?spm=1'), 'BV1xx411c7mD');
  assert.equal(extractBvid('https://b23.tv/abcDEF'), 'abcDEF');
  assert.equal(extractAwemeId('https://example.com'), '');
});

test('抖音免登录直采：归一化标题/文案/标签/统计，剔除恒为 0 的播放量', async () => {
  const raw = {
    status_code: 0,
    aweme_detail: {
      desc: '关于爱情我终于想明白了\n#爱情观 #人生感悟',
      create_time: 1792364400,
      author: { nickname: '小张' },
      video: { cover: { url_list: ['https://cdn/cover.jpg'] }, play_addr: { url_list: ['https://cdn/v.mp4'] } },
      text_extra: [{ hashtag_name: '爱情观' }, { hashtag_name: '人生感悟' }],
      statistics: { digg_count: 16172948, collect_count: 5550663, comment_count: 239940, share_count: 7456692, play_count: 0 }
    }
  };
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    assert.ok(String(url).includes('api.amemv.com/aweme/v1/aweme/detail/'));
    assert.ok(String(url).includes('aweme_id=7697926023714737408'));
    assert.equal(opts.headers['User-Agent'].includes('Pixel 7'), true);
    return new Response(JSON.stringify(raw), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  try {
    const r = await fetchDouyinPublic({ url: 'https://www.douyin.com/video/7697926023714737408', env: {} });
    assert.equal(r.ok, true);
    assert.equal(r.source, 'douyin-direct');
    assert.equal(r.parsed.author, '小张');
    assert.equal(r.parsed.stats.likes, 16172948);
    assert.equal(r.parsed.stats.favorites, 5550663);
    assert.equal(r.parsed.stats.comments, 239940);
    assert.equal(r.parsed.stats.shares, 7456692);
    assert.equal(r.parsed.stats.views, undefined, '播放量恒为 0 应被剔除');
    assert.ok(r.parsed.hashtags.includes('爱情观'));
    assert.ok(r.parsed.hashtags.includes('人生感悟'));
    assert.equal(r.parsed.publish_at, new Date(1792364400 * 1000).toISOString());
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('未指定平台但链接像抖音时，fetchPublicData 会补试直采', async () => {
  const raw = { status_code: 0, aweme_detail: { desc: '标题', create_time: 1792364400, statistics: { digg_count: 10 } } };
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify(raw), { status: 200, headers: { 'Content-Type': 'application/json' } });
  try {
    const r = await fetchPublicData({ url: 'https://v.douyin.com/share?aweme_id=7697926023714737408', platform: '', env: {} });
    assert.equal(r.ok, true);
    assert.equal(r.source, 'douyin-direct');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('B 站直采归一化', async () => {
  const raw = { code: 0, data: { bvid: 'BV1xx411c7mD', title: '测试', desc: '简介', pic: 'https://i.b/static.png', pubdate: 1792364400, owner: { name: 'up主' }, stat: { view: 100, like: 5, favorite: 2, reply: 3, share: 1 } } };
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify(raw), { status: 200, headers: { 'Content-Type': 'application/json' } });
  try {
    const r = await fetchBilibiliPublic({ url: 'https://www.bilibili.com/video/BV1xx411c7mD', env: {} });
    assert.equal(r.ok, true);
    assert.equal(r.parsed.title, '测试');
    assert.equal(r.parsed.stats.views, 100);
    assert.equal(r.parsed.stats.likes, 5);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('直采全部失败且未配置解析服务时给出 ALL_FAILED', async () => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('network down'); };
  try {
    const r = await fetchPublicData({ url: 'https://www.douyin.com/video/7697926023714737408', platform: 'douyin', env: {} });
    assert.equal(r.ok, false);
    assert.equal(r.code, 'ALL_FAILED');
    assert.ok(r.reason.includes('抖音直采'));
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('从主页链接提取 sec_uid', () => {
  assert.equal(extractSecUid('https://www.douyin.com/user/MS4wLjABAAAA123456'), 'MS4wLjABAAAA123456');
  assert.equal(extractSecUid('MS4wLjABAAAA789xyz'), 'MS4wLjABAAAA789xyz');
  assert.equal(extractSecUid('https://www.douyin.com/other'), '');
});

test('抖音账号作品列表：只走 aweme/post（不再用全站推荐流 feed 冒充账号作品）', async () => {
  const items = [1, 2, 3].map(i => ({
    aweme_id: String(7697926023714737000 + i),
    desc: `标题 ${i}`,
    create_time: 1792364400 - i * 86400,
    is_top: i === 1 ? 1 : 0,
    author: { nickname: '小张' },
    video: { cover: { url_list: [`https://cdn/c${i}.jpg`] }, play_addr: { url_list: [`https://cdn/v${i}.mp4`] }, duration: 45000 },
    text_extra: [{ hashtag_name: '标签' + i }],
    statistics: { digg_count: i * 100, collect_count: i * 10, comment_count: i, share_count: i * 2, play_count: 0 }
  }));
  const urls = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    urls.push(String(url));
    if (String(url).includes('/aweme/v1/aweme/post/')) {
      return new Response(JSON.stringify({ aweme_list: items, has_more: false, max_cursor: 0 }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (String(url).includes('/user/info/')) {
      return new Response(JSON.stringify({ user_info: { nickname: '小张本人', aweme_count: 209, total_favorited: 1000, avatar_thumb: { url_list: ['https://cdn/a.jpg'] } } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response('{}', { status: 200 });
  };
  try {
    const r = await fetchAccountWorks({ platform: 'douyin', url: 'https://www.douyin.com/user/MS4wLjABAAAA123456', limit: 3, env: {} });
    assert.equal(r.ok, true);
    assert.equal(r.works.length, 3);
    assert.equal(r.works[0].author, '小张');
    assert.equal(r.works[0].stats.likes, 100);
    assert.equal(r.works[0].stats.views, undefined, '播放量恒为 0 应剔除');
    assert.equal(r.works[0].cover_url, 'https://cdn/c1.jpg');
    assert.equal(r.works[0].video_play_url, 'https://cdn/v1.mp4');
    assert.equal(r.works[0].duration, 45);
    assert.equal(r.works[0].is_top, true);
    assert.ok(r.works[0].hashtags.includes('标签1'));
    assert.equal(r.info.nickname, '小张本人', '昵称取账号资料，不用作品作者凑');
    assert.ok(!urls.some(u => u.includes('/aweme/v1/feed/')), '绝不能再调推荐流 feed');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('免登录作品列表拿不到时：账号资料照样回传，并给出可执行原因', async () => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).includes('/aweme/v1/aweme/post/')) return new Response(JSON.stringify({ aweme_list: [], has_more: 0, max_cursor: 0 }), { status: 200 });
    if (String(url).includes('/user/info/')) return new Response(JSON.stringify({ user_info: { nickname: '小张本人', aweme_count: 5 } }), { status: 200 });
    return new Response('{}', { status: 200 });
  };
  try {
    const r = await fetchAccountWorks({ platform: 'douyin', url: 'https://www.douyin.com/user/MS4wLjABAAAA123456', env: {} });
    assert.equal(r.ok, false);
    assert.equal(r.code, 'POST_LIST_UNAVAILABLE');
    assert.equal(r.info.nickname, '小张本人');
    assert.ok(r.reason.includes('粘贴作品链接'));
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('账号作品列表统一入口：B 站明确不支持', async () => {
  const r = await fetchAccountWorks({ platform: 'bilibili', url: 'https://space.bilibili.com/1', env: {} });
  assert.equal(r.ok, false);
  assert.equal(r.code, 'NOT_SUPPORTED');
});
