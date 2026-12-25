// 语音转写：把视频直链交给语音识别，拿到口播逐字稿。
// 两种可用方式（任一即可，都免费额度）：
//  ① Cloudflare Workers AI 绑定：在 Pages 项目里加一个 AI 绑定（变量名 AI），不用任何 key；
//  ② OpenAI 兼容的转写接口：环境变量 ASR_API_KEY（如 Groq 免费 Whisper、硅基流动 SenseVoice），可选 ASR_API_BASE / ASR_MODEL。
// 都没配置时明确返回 NO_ASR_KEY，绝不假装拿到了逐字稿。
export const DEFAULT_ASR_BASE = 'https://api.groq.com/openai/v1';
export const DEFAULT_ASR_MODEL = 'whisper-large-v3-turbo';
const MAX_BYTES = 24 * 1024 * 1024; // 24MB（Groq 免费额度上限 25MB，留一点余量）
const MEDIA_UA = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Mobile Safari/537.36';

export function asrReady(env = {}) {
  return Boolean(String(env.ASR_API_KEY || '').trim() || (env.AI && typeof env.AI.run === 'function'));
}

function toBase64(u8) {
  let s = '';
  const chunk = 0x8000;
  for (let i = 0; i < u8.length; i += chunk) s += String.fromCharCode.apply(null, u8.subarray(i, i + chunk));
  return btoa(s);
}

export async function transcribeVideoUrl({ env = {}, videoUrl, language = 'zh' } = {}) {
  const key = String(env.ASR_API_KEY || '').trim();
  const hasWorkersAi = Boolean(env.AI && typeof env.AI.run === 'function');
  if (!key && !hasWorkersAi) {
    return {
      ok: false, code: 'NO_ASR_KEY',
      reason: '还没开语音转写：① 最省事——在 Cloudflare 控制台给这个 Pages 项目加一个 AI 绑定，变量名填 AI（免费额度，不用 key）；② 或者在环境变量里加 ASR_API_KEY（Groq 免费 Whisper key 即可），可选 ASR_API_BASE、ASR_MODEL。也可以直接把手里的口播稿贴进来。'
    };
  }
  if (!videoUrl) return { ok: false, code: 'NO_VIDEO', reason: '这条没有视频直链，取不到音频；点「打开原视频」或重新粘贴作品链接导入后再转写，也可以直接贴逐字稿。' };

  // 取回视频（带 Referer，抖音 CDN 需要）
  let buf;
  try {
    const res = await fetch(videoUrl, { headers: { 'User-Agent': MEDIA_UA, Referer: 'https://www.douyin.com/', Accept: '*/*' } });
    if (!res.ok) return { ok: false, code: 'FETCH_VIDEO_FAILED', reason: `取视频失败：HTTP ${res.status}（直链可能已过期，刷新这条作品后再试）` };
    const len = Number(res.headers.get('content-length') || 0);
    if (len > MAX_BYTES) return { ok: false, code: 'VIDEO_TOO_BIG', reason: `视频 ${(len / 1048576).toFixed(1)}MB 超过 ${MAX_BYTES / 1048576}MB 转写上限（通常是几分钟以上的长视频）；请把口播稿手动贴进来，或截取前段另存后再转写。` };
    buf = await res.arrayBuffer();
    if (buf.byteLength > MAX_BYTES) return { ok: false, code: 'VIDEO_TOO_BIG', reason: `视频超过 ${MAX_BYTES / 1048576}MB 转写上限；请粘贴口播稿。` };
    if (!buf.byteLength) return { ok: false, code: 'FETCH_VIDEO_FAILED', reason: '取到的视频是空的（直链可能已失效）。' };
  } catch (e) {
    return { ok: false, code: 'FETCH_VIDEO_FAILED', reason: `取视频失败：${String(e?.message || e).slice(0, 80)}` };
  }

  // ① OpenAI 兼容接口（Groq / 硅基流动等）
  let lastErr = '';
  if (key) {
    try {
      const base = String(env.ASR_API_BASE || DEFAULT_ASR_BASE).replace(/\/$/, '');
      const model = String(env.ASR_MODEL || DEFAULT_ASR_MODEL);
      const form = new FormData();
      form.append('file', new Blob([buf], { type: 'video/mp4' }), 'audio.mp4');
      form.append('model', model);
      form.append('language', language);
      form.append('response_format', 'json');
      const res = await fetch(`${base}/audio/transcriptions`, { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: form });
      const raw = await res.text();
      let data = {};
      try { data = JSON.parse(raw); } catch {}
      if (res.ok) {
        const text = String(data.text || data.transcript || data?.data?.text || '').trim();
        if (text) return { ok: true, text, model, provider: 'openai-compatible' };
        lastErr = '转写服务返回空结果（视频可能没有口播，只有音乐）';
      } else {
        lastErr = `转写服务返回 HTTP ${res.status}：${String(data?.error?.message || raw).slice(0, 160)}`;
      }
    } catch (e) { lastErr = `转写请求失败：${String(e?.message || e).slice(0, 100)}`; }
  }

  // ② Cloudflare Workers AI（免费额度，无需 key；只当没配 ASR_API_KEY 或上面失败时兜底）
  if (hasWorkersAi) {
    for (const model of ['@cf/openai/whisper-large-v3-turbo', '@cf/openai/whisper']) {
      try {
        const res = await env.AI.run(model, { audio: toBase64(new Uint8Array(buf)) });
        const text = String(res?.text || res?.result?.text || '').trim();
        if (text) return { ok: true, text, model, provider: 'workers-ai' };
      } catch (e) { lastErr = `Workers AI 转写失败：${String(e?.message || e).slice(0, 100)}`; }
    }
  }

  return { ok: false, code: lastErr ? 'ASR_FAILED' : 'ASR_EMPTY', reason: lastErr || '转写服务返回空结果（视频可能没有口播/纯音乐）。' };
}
