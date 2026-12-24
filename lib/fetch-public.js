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
