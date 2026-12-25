// 免登录公开数据直采。
// 抖音：分享链接/aweme_id → api.amemv.com/aweme/v1/aweme/detail/（免 Cookie、免签名，实测 2026-12 可用）
// B 站：BV/b23 短链 → api.bilibili.com 公开端点
// 都拿不到时回落到 PARSE_API_BASE 通用解析服务（若已配置）。

import { normalizeParsed, parseVideoLink } from './ingest.js';

const UA = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Mobile Safari/537.36';

export function extractAwemeId(input = '') {
  const s = String(input || '').trim();
  if (!s) return '';
  // 纯数字 aweme_id
  if (/^\d{15,25}$/.test(s)) return s;
  // www.douyin.com/video/123
  let m = s.match(/douyin\.com\/video\/(\d{15,25})/);
  if (m) return m[1];
  // share page /v/ 或 短链解析后的形态
  m = s.match(/\/share\/video\/(\d{15,25})/);
  if (m) return m[1];
  // query 形态
  m = s.match(/[?&]aweme_id=(\d{15,25})/);
  if (m) return m[1];
  return '';
}

export function extractBvid(input = '') {
  const s = String(input || '').trim();
  let m = s.match(/bilibili\.com\/video\/(BV[0-9A-Za-z]+)/i) || s.match(/b23\.tv\/([0-9A-Za-z]+)/);
  if (m) return m[1];
  if (m = s.match(/bilibili\.com\/(BV[0-9A-Za-z]+)/i)) return m[1];
  return '';
}

// 抖音账号 sec_uid 提取：支持粘贴主页链接、已带 MS4wLjABAAAA... 的裸串、或短链解析结果
export function extractSecUid(input = '') {
  const s = String(input || '').trim();
  if (!s) return '';
  if (/^MS4wLjABAAAA[0-9A-Za-z_\-]+$/i.test(s)) return s;
  // 主页链接 https://www.douyin.com/user/MS4wLjABAAAA...
  let m = s.match(/douyin\.com\/user\/(MS4wLjABAAAA[0-9A-Za-z_\-]+)/i);
  if (m) return m[1];
  // query 形态 sec_user_id=
  m = s.match(/[?&]sec_user_id=([0-9A-Za-z_\-]+)/);
  if (m) return m[1];
  return '';
}

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

