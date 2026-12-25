// 热榜数据源：起零数据 ISAS（api.istero.com），免费会籍 100 次/天
// 范围定死为五家；腾讯/网易为泛新闻资讯榜，定位为传播案例与标题机制样本
export const HOT_SOURCES = [
  { id: 'douyin', name: '抖音', path: '/resource/v1/douyin/top', isNews: false },
  { id: 'toutiao', name: '今日头条', path: '/resource/v1/toutiao/top', isNews: false },
  { id: 'bilibili', name: '哔哩哔哩', path: '/resource/v1/bilibili/search/top', isNews: false },
  { id: 'tencent', name: '腾讯新闻', path: '/resource/v1/tencent/news/top', isNews: true },
  { id: 'netease', name: '网易新闻', path: '/resource/v1/news/163/hot', isNews: true }
];

export const CACHE_TTL_MS = 45 * 60 * 1000;
export const REQUEST_GAP_MS = 2000;

function str(v) {
  if (v === null || v === undefined) return '';
  return String(v).trim();
}

// 把五家不同的字段结构归一成统一条目
export function normalizeItems(sourceId, raw, limit = 10) {
  const src = HOT_SOURCES.find(s => s.id === sourceId);
  if (!src) return [];
  const list = Array.isArray(raw) ? raw
    : Array.isArray(raw?.data) ? raw.data
    : Array.isArray(raw?.data?.list) ? raw.data.list
    : [];
  const out = [];
  for (const it of list) {
    if (!it || typeof it !== 'object') continue;
    // 腾讯新闻的标题在 longtitle，排名键是 ranking
    const title = str(sourceId === 'tencent' ? (it.longtitle || it.title) : (it.title || it.longtitle));
    if (!title) continue;
    const rank = Number(sourceId === 'tencent' ? (it.ranking ?? it.rank) : (it.rank ?? it.ranking)) || (out.length + 1);
    const hot = str(it.hot_value || it.hot || it.readCount || '');
    const url = str(it.url || '');
    const tag = str(it.tag || it.source || '');
    out.push({
      id: `${sourceId}-${rank}-${title.slice(0, 24)}`,
      platform: sourceId,
      platformName: src.name,
      rank,
      title,
      hot,
      url,
      tag,
      isNews: src.isNews ? 1 : 0
    });
    if (out.length >= limit) break;
  }
  return out;
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// 统一读取热榜 Token：主名 ISAS_TOKEN，兼容几个常见别名；顺手去掉复制时带上的首尾引号
export const ISAS_TOKEN_KEYS = ['ISAS_TOKEN', 'ISAS_API_TOKEN', 'ISAS_KEY', 'ISAS_BEARER_TOKEN'];
export function resolveIsasToken(env = {}) {
  for (const key of ISAS_TOKEN_KEYS) {
    const raw = env?.[key];
    if (typeof raw !== 'string' && typeof raw !== 'number') continue;
    let v = String(raw).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1).trim();
    if (v) return { token: v, key };
  }
  return { token: '', key: '' };
}

// 只报「后端实际看得见什么」，不返回任何变量的值，便于定位 CF 环境变量配错环境/写错名字/值为空
export function envDiagnostics(env = {}) {
  const keys = Object.keys(env || {}).sort();
  const isas = resolveIsasToken(env);
  const rawIsas = env?.ISAS_TOKEN;
  return {
    keys,
    isas: Boolean(isas.token),
    isasKey: isas.key || '',
    // 「变量存在却用不了」时靠这三项区分：不是字符串 / 值是空 / 只是空白或带引号
    isasRawType: typeof rawIsas,
    isasRawLen: typeof rawIsas === 'string' ? rawIsas.length : -1,
    isasTokenLen: isas.token.length,
    agnes: Boolean(env?.AGNES_API_KEY),
    spark: Boolean(env?.SPARK_API_KEY),
    parser: Boolean(env?.PARSE_API_BASE),
    d1: Boolean(env?.DB),
    accessCode: Boolean(env?.ACCESS_CODE)
  };
}

// ISAS 限流较紧：串行拉取、间隔 ≥2 秒、429 退避重试一次；单源失败不阻塞其余
export async function fetchHotlists({ env = {}, fetchImpl = fetch, wait = sleep, gap = REQUEST_GAP_MS, limit = 10 }) {
  const { token } = resolveIsasToken(env);
  if (!token) {
    return { configured: false, fetchedAt: null, sources: [], items: [], error: '未配置 ISAS_TOKEN' };
  }
  const sources = [], items = [];
  let first = true;
  for (const s of HOT_SOURCES) {
    if (!first) await wait(gap);
    first = false;
    let ok = false, lastErr = '', res = null;
    for (let attempt = 0; attempt < 2 && !ok; attempt++) {
      if (attempt > 0) await wait(3000);
      try {
        res = await fetchImpl('https://api.istero.com' + s.path, {
          headers: { Authorization: 'Bearer ' + token }
        });
        if (res.status === 429) { lastErr = 'HTTP 429 限流'; continue; }
        if (!res.ok) { lastErr = `HTTP ${res.status}`; break; }
        const data = await res.json();
        if (data && data.code !== 200) { lastErr = `code ${data.code ?? '未知'}`; break; }
        const normalized = normalizeItems(s.id, data, limit);
        if (!normalized.length) { lastErr = '返回为空'; break; }
        items.push(...normalized);
        ok = true;
      } catch (e) {
        lastErr = e?.name === 'AbortError' ? '超时' : (e?.message || '请求失败');
      }
    }
    sources.push({ id: s.id, name: s.name, isNews: s.isNews, ok, count: items.filter(i => i.platform === s.id).length, error: ok ? '' : lastErr });
  }
  return { configured: true, fetchedAt: new Date().toISOString(), sources, items };
}

// 解析 AI 批量筛选结果，容错代码围栏与前后废话
export function parseVerdicts(text) {
  if (!text) return [];
  let clean = String(text).replace(/```(?:json)?/gi, '').trim();
  const start = clean.indexOf('[');
  const end = clean.lastIndexOf(']');
  if (start === -1 || end <= start) return [];
  clean = clean.slice(start, end + 1);
  try {
    const arr = JSON.parse(clean);
    if (!Array.isArray(arr)) return [];
    return arr.filter(x => x && typeof x === 'object' && x.id).map(x => ({
      id: String(x.id),
      verdict: ['fit', 'reference', 'skip'].includes(x.verdict) ? x.verdict : 'reference',
      evidence: str(x.evidence),
      judgement: str(x.judgement),
      path: str(x.path),
      reason: str(x.reason)
    }));
  } catch {
    return [];
  }
}
