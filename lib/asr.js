// 可选的语音转写：把视频直链交给 OpenAI 兼容的 /audio/transcriptions（如 Groq Whisper、硅基流动 SenseVoice）。
// 不配置 ASR_API_KEY 时不启用，界面会明确提示「未配置语音转写」，绝不假装拿到了逐字稿。
export const DEFAULT_ASR_BASE = 'https://api.groq.com/openai/v1';
export const DEFAULT_ASR_MODEL = 'whisper-large-v3-turbo';

export function asrReady(env = {}) {
  return Boolean(String(env.ASR_API_KEY || '').trim());
}

export async function transcribeVideoUrl({ env = {}, videoUrl, language = 'zh' } = {}) {
  const key = String(env.ASR_API_KEY || '').trim();
  if (!key) {
    return { ok: false, code: 'NO_ASR_KEY', reason: '未配置语音转写：在 Cloudflare 变量里加 ASR_API_KEY（OpenAI 兼容转写服务，如 Groq 免费额度 / 硅基流动 SenseVoice），再把 ASR_API_BASE、ASR_MODEL 按服务商填上即可。' };
  }
  if (!videoUrl) return { ok: false, code: 'NO_VIDEO', reason: '这条内容没有视频直链，无法转写；可点开原视频把口播稿粘贴进来。' };
  const base = String(env.ASR_API_BASE || DEFAULT_ASR_BASE).replace(/\/$/, '');
  const model = String(env.ASR_MODEL || DEFAULT_ASR_MODEL);
  // 先把视频/音频取回来（限制 24MB，避免 Workers 内存与请求体超限）
  let buf;
  try {
    const res = await fetch(videoUrl, { headers: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 13; Pixel 7)' } });
    if (!res.ok) return { ok: false, code: 'FETCH_VIDEO_FAILED', reason: `取视频失败：HTTP ${res.status}` };
    const len = Number(res.headers.get('content-length') || 0);
    if (len > 24 * 1024 * 1024) return { ok: false, code: 'VIDEO_TOO_BIG', reason: `视频 ${(len / 1048576).toFixed(1)}MB 超过 24MB 上限，无法直接转写；请粘贴口播稿。` };
    buf = await res.arrayBuffer();
    if (buf.byteLength > 24 * 1024 * 1024) return { ok: false, code: 'VIDEO_TOO_BIG', reason: '视频超过 24MB 上限，无法直接转写；请粘贴口播稿。' };
  } catch (e) {
    return { ok: false, code: 'FETCH_VIDEO_FAILED', reason: `取视频失败：${String(e?.message || e).slice(0, 80)}` };
  }
  try {
    const form = new FormData();
    form.append('file', new Blob([buf], { type: 'video/mp4' }), 'audio.mp4');
    form.append('model', model);
    form.append('language', language);
    form.append('response_format', 'json');
    const res = await fetch(`${base}/audio/transcriptions`, {
      method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: form
    });
    const raw = await res.text();
    let data = {};
    try { data = JSON.parse(raw); } catch {}
    if (!res.ok) return { ok: false, code: 'ASR_FAILED', reason: `转写服务返回 HTTP ${res.status}：${String(data?.error?.message || raw).slice(0, 160)}` };
    const text = String(data.text || data.transcript || data?.data?.text || '').trim();
    if (!text) return { ok: false, code: 'ASR_EMPTY', reason: '转写服务返回空结果（视频可能没有口播/纯音乐）。' };
    return { ok: true, text, model };
  } catch (e) {
    return { ok: false, code: 'ASR_FAILED', reason: `转写请求失败：${String(e?.message || e).slice(0, 100)}` };
  }
}