async function fetchJson(url, { timeoutMs = 15000, headers = {} } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': UA, 'Accept': 'application/json,text/plain,*/*', ...headers },
      signal: controller.signal,
      redirect: 'follow'
    });
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch {}
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    if (!data) throw new Error('非 JSON 响应');
    return data;
  } finally {
    clearTimeout(timer);
  }
}

// 短链换 aweme_id：GET 不跟随重定向，从 Location 取
async function resolveShortToAwemeId(shortUrl) {
  try {
    const res = await fetch(shortUrl, {
      method: 'GET',
      redirect: 'manual',
      headers: { 'User-Agent': UA }
    });
    const loc = res.headers.get('Location') || '';
    return extractAwemeId(loc);
  } catch {
    return '';
  }
}

export async function fetchDouyinPublic({ url, awemeId, env = {} }) {
  let id = awemeId || extractAwemeId(url);
  if (!id && /v\.douyin\.com/i.test(String(url))) {
    id = await resolveShortToAwemeId(String(url).trim());
  }
  if (!id) return { ok: false, code: 'NO_ID', reason: '未从链接中提取到抖音视频 ID，请贴完整分享链接。' };

  const endpoint = `https://api.amemv.com/aweme/v1/aweme/detail/?aweme_id=${encodeURIComponent(id)}&aid=6383&device_platform=web&version_code=190500&version_name=19.5.0`;
  let detail;
  try {
    const data = await fetchJson(endpoint, { timeoutMs: 20000 });
    detail = data?.aweme_detail || data?.data?.aweme_detail;
  } catch (e) {
    return { ok: false, code: 'DOUYIN_API_FAILED', reason: `抖音公开接口请求失败：${String(e?.message || e).slice(0, 80)}` };
  }
  if (!detail || Number(detail.status?.code) !== 0 && !detail.desc) {
    // detail 为空通常表示作品不存在/私密/已删除
    if (!detail || (!detail.desc && !detail.statistics)) {
      return { ok: false, code: 'EMPTY', reason: '未取到作品信息：作品可能已删除、私密，或接口暂不可用。' };
    }
  }
  // 用统一归一化，字段口径与解析服务一致；抖音详情接口 play_count 恒为 0，需剔除避免误导
  const parsed = normalizeParsed({ data: { aweme_detail: detail } }, String(url || '').trim());
  if (parsed.stats.views === 0) delete parsed.stats.views;
  if (!parsed.title && !parsed.caption) {
    return { ok: false, code: 'EMPTY', reason: '未取到标题/文案，作品可能已删除或私密。' };
  }
  return { ok: true, source: 'douyin-direct', parsed };
}

export async function fetchBilibiliPublic({ url, env = {} }) {
  const bvid = extractBvid(url);
  if (!bvid) return { ok: false, code: 'NO_ID', reason: '未从链接中提取到 B 站 BV 号。' };
  try {
    const data = await fetchJson(`https://api.bilibili.com/x/web-interface/view?bvid=${encodeURIComponent(bvid)}`, { timeoutMs: 15000 });
    if (Number(data?.code) !== 0 || !data?.data) {
      return { ok: false, code: 'EMPTY', reason: `B 站接口返回：${data?.message || '未知错误'}` };
    }
    const d = data.data;
    const stats = {
      views: num(d.stat?.view),
      likes: num(d.stat?.like),
      favorites: num(d.stat?.favorite),
      comments: num(d.stat?.reply),
      shares: num(d.stat?.share)
    };
    for (const k of Object.keys(stats)) if (stats[k] === null) delete stats[k];
    return {
      ok: true,
      source: 'bilibili-direct',
      parsed: {
        title: (d.title || '').slice(0, 80),
        caption: d.desc || '',
        hashtags: [],
        transcript: '',
        cover_url: d.pic || '',
        video_url: `https://www.bilibili.com/video/${d.bvid}`,
        publish_at: num(d.pubdate) ? new Date(d.pubdate * 1000).toISOString() : null,
        author: d.owner?.name || '',
        stats
      }
    };
  } catch (e) {
    return { ok: false, code: 'BILI_API_FAILED', reason: `B 站接口请求失败：${String(e?.message || e).slice(0, 80)}` };
  }
}

// 抖音账号公开资料（昵称/签名/头像/作品数/粉丝/获赞）：免登录可用，用于把「链接」显示成「账号名」
export async function fetchDouyinUserInfo({ secUid, url } = {}) {
  const sUid = secUid || extractSecUid(url);
  if (!sUid) return { ok: false, code: 'NO_SEC_UID', reason: '未识别出 sec_uid' };
  const endpoint = `https://www.iesdouyin.com/web/api/v2/user/info/?sec_uid=${encodeURIComponent(sUid)}`;
  for (let i = 0; i < 2; i++) {
    try {
      const data = await fetchJson(endpoint, { timeoutMs: 12000 });
      const u = data?.user_info;
      if (u?.nickname) {
        return {
          ok: true,
          info: {
            nickname: String(u.nickname).trim(),
            signature: String(u.signature || '').trim(),
            avatar: u.avatar_medium?.url_list?.[0] || u.avatar_thumb?.url_list?.[0] || '',
            awemeCount: num(u.aweme_count),
            followerCount: num(u.mplatform_followers_count) ?? num(u.follower_count),
            totalFavorited: num(u.total_favorited),
            uniqueId: String(u.unique_id || u.short_id || '')
          }
        };
      }
    } catch {}
  }
  return { ok: false, code: 'USER_INFO_FAILED', reason: '未取到账号资料（用户信息接口暂不可用）' };
}

// 抖音账号作品列表：只认「用户作品」接口 aweme/post。
// 注意：aweme/v1/feed 是「全站推荐流」，传 sec_user_id 也不生效，会把别人的爆款当成自己的作品，已废弃。
// 2026-12 起免登录 aweme/post 多数账号返回空，此时返回 POST_LIST_UNAVAILABLE，由上层改用「第三方数据接口 / 作品链接批量导入」。
export async function fetchDouyinUserFeed({ url, secUid, limit = 30, env = {} }) {
  const sUid = secUid || extractSecUid(url);
  if (!sUid) return { ok: false, code: 'NO_SEC_UID', reason: '未从链接中识别出 sec_uid，请粘贴账号主页链接（douyin.com/user/... 形式，含 MS4wLjABAAAA... 那串）。' };
  const count = Math.min(Math.max(Number(limit) || 30, 1), 60);
  const works = [];
  let cursor = 0, hasMore = true, pages = 0;
  let lastFail = '';
  while (hasMore && works.length < count && pages < 3) {
    const endpoint = `https://api.amemv.com/aweme/v1/aweme/post/?sec_user_id=${encodeURIComponent(sUid)}&count=${Math.min(count, 20)}&max_cursor=${cursor}&aid=6383&device_platform=web&version_code=190500`;
    let data;
    try {
      data = await fetchJson(endpoint, { timeoutMs: 20000 });
    } catch (e) {
      lastFail = String(e?.message || e).slice(0, 80);
      break;
    }
    const list = data?.aweme_list || [];
    for (const item of list) {
      if (works.length >= count) break;
      const parsed = normalizeParsed({ data: { aweme_detail: item } }, `https://www.douyin.com/video/${item.aweme_id}`);
      const views = parsed.stats?.views;
      if (views === 0) delete parsed.stats.views;
      const cover = item.video?.cover?.url_list?.[0] || parsed.cover_url || '';
      const play = item.video?.play_addr?.url_list?.[0] || '';
      works.push({
        ...parsed,
        cover_url: cover,
        video_play_url: play,
        aweme_id: String(item.aweme_id || ''),
        is_top: item.is_top === 1 || item.is_top === true,
        source: 'douyin-user-post'
      });
    }
    hasMore = Boolean(data?.has_more) && works.length < count;
    cursor = data?.max_cursor ?? 0;
    if (!cursor) hasMore = false;
    pages++;
  }
  if (!works.length) {
    return {
      ok: false, code: 'POST_LIST_UNAVAILABLE', secUid: sUid, works: [],
      reason: lastFail
        ? `作品列表接口请求失败：${lastFail}`
        : '抖音已对免登录作品列表加了签名校验，这个账号的作品拉不到（不再用推荐流冒充）。改走：① 粘贴作品链接批量导入；② 配第三方数据接口；③ 用对标账号页的爆款参考库。'
    };
  }
  return { ok: true, source: 'douyin-user-post', secUid: sUid, works };
}

// 可选第三方数据接口（免登录、按 key 计费）：配了 DOUYIN_API_BASE + DOUYIN_API_KEY 才启用。
// 兼容 okdata 风格：GET {base}/v1/douyin/users/videos/list?id=<sec_uid>&view=full
export async function fetchViaDataApi({ secUid, url, limit = 30, env = {} } = {}) {
  const base = String(env.DOUYIN_API_BASE || '').trim().replace(/\/$/, '');
  const key = String(env.DOUYIN_API_KEY || '').trim();
  if (!base || !key) return null;
  const id = secUid || url || '';
  if (!id) return null;
  const endpoint = `${base}/v1/douyin/users/videos/list?id=${encodeURIComponent(id)}&view=full`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const res = await fetch(endpoint, {
      headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' }, signal: controller.signal
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data) return { ok: false, code: 'DATA_API_FAILED', reason: `数据接口返回 HTTP ${res.status}` };
    const items = data?.data?.items || data?.items || data?.data?.list || data?.list || [];
    if (!Array.isArray(items) || !items.length) return { ok: false, code: 'DATA_API_EMPTY', reason: '第三方数据接口没有返回作品' };
    const works = items.slice(0, Math.max(Number(limit) || 30, 1)).map(it => {
      const m = it.metrics || it.statistics || it.stats || {};
      const stats = {};
      const put = (k, v) => { if (v !== null && v !== undefined && Number.isFinite(Number(v)) && Number(v) > 0) stats[k] = Number(v); };
      put('views', m.play_count ?? m.views ?? m.view);
      put('likes', m.likes ?? m.digg_count ?? m.like_count);
      put('favorites', m.favorites ?? m.collect_count ?? m.favorite_count);
      put('comments', m.comments ?? m.comment_count);
      put('shares', m.shares ?? m.share_count);
      return {
        aweme_id: String(it.id || it.aweme_id || ''),
        title: String(it.title || it.desc || it.caption || '').slice(0, 80),
        caption: String(it.desc || it.caption || it.title || ''),
        transcript: '',
        hashtags: Array.isArray(it.hashtags) ? it.hashtags : [],
        cover_url: it.cover_url || it.cover || '',
        video_play_url: it.video_url || it.play_url || '',
        video_url: it.share_url || it.url || (it.id ? `https://www.douyin.com/video/${it.id}` : ''),
        publish_at: it.published_at || it.create_time || it.publish_time || null,
        author: it.author?.name || it.author?.nickname || it.author || '',
        stats,
        is_top: Boolean(it.is_pinned || it.is_top),
        source: 'data-api'
      };
    });
    return { ok: true, source: 'data-api', secUid: secUid || extractSecUid(url), works };
  } catch (e) {
    return { ok: false, code: 'DATA_API_FAILED', reason: `第三方数据接口请求失败：${String(e?.message || e).slice(0, 80)}` };
  } finally {
    clearTimeout(timer);
  }
}

// 账号作品列表统一入口：当前仅支持抖音；B 站作品列表需登录，暂不可靠
export async function fetchAccountWorks({ platform = 'douyin', url = '', secUid = '', limit = 30, env = {} }) {
  if (platform === 'bilibili') {
    return { ok: false, code: 'NOT_SUPPORTED', reason: 'B 站账号作品列表当前需登录，暂不自动抓取；可粘贴单条视频链接导入。' };
  }
  if (platform !== 'douyin') {
    return { ok: false, code: 'NOT_SUPPORTED', reason: '当前仅支持抖音账号作品列表抓取。' };
  }
  const infoRes = await fetchDouyinUserInfo({ secUid, url });
  const info = infoRes.ok ? infoRes.info : null;
  let r;
  try {
    r = await fetchDouyinUserFeed({ url, secUid, limit, env });
  } catch (e) {
    r = { ok: false, code: 'DOUYIN_FEED_FAILED', reason: String(e?.message || e).slice(0, 100) };
  }
  if (r.ok) return { ...r, info };
  const viaApi = await fetchViaDataApi({ secUid: secUid || r.secUid, url, limit, env }).catch(() => null);
  if (viaApi?.ok) return { ...viaApi, info, secUid: secUid || r.secUid };
  return { ok: false, code: r.code || 'EMPTY', reason: [r.reason, viaApi?.reason].filter(Boolean).join('；'), info, secUid: secUid || r.secUid };
}

// 主入口：按平台先走内置直采，再回落 PARSE_API_BASE 通用服务
export async function fetchPublicData({ url, platform, env = {} }) {
  const platformId = String(platform || '').trim();
  const results = [];
  if (platformId === 'douyin') {
    const r = await fetchDouyinPublic({ url, env });
    if (r.ok) return r;
    results.push(`抖音直采：${r.reason}`);
  } else if (platformId === 'bilibili') {
    const r = await fetchBilibiliPublic({ url, env });
    if (r.ok) return r;
    results.push(`B 站直采：${r.reason}`);
  }
  // 回落通用解析服务
  if (env.PARSE_API_BASE) {
    const r = await parseVideoLink({ url, env });
    if (r.ok) return { ...r, source: 'parse-service' };
    results.push(`解析服务：${r.reason}`);
  }
  if (!platformId) {
    // 未指定平台时，若链接像抖音则再试一次
    if (/douyin\.com|iesdouyin\.com/i.test(String(url))) {
      const r = await fetchDouyinPublic({ url, env });
      if (r.ok) return r;
      results.push(`抖音直采（补试）：${r.reason}`);
    }
  }
  return {
    ok: false,
    code: 'ALL_FAILED',
    reason: results.length ? results.join('；') : '未配置任何可用的公开数据通道'
  };
}
