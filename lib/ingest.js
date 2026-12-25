// 视频链接解析与文案/逐字稿入库归一化。
// 只做「公开可见内容」的取数：标题、文案、公开互动数、封面、语音转写。
// 不内置任何破解签名或绕风控的爬虫；解析服务由使用者在 Cloudflare 环境变量里自备。

const URL_RE = /https?:\/\/[^\s"'<>）)】\]]+/i;

export function detectPlatformFromUrl(url = '') {
  const s = String(url).toLowerCase();
  if (!s) return '';
  if (s.includes('douyin.com') || s.includes('iesdouyin.com')) return 'douyin';
  if (s.includes('xiaohongshu.com') || s.includes('xhslink.com')) return 'xiaohongshu';
  if (s.includes('bilibili.com') || s.includes('b23.tv')) return 'bilibili';
  if (s.includes('toutiao.com')) return 'toutiao';
  if (s.includes('weixin.qq.com') || s.includes('wechat.com') || s.includes('channels')) return 'shipinhao';
  return '';
}

export function extractVideoUrl(input = '') {
  const s = String(input || '').trim();
  if (!s) return '';
  const m = s.match(URL_RE);
  if (!m) return '';
  return m[0].replace(/[，。！？,.!?;；]+$/, '');
}

function firstString(...vals) {
  for (const v of vals) {
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return '';
}

function firstNumber(...vals) {
  for (const v of vals) {
    if (v === null || v === undefined || v === '') continue;
    const n = Number(v);
    if (Number.isFinite(n) && n >= 0) return n;
  }
  return null;
}

function pick(obj, paths) {
  for (const path of paths) {
    let cur = obj;
    for (const k of path.split('.')) {
      if (cur && typeof cur === 'object') cur = cur[k];
      else { cur = undefined; break; }
    }
    if (cur !== undefined && cur !== null && cur !== '') return cur;
  }
  return null;
}

function normalizeTime(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  const ms = Number.isFinite(n) && n > 1e8 ? (n > 1e11 ? n : n * 1000) : Date.parse(String(v));
  if (!Number.isFinite(ms) || ms <= 0) return null;
  return new Date(ms).toISOString();
}

// 兼容 douyin.wtf / 通用代理 / 自建中转的字段命名
export function normalizeParsed(raw, fallbackUrl = '') {
  if (!raw || typeof raw !== 'object') return null;
  const root = raw.data?.aweme_detail || raw.data?.data || raw.data || raw;
  const desc = firstString(
    pick(root, ['desc']), pick(root, ['caption']), pick(root, ['title']), pick(root, ['text']),
    pick(root, ['note_card.desc']), pick(root, ['note_card.title']), pick(root, ['content'])
  );
  const title = firstString(
    pick(root, ['title']), pick(root, ['note_card.title']), pick(root, ['desc']), pick(root, ['caption'])
  );
  const transcript = firstString(
    pick(root, ['transcript']), pick(root, ['transcription']), pick(root, ['subtitle']),
    pick(root, ['ai_transcript']), pick(root, ['voice_text']), pick(root, ['ocr_text']),
    pick(root, ['data.transcript'])
  );
  const cover = firstString(
    pick(root, ['cover_url']), pick(root, ['cover.url_list.0']), pick(root, ['cover.url']),
    pick(root, ['cover']), pick(root, ['thumbnail']), pick(root, ['image']),
    pick(root, ['note_card.image_list.0.url_default'])
  );
  const statsObj = pick(root, ['statistics']) || pick(root, ['stats']) || pick(root, ['metrics']) || root;
  const stats = {
    views: firstNumber(pick(statsObj, ['play_count']), pick(statsObj, ['views']), pick(statsObj, ['view'])),
    likes: firstNumber(pick(statsObj, ['digg_count']), pick(statsObj, ['likes']), pick(statsObj, ['like_count'])),
    favorites: firstNumber(pick(statsObj, ['collect_count']), pick(statsObj, ['favorites']), pick(statsObj, ['favorite_count'])),
    comments: firstNumber(pick(statsObj, ['comment_count']), pick(statsObj, ['comments'])),
    shares: firstNumber(pick(statsObj, ['share_count']), pick(statsObj, ['shares']))
  };
  for (const k of Object.keys(stats)) if (stats[k] === null) delete stats[k];
  const publishAt = normalizeTime(pick(root, ['publish_at']) || pick(root, ['create_time']) || pick(root, ['pubdate']) || pick(root, ['time']));
  const author = firstString(pick(root, ['author.nickname']), pick(root, ['author']), pick(root, ['user.nickname']));
  const hashtags = Array.isArray(root.hashtags) ? root.hashtags : (Array.isArray(root.challenges) ? root.challenges : []);
  const textHashtags = Array.isArray(root.text_extra)
    ? root.text_extra.map(t => t.hashtag_name).filter(Boolean)
    : (desc ? (String(desc).match(/#[^#\s]+/g) || []).map(s => s.slice(1)) : []);
  // 视频直链（抖音 play_addr）：有了它就能在抽屉里直接预览、并送去语音转写
  const playAddr = pick(root, ['video.play_addr.url_list.0']) || pick(root, ['video.play_addr_h264.url_list.0'])
    || pick(root, ['video.download_addr.url_list.0']) || pick(root, ['video_url']) || '';
  const durationMs = firstNumber(pick(root, ['video.duration']), pick(root, ['duration']));
  return {
    title: title.slice(0, 80) || (desc ? desc.slice(0, 40) : ''),
    caption: desc,
    transcript,
    hashtags: [...new Set([...hashtags, ...textHashtags])],
    cover_url: cover,
    video_url: firstString(pick(root, ['video_url']), pick(root, ['url']), pick(root, ['share_url']), fallbackUrl),
    video_play_url: playAddr,
    duration: durationMs ? Math.round(durationMs / 1000) : null,
    publish_at: publishAt,
    author,
    stats
  };
}

function authHeaders(env = {}) {
  const token = String(env.PARSE_API_TOKEN || '').trim();
  if (!token) return {};
  // Cookie 形态（含 =）按 cookie 传，兼容 douyin.wtf；其余按 Bearer
  return token.includes('=') ? { Cookie: token } : { Authorization: `Bearer ${token}` };
}

export async function parseVideoLink({ url, env = {} }) {
  const base = String(env.PARSE_API_BASE || '').trim().replace(/\/$/, '');
  if (!base || !/^https?:\/\//i.test(base)) {
    return { ok: false, code: 'NO_PARSER', reason: '未配置解析服务（PARSE_API_BASE），本次只保存手动填入的文案/逐字稿。' };
  }
  const mode = String(env.PARSE_API_MODE || 'dtk').toLowerCase();
  const endpoint = mode === 'dtk' ? `${base}/api/v1/parse?wait=25` : (mode === 'custom' ? base : `${base}/parse`);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45000);
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders(env) },
      body: JSON.stringify({ url }),
      signal: controller.signal
    });
    const raw = await res.text();
    let data = {};
    try { data = JSON.parse(raw); } catch {}
    if (!res.ok && data?.code !== 0) {
      return { ok: false, code: 'PARSE_FAILED', reason: `解析服务返回 HTTP ${res.status}：${String(data?.error?.message || data?.message || raw).slice(0, 120)}` };
    }
    const parsed = normalizeParsed(data, url);
    if (!parsed || (!parsed.title && !parsed.caption && !parsed.transcript)) {
      return { ok: false, code: 'EMPTY_PARSE', reason: '解析服务未返回标题/文案/逐字稿，可手动粘贴文案继续。' };
    }
    return { ok: true, parsed };
  } catch (e) {
    return { ok: false, code: 'PARSE_ERROR', reason: e?.name === 'AbortError' ? '解析超时，请稍后重试或直接粘贴文案' : `解析失败：${String(e?.message || e).slice(0, 120)}` };
  } finally {
    clearTimeout(timer);
  }
}
