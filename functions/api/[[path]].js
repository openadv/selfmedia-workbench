import { diagnose, getWindow, DEFAULT_CONFIG } from '../../lib/diagnose.js';
import { callAI, modelStatus, setAiPrefer, normalizeAiPrefer, DEFAULT_PROFILE, BUILTIN_CRITERIA } from '../../lib/ai.js';
import { fetchHotlists, CACHE_TTL_MS, parseVerdicts, resolveIsasToken, envDiagnostics } from '../../lib/hotlist.js';
import { generateTopicDraft, generateRevision, parseTopicList, parseKeywordDraft, firstCover, patchSentence } from '../../lib/draft.js';
import { generateDeepDiagnose } from '../../lib/deep-diagnose.js';
import { parseVideoLink, extractVideoUrl, detectPlatformFromUrl, normalizeParsed } from '../../lib/ingest.js';
import { fetchPublicData, fetchAccountWorks, extractAwemeId } from '../../lib/fetch-public.js';
import { generateCoverImage, buildCoverPrompt, coverImageRatio, DEFAULT_IMAGE_MODEL } from '../../lib/image.js';
import { runStep, ruleCheck, STAGE_LABELS as PIPE_STAGE_LABELS, MAX_ROUNDS } from '../../lib/pipeline.js';
import { generateTeardown } from '../../lib/teardown.js';
import { transcribeVideoUrl } from '../../lib/asr.js';

const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
});
const fail = (message, status = 400) => json({ error: message }, status);
const now = () => new Date().toISOString();
const uid = () => crypto.randomUUID();

// 选题固定类目：每条选题必须归一类，前端按类筛选。用户可按账号定位增删。
const TOPIC_CATEGORIES = ['生活', '时政', '科技', '财经', '知识', '美食', '情感', '方法论', '其他'];
const isValidCategory = (c) => !c || TOPIC_CATEGORIES.includes(c);

const NEW_TABLES = [
  `CREATE TABLE IF NOT EXISTS notes (
    id TEXT PRIMARY KEY, kind TEXT NOT NULL DEFAULT 'life', text TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT '', used INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'dialogue',
    stage TEXT NOT NULL DEFAULT 'topic', topic TEXT NOT NULL DEFAULT '', angle TEXT NOT NULL DEFAULT '',
    script TEXT NOT NULL DEFAULT '', review TEXT NOT NULL DEFAULT '', cover_texts TEXT NOT NULL DEFAULT '[]',
    cover_template TEXT NOT NULL DEFAULT 'bold', cover_ratio TEXT NOT NULL DEFAULT '3:4',
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS versions (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL, stage TEXT NOT NULL,
    content TEXT NOT NULL, created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS chats (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL, stage TEXT NOT NULL,
    role TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS profile (
    key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS hotlist_cache (
    key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS hotlist_items (
    id TEXT PRIMARY KEY, platform TEXT NOT NULL, rank INTEGER NOT NULL DEFAULT 0,
    title TEXT NOT NULL, hot TEXT NOT NULL DEFAULT '', url TEXT NOT NULL DEFAULT '',
    tag TEXT NOT NULL DEFAULT '', is_news INTEGER NOT NULL DEFAULT 0,
    verdict TEXT NOT NULL DEFAULT 'unscreened', evidence TEXT NOT NULL DEFAULT '',
    judgement TEXT NOT NULL DEFAULT '', path TEXT NOT NULL DEFAULT '',
    reason TEXT NOT NULL DEFAULT '', screened_at TEXT,
    batch_at TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS topics (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'dialogue',
    category TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pooled', evidence TEXT NOT NULL DEFAULT '',
    judgement TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '',
    platform TEXT NOT NULL DEFAULT '', hot_id TEXT NOT NULL DEFAULT '',
    project_id TEXT NOT NULL DEFAULT '', angle TEXT NOT NULL DEFAULT '',
    script TEXT NOT NULL DEFAULT '', review TEXT NOT NULL DEFAULT '',
    cover_texts TEXT NOT NULL DEFAULT '[]', draft_status TEXT NOT NULL DEFAULT 'pending',
    draft_error TEXT NOT NULL DEFAULT '', draft_at TEXT,
    cover_template TEXT NOT NULL DEFAULT 'bold', cover_ratio TEXT NOT NULL DEFAULT '3:4',
    confirmed INTEGER NOT NULL DEFAULT 0, revision_count INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS preferences (
    id TEXT PRIMARY KEY, scope TEXT NOT NULL DEFAULT 'voice', rule TEXT NOT NULL,
    replacement TEXT NOT NULL DEFAULT '', origin TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS accounts (
    id TEXT PRIMARY KEY, platform TEXT NOT NULL DEFAULT 'douyin',
    nickname TEXT NOT NULL DEFAULT '', home_url TEXT NOT NULL DEFAULT '',
    sec_uid TEXT NOT NULL DEFAULT '', fetch_limit INTEGER NOT NULL DEFAULT 30,
    keywords TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL DEFAULT 'mine',
    meta TEXT NOT NULL DEFAULT '{}',
    last_fetched_at TEXT, last_error TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS runs (
    id TEXT PRIMARY KEY, topic_id TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'queued',
    stage TEXT NOT NULL DEFAULT 'gather', round INTEGER NOT NULL DEFAULT 1,
    feedback TEXT NOT NULL DEFAULT '', state TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL, finished_at TEXT
  )`
];

// 老库补列：CREATE TABLE IF NOT EXISTS 不会改已存在的表，这里逐列迁移
const TOPIC_EXTRA_COLUMNS = [
  ['angle', "TEXT NOT NULL DEFAULT ''"],
  ['script', "TEXT NOT NULL DEFAULT ''"],
  ['review', "TEXT NOT NULL DEFAULT ''"],
  ['cover_texts', "TEXT NOT NULL DEFAULT '[]'"],
  ['draft_status', "TEXT NOT NULL DEFAULT 'pending'"],
  ['draft_error', "TEXT NOT NULL DEFAULT ''"],
  ['draft_at', 'TEXT'],
  ['cover_template', "TEXT NOT NULL DEFAULT 'bold'"],
  ['cover_ratio', "TEXT NOT NULL DEFAULT '3:4'"],
  ['confirmed', 'INTEGER NOT NULL DEFAULT 0'],
  ['revision_count', 'INTEGER NOT NULL DEFAULT 0'],
  ['category', "TEXT NOT NULL DEFAULT ''"]
];

const ACCOUNT_EXTRA_COLUMNS = [
  ['keywords', "TEXT NOT NULL DEFAULT ''"],
  ['kind', "TEXT NOT NULL DEFAULT 'mine'"],
  ['meta', "TEXT NOT NULL DEFAULT '{}'"]
];

const CONTENT_EXTRA_COLUMNS = [
  ['video_url', "TEXT NOT NULL DEFAULT ''"],
  ['cover_url', "TEXT NOT NULL DEFAULT ''"],
  ['caption', "TEXT NOT NULL DEFAULT ''"],
  ['transcript', "TEXT NOT NULL DEFAULT ''"],
  ['author', "TEXT NOT NULL DEFAULT ''"],
  ['public_stats', "TEXT NOT NULL DEFAULT '{}'"],
  ['account_id', "TEXT NOT NULL DEFAULT ''"],
  ['video_play_url', "TEXT NOT NULL DEFAULT ''"],
  ['duration', 'INTEGER'],
  ['teardown_json', 'TEXT']
];
const DIAGNOSIS_EXTRA_COLUMNS = [
  ['deep_json', 'TEXT']
];

const schemaReady = new WeakSet();
async function ensureSchema(db) {
  if (schemaReady.has(db)) return;
  for (const sql of NEW_TABLES) await db.prepare(sql).run();
  for (const [table, extra] of [['topics', TOPIC_EXTRA_COLUMNS], ['contents', CONTENT_EXTRA_COLUMNS], ['diagnoses', DIAGNOSIS_EXTRA_COLUMNS], ['accounts', ACCOUNT_EXTRA_COLUMNS]]) {
    let cols = [];
    try {
      const info = await db.prepare(`PRAGMA table_info(${table})`).all();
      cols = (info.results || []).map(r => r.name);
    } catch {}
    for (const [name, decl] of extra) {
      if (!cols.includes(name)) {
        try { await db.prepare(`ALTER TABLE ${table} ADD COLUMN ${name} ${decl}`).run(); } catch {}
        // 老库一次性回填：带关键词的旧账号原本是「爆款参考库」，迁到对标账号
        if (table === 'accounts' && name === 'kind') {
          try { await db.prepare("UPDATE accounts SET kind = 'benchmark' WHERE keywords <> ''").run(); } catch {}
        }
      }
    }
  }
  schemaReady.add(db);
}

function parseFields(row) {
  try { return JSON.parse(row.fields_json || '[]'); } catch { return []; }
}
function parseMetrics(row) {
  try { return JSON.parse(row.metrics_json || '{}'); } catch { return {}; }
}
function parseReport(row) {
  if (!row) return null;
  try {
    const report = JSON.parse(row.report_json);
    if (row.deep_json) report.deep = parseJson(row.deep_json, null);
    return report;
  } catch { return null; }
}
function parseJson(text, fallback) {
  try { return JSON.parse(text); } catch { return fallback; }
}
function labelMap(fields) {
  return Object.fromEntries(fields.map(f => [f.key, f.label]));
}
function typeMap(fields) {
  return Object.fromEntries(fields.map(f => [f.key, f.type]));
}
async function readBody(request) {
  try { return await request.json(); } catch { return {}; }
}

async function insertSnapshotWithReport(db, content, metrics, filledAt, config) {
  const dataAgeMinutes = Math.max(0, (Date.parse(filledAt) - Date.parse(content.publish_at)) / 60000);
  const platformRow = await db.prepare('SELECT * FROM platforms WHERE id = ?').bind(content.platform).first();
  const fields = parseFields(platformRow || {});
  const window = getWindow(dataAgeMinutes, config);
  const histRows = await db.prepare('SELECT metrics_json FROM snapshots WHERE platform = ? AND window = ? AND filled_at < ?')
    .bind(content.platform, window, filledAt).all();
  // 账号内基线：同账号其他作品的公开互动（跨窗口也行）——同窗口样本不够时用它，避免「样本不足」就什么都不判
  let accountId = content.account_id || '';
  if (!accountId) {
    const cRow = await db.prepare('SELECT account_id FROM contents WHERE id = ?').bind(content.id).first().catch(() => null);
    accountId = cRow?.account_id || '';
  }
  let accountMetrics = [];
  if (accountId) {
    const acctRows = await db.prepare('SELECT public_stats FROM contents WHERE account_id = ? AND id <> ? AND platform = ?')
      .bind(accountId, content.id, content.platform).all();
    accountMetrics = (acctRows.results || []).map(r => parseJson(r.public_stats, {})).filter(m => m && Object.keys(m).length);
  }
  const report = diagnose({
    platform: content.platform, metrics, dataAgeMinutes,
    historicalMetrics: (histRows.results || []).map(parseMetrics),
    accountMetrics,
    fieldLabels: labelMap(fields), fieldTypes: typeMap(fields), config
  });
  const snapId = uid(), diagId = uid(), t = now();
  await db.prepare('INSERT INTO snapshots (id, content_id, platform, filled_at, data_age_minutes, window, metrics_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(snapId, content.id, content.platform, filledAt, Math.round(dataAgeMinutes), window, JSON.stringify(metrics), t).run();
  await db.prepare('INSERT INTO diagnoses (id, snapshot_id, content_id, report_json, created_at) VALUES (?, ?, ?, ?, ?)')
    .bind(diagId, snapId, content.id, JSON.stringify(report), t).run();
  return { snapshot: { id: snapId, filled_at: filledAt, data_age_minutes: Math.round(dataAgeMinutes), window, metrics }, report };
}

function serializeTopic(row) {
  return { ...row, cover_texts: parseJson(row.cover_texts, []) };
}

function serializeContent(row) {
  if (!row) return null;
  const { public_stats, teardown_json, ...rest } = row;
  return { ...rest, public_stats: parseJson(public_stats, {}), teardown: parseJson(teardown_json, null) };
}

async function saveIngestedContent(db, { body, url, parsed, env }) {
  const caption = String(body.caption || '').trim() || parsed?.caption || '';
  const transcript = String(body.transcript || '').trim() || parsed?.transcript || '';
  const videoUrl = url || parsed?.video_url || '';
  const platform = String(body.platform || '').trim() || detectPlatformFromUrl(videoUrl);
  if (!platform) throw Object.assign(new Error('请选平台，或贴上能识别平台的视频链接'), { status: 400 });
  const exists = await db.prepare('SELECT id FROM platforms WHERE id = ?').bind(platform).first();
  if (!exists) throw Object.assign(new Error('未知平台'), { status: 400 });
  const title = String(body.title || '').trim() || parsed?.title || (caption || transcript).slice(0, 30) || '未命名视频';
  const publishAt = body.publish_at ? new Date(body.publish_at).toISOString() : (parsed?.publish_at || now());
  if (Number.isNaN(Date.parse(publishAt))) throw Object.assign(new Error('发布时间格式不正确'), { status: 400 });
  const coverUrl = String(body.cover_url || '').trim() || parsed?.cover_url || '';
  const playUrl = parsed?.video_play_url || '';
  const duration = parsed?.duration || null;
  const author = parsed?.author || '';
  const publicStats = parsed?.stats || {};
  const t = now();
  let contentId = null;
  if (videoUrl) {
    const dup = await db.prepare('SELECT id FROM contents WHERE video_url = ? LIMIT 1').bind(videoUrl).first();
    if (dup) contentId = dup.id;
  }
  if (contentId) {
    await db.prepare(`UPDATE contents SET title = ?, caption = ?, transcript = ?, video_url = ?, cover_url = ?, video_play_url = ?, duration = ?, author = ?, public_stats = ?, publish_at = ?, updated_at = ? WHERE id = ?`)
      .bind(title, caption, transcript, videoUrl, coverUrl, playUrl, duration, author, JSON.stringify(publicStats), publishAt, t, contentId).run();
  } else {
    contentId = uid();
    await db.prepare(`INSERT INTO contents
      (id, title, platform, publish_at, status, note, video_url, cover_url, caption, transcript, author, public_stats, video_play_url, duration, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'published', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(contentId, title, platform, publishAt, String(body.note || ''), videoUrl, coverUrl, caption, transcript, author, JSON.stringify(publicStats), playUrl, duration, t, t).run();
  }
  let autoSnapshot = false;
  if (Object.keys(publicStats).length) {
    const platformRow = await db.prepare('SELECT * FROM platforms WHERE id = ?').bind(platform).first();
    const allowed = new Set(parseFields(platformRow || {}).map(f => f.key));
    const metrics = {};
    for (const [k, v] of Object.entries(publicStats)) if (allowed.has(k) && Number.isFinite(v)) metrics[k] = v;
    const settingRow = await db.prepare("SELECT value FROM settings WHERE key = 'diagnose_config'").first();
    let config = DEFAULT_CONFIG;
    try { config = { ...DEFAULT_CONFIG, ...JSON.parse(settingRow?.value || '{}') }; } catch {}
    if (Object.keys(metrics).length) {
      await insertSnapshotWithReport(db, { id: contentId, platform, publish_at: publishAt }, metrics, t, config);
      autoSnapshot = true;
    }
  }
  const content = await db.prepare('SELECT * FROM contents WHERE id = ?').bind(contentId).first();
  return { content: serializeContent(content), autoSnapshot, source: parsed?._source || '' };
}

// 把抓到的账号作品列表逐条去重入库（contents）。
// 以 video_url 去重：已存在则刷新公开数据，否则新建。默认只为「最近 1 周」内的作品自动生成快照，
// 历史作品只存公开数据、点开再看时再刷新，避免一上来就给几十条全量做漏斗诊断。
async function upsertAccountWorks(db, { account, works, env }) {
  const platform = account.platform;
  const platformRow = await db.prepare('SELECT * FROM platforms WHERE id = ?').bind(platform).first();
  if (!platformRow) return { created: 0, refreshed: 0, skipped: works.length, reason: `平台 ${platform} 不存在` };
  const allowed = new Set(parseFields(platformRow).map(f => f.key));
  const settingRow = await db.prepare("SELECT value FROM settings WHERE key = 'diagnose_config'").first();
  let config = DEFAULT_CONFIG;
  try { config = { ...DEFAULT_CONFIG, ...JSON.parse(settingRow?.value || '{}') }; } catch {}

  const since1w = new Date(Date.now() - 7 * 86400000).toISOString();
  let created = 0, refreshed = 0, snapshotted = 0;
  for (const w of works) {
    const videoUrl = w.video_url || '';
    const caption = String(w.caption || '').trim();
    const title = String(w.title || '').trim() || caption.slice(0, 30) || '未命名视频';
    const publishAt = w.publish_at || now();
    const publicStats = w.stats || {};
    const t = now();
    let contentId = null;
    if (videoUrl) {
      const dup = await db.prepare('SELECT id FROM contents WHERE video_url = ? LIMIT 1').bind(videoUrl).first();
      if (dup) contentId = dup.id;
    }
    if (contentId) {
      await db.prepare(`UPDATE contents SET title = ?, caption = ?, video_url = ?, cover_url = ?, author = ?, public_stats = ?, publish_at = ?, account_id = ?, video_play_url = ?, duration = ?, updated_at = ? WHERE id = ?`)
        .bind(title, caption, videoUrl, w.cover_url || '', w.author || '', JSON.stringify(publicStats), publishAt, account.id, w.video_play_url || '', w.duration || null, t, contentId).run();
      refreshed++;
    } else {
      contentId = uid();
      await db.prepare(`INSERT INTO contents
        (id, title, platform, publish_at, status, note, video_url, cover_url, caption, transcript, author, public_stats, account_id, video_play_url, duration, created_at, updated_at)
        VALUES (?, ?, ?, ?, 'published', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(contentId, title, platform, publishAt, '账号作品抓取', videoUrl, w.cover_url || '', caption, w.transcript || '', w.author || '', JSON.stringify(publicStats), account.id, w.video_play_url || '', w.duration || null, t, t).run();
      created++;
    }
    // 只为最近 1 周的作品自动生成快照（带漏斗诊断）；历史作品等点开再刷新
    if (Object.keys(publicStats).length && publishAt >= since1w) {
      const metrics = {};
      for (const [k, v] of Object.entries(publicStats)) if (allowed.has(k) && Number.isFinite(v)) metrics[k] = v;
      if (Object.keys(metrics).length) {
        await insertSnapshotWithReport(db, { id: contentId, platform, publish_at: publishAt }, metrics, t, config);
        snapshotted++;
      }
    }
  }
  return { created, refreshed, snapshotted, total: works.length };
}

// 账号资料（昵称/头像/粉丝/作品数）写进 meta；昵称永远以账号资料为准，不用作品作者凑
function mergeAccountMeta(curMeta, info, account) {
  let meta = {};
  try { meta = JSON.parse(curMeta || '{}') || {}; } catch {}
  if (info) {
    meta = {
      ...meta,
      avatar: info.avatar || meta.avatar || '',
      signature: info.signature || meta.signature || '',
      awemeCount: info.awemeCount ?? meta.awemeCount ?? null,
      followerCount: info.followerCount ?? meta.followerCount ?? null,
      totalFavorited: info.totalFavorited ?? meta.totalFavorited ?? null,
      uniqueId: info.uniqueId || meta.uniqueId || ''
    };
  }
  return meta;
}

// 保存账号配置并立即抓一次作品列表。limit 缺省 30；nickname 优先取账号资料接口，取不到才用用户手填。
// kind：mine=我的账号（账号总览）｜benchmark=对标/爆款参考库（对标账号页，关键词扒爆款的数据来源）
async function saveAndFetchAccount(db, { body, env }) {
  const platform = ['douyin', 'bilibili'].includes(String(body.platform || '').trim()) ? String(body.platform).trim() : 'douyin';
  const url = String(body.url || body.home_url || '').trim();
  const secUid = String(body.sec_uid || '').trim();
  if (!url && !secUid) throw Object.assign(new Error('请填账号主页链接或 sec_uid'), { status: 400 });
  const fetchLimit = Math.min(Math.max(Number(body.fetch_limit) || 30, 1), 60);
  const nickname = String(body.nickname || '').trim();
  const keywords = String(body.keywords || '').trim();
  const kind = body.kind === 'benchmark' ? 'benchmark' : (body.kind === 'mine' ? 'mine' : '');
  const t = now();
  const acctId = String(body.id || '').trim() || uid();
  const exists = await db.prepare('SELECT * FROM accounts WHERE id = ?').bind(acctId).first();
  const finalKind = kind || exists?.kind || 'mine';
  if (exists) {
    await db.prepare('UPDATE accounts SET platform = ?, nickname = ?, home_url = ?, sec_uid = ?, fetch_limit = ?, keywords = ?, kind = ?, updated_at = ? WHERE id = ?')
      .bind(platform, nickname || exists.nickname || '', url, secUid, fetchLimit, keywords, finalKind, t, acctId).run();
  } else {
    await db.prepare('INSERT INTO accounts (id, platform, nickname, home_url, sec_uid, fetch_limit, keywords, kind, meta, last_error, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(acctId, platform, nickname, url, secUid, fetchLimit, keywords, finalKind, '{}', '', t, t).run();
  }
  const account = { id: acctId, platform, home_url: url, sec_uid: secUid, fetch_limit: fetchLimit };
  // 前端先保存拿 id 立刻有反馈，再单独调 /refresh 抓取，避免抓取慢时按钮一直卡着像「没反应」
  if (body.defer_fetch) {
    const row = await db.prepare('SELECT * FROM accounts WHERE id = ?').bind(acctId).first();
    return json({ account: row, fetched: false, deferred: true }, 201);
  }
  const r = await doFetchAccount(db, { account, acctId, env, keepNickname: nickname });
  return json({ ...r, account: r.account, fetched: r.ok, works: r.works || 0, created: r.created || 0, refreshed: r.refreshed || 0, snapshotted: r.snapshotted || 0, warning: r.ok ? undefined : r.reason }, 201);
}

// 抓一次账号资料 + 作品列表并落库；资料接口成功就补昵称/头像/粉丝/作品数
async function doFetchAccount(db, { account, acctId, env, keepNickname = '' }) {
  const cur = await db.prepare('SELECT * FROM accounts WHERE id = ?').bind(acctId).first();
  let fetchResult;
  try {
    fetchResult = await fetchAccountWorks({ platform: account.platform, url: account.home_url, secUid: account.sec_uid, limit: account.fetch_limit, env });
  } catch (e) {
    fetchResult = { ok: false, code: 'FEED_ERROR', reason: String(e?.message || e).slice(0, 120) };
  }
  const info = fetchResult.info || null;
  const meta = mergeAccountMeta(cur?.meta, info, account);
  const nick = info?.nickname || keepNickname || cur?.nickname || '';
  if (!fetchResult.ok) {
    await db.prepare('UPDATE accounts SET nickname = ?, sec_uid = ?, meta = ?, last_fetched_at = ?, last_error = ?, updated_at = ? WHERE id = ?')
      .bind(nick, fetchResult.secUid || account.sec_uid || cur?.sec_uid || '', JSON.stringify(meta), now(), fetchResult.reason || fetchResult.code, now(), acctId).run();
    const row = await db.prepare('SELECT * FROM accounts WHERE id = ?').bind(acctId).first();
    return { ok: false, code: fetchResult.code, reason: fetchResult.reason || fetchResult.code, account: row, works: 0 };
  }
  const works = fetchResult.works || [];
  const sync = await upsertAccountWorks(db, { account, works, env });
  await db.prepare('UPDATE accounts SET nickname = ?, sec_uid = ?, meta = ?, last_fetched_at = ?, last_error = ?, updated_at = ? WHERE id = ?')
    .bind(nick, fetchResult.secUid || account.sec_uid || cur?.sec_uid || '', JSON.stringify(meta), now(), '', now(), acctId).run();
  const row = await db.prepare('SELECT * FROM accounts WHERE id = ?').bind(acctId).first();
  return { ok: true, ...sync, works: works.length, account: row };
}

// 批量导入作品链接：抖音免登录作品列表已不可用时的兜底——粘贴自己的作品分享链接，一条条抓公开数据入库
async function importAccountLinks(db, { account, text, env }) {
  // 也支持直接粘贴浏览器里那份作品列表 JSON（aweme/post 的响应）：签名由浏览器做，这边只解析入库
  const rawText = String(text || '').trim();
  if (/^\s*[[{]/.test(rawText) && /"aweme_(list|detail)"/.test(rawText)) {
    let obj = null;
    try { obj = JSON.parse(rawText); } catch { obj = null; }
    const list = Array.isArray(obj?.aweme_list) ? obj.aweme_list
      : (obj?.aweme_detail ? [obj.aweme_detail] : (Array.isArray(obj) ? obj : []));
    if (list.length) {
      const works = [];
      for (const item of list) {
        try {
          const url = item?.share_url || (item?.aweme_id ? `https://www.douyin.com/video/${item.aweme_id}` : '');
          const parsed = normalizeParsed({ data: { aweme_detail: item } }, url);
          if (parsed && (parsed.title || parsed.caption || parsed.video_url)) works.push({ ...parsed, video_url: parsed.video_url || url, aweme_id: item.aweme_id || extractAwemeId(url) });
        } catch {}
      }
      if (works.length) {
        const sync = await upsertAccountWorks(db, { account, works, env });
        await db.prepare('UPDATE accounts SET last_fetched_at = ?, updated_at = ? WHERE id = ?').bind(now(), now(), account.id).run();
        return { ...sync, total: works.length, failed: [], via: 'json' };
      }
    }
  }
  const urls = [];
  for (const raw of String(text || '').split(/[\s,，、\n]+/)) {
    const u = extractVideoUrl(raw);
    if (u && /douyin\.com|iesdouyin\.com|v\.douyin\.com/i.test(u)) urls.push(u);
  }
  const uniq = [...new Set(urls)].slice(0, 60);
  if (!uniq.length) throw Object.assign(new Error('没识别到抖音作品链接，请粘贴视频分享链接（可一次多行）'), { status: 400 });
  const works = [];
  const failed = [];
  for (const u of uniq) {
    const r = await fetchPublicData({ url: u, platform: 'douyin', env });
    if (r.ok && r.parsed) {
      works.push({ ...r.parsed, video_url: r.parsed.video_url || u, aweme_id: extractAwemeId(u) });
    } else {
      failed.push({ url: u, reason: r.reason || '抓取失败' });
    }
  }
  const sync = works.length ? await upsertAccountWorks(db, { account, works, env }) : { created: 0, refreshed: 0, snapshotted: 0 };
  await db.prepare('UPDATE accounts SET last_fetched_at = ?, updated_at = ? WHERE id = ?').bind(now(), now(), account.id).run();
  return { ...sync, total: uniq.length, failed };
}

// 重新抓取某个账号最近的作品列表（更新已有数据 + 新增），并按节奏记录 last_fetched_at
async function refreshAccount(db, accountId, env) {
  const account = await db.prepare('SELECT * FROM accounts WHERE id = ?').bind(accountId).first();
  if (!account) return null;
  return doFetchAccount(db, { account, acctId: accountId, env });
}

// 单条作品点开时按需刷新：重抓这一条的公开数据并生成快照（含历史作品）
async function refreshOneWorkPublic(db, content, env) {
  const url = content.video_url || '';
  if (!url) return null;
  const r = await fetchPublicData({ url, platform: content.platform, env });
  if (!r.ok) return null;
  const parsed = r.parsed;
  const publicStats = parsed?.stats || {};
  const t = now();
  const caption = String(content.caption || '').trim() || parsed?.caption || '';
  await db.prepare('UPDATE contents SET caption = ?, video_url = ?, cover_url = ?, video_play_url = ?, author = ?, public_stats = ?, updated_at = ? WHERE id = ?')
    .bind(caption, parsed?.video_url || url, parsed?.cover_url || content.cover_url, parsed?.video_play_url || content.video_play_url || '', parsed?.author || content.author, JSON.stringify(publicStats), t, content.id).run();
  let autoSnapshot = false;
  if (Object.keys(publicStats).length) {
    const platformRow = await db.prepare('SELECT * FROM platforms WHERE id = ?').bind(content.platform).first();
    const allowed = new Set(parseFields(platformRow || {}).map(f => f.key));
    const metrics = {};
    for (const [k, v] of Object.entries(publicStats)) if (allowed.has(k) && Number.isFinite(v)) metrics[k] = v;
    const settingRow = await db.prepare("SELECT value FROM settings WHERE key = 'diagnose_config'").first();
    let config = DEFAULT_CONFIG;
    try { config = { ...DEFAULT_CONFIG, ...JSON.parse(settingRow?.value || '{}') }; } catch {}
    if (Object.keys(metrics).length) {
      await insertSnapshotWithReport(db, { id: content.id, platform: content.platform, publish_at: content.publish_at }, metrics, t, config);
      autoSnapshot = true;
    }
  }
  const fresh = await db.prepare('SELECT * FROM contents WHERE id = ?').bind(content.id).first();
  return { content: serializeContent(fresh), autoSnapshot };
}

async function loadPreferences(db) {
  const r = await db.prepare('SELECT * FROM preferences ORDER BY created_at DESC LIMIT 60').all();
  return r.results || [];
}

async function savePreference(db, { scope, rule, replacement = '', origin = '' }) {
  const clean = String(rule || '').trim().slice(0, 300);
  if (!clean) return null;
  const s = ['topic', 'angle', 'voice', 'sentence', 'cover'].includes(scope) ? scope : 'voice';
  const rep = String(replacement || '').trim().slice(0, 300);
  const exists = await db.prepare('SELECT * FROM preferences WHERE scope = ? AND rule = ? LIMIT 1').bind(s, clean).first();
  if (exists) {
    if (rep && rep !== exists.replacement) {
      await db.prepare('UPDATE preferences SET replacement = ?, created_at = ? WHERE id = ?').bind(rep, now(), exists.id).run();
    }
    return exists.id;
  }
  const id = uid();
  await db.prepare('INSERT INTO preferences (id, scope, rule, replacement, origin, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(id, s, clean, rep, String(origin || ''), now()).run();
  return id;
}

async function loadProfileNotes(db, noteLimit = 40) {
  const [profileRows, noteRows, prefs] = await Promise.all([
    db.prepare('SELECT * FROM profile').all(),
    db.prepare('SELECT * FROM notes ORDER BY created_at DESC LIMIT ?').bind(noteLimit).all(),
    loadPreferences(db)
  ]);
  return {
    profile: { ...DEFAULT_PROFILE, ...Object.fromEntries((profileRows.results || []).map(r => [r.key, r.value])) },
    notes: noteRows.results || [],
    prefs
  };
}

async function createTopic(db, { title, source = 'dialogue', category = '', evidence = '', judgement = '', note = '', platform = '', hotId = '' }) {
  const id = uid(), t = now();
  await db.prepare(`INSERT INTO topics
    (id, title, source, category, status, evidence, judgement, note, platform, hot_id, project_id,
     angle, script, review, cover_texts, draft_status, draft_error, draft_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'pooled', ?, ?, ?, ?, ?, '', '', '', '', '[]', 'pending', '', NULL, ?, ?)`)
    .bind(id, title, source, category, evidence, judgement, note, platform, hotId, t, t).run();
  return id;
}

async function runDraftBatch(db, env, ids, { maxItems = 2, budgetMs = 20000 } = {}) {
  const targets = [...new Set(ids)].filter(Boolean).slice(0, maxItems);
  if (!targets.length) return { done: 0, failed: 0, remaining: await countPendingDrafts(db) };
  let { profile, notes, prefs } = await loadProfileNotes(db);
  const started = Date.now();
  let done = 0, failed = 0;
  for (let i = 0; i < targets.length; i++) {
    if (i > 0 && Date.now() - started > budgetMs) break;
    const row = await db.prepare('SELECT * FROM topics WHERE id = ?').bind(targets[i]).first();
    if (!row) continue;
    try {
      const draft = await generateTopicDraft({ env, topic: serializeTopic(row), profile, notes, prefs });
      await db.prepare(`UPDATE topics SET angle = ?, script = ?, review = ?, cover_texts = ?,
        cover_template = ?, cover_ratio = ?,
        draft_status = 'ready', draft_error = '', draft_at = ?, updated_at = ? WHERE id = ?`)
        .bind(draft.angle, draft.script, draft.review, JSON.stringify(draft.cover_texts),
          draft.cover_template, draft.cover_ratio, now(), now(), row.id).run();
      done++;
    } catch (e) {
      await db.prepare("UPDATE topics SET draft_status = 'failed', draft_error = ?, updated_at = ? WHERE id = ?")
        .bind(String(e?.message || e).slice(0, 300), now(), row.id).run();
      failed++;
    }
  }
  return { done, failed, remaining: await countPendingDrafts(db) };
}

// 把选题排进全自动流水线（新路径）：创建/入池都只入队，不在这里阻塞式生成
async function enqueueRuns(db, topicIds) {
  const t = now(); let n = 0;
  for (const topicId of topicIds) {
    if (!topicId) continue;
    const active = await db.prepare("SELECT id FROM runs WHERE topic_id = ? AND status IN ('queued','running','awaiting_review') LIMIT 1").bind(topicId).first();
    if (active) continue;
    await db.prepare('INSERT INTO runs (id, topic_id, status, stage, round, feedback, state, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?)')
      .bind(uid(), topicId, 'queued', 'gather', '', '{}', t, t).run();
    n++;
  }
  return n;
}

async function countPendingDrafts(db) {
  const r = await db.prepare("SELECT COUNT(*) AS n FROM topics WHERE draft_status IN ('pending','failed')").first();
  return Number(r?.n || 0);
}

async function pendingDraftIds(db, limit = 20) {
  const r = await db.prepare("SELECT id FROM topics WHERE draft_status IN ('pending','failed') ORDER BY created_at DESC LIMIT ?").bind(limit).all();
  return (r.results || []).map(x => x.id);
}

// 环境变量里没读到 ISAS_TOKEN 时，退回用设置页存进 D1 的那个值（免重新部署即可生效）
async function effectiveEnv(db, env) {
  if (resolveIsasToken(env).token) return env;
  try {
    const row = await db.prepare("SELECT value FROM settings WHERE key = 'isas_token'").first();
    const v = String(row?.value || '').trim();
    if (v) { const e = Object.create(env); e.ISAS_TOKEN = v; return e; }
  } catch {}
  return env;
}

async function getHotlistState(db, env) {
  const [cacheRow, itemRows] = await Promise.all([
    db.prepare("SELECT * FROM hotlist_cache WHERE key = 'raw'").first(),
    db.prepare('SELECT * FROM hotlist_items ORDER BY platform, rank').all()
  ]);
  let cache = null;
  try { cache = cacheRow ? JSON.parse(cacheRow.value) : null; } catch {}
  const fetchedAt = cache?.fetchedAt || null;
  return {
    configured: Boolean(resolveIsasToken(env).token),
    fetchedAt,
    stale: !fetchedAt || (Date.now() - Date.parse(fetchedAt)) > CACHE_TTL_MS,
    sources: cache?.sources || [],
    items: itemRows.results || []
  };
}

async function refreshHotlist(db, env, fetchImpl = fetch) {
  const fresh = await fetchHotlists({ env, fetchImpl });
  const t = now();
  const before = await db.prepare('SELECT * FROM hotlist_items').all();
  const existing = Object.fromEntries((before.results || []).map(r => [r.id, r]));
  const batchAt = fresh.fetchedAt || t;
  for (const it of fresh.items) {
    const old = existing[it.id];
    const keep = old && old.title === it.title && old.verdict !== 'unscreened';
    await db.prepare(`INSERT INTO hotlist_items
      (id, platform, rank, title, hot, url, tag, is_news, verdict, evidence, judgement, path, reason, screened_at, batch_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        rank = excluded.rank, hot = excluded.hot, url = excluded.url, tag = excluded.tag,
        verdict = excluded.verdict, evidence = excluded.evidence, judgement = excluded.judgement,
        path = excluded.path, reason = excluded.reason, screened_at = excluded.screened_at,
        batch_at = excluded.batch_at, updated_at = excluded.updated_at`)
      .bind(it.id, it.platform, it.rank, it.title, it.hot, it.url, it.tag, it.isNews,
        keep ? old.verdict : 'unscreened', keep ? old.evidence : '', keep ? old.judgement : '',
        keep ? old.path : '', keep ? old.reason : '', keep ? old.screened_at : null,
        batchAt, t).run();
  }
  if (fresh.configured) {
    await db.prepare('INSERT INTO hotlist_cache (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
      .bind('raw', JSON.stringify(fresh), t).run();
  }
  return getHotlistState(db, env);
}

function parseArray(text) {
  if (!text) return [];
  const clean = String(text).replace(/```(?:json)?/gi, '').trim();
  const start = clean.indexOf('['), end = clean.lastIndexOf(']');
  if (start === -1 || end <= start) return [];
  try {
    const arr = JSON.parse(clean.slice(start, end + 1));
    return Array.isArray(arr) ? arr.filter(x => x && typeof x === 'object') : [];
  } catch { return []; }
}

// ---------- 媒体代理：视频/封面/音频 同源转发 ----------
// 浏览器直接播抖音 CDN 直链会被 Referer 校验拦掉，而且直链本身有有效期；
// 这里由 Worker 带上 Referer 取流并按 Range 转发，直链失效时用作品地址重新解析一次。
const MEDIA_HOST_ALLOW = ['.douyinvod.com', '.douyinpic.com', '.douyin.com', '.amemv.com', '.byteimg.com', '.bytedance.com', '.pstatp.com', '.ibytedtos.com', '.bytecdn.cn', '.ixigua.com', '.snssdk.com'];
const MEDIA_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

function isAllowedMediaUrl(u) {
  try {
    const h = new URL(u).hostname.toLowerCase();
    return MEDIA_HOST_ALLOW.some(s => h === s.slice(1) || h.endsWith(s));
  } catch { return false; }
}

async function refreshPlayUrl(db, content, env) {
  if (!content?.video_url || content.platform !== 'douyin') return '';
  try {
    const r = await fetchPublicData({ url: content.video_url, platform: content.platform, env });
    const p = r?.parsed;
    if (!r?.ok || !p?.video_play_url) return '';
    const sets = ['video_play_url = ?', 'updated_at = ?'];
    const vals = [p.video_play_url, now()];
    if (p.duration) { sets.push('duration = ?'); vals.push(p.duration); }
    if (p.cover_url && !content.cover_url) { sets.push('cover_url = ?'); vals.push(p.cover_url); }
    vals.push(content.id);
    await db.prepare(`UPDATE contents SET ${sets.join(', ')} WHERE id = ?`).bind(...vals).run();
    return p.video_play_url;
  } catch { return ''; }
}

async function handleMediaRequest({ request, env, url, db }) {
  const cid = url.searchParams.get('cid') || '';
  const rawU = url.searchParams.get('u') || '';
  const dl = url.searchParams.get('dl') === '1';
  let content = null;
  let target = '';
  if (cid) {
    content = await db.prepare('SELECT * FROM contents WHERE id = ?').bind(cid).first();
    if (!content) return new Response('内容不存在', { status: 404 });
    target = content.video_play_url || '';
  } else if (rawU) {
    target = rawU;
  } else return new Response('缺少 cid 或 u', { status: 400 });
  if (target && !isAllowedMediaUrl(target)) target = '';

  const load = async (t) => {
    const headers = { 'User-Agent': MEDIA_UA, Referer: 'https://www.douyin.com/', Accept: '*/*' };
    const range = request.headers.get('Range');
    if (range) headers.Range = range;
    try { return await fetch(t, { headers, redirect: 'follow' }); } catch { return null; }
  };

  let res = target ? await load(target) : null;
  if (cid && content && (!res || res.status >= 400)) {
    const fresh = await refreshPlayUrl(db, content, env);
    if (fresh && fresh !== target) res = await load(fresh);
  }
  if (!res) return new Response('取不到媒体流（这条没有可用直链）', { status: 502, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  if (res.status >= 400) return new Response(`媒体源返回 HTTP ${res.status}：直链可能已过期或被拦，回作品页点「刷新公开数据」重试`, { status: 502, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });

  const h = new Headers();
  for (const k of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified']) {
    const v = res.headers.get(k); if (v) h.set(k, v);
  }
  h.set('Cache-Control', 'private, max-age=600');
  if (dl) {
    const ct = h.get('content-type') || '';
    const ext = /mp4/i.test(ct) ? 'mp4' : /png/i.test(ct) ? 'png' : /webp/i.test(ct) ? 'webp' : /jpe?g/i.test(ct) ? 'jpg' : 'bin';
    const base = String(content?.title || 'media').replace(/[\\/:*?"<>|\s#]+/g, '_').slice(0, 40) || 'media';
    h.set('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(base + '.' + ext)}`);
  }
  return new Response(res.body, { status: res.status, headers: h });
}

export async function onRequest({ request, env }) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api\/?/, '').replace(/\/$/, '');
  const parts = path ? path.split('/') : [];

  const db = env.DB;
  // /api/media 是给 <video>/<img>/下载链接直接用的同源代理：标签带不了自定义请求头，所以放在口令校验之前
  if (request.method === 'GET' && parts[0] === 'media') {
    if (!db) return fail('D1 数据库未绑定，请检查 Cloudflare Pages 的 D1 绑定', 500);
    try { return await handleMediaRequest({ request, env, url, db }); }
    catch (e) { return fail(`取媒体失败：${String(e?.message || e).slice(0, 100)}`, 502); }
  }

  const accessCode = typeof env.ACCESS_CODE === 'string' ? env.ACCESS_CODE.trim() : '';
  const givenCode = String(request.headers.get('X-Access-Code') || '').trim();
  if (accessCode && givenCode !== accessCode) {
    return fail('访问口令不正确', 401);
  }

  if (!db) return fail('D1 数据库未绑定，请检查 Cloudflare Pages 的 D1 绑定', 500);

  try {
    await ensureSchema(db);
    // 每次请求取一次「模型优先级」设置（auto / agnes / spark），供 routeModel / callAI 使用
    if (request.method === 'POST' || request.method === 'PUT') {
      try {
        const prefRow = await db.prepare("SELECT value FROM settings WHERE key = 'ai_prefer'").first();
        setAiPrefer(prefRow?.value || 'auto');
      } catch {}
    }

    // GET /api/bootstrap
    if (request.method === 'GET' && (parts.length === 0 || (parts.length === 1 && parts[0] === 'bootstrap'))) {
      const [platformRows, settingRows, contentRows, snapshotRows, diagnosisRows, noteRows, projectRows, versionRows, chatRows, profileRows, topicRows, prefRows, accountRows, runRows] = await Promise.all([
        db.prepare('SELECT * FROM platforms ORDER BY rowid').all(),
        db.prepare('SELECT * FROM settings').all(),
        db.prepare('SELECT * FROM contents ORDER BY publish_at DESC, created_at DESC').all(),
        db.prepare('SELECT * FROM snapshots ORDER BY filled_at ASC').all(),
        db.prepare('SELECT * FROM diagnoses ORDER BY created_at ASC').all(),
        db.prepare('SELECT * FROM notes ORDER BY created_at DESC').all(),
        db.prepare('SELECT * FROM projects ORDER BY updated_at DESC').all(),
        db.prepare('SELECT * FROM versions ORDER BY created_at ASC').all(),
        db.prepare('SELECT * FROM chats ORDER BY created_at ASC').all(),
        db.prepare('SELECT * FROM profile').all(),
        db.prepare('SELECT * FROM topics ORDER BY created_at DESC').all(),
        db.prepare('SELECT * FROM preferences ORDER BY created_at DESC LIMIT 120').all(),
        db.prepare('SELECT * FROM accounts ORDER BY updated_at DESC').all(),
        db.prepare('SELECT * FROM runs ORDER BY created_at DESC LIMIT 40').all()
      ]);
      const platforms = (platformRows.results || []).map(r => ({
        id: r.id, name: r.name, fields: parseFields(r),
        followers: r.followers, total_likes: r.total_likes,
        overview_updated_at: r.overview_updated_at
      }));
      const settings = Object.fromEntries((settingRows.results || []).map(r => [r.key, r.value]));
      let diagnoseConfig = DEFAULT_CONFIG;
      try { diagnoseConfig = { ...DEFAULT_CONFIG, ...JSON.parse(settings.diagnose_config || '{}') }; } catch {}

      const snapsByContent = {};
      for (const s of (snapshotRows.results || [])) {
        (snapsByContent[s.content_id] ||= []).push({
          id: s.id, content_id: s.content_id, platform: s.platform,
          filled_at: s.filled_at, data_age_minutes: s.data_age_minutes,
          window: s.window, metrics: parseMetrics(s)
        });
      }
      const diagBySnapshot = {};
      for (const d of (diagnosisRows.results || [])) diagBySnapshot[d.snapshot_id] = parseReport(d);
      const contents = (contentRows.results || []).map(c => {
        const snaps = snapsByContent[c.id] || [];
        const latest = snaps[snaps.length - 1] || null;
        return {
          ...c,
          // 公开互动与拆解要以对象给前端（库里是 JSON 文本），否则抽屉/对标表读不到点赞收藏
          public_stats: parseJson(c.public_stats, {}),
          teardown: parseJson(c.teardown_json, null),
          snapshots: snaps, snapshot_count: snaps.length, latest_snapshot: latest,
          latest_report: latest ? (diagBySnapshot[latest.id] || null) : null
        };
      });

      const since30 = new Date(Date.now() - 30 * 86400000).toISOString();
      const overview = platforms.map(p => {
        const items = contents.filter(c => c.platform === p.id && c.publish_at >= since30);
        return {
          ...p,
          recent_30d_views: items.reduce((sum, c) => sum + (c.latest_snapshot?.metrics?.views || 0), 0),
          content_count_30d: items.length,
          last_filled_at: items.map(c => c.latest_snapshot?.filled_at).filter(Boolean).sort().pop() || null
        };
      });

      const versionsByProject = {};
      for (const v of (versionRows.results || [])) (versionsByProject[v.project_id] ||= []).push(v);
      const chatsByProject = {};
      const topicChats = {};
      for (const c of (chatRows.results || [])) {
        if (String(c.project_id || '').startsWith('topic:')) {
          (topicChats[String(c.project_id).slice(6)] ||= []).push(c);
        } else (chatsByProject[c.project_id] ||= []).push(c);
      }
      const projects = (projectRows.results || []).map(p => ({
        ...p,
        cover_texts: parseJson(p.cover_texts, []),
        versions: versionsByProject[p.id] || [],
        chats: chatsByProject[p.id] || []
      }));

      const profile = { ...DEFAULT_PROFILE, ...Object.fromEntries((profileRows.results || []).map(r => [r.key, r.value])) };
      const hotEnv = await effectiveEnv(db, env);
      const hotlist = await getHotlistState(db, hotEnv);
      return json({
        platforms, diagnoseConfig, contents, overview,
        topicCategories: TOPIC_CATEGORIES,
        notes: noteRows.results || [],
        projects,
        topics: (topicRows.results || []).map(serializeTopic),
        pendingDrafts: (topicRows.results || []).filter(t => t.draft_status !== 'ready').length,
        preferences: prefRows.results || [],
        accounts: (accountRows.results || []).map(a => ({ ...a, meta: parseJson(a.meta, {}) })),
        runs: (runRows.results || []).map(r => ({ ...r, state: parseJson(r.state, {}), round: Number(r.round) || 1 })),
        topicChats,
        hotlist,
        profile,
        aiStatus: { ...modelStatus(env), isas: Boolean(resolveIsasToken(hotEnv).token), isasFromDb: Boolean(!resolveIsasToken(env).token && resolveIsasToken(hotEnv).token), parser: Boolean(env.PARSE_API_BASE), imageModel: env.AGNES_IMAGE_MODEL || DEFAULT_IMAGE_MODEL, asr: Boolean(String(env.ASR_API_KEY || '').trim() || (env.AI && typeof env.AI.run === 'function')), dataApi: Boolean(env.DOUYIN_API_BASE && env.DOUYIN_API_KEY), env: envDiagnostics(env) }
      });
    }

    // 素材本
    if (parts.length === 1 && parts[0] === 'notes') {
      if (request.method === 'POST') {
        const body = await readBody(request);
        const text = String(body.text || '').trim();
        if (!text) return fail('内容不能为空');
        const kind = ['life', 'fact', 'idea'].includes(body.kind) ? body.kind : 'life';
        const id = uid(), t = now();
        await db.prepare('INSERT INTO notes (id, kind, text, source, used, created_at) VALUES (?, ?, ?, ?, 0, ?)')
          .bind(id, kind, text, String(body.source || ''), t).run();
        return json({ id, kind, text, source: String(body.source || ''), created_at: t }, 201);
      }
    }
    if (request.method === 'PATCH' && parts.length === 2 && parts[0] === 'notes') {
      const body = await readBody(request);
      await db.prepare('UPDATE notes SET used = ? WHERE id = ?').bind(body.used ? 1 : 0, parts[1]).run();
      return json({ ok: true });
    }
    if (request.method === 'DELETE' && parts.length === 2 && parts[0] === 'notes') {
      await db.prepare('DELETE FROM notes WHERE id = ?').bind(parts[1]).run();
      return json({ ok: true });
    }

    // 创作项目
    if (parts.length === 1 && parts[0] === 'projects' && request.method === 'POST') {
      const body = await readBody(request);
      const title = String(body.title || '').trim() || '未命名选题';
      const id = uid(), t = now();
      await db.prepare('INSERT INTO projects (id, title, source, stage, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(id, title, String(body.source || 'dialogue'), 'topic', t, t).run();
      return json({ id, title, source: body.source || 'dialogue', stage: 'topic', created_at: t }, 201);
    }
    if (parts.length === 2 && parts[0] === 'projects') {
      const id = parts[1];
      if (request.method === 'GET') {
        const p = await db.prepare('SELECT * FROM projects WHERE id = ?').bind(id).first();
        if (!p) return fail('项目不存在', 404);
        const [vs, cs] = await Promise.all([
          db.prepare('SELECT * FROM versions WHERE project_id = ? ORDER BY created_at ASC').bind(id).all(),
          db.prepare('SELECT * FROM chats WHERE project_id = ? ORDER BY created_at ASC').bind(id).all()
        ]);
        return json({ ...p, cover_texts: parseJson(p.cover_texts, []), versions: vs.results || [], chats: cs.results || [] });
      }
      if (request.method === 'PATCH') {
        const body = await readBody(request);
        const allowed = ['title', 'source', 'stage', 'topic', 'angle', 'script', 'review', 'cover_template', 'cover_ratio'];
        const sets = [], vals = [];
        for (const k of allowed) if (body[k] !== undefined) { sets.push(`${k} = ?`); vals.push(body[k]); }
        if (Array.isArray(body.cover_texts)) { sets.push('cover_texts = ?'); vals.push(JSON.stringify(body.cover_texts)); }
        if (!sets.length) return fail('没有可保存的字段');
        sets.push('updated_at = ?'); vals.push(now(), id);
        await db.prepare(`UPDATE projects SET ${sets.join(', ')} WHERE id = ?`).bind(...vals).run();
        return json({ ok: true });
      }
      if (request.method === 'DELETE') {
        await Promise.all([
          db.prepare('DELETE FROM versions WHERE project_id = ?').bind(id).run(),
          db.prepare('DELETE FROM chats WHERE project_id = ?').bind(id).run(),
          db.prepare('DELETE FROM projects WHERE id = ?').bind(id).run()
        ]);
        return json({ ok: true });
      }
    }

    // POST /api/projects/:id/ai —— 核心：带档案与判据调 AI，产物与对话自动存档
    if (request.method === 'POST' && parts.length === 3 && parts[0] === 'projects' && parts[2] === 'ai') {
      const id = parts[1];
      const p = await db.prepare('SELECT * FROM projects WHERE id = ?').bind(id).first();
      if (!p) return fail('项目不存在', 404);
      const body = await readBody(request);
      const stage = ['topic', 'angle', 'script', 'review', 'cover', 'chat'].includes(body.stage) ? body.stage : 'chat';
      const userText = String(body.message || '').trim();
      if (!userText) return fail('说点什么再发吧');

      const { profile, notes, prefs } = await loadProfileNotes(db);

      // 组装上下文：让模型看到当前项目已有产物
      const context = `【当前项目】${p.title}\n当前阶段：${p.stage}\n选题：${p.topic || '（未定）'}\n角度：${p.angle || '（未定）'}\n逐字稿：${p.script || '（未写）'}\n`;
      const result = await callAI({
        env, stage, profile, notes, prefs,
        messages: [
          { role: 'assistant', content: context },
          { role: 'user', content: userText }
        ]
      });

      const fieldOf = { topic: 'topic', angle: 'angle', script: 'script', review: 'review', cover: 'cover_texts' };
      const key = fieldOf[stage];
      const updates = [], vals = [];
      if (key) {
        updates.push(`${key} = ?`);
        vals.push(key === 'cover_texts' ? JSON.stringify([result.text]) : result.text);
      }
      if (body.advanceTo) { updates.push('stage = ?'); vals.push(body.advanceTo); }
      updates.push('updated_at = ?'); vals.push(now(), id);
      await db.prepare(`UPDATE projects SET ${updates.join(', ')} WHERE id = ?`).bind(...vals).run();

      const t = now();
      await Promise.all([
        db.prepare('INSERT INTO chats (id, project_id, stage, role, content, created_at) VALUES (?, ?, ?, ?, ?, ?)')
          .bind(uid(), id, p.stage, 'user', userText, t).run(),
        db.prepare('INSERT INTO chats (id, project_id, stage, role, content, created_at) VALUES (?, ?, ?, ?, ?, ?)')
          .bind(uid(), id, p.stage, 'assistant', result.text, t).run(),
        db.prepare('INSERT INTO versions (id, project_id, stage, content, created_at) VALUES (?, ?, ?, ?, ?)')
          .bind(uid(), id, p.stage, result.text, t).run()
      ]);
      return json({ text: result.text, model: result.model, fallback: result.fallback });
    }

    // 档案中心
    if (parts.length === 1 && parts[0] === 'profile' && request.method === 'PUT') {
      const body = await readBody(request);
      const allowed = ['criteria', 'about', 'fingerprint', 'corpus'];
      for (const k of allowed) {
        if (typeof body[k] === 'string') {
          await db.prepare('INSERT INTO profile (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
            .bind(k, body[k], now()).run();
        }
      }
      return json({ ok: true, criteriaBuiltin: BUILTIN_CRITERIA });
    }
    if (request.method === 'POST' && parts.length === 2 && parts[0] === 'profile' && parts[1] === 'reset') {
      await db.prepare('DELETE FROM profile WHERE key = ?').bind('criteria').run();
      return json({ ok: true, criteria: BUILTIN_CRITERIA });
    }

    // 纠偏记忆：GET /api/preferences · POST /api/preferences · DELETE /api/preferences/:id
    if (parts.length === 1 && parts[0] === 'preferences') {
      if (request.method === 'GET') return json({ preferences: await loadPreferences(db) });
      if (request.method === 'POST') {
        const body = await readBody(request);
        const id = await savePreference(db, {
          scope: body.scope, rule: body.rule, replacement: body.replacement, origin: body.origin || 'manual'
        });
        if (!id) return fail('规则内容不能为空');
        return json({ id, ok: true }, 201);
      }
    }
    if (request.method === 'DELETE' && parts.length === 2 && parts[0] === 'preferences') {
      await db.prepare('DELETE FROM preferences WHERE id = ?').bind(parts[1]).run();
      return json({ ok: true });
    }

    // POST /api/ingest —— 粘贴分享链接或文案/逐字稿，自动入库并解析公开信息
    if (request.method === 'POST' && parts.length === 1 && parts[0] === 'ingest') {
      const body = await readBody(request);
      const url = extractVideoUrl(body.url || '');
      let parsed = null, warning = '';
      const platformGuess = String(body.platform || '').trim() || detectPlatformFromUrl(url);
      if (url) {
        // 先走内置免登录直采（抖音/B 站），失败再回落通用解析服务
        const r = await fetchPublicData({ url, platform: platformGuess, env });
        if (r.ok) { parsed = r.parsed; parsed._source = r.source; }
        else warning = r.reason;
      }
      const saved = await saveIngestedContent(db, { body, url, parsed, env });
      return json({ ...saved, parsed: Boolean(parsed), warning }, 201);
    }

    // POST /api/contents/:id/refresh-public —— 重新抓取该视频的公开数据
    if (request.method === 'POST' && parts.length === 3 && parts[0] === 'contents' && parts[2] === 'refresh-public') {
      const contentRow = await db.prepare('SELECT * FROM contents WHERE id = ?').bind(parts[1]).first();
      if (!contentRow) return fail('内容不存在', 404);
      const url = contentRow.video_url || '';
      if (!url) return fail('这条视频没有存链接，无法重新抓取');
      const r = await fetchPublicData({ url, platform: contentRow.platform, env });
      if (!r.ok) return fail(r.reason || '抓取失败', 502);
      const parsed = r.parsed;
      const publicStats = parsed?.stats || {};
      const t = now();
      const caption = String(contentRow.caption || '').trim() || parsed?.caption || '';
      await db.prepare(`UPDATE contents SET caption = ?, video_url = ?, cover_url = ?, author = ?, public_stats = ?, updated_at = ? WHERE id = ?`)
        .bind(caption, parsed?.video_url || url, parsed?.cover_url || contentRow.cover_url, parsed?.author || contentRow.author, JSON.stringify(publicStats), t, contentRow.id).run();
      let autoSnapshot = false;
      if (Object.keys(publicStats).length) {
        const platformRow = await db.prepare('SELECT * FROM platforms WHERE id = ?').bind(contentRow.platform).first();
        const allowed = new Set(parseFields(platformRow || {}).map(f => f.key));
        const metrics = {};
        for (const [k, v] of Object.entries(publicStats)) if (allowed.has(k) && Number.isFinite(v)) metrics[k] = v;
        const settingRow = await db.prepare("SELECT value FROM settings WHERE key = 'diagnose_config'").first();
        let config = DEFAULT_CONFIG;
        try { config = { ...DEFAULT_CONFIG, ...JSON.parse(settingRow?.value || '{}') }; } catch {}
        if (Object.keys(metrics).length) {
          await insertSnapshotWithReport(db, { id: contentRow.id, platform: contentRow.platform, publish_at: contentRow.publish_at }, metrics, t, config);
          autoSnapshot = true;
        }
      }
      const fresh = await db.prepare('SELECT * FROM contents WHERE id = ?').bind(contentRow.id).first();
      return json({ content: serializeContent(fresh), autoSnapshot, source: parsed?._source || r.source || 'direct' });
    }

    // 绑定账号（免登录抓作品列表）：POST /api/accounts 保存配置并立即抓一次
    if (parts.length === 1 && parts[0] === 'accounts') {
      if (request.method === 'GET') {
        const rows = await db.prepare('SELECT * FROM accounts ORDER BY updated_at DESC').all();
        return json({ accounts: rows.results || [] });
      }
      if (request.method === 'POST') {
        const body = await readBody(request);
        const r = await saveAndFetchAccount(db, { body, env });
        return r;
      }
    }

    if (parts.length === 2 && parts[0] === 'accounts') {
      const id = parts[1];
      if (request.method === 'DELETE') {
        await db.prepare('DELETE FROM accounts WHERE id = ?').bind(id).run();
        return json({ ok: true });
      }
      if (request.method === 'PATCH') {
        const body = await readBody(request);
        const cur = await db.prepare('SELECT * FROM accounts WHERE id = ?').bind(id).first();
        if (!cur) return fail('账号不存在', 404);
        const nextNick = body.nickname !== undefined ? String(body.nickname).trim() : cur.nickname;
        const nextKw = body.keywords !== undefined ? String(body.keywords).trim() : cur.keywords;
        const nextKind = ['mine', 'benchmark'].includes(body.kind) ? body.kind : cur.kind;
        const nextLimit = body.fetch_limit !== undefined ? Math.min(Math.max(Number(body.fetch_limit) || 30, 1), 60) : cur.fetch_limit;
        await db.prepare('UPDATE accounts SET keywords = ?, nickname = ?, kind = ?, fetch_limit = ?, updated_at = ? WHERE id = ?')
          .bind(nextKw, nextNick, nextKind, nextLimit, now(), id).run();
        const row = await db.prepare('SELECT * FROM accounts WHERE id = ?').bind(id).first();
        return json({ account: row });
      }
    }

    // POST /api/accounts/:id/refresh —— 按发布节奏重新拉最近作品列表
    if (request.method === 'POST' && parts.length === 3 && parts[0] === 'accounts' && parts[2] === 'refresh') {
      const r = await refreshAccount(db, parts[1], env);
      if (!r) return fail('账号不存在', 404);
      // 作品抓取失败但账号资料（昵称/粉丝/作品数）拿到了：仍返回 200，把「为什么没作品 + 怎么补」说清楚
      return json(r);
    }

    // POST /api/accounts/:id/import —— 批量粘贴作品链接导入（免登录作品列表不可用时的兜底）
    if (request.method === 'POST' && parts.length === 3 && parts[0] === 'accounts' && parts[2] === 'import') {
      const account = await db.prepare('SELECT * FROM accounts WHERE id = ?').bind(parts[1]).first();
      if (!account) return fail('账号不存在', 404);
      const body = await readBody(request);
      const r = await importAccountLinks(db, { account, text: body.text || body.links || body.url || '', env });
      return json({ ok: true, ...r });
    }

    // POST /api/accounts/:id/works/:contentId/refresh —— 单条（历史）作品点开时按需刷新
    if (request.method === 'POST' && parts.length === 4 && parts[0] === 'accounts' && parts[2] === 'works' && parts[3] === 'refresh') {
      const content = await db.prepare('SELECT * FROM contents WHERE id = ?').bind(parts[3]).first();
      if (!content) return fail('内容不存在', 404);
      const r = await refreshOneWorkPublic(db, content, env);
      if (!r) return fail('这条作品没有可抓的链接，无法刷新', 502);
      return json(r);
    }

    // POST /api/contents
    if (request.method === 'POST' && parts.length === 1 && parts[0] === 'contents') {
      const body = await readBody(request);
      const title = String(body.title || '').trim();
      const platform = String(body.platform || '');
      const publishAt = body.publish_at ? new Date(body.publish_at).toISOString() : null;
      if (!title || !platform || !publishAt || Number.isNaN(Date.parse(publishAt))) return fail('标题、平台、发布时间必填');
      const exists = await db.prepare('SELECT id FROM platforms WHERE id = ?').bind(platform).first();
      if (!exists) return fail('未知平台');
      const t = now(), id = uid();
      await db.prepare('INSERT INTO contents (id, title, platform, publish_at, status, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(id, title, platform, publishAt, body.status || 'published', String(body.note || ''), t, t).run();
      return json({ id, title, platform, publish_at: publishAt }, 201);
    }

    if (parts.length === 2 && parts[0] === 'contents') {
      const id = parts[1];
      if (request.method === 'GET') {
        const content = await db.prepare('SELECT * FROM contents WHERE id = ?').bind(id).first();
        if (!content) return fail('内容不存在', 404);
        const [snapRows, diagRows] = await Promise.all([
          db.prepare('SELECT * FROM snapshots WHERE content_id = ? ORDER BY filled_at ASC').bind(id).all(),
          db.prepare('SELECT * FROM diagnoses WHERE content_id = ? ORDER BY created_at ASC').bind(id).all()
        ]);
        const reports = Object.fromEntries((diagRows.results || []).map(d => [d.snapshot_id, parseReport(d)]));
        const snapshots = (snapRows.results || []).map(s => ({
          id: s.id, filled_at: s.filled_at, data_age_minutes: s.data_age_minutes,
          window: s.window, metrics: parseMetrics(s), report: reports[s.id] || null
        }));
        return json({ content, snapshots });
      }
      if (request.method === 'PATCH') {
        const body = await readBody(request);
        const allowed = ['title', 'caption', 'transcript', 'video_url', 'cover_url', 'note', 'publish_at'];
        const sets = [], vals = [];
        for (const k of allowed) if (body[k] !== undefined) { sets.push(`${k} = ?`); vals.push(body[k]); }
        if (!sets.length) return fail('没有可保存的字段');
        sets.push('updated_at = ?'); vals.push(now(), id);
        await db.prepare(`UPDATE contents SET ${sets.join(', ')} WHERE id = ?`).bind(...vals).run();
        return json({ ok: true });
      }
      if (request.method === 'DELETE') {
        await db.prepare('DELETE FROM diagnoses WHERE content_id = ?').bind(id).run();
        await db.prepare('DELETE FROM snapshots WHERE content_id = ?').bind(id).run();
        await db.prepare('DELETE FROM contents WHERE id = ?').bind(id).run();
        return json({ ok: true });
      }
    }

    // POST /api/contents/:id/teardown —— 视频拆解：这条在说什么、靠什么被记住、我能拿走哪一层结构
    if (request.method === 'POST' && parts.length === 3 && parts[0] === 'contents' && parts[2] === 'teardown') {
      const id = parts[1];
      const content = await db.prepare('SELECT * FROM contents WHERE id = ?').bind(id).first();
      if (!content) return fail('内容不存在', 404);
      const stats = parseJson(content.public_stats, {});
      let account = {};
      if (content.account_id) {
        const row = await db.prepare('SELECT * FROM accounts WHERE id = ?').bind(content.account_id).first();
        if (row) account = row;
      }
      let median = null;
      if (content.account_id) {
        const others = await db.prepare('SELECT public_stats FROM contents WHERE account_id = ? AND id <> ?').bind(content.account_id, id).all();
        const likes = (others.results || []).map(r => parseJson(r.public_stats, {}).likes).filter(v => typeof v === 'number' && v > 0).sort((a, b) => a - b);
        if (likes.length >= 2) median = { likes: likes[Math.floor(likes.length / 2)] };
      }
      const { profile, notes, prefs } = await loadProfileNotes(db, 20);
      const teardown = await generateTeardown({ env, content: { ...content, transcript: content.transcript || '' }, stats, account, median, profile, notes, prefs });
      await db.prepare('UPDATE contents SET teardown_json = ?, updated_at = ? WHERE id = ?').bind(JSON.stringify(teardown), now(), id).run();
      return json({ teardown });
    }

    // POST /api/contents/:id/transcribe —— 语音转写（需配置 ASR_API_KEY；没配就明确说不行，不假装）
    if (request.method === 'POST' && parts.length === 3 && parts[0] === 'contents' && parts[2] === 'transcribe') {
      const id = parts[1];
      const content = await db.prepare('SELECT * FROM contents WHERE id = ?').bind(id).first();
      if (!content) return fail('内容不存在', 404);
      let playUrl = content.video_play_url || '';
      if (!playUrl) playUrl = await refreshPlayUrl(db, content, env);
      let r = await transcribeVideoUrl({ env, videoUrl: playUrl });
      // 直链过期导致取流失败时，续一次直链再试
      if (!r.ok && r.code === 'FETCH_VIDEO_FAILED' && content.video_url) {
        const fresh = await refreshPlayUrl(db, content, env);
        if (fresh && fresh !== playUrl) r = await transcribeVideoUrl({ env, videoUrl: fresh });
      }
      if (!r.ok) return json({ ok: false, code: r.code, error: r.reason }, r.code === 'NO_ASR_KEY' || r.code === 'NO_VIDEO' ? 400 : 502);
      await db.prepare('UPDATE contents SET transcript = ?, updated_at = ? WHERE id = ?').bind(r.text, now(), id).run();
      return json({ ok: true, transcript: r.text, model: r.model, provider: r.provider || '' });
    }

    // POST /api/contents/:id/deep-diagnose —— AI 深度复盘：数据归因 + 定点改法 + 母体裂变
    if (request.method === 'POST' && parts.length === 3 && parts[0] === 'contents' && parts[2] === 'deep-diagnose') {
      const id = parts[1];
      const content = await db.prepare('SELECT * FROM contents WHERE id = ?').bind(id).first();
      if (!content) return fail('内容不存在', 404);
      const snap = await db.prepare('SELECT * FROM snapshots WHERE content_id = ? ORDER BY filled_at DESC LIMIT 1').bind(id).first();
      if (!snap) return fail('先回填一次数据（或导入视频的公开数据），再做深度复盘');
      const diag = await db.prepare('SELECT * FROM diagnoses WHERE snapshot_id = ? ORDER BY created_at DESC LIMIT 1').bind(snap.id).first();
      const report = parseReport(diag);
      if (!report) return fail('规则诊断报告缺失，请重新回填');
      const platformRow = await db.prepare('SELECT * FROM platforms WHERE id = ?').bind(content.platform).first();
      const fields = parseFields(platformRow || {});
      const { profile, notes, prefs } = await loadProfileNotes(db);
      // 账号背景 + 账号内中位点赞 + 对标样本 + 已有拆解，都给复盘当参照（没有就留空，不编）
      let account = {}, accountMedian = null, accountSamples = 0;
      if (content.account_id) {
        account = (await db.prepare('SELECT * FROM accounts WHERE id = ?').bind(content.account_id).first()) || {};
        const others = await db.prepare('SELECT public_stats FROM contents WHERE account_id = ? AND id <> ?').bind(content.account_id, id).all();
        const likes = (others.results || []).map(r => parseJson(r.public_stats, {}).likes).filter(v => typeof v === 'number' && v > 0).sort((a, b) => a - b);
        accountSamples = likes.length;
        if (likes.length >= 2) accountMedian = { likes: likes[Math.floor(likes.length / 2)] };
      }
      const benchRows = await db.prepare("SELECT c.title, c.caption, c.public_stats, a.nickname FROM contents c JOIN accounts a ON a.id = c.account_id WHERE a.kind = 'benchmark' AND c.platform = ? ORDER BY c.publish_at DESC LIMIT 30").bind(content.platform).all();
      const benchHeat = (s) => (s.likes || 0) + (s.favorites || 0) * 2 + (s.comments || 0) * 3 + (s.shares || 0) * 4;
      const bench = (benchRows.results || []).map(r => {
        const s = parseJson(r.public_stats, {});
        return { title: r.title, caption: r.caption, author: r.nickname, s, heat: benchHeat(s) };
      }).sort((a, b) => b.heat - a.heat).slice(0, 6);
      const teardownForDeep = parseJson(content.teardown_json, null);
      const deep = await generateDeepDiagnose({
        env, content, report, metrics: parseMetrics(snap),
        fieldLabels: labelMap(fields), fieldTypes: typeMap(fields), profile, notes, prefs,
        account, accountMedian, accountSamples, bench, teardown: teardownForDeep
      });
      if (diag) await db.prepare('UPDATE diagnoses SET deep_json = ? WHERE id = ?').bind(JSON.stringify(deep), diag.id).run();
      return json({ deep });
    }

    // POST /api/contents/:id/mother-split —— 把深度复盘裂变出的选题一键入选题库并生成整套成稿
    if (request.method === 'POST' && parts.length === 3 && parts[0] === 'contents' && parts[2] === 'mother-split') {
      const id = parts[1];
      const content = await db.prepare('SELECT * FROM contents WHERE id = ?').bind(id).first();
      if (!content) return fail('内容不存在', 404);
      const diag = await db.prepare('SELECT * FROM diagnoses WHERE content_id = ? ORDER BY created_at DESC LIMIT 1').bind(id).first();
      const splits = (parseReport(diag)?.deep?.mother?.splits || []).filter(s => s?.title);
      if (!splits.length) return fail('这条还没有裂变选题，先做一次深度复盘');
      const t = now(), created = [];
      for (const s of splits.slice(0, 3)) {
        const tid = uid();
        await db.prepare(`INSERT INTO topics
          (id, title, source, status, evidence, judgement, note, platform, draft_status, created_at, updated_at)
          VALUES (?, ?, 'mother', 'pooled', ?, ?, ?, ?, 'pending', ?, ?)`)
          .bind(tid, String(s.title).slice(0, 120), String(s.evidence || ''), String(s.judgement || ''), '母体裂变', content.platform, t, t).run();
        created.push(tid);
      }
      const { profile, notes, prefs } = await loadProfileNotes(db);
      const started = Date.now();
      let done = 0;
      for (let i = 0; i < created.length; i++) {
        if (i > 0 && Date.now() - started > 150000) break;
        const row = await db.prepare('SELECT * FROM topics WHERE id = ?').bind(created[i]).first();
        try {
          const draft = await generateTopicDraft({ env, topic: serializeTopic(row), profile, notes, prefs });
          await db.prepare(`UPDATE topics SET angle = ?, script = ?, review = ?, cover_texts = ?,
            draft_status = 'ready', draft_error = '', draft_at = ?, updated_at = ? WHERE id = ?`)
            .bind(draft.angle, draft.script, draft.review, JSON.stringify(draft.cover_texts), now(), now(), created[i]).run();
          done++;
        } catch (e) {
          await db.prepare("UPDATE topics SET draft_status = 'failed', draft_error = ?, updated_at = ? WHERE id = ?")
            .bind(String(e?.message || e).slice(0, 200), now(), created[i]).run();
        }
      }
      return json({ created, done });
    }

    if (request.method === 'POST' && parts.length === 3 && parts[0] === 'contents' && parts[2] === 'snapshots') {
      const id = parts[1];
      const content = await db.prepare('SELECT * FROM contents WHERE id = ?').bind(id).first();
      if (!content) return fail('内容不存在', 404);
      const body = await readBody(request);
      const raw = body.metrics || {};
      const platformRow = await db.prepare('SELECT * FROM platforms WHERE id = ?').bind(content.platform).first();
      const fields = parseFields(platformRow || {});
      const allowed = new Set(fields.map(f => f.key));
      const metrics = {};
      for (const [k, v] of Object.entries(raw)) {
        if (!allowed.has(k) || v === '' || v === null || v === undefined) continue;
        const n = Number(v);
        if (Number.isFinite(n) && n >= 0) metrics[k] = n;
      }
      if (!Object.keys(metrics).length) return fail('至少填写一个数字');

      const filledAt = body.filled_at ? new Date(body.filled_at).toISOString() : now();
      const settingRow = await db.prepare("SELECT value FROM settings WHERE key = 'diagnose_config'").first();
      let config = DEFAULT_CONFIG;
      try { config = { ...DEFAULT_CONFIG, ...JSON.parse(settingRow?.value || '{}') }; } catch {}
      const result = await insertSnapshotWithReport(db, content, metrics, filledAt, config);
      return json(result, 201);
    }

    if (request.method === 'PATCH' && parts.length === 2 && parts[0] === 'platforms') {
      const id = parts[1];
      const row = await db.prepare('SELECT * FROM platforms WHERE id = ?').bind(id).first();
      if (!row) return fail('平台不存在', 404);
      const body = await readBody(request);
      let fields = parseFields(row);
      if (Array.isArray(body.fields)) {
        fields = body.fields.filter(f => f && f.key && f.label).map(f => ({
          key: String(f.key), label: String(f.label), type: ['int', 'pct', 'sec'].includes(f.type) ? f.type : 'int'
        }));
      }
      const followers = body.followers !== undefined ? Math.max(0, Number(body.followers) || 0) : row.followers;
      const totalLikes = body.total_likes !== undefined ? Math.max(0, Number(body.total_likes) || 0) : row.total_likes;
      const overviewUpdated = (body.followers !== undefined || body.total_likes !== undefined) ? now() : row.overview_updated_at;
      await db.prepare('UPDATE platforms SET fields_json = ?, followers = ?, total_likes = ?, overview_updated_at = ?, updated_at = ? WHERE id = ?')
        .bind(JSON.stringify(fields), followers, totalLikes, overviewUpdated, now(), id).run();
      return json({ id, fields, followers, total_likes: totalLikes, overview_updated_at: overviewUpdated });
    }

    if (request.method === 'PUT' && parts.length === 1 && parts[0] === 'settings') {
      const body = await readBody(request);
      if (body.ai_prefer !== undefined) {
        const prefer = normalizeAiPrefer(String(body.ai_prefer));
        await db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('ai_prefer', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
          .bind(prefer, now()).run();
        setAiPrefer(prefer);
        return json({ prefer });
      }
      if (body.isas_token !== undefined) {
        const v = String(body.isas_token || '').trim();
        if (v) {
          await db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('isas_token', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
            .bind(v, now()).run();
        } else {
          await db.prepare("DELETE FROM settings WHERE key = 'isas_token'").run();
        }
        return json({ ok: true, hasToken: Boolean(v) });
      }
      if (body.diagnose_config && typeof body.diagnose_config === 'object') {
        const merged = { ...DEFAULT_CONFIG, ...body.diagnose_config };
        await db.prepare('INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
          .bind('diagnose_config', JSON.stringify(merged), now()).run();
        return json({ diagnoseConfig: merged });
      }
      return fail('没有可保存的设置');
    }

    // POST /api/cover/generate —— Agnes 免费图像模型出封面底图，中文标题仍由前端 Canvas 叠加
    if (parts.length === 2 && parts[0] === 'cover' && parts[1] === 'generate' && request.method === 'POST') {
      const body = await readBody(request);
      const prompt = buildCoverPrompt({
        title: body.title, subtitle: body.subtitle, angle: body.angle, ratio: body.ratio, template: body.template
      });
      // 底图要填进画面卡片：按模板换算生图比例（如横版左文右图 → 生 3:4 竖图），画布比例另带回来
      const imgRatio = coverImageRatio(body.ratio || '3:4', body.template || '');
      if (!String(env.AGNES_API_KEY || '').trim()) {
        return fail('尚未配置 AGNES_API_KEY；当前封面仍会按文案自动画出场景设计图，配好密钥后即可再生成真人/生活实拍底图', 400);
      }
      const result = await generateCoverImage({ env, prompt, ratio: imgRatio, size: body.size || '1K' });
      return json({ ...result, canvasRatio: body.ratio || '3:4' });
    }

    // GET /api/env-check —— 后端实际可见的环境变量体检（只返回变量名，绝不返回值）
    // 用于定位「CF 里明明配了却读不到」：加错了 Production/Preview 环境、名字写错、或改完没重新部署
    if (parts.length === 1 && parts[0] === 'env-check' && request.method === 'GET') {
      const d = envDiagnostics(env);
      // ?probe=1 用解析出的 token 试调一次 ISAS，定位「token 是空的」还是「token 无效/被限流」
      if (url.searchParams.get('probe') === '1') {
        const { token } = resolveIsasToken(env);
        if (!token) {
          d.probe = { ok: false, reason: 'token 解析后为空（变量存在但值没填/只有空白）' };
        } else {
          try {
            const r = await fetch('https://api.istero.com/resource/v1/douyin/top', { headers: { Authorization: 'Bearer ' + token } });
            const txt = await r.text();
            d.probe = { ok: r.ok, status: r.status, body: txt.slice(0, 200) };
          } catch (e) {
            d.probe = { ok: false, error: String(e?.message || e) };
          }
        }
      }
      return json(d);
    }

    // 热榜观察区：GET /api/hotlist?refresh=1
    if (parts.length === 1 && parts[0] === 'hotlist' && request.method === 'GET') {
      const hotEnv = await effectiveEnv(db, env);
      let state = await getHotlistState(db, hotEnv);
      if (url.searchParams.get('refresh') === '1' || state.stale) state = await refreshHotlist(db, hotEnv);
      return json(state);
    }

    // POST /api/hotlist/screen —— AI 按「能否落回真实素材 + 能否逼出自己判断」筛选
    if (parts.length === 2 && parts[0] === 'hotlist' && parts[1] === 'screen' && request.method === 'POST') {
      const body = await readBody(request);
      const hotEnv = await effectiveEnv(db, env);
      let state = await getHotlistState(db, hotEnv);
      if (!state.configured) {
        const d = envDiagnostics(env);
        const seen = d.keys.length ? d.keys.join(', ') : '（空：后端没收到任何环境变量）';
        return fail(`后端没读到可用的 ISAS_TOKEN（变量存在但值为空，或未注入）。当前可见变量：${seen}。两个办法：① 到设置页「热榜 Token」输入框直接填一次，存入 D1 立刻生效、不用重新部署；② 或在 Cloudflare 把 ISAS_TOKEN 的值补上并重新部署。`);
      }
      if (state.stale || body.refresh) state = await refreshHotlist(db, hotEnv);
      const batchAt = state.fetchedAt || '';
      const allRows = (await db.prepare('SELECT * FROM hotlist_items WHERE batch_at = ? ORDER BY platform, rank').bind(batchAt).all()).results || [];
      const queue = allRows.filter(r => body.all || r.verdict === 'unscreened').slice(0, 20);
      if (!queue.length) return fail('本批热榜已全部筛选，点「刷新热榜」拉新一批');
      const { profile, notes, prefs } = await loadProfileNotes(db);
      let screened = 0, fit = 0;
      const fitItems = [];
      for (let i = 0; i < queue.length; i += 10) {
        const batch = queue.slice(i, i + 10);
        const payload = batch.map(r => ({
          id: r.id, platform: r.platform, title: r.title, hot: r.hot, tag: r.tag, isNews: Boolean(r.is_news)
        }));
        const result = await callAI({
          env, stage: 'hotfilter', profile, notes, prefs,
          messages: [{ role: 'user', content: '请逐条筛选以下热榜条目，只输出 JSON 数组：\n' + JSON.stringify(payload) }]
        });
        const verdicts = parseVerdicts(result.text);
        const byId = Object.fromEntries(verdicts.map(v => [v.id, v]));
        for (const r of batch) {
          const v = byId[r.id];
          if (!v) continue;
          await db.prepare('UPDATE hotlist_items SET verdict = ?, evidence = ?, judgement = ?, path = ?, reason = ?, screened_at = ?, updated_at = ? WHERE id = ?')
            .bind(v.verdict, v.evidence, v.judgement, v.path, v.reason, now(), now(), r.id).run();
          screened++;
          if (v.verdict === 'fit') { fit++; fitItems.push({ ...r, ...v }); }
        }
      }
      // 过两关的直接自动入选题库并生成方向与逐字稿，不用人再点一次
      const addedIds = [];
      for (const v of fitItems) {
        const dup = await db.prepare('SELECT id FROM topics WHERE hot_id = ?').bind(v.id).first();
        if (dup) continue;
        addedIds.push(await createTopic(db, {
          title: v.title, source: 'hot', evidence: v.evidence, judgement: v.judgement,
          note: v.path, platform: v.platform, hotId: v.id
        }));
        await db.prepare("UPDATE hotlist_items SET verdict = 'pooled', updated_at = ? WHERE id = ?")
          .bind(now(), v.id).run();
      }
      const queued = addedIds.length ? await enqueueRuns(db, addedIds) : 0;
      const stateAfter = await getHotlistState(db, hotEnv);
      const remaining = stateAfter.items.filter(i => i.batch_at === batchAt && i.verdict === 'unscreened').length;
      return json({ screened, fit, added: addedIds.length, queued, remaining, state: stateAfter });
    }

    // POST /api/hotlist/decision —— 入选题库 / 仅参考 / 没跟（附理由）
    if (parts.length === 2 && parts[0] === 'hotlist' && parts[1] === 'decision' && request.method === 'POST') {
      const body = await readBody(request);
      const item = await db.prepare('SELECT * FROM hotlist_items WHERE id = ?').bind(String(body.id || '')).first();
      if (!item) return fail('热榜条目不存在', 404);
      const action = ['pool', 'reference', 'skip'].includes(body.action) ? body.action : 'reference';
      const reason = String(body.reason || '').trim();
      const verdict = action === 'pool' ? 'pooled' : action === 'skip' ? 'skipped' : 'reference';
      await db.prepare('UPDATE hotlist_items SET verdict = ?, reason = ?, updated_at = ? WHERE id = ?')
        .bind(verdict, reason || item.reason, now(), item.id).run();
      if (action === 'pool') {
        const dup = await db.prepare('SELECT id FROM topics WHERE hot_id = ?').bind(item.id).first();
        if (dup) return json({ ok: true, topicId: dup.id, existed: true });
        const id = await createTopic(db, {
          title: item.title, source: 'hot', evidence: item.evidence, judgement: item.judgement,
          note: reason || item.path, platform: item.platform, hotId: item.id
        });
        await enqueueRuns(db, [id]);
        return json({ ok: true, topicId: id });
      }
      return json({ ok: true });
    }

    // ───────────────── 全自动流水线：start / auto / tick / review ─────────────────
    const parseRun = (row) => (row ? { ...row, state: parseJson(row.state, {}), round: Number(row.round) || 1 } : null);
    const activeRunCount = async () => {
      const r = await db.prepare("SELECT COUNT(*) AS n FROM runs WHERE status IN ('queued','running')").first();
      return Number(r?.n || 0);
    };

    // POST /api/pipeline/start —— 给某个选题开工（已有进行中的 run 就复用）
    if (request.method === 'POST' && parts.length === 2 && parts[0] === 'pipeline' && parts[1] === 'start') {
      const body = await readBody(request);
      const topicId = String(body.topicId || '').trim();
      if (!topicId) return fail('缺少 topicId');
      const topic = await db.prepare('SELECT * FROM topics WHERE id = ?').bind(topicId).first();
      if (!topic) return fail('选题不存在', 404);
      const existing = await db.prepare("SELECT * FROM runs WHERE topic_id = ? AND status IN ('queued','running','awaiting_review') ORDER BY created_at DESC LIMIT 1").bind(topicId).first();
      if (existing) return json({ run: parseRun(existing), existed: true });
      const id = uid(), t = now();
      await db.prepare('INSERT INTO runs (id, topic_id, status, stage, round, feedback, state, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?)')
        .bind(id, topicId, 'queued', 'gather', '', '{}', t, t).run();
      const row = await db.prepare('SELECT * FROM runs WHERE id = ?').bind(id).first();
      return json({ run: parseRun(row) }, 201);
    }

    // POST /api/pipeline/auto —— 一键接单：把选题库里「还没成稿 / 没在跑」的题批量排进流水线
    if (request.method === 'POST' && parts.length === 2 && parts[0] === 'pipeline' && parts[1] === 'auto') {
      const body = await readBody(request);
      const limit = Math.min(Math.max(Number(body.limit) || 3, 1), 8);
      const rows = await db.prepare(`SELECT t.* FROM topics t
        WHERE t.confirmed = 0 AND NOT EXISTS (
          SELECT 1 FROM runs r WHERE r.topic_id = t.id AND r.status IN ('queued','running','awaiting_review')
        ) ORDER BY CASE t.source WHEN 'mother' THEN 0 WHEN 'material' THEN 1 WHEN 'keyword' THEN 2 ELSE 3 END, t.created_at DESC LIMIT ?`).bind(limit).all();
      const t = now(), created = [];
      for (const tp of (rows.results || [])) {
        // 已经有成稿且没被打回的就不重复占资源
        if (tp.draft_status === 'ready' && tp.script) continue;
        const id = uid();
        await db.prepare('INSERT INTO runs (id, topic_id, status, stage, round, feedback, state, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?)')
          .bind(id, tp.id, 'queued', 'gather', '', '{}', t, t).run();
        created.push({ runId: id, topicId: tp.id, title: tp.title });
      }
      return json({ created, active: await activeRunCount() }, 201);
    }

    // POST /api/pipeline/tick —— 推进一步（前端循环调用；每次只做一个阶段，避免单请求超时）
    if (request.method === 'POST' && parts.length === 2 && parts[0] === 'pipeline' && parts[1] === 'tick') {
      const body = await readBody(request);
      let row = body.runId
        ? await db.prepare('SELECT * FROM runs WHERE id = ?').bind(body.runId).first()
        : await db.prepare("SELECT * FROM runs WHERE status IN ('queued','running') ORDER BY updated_at ASC LIMIT 1").first();
      if (!row) return json({ run: null, active: 0 });
      const topic = await db.prepare('SELECT * FROM topics WHERE id = ?').bind(row.topic_id).first();
      if (!topic) {
        await db.prepare("UPDATE runs SET status = 'failed', updated_at = ? WHERE id = ?").bind(now(), row.id).run();
        return json({ run: parseRun(await db.prepare('SELECT * FROM runs WHERE id = ?').bind(row.id).first()), active: await activeRunCount() });
      }
      const { profile, notes, prefs } = await loadProfileNotes(db, 30);
      const run = parseRun(row);
      if (run.status === 'queued') run.status = 'running';
      const next = await runStep({ db, env, callAI, topic: serializeTopic(topic), run, profile, notes, prefs });
      await db.prepare('UPDATE runs SET stage = ?, status = ?, round = ?, feedback = ?, state = ?, updated_at = ?, finished_at = ? WHERE id = ?')
        .bind(next.stage, next.status, next.round, next.feedback || '', JSON.stringify(next.state || {}), now(), next.finished_at || null, row.id).run();
      const fresh = await db.prepare('SELECT * FROM runs WHERE id = ?').bind(row.id).first();
      return json({ run: parseRun(fresh), active: await activeRunCount() });
    }

    // POST /api/pipeline/runs/:id/review —— 验收（approve）或打回重跑（reject）
    if (request.method === 'POST' && parts.length === 4 && parts[0] === 'pipeline' && parts[1] === 'runs' && parts[3] === 'review') {
      const row = await db.prepare('SELECT * FROM runs WHERE id = ?').bind(parts[2]).first();
      if (!row) return fail('流水线记录不存在', 404);
      const run = parseRun(row);
      const body = await readBody(request);
      const topic = await db.prepare('SELECT * FROM topics WHERE id = ?').bind(run.topic_id).first();
      if (!topic) return fail('选题已不存在', 404);
      const a = run.state?.artifacts || {};
      const t = now();
      if (body.action === 'retry') {
        await db.prepare("UPDATE runs SET status = 'running', updated_at = ? WHERE id = ?").bind(t, run.id).run();
        return json({ ok: true, run: parseRun(await db.prepare('SELECT * FROM runs WHERE id = ?').bind(run.id).first()) });
      }
      if (body.action === 'approve') {
        const crit = a.critique || {};
        const reviewText = [
          `流水线自检 ${crit.score || 0} 分 · ${crit.pass ? '门槛通过' : '未过线但仍交付'}（第 ${run.round} 轮）`,
          crit.summary || '',
          crit.rules?.issues?.length ? '硬规则：' + crit.rules.issues.map(i => i.msg).join('；') : ''
        ].filter(Boolean).join('\n');
        await db.prepare(`UPDATE topics SET angle = ?, script = ?, review = ?, draft_status = 'ready', draft_error = '', confirmed = 1, draft_at = ?, updated_at = ? WHERE id = ?`)
          .bind(a.angle || topic.angle || '', a.script || topic.script || '', reviewText, t, t, topic.id).run();
        await db.prepare("UPDATE runs SET status = 'approved', finished_at = ?, updated_at = ? WHERE id = ?").bind(t, t, run.id).run();
        return json({ ok: true, run: parseRun(await db.prepare('SELECT * FROM runs WHERE id = ?').bind(run.id).first()) });
      }
      // reject / rerun：记下意见 → 变成长期偏好 → 从指定层重跑
      const message = String(body.message || '').trim();
      const level = ['topic', 'angle', 'voice'].includes(body.level) ? body.level : 'voice';
      if (message) await savePreference(db, { scope: level === 'voice' ? 'voice' : 'angle', rule: message, origin: topic.id });
      const state = run.state || {};
      state.artifacts = state.artifacts || {};
      if (level === 'topic') { delete state.artifacts.research; delete state.artifacts.angle; }
      else if (level === 'angle') { delete state.artifacts.angle; }
      delete state.artifacts.critique;
      const nextStage = level === 'topic' ? 'research' : level === 'angle' ? 'angle' : 'revise';
      await db.prepare("UPDATE runs SET status = 'running', stage = ?, round = 1, feedback = ?, state = ?, finished_at = NULL, updated_at = ? WHERE id = ?")
        .bind(nextStage, message, JSON.stringify(state), t, run.id).run();
      return json({ ok: true, run: parseRun(await db.prepare('SELECT * FROM runs WHERE id = ?').bind(run.id).first()) });
    }

    // DELETE /api/pipeline/runs/:id
    if (request.method === 'DELETE' && parts.length === 3 && parts[0] === 'pipeline' && parts[1] === 'runs') {
      await db.prepare('DELETE FROM runs WHERE id = ?').bind(parts[2]).run();
      return json({ ok: true });
    }

    // ───────────────── 非阻塞：通用后台推进（打开页面 / 定时调用都可以） ─────────────────
    if (parts.length === 2 && parts[0] === 'pipeline' && parts[1] === 'status') {
      const rows = await db.prepare('SELECT * FROM runs ORDER BY created_at DESC LIMIT 40').all();
      return json({ runs: (rows.results || []).map(parseRun), active: await activeRunCount() });
    }

    // 选题库
    if (parts.length === 1 && parts[0] === 'topics') {
      if (request.method === 'GET') {
        const r = await db.prepare('SELECT * FROM topics ORDER BY created_at DESC').all();
        return json({ topics: (r.results || []).map(serializeTopic) });
      }
      if (request.method === 'POST') {
        const body = await readBody(request);
        const title = String(body.title || '').trim();
        if (!title) return fail('选题标题不能为空');
        const source = ['mother', 'hot', 'dialogue', 'material'].includes(body.source) ? body.source : 'dialogue';
        const id = await createTopic(db, {
          title, source,
          evidence: String(body.evidence || ''),
          judgement: String(body.judgement || ''),
          note: String(body.note || '')
        });
        await enqueueRuns(db, [id]);
        return json({ id, title, source, queued: true }, 201);
      }
    }

    // POST /api/topics/keyword —— 关键词扒爆款：免登录拉爆款参考库近一周高互动作品，AI 扒结构生成原创逐字稿
    if (parts.length === 2 && parts[0] === 'topics' && parts[1] === 'keyword' && request.method === 'POST') {
      const body = await readBody(request);
      const keyword = String(body.keyword || '').trim();
      if (!keyword) return fail('先给一个关键词，比如「自媒体」「vlog」「副业」');
      const { profile, notes, prefs } = await loadProfileNotes(db, 40);

      // 从对标账号（kind=benchmark）+ 用户本次输入的关键词，收集要抓的账号
      const kwAll = [keyword, ...(String(body.extraKeywords || '').trim().split(/[,，、\s]+/).filter(Boolean))].filter(Boolean);
      const accountRows = await db.prepare("SELECT * FROM accounts WHERE kind = 'benchmark'").all();
      const libs = (accountRows.results || []).map(a => ({
        id: a.id, nickname: a.nickname || a.home_url || '未命名',
        platform: a.platform, home_url: a.home_url, sec_uid: a.sec_uid,
        keywords: String(a.keywords || '').split(/[,，、]/).map(s => s.trim()).filter(Boolean)
      }));
      // 命中的对标账号：其 keywords 与本次关键词有交集，或全部纳入当样本池
      const hitLibs = libs.filter(l => l.keywords.some(k => kwAll.some(t => t.includes(k) || k.includes(t))));
      const targetLibs = hitLibs.length ? hitLibs : libs;

      // 样本池：① 优先用对标账号已入库的作品（免登录作品列表抓不到时的主力）；② 能抓到就补抓
      const samples = [];
      const since1w = Date.now() - 7 * 86400000;
      const pushSample = (w, authorName) => {
        const s = w.stats || {};
        const heat = (s.likes || 0) + (s.favorites || 0) * 2 + (s.comments || 0) * 3 + (s.shares || 0) * 4;
        if (!heat) return;
        samples.push({
          title: w.title || w.caption || '', caption: w.caption || '', author: w.author || authorName,
          likes: s.likes || 0, favorites: s.favorites || 0, comments: s.comments || 0, shares: s.shares || 0, heat
        });
      };
      for (const acc of targetLibs.slice(0, 6)) {
        const stored = await db.prepare('SELECT * FROM contents WHERE account_id = ? ORDER BY publish_at DESC LIMIT 60').bind(acc.id).all();
        for (const c of (stored.results || [])) {
          let stats = {};
          try { stats = JSON.parse(c.public_stats || '{}'); } catch {}
          pushSample({ title: c.title, caption: c.caption, author: c.author, stats }, acc.nickname);
        }
        let res;
        try { res = await fetchAccountWorks({ platform: acc.platform, url: acc.home_url, secUid: acc.sec_uid, limit: acc.fetch_limit || 30, env }); }
        catch { continue; }
        if (!res.ok) continue;
        for (const w of res.works || []) {
          if (!w.publish_at || Date.parse(w.publish_at) < since1w) continue; // 抓到的只取近一周
          pushSample(w, acc.nickname);
        }
      }
      // 去重（同标题只留热度最高的）
      const seen = new Set();
      const dedup = samples.sort((a, b) => b.heat - a.heat).filter(s => {
        const k = (s.title || s.caption || '').slice(0, 24);
        if (!k || seen.has(k)) return false;
        seen.add(k); return true;
      });
      const topSamples = dedup.slice(0, 12);
      if (!topSamples.length) {
        return fail('对标账号里还没有可用样本：去「对标账号」添加 1–3 个对标账号，并在卡片里粘贴几条它近期爆款的作品链接（系统会自动扒标题/互动/结构），再回来抓', 502);
      }

      // 组装给 AI 的爆款样本（只留标题/文案/互动，控制上下文）
      const sampleText = topSamples.map((s, i) => `S${i + 1}｜${s.title || s.caption || '（无标题）'}${s.caption ? '｜文案：' + String(s.caption).slice(0, 120) : ''}｜👍${s.likes} ❤${s.favorites} 💬${s.comments} ↗${s.shares}｜${s.author}`).join('\n');
      const category = isValidCategory(String(body.category || '')) ? String(body.category) : '';
      const user = `【关键词】${keyword}
${category ? `【归入类目】${category}\n` : ''}【近期高互动爆款样本（免登录抓取，按互动排序）】
${sampleText}

请扒这些爆款的结构，再结合我账号的定位（生活记录 / 我如何做自媒体）与已记录素材，写一条「既有爆款底子、又是我原创」的选题与逐字稿。`;
      const result = await callAI({ env, stage: 'keyword', profile, notes, prefs, messages: [{ role: 'user', content: user }] });
      const parsed = parseKeywordDraft(result.text);
      if (!parsed) return fail('AI 这轮没按要求输出逐字稿，请再点一次', 502);
      const title = String(parsed.title || '').trim() || `关键词「${keyword}」原创选题`;
      const evidence = String(parsed.evidence || '').trim();
      const judgement = String(parsed.judgement || '').trim();
      const angle = String(parsed.angle || '').trim();
      const script = String(parsed.script || '').trim();
      const structureNote = String(parsed.structure || '').trim();
      const note = `关键词扒爆款 · ${keyword}${structureNote ? '\n【爆款结构】' + structureNote : ''}`;

      const topicId = await createTopic(db, { title, source: 'keyword', category, evidence, judgement, note, hotId: '' });
      await db.prepare(`UPDATE topics SET angle = ?, script = ?, draft_status = 'ready', draft_at = ?, updated_at = ? WHERE id = ?`)
        .bind(angle, script, now(), now(), topicId).run();
      const fresh = await db.prepare('SELECT * FROM topics WHERE id = ?').bind(topicId).first();
      return json({
        topic: serializeTopic(fresh),
        samples: topSamples.length,
        libraries: targetLibs.length,
        hit: hitLibs.length,
        hint: '成稿已就绪，点开确认后入库；不满意可纠偏重写'
      }, 201);
    }

    // POST /api/topics/auto —— AI 主动筛出适合账号的选题并直接成稿
    if (parts.length === 2 && parts[0] === 'topics' && parts[1] === 'auto' && request.method === 'POST') {
      const { profile, notes, prefs } = await loadProfileNotes(db, 40);
      const [hotRows, contentRows, diagRows] = await Promise.all([
        db.prepare("SELECT title, evidence, judgement, path FROM hotlist_items WHERE verdict IN ('fit','pooled') ORDER BY screened_at DESC LIMIT 8").all(),
        db.prepare('SELECT title, platform FROM contents ORDER BY publish_at DESC LIMIT 12').all(),
        db.prepare('SELECT report_json FROM diagnoses ORDER BY created_at DESC LIMIT 20').all()
      ]);
      const mothers = (diagRows.results || []).map(d => {
        try { return JSON.parse(d.report_json)?.mother; } catch { return null; }
      }).filter(m => m?.qualified).slice(0, 3);
      const ctx = `【已记录素材】\n${notes.map(n => `- [${n.kind}] ${n.text}${n.source ? '（' + n.source + '）' : ''}`).join('\n') || '（暂无）'}
【已入母体的判断】\n${mothers.map(m => '- ' + (m.reason || '')).join('\n') || '（暂无）'}
【近期热榜里过两关的条目】\n${(hotRows.results || []).map(h => `- ${h.title}｜落点：${h.evidence}｜判断：${h.judgement}`).join('\n') || '（暂无）'}
【已发内容（避免重复）】\n${(contentRows.results || []).map(c => '- ' + c.title).join('\n') || '（暂无）'}`;
      const result = await callAI({
        env, stage: 'autotopic', profile, notes, prefs,
        messages: [{ role: 'user', content: ctx + '\n\n请筛出 3–5 条最该做的选题，只输出 JSON 数组。' }]
      });
      const arr = parseTopicList(result.text).slice(0, 5);
      if (!arr.length) return fail('AI 这轮没返回可用选题，请再点一次');
      const created = [];
      for (const x of arr) {
        const title = String(x.title || '').trim();
        if (!title) continue;
        const source = ['mother', 'material', 'hot', 'dialogue'].includes(x.source) ? x.source : 'dialogue';
        const id = await createTopic(db, {
          title, source,
          evidence: String(x.evidence || ''),
          judgement: String(x.judgement || ''),
          note: String(x.note || 'AI 主动筛出')
        });
        created.push(id);
      }
      const queued = await enqueueRuns(db, created);
      return json({ created: created.length, queued }, 201);
    }

    // POST /api/topics/draft-batch —— 批量补齐待生成/失败的逐字稿
    if (parts.length === 2 && parts[0] === 'topics' && parts[1] === 'draft-batch' && request.method === 'POST') {
      const body = await readBody(request);
      const ids = Array.isArray(body.ids) && body.ids.length ? body.ids.map(String) : await pendingDraftIds(db, 20);
      const r = await runDraftBatch(db, env, ids, { maxItems: 2, budgetMs: 24000 });
      return json(r);
    }

    // POST /api/topics/mother —— 从已入母体的爆款裂变新选题
    if (parts.length === 2 && parts[0] === 'topics' && parts[1] === 'mother' && request.method === 'POST') {
      const [contentRows, profileRows, noteRows] = await Promise.all([
        db.prepare('SELECT * FROM contents ORDER BY publish_at DESC LIMIT 40').all(),
        db.prepare('SELECT * FROM profile').all(),
        db.prepare('SELECT * FROM notes ORDER BY created_at DESC LIMIT 20').all()
      ]);
      const diagRows = await db.prepare('SELECT * FROM diagnoses ORDER BY created_at ASC').all();
      const diagBySnap = Object.fromEntries((diagRows.results || []).map(d => [d.snapshot_id, parseReport(d)]));
      const snapRows = await db.prepare('SELECT * FROM snapshots ORDER BY filled_at ASC').all();
      const latestSnap = {};
      for (const s of (snapRows.results || [])) latestSnap[s.content_id] = s;
      // 严格采用诊断里 mother.qualified 的判定
      const qualified = (contentRows.results || []).map(c => {
        const s = latestSnap[c.id];
        const r = s ? diagBySnap[s.id] : null;
        return r?.mother?.qualified ? { title: c.title, platform: c.platform, reason: r.mother.reason, actions: r.actions || [] } : null;
      }).filter(Boolean).slice(0, 5);
      if (!qualified.length) return fail('还没有够格入母体的视频：先在「账号总览」回填数据，诊断判定够格后才能裂变');
      const { profile, notes, prefs } = await loadProfileNotes(db, 20);
      const result = await callAI({
        env, stage: 'mother', profile, notes, prefs,
        messages: [{ role: 'user', content: '已入母体的视频：\n' + JSON.stringify(qualified) + '\n\n已记录素材：\n' + (noteRows.results || []).map(n => `- ${n.text}`).join('\n') }]
      });
      const arr = parseArray(result.text);
      const created = [];
      for (const x of arr) {
        const title = String(x.title || '').trim();
        if (!title) continue;
        const id = await createTopic(db, {
          title, source: 'mother',
          evidence: String(x.evidence || ''),
          judgement: String(x.judgement || ''),
          note: String(x.note || '母体裂变')
        });
        created.push({ id, title });
      }
      if (!created.length) return fail('AI 未返回可用选题，请稍后重试');
      await enqueueRuns(db, created.map(c => c.id));
      return json({ created }, 201);
    }

    // POST /api/topics/:id/revise —— 对话纠偏：从指定源头改起，只重算受影响的下游
    if (parts.length === 3 && parts[0] === 'topics' && parts[2] === 'revise' && request.method === 'POST') {
      const id = parts[1];
      const row = await db.prepare('SELECT * FROM topics WHERE id = ?').bind(id).first();
      if (!row) return fail('选题不存在', 404);
      const body = await readBody(request);
      const message = String(body.message || '').trim();
      if (!message) return fail('说说哪里不对、想怎么改');
      const level = ['topic', 'angle', 'voice'].includes(body.level) ? body.level : 'angle';
      const { profile, notes, prefs } = await loadProfileNotes(db);
      const rev = await generateRevision({
        env, topic: serializeTopic(row), level, message, profile, notes, prefs
      });
      if (!rev.script && !rev.angle) return fail('AI 这轮没返回可用修订，请再说具体一点重试');

      const sets = [], vals = [];
      const put = (col, val) => {
        if (val !== undefined && String(val).trim()) { sets.push(`${col} = ?`); vals.push(String(val).trim()); }
      };
      if (level === 'topic') { put('title', rev.title); put('evidence', rev.evidence); put('judgement', rev.judgement); }
      if (level !== 'voice') put('angle', rev.angle);
      put('script', rev.script);
      put('review', rev.review);
      if (rev.cover) {
        const lines = String(rev.cover).split('\n').map(s => s.trim()).filter(Boolean).slice(0, 3);
        const spec = firstCover(lines);
        sets.push('cover_texts = ?'); vals.push(JSON.stringify(lines));
        sets.push('cover_template = ?'); vals.push(spec.template || row.cover_template || 'top');
        sets.push('cover_ratio = ?'); vals.push(spec.ratio || row.cover_ratio || '3:4');
      }
      sets.push('confirmed = 0');
      sets.push('revision_count = revision_count + 1');
      sets.push('updated_at = ?'); vals.push(now(), id);
      await db.prepare(`UPDATE topics SET ${sets.join(', ')} WHERE id = ?`).bind(...vals).run();

      // 把这次纠偏沉淀为记忆，之后 AI 自动出题、写稿、做封面都会遵守
      const prefId = await savePreference(db, { scope: level, rule: message, origin: id });
      const t = now();
      await db.prepare('INSERT INTO chats (id, project_id, stage, role, content, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(uid(), `topic:${id}`, level, 'user', message, t).run();
      await db.prepare('INSERT INTO chats (id, project_id, stage, role, content, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(uid(), `topic:${id}`, level, 'assistant',
          rev.summary || `已从${level === 'topic' ? '选题' : level === 'angle' ? '创作方向' : '说话方式'}改起并重算下游`, t).run();
      const updated = await db.prepare('SELECT * FROM topics WHERE id = ?').bind(id).first();
      return json({
        topic: serializeTopic(updated),
        summary: rev.summary || '',
        level,
        recomputed: level === 'topic' ? ['选题', '创作方向', '逐字稿', '审稿', '封面']
          : level === 'angle' ? ['创作方向', '逐字稿', '审稿', '封面']
          : ['逐字稿', '审稿', '封面'],
        preferenceId: prefId,
        model: rev.model
      });
    }

    // POST /api/topics/:id/draft —— 单条重新生成方向与逐字稿
    if (parts.length === 3 && parts[0] === 'topics' && parts[2] === 'draft' && request.method === 'POST') {
      const exists = await db.prepare('SELECT id FROM topics WHERE id = ?').bind(parts[1]).first();
      if (!exists) return fail('选题不存在', 404);
      const r = await runDraftBatch(db, env, [parts[1]], { maxItems: 1, budgetMs: 30000 });
      const row = await db.prepare('SELECT * FROM topics WHERE id = ?').bind(parts[1]).first();
      return json({ ...r, topic: serializeTopic(row) });
    }

    if (parts.length === 2 && parts[0] === 'topics') {
      const id = parts[1];
      if (request.method === 'GET') {
        const row = await db.prepare('SELECT * FROM topics WHERE id = ?').bind(id).first();
        if (!row) return fail('选题不存在', 404);
        return json(serializeTopic(row));
      }
      if (request.method === 'PATCH') {
        const body = await readBody(request);
        const allowed = ['title', 'source', 'status', 'evidence', 'judgement', 'note', 'angle', 'script', 'review', 'draft_status', 'cover_template', 'cover_ratio', 'confirmed'];
        const sets = [], vals = [];
        for (const k of allowed) {
          if (body[k] !== undefined && !(k === 'script' && body.scriptPatch)) { sets.push(`${k} = ?`); vals.push(body[k]); }
        }
        if (Array.isArray(body.cover_texts)) { sets.push('cover_texts = ?'); vals.push(JSON.stringify(body.cover_texts)); }

        let learned = null;
        // 局部改句：只替换这一句，并把「原句 → 改后」沉淀给 AI 当说话方式示范
        if (body.scriptPatch && typeof body.scriptPatch === 'object') {
          const cur = await db.prepare('SELECT script FROM topics WHERE id = ?').bind(id).first();
          const p = patchSentence(cur?.script || '', body.scriptPatch.original, body.scriptPatch.replacement);
          if (!p.matched) return fail('没找到要改的那一句，请点原句重新编辑');
          sets.push('script = ?'); vals.push(p.script);
          learned = await savePreference(db, {
            scope: 'sentence',
            rule: String(body.scriptPatch.original || '').trim(),
            replacement: String(body.scriptPatch.replacement || '').trim(),
            origin: id
          });
        }
        // 封面文字直改：不重跑 AI，只记一条封面文字偏好
        if (body.coverPatch && typeof body.coverPatch === 'object') {
          const before = String(body.coverPatch.before || '').trim().slice(0, 60);
          const after = String(body.coverPatch.after || '').trim().slice(0, 60);
          if (after && after !== before) {
            learned = await savePreference(db, {
              scope: 'cover',
              rule: `封面文字用「${after}」这类写法${before ? `，不要「${before}」` : ''}`,
              origin: id
            });
          }
        }
        if (!sets.length) return fail('没有可保存的字段');
        sets.push('updated_at = ?'); vals.push(now(), id);
        await db.prepare(`UPDATE topics SET ${sets.join(', ')} WHERE id = ?`).bind(...vals).run();
        const updated = await db.prepare('SELECT * FROM topics WHERE id = ?').bind(id).first();
        return json({ ok: true, learned: Boolean(learned), topic: serializeTopic(updated) });
      }
      if (request.method === 'DELETE') {
        await db.prepare('DELETE FROM topics WHERE id = ?').bind(id).run();
        return json({ ok: true });
      }
    }

    // POST /api/topics/:id/start —— 选题一键转创作项目，把方向与逐字稿预填进去
    if (parts.length === 3 && parts[0] === 'topics' && parts[2] === 'start' && request.method === 'POST') {
      const t = await db.prepare('SELECT * FROM topics WHERE id = ?').bind(parts[1]).first();
      if (!t) return fail('选题不存在', 404);
      const pid = uid(), nowStr = now();
      const hasScript = Boolean(t.script);
      const stage = hasScript ? 'script' : 'topic';
      const source = t.source === 'hot' ? 'hot' : t.source === 'mother' ? 'mother' : t.source === 'material' ? 'material' : 'dialogue';
      await db.prepare(`INSERT INTO projects
        (id, title, source, stage, topic, angle, script, review, cover_texts, cover_template, cover_ratio, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(pid, t.title, source, stage, t.title, t.angle || '', t.script || '', t.review || '',
          t.cover_texts || '[]', t.cover_template || 'top', t.cover_ratio || '3:4', nowStr, nowStr).run();
      if (hasScript) {
        await db.prepare('INSERT INTO chats (id, project_id, stage, role, content, created_at) VALUES (?, ?, ?, ?, ?, ?)')
          .bind(uid(), pid, 'script', 'assistant',
            `已按判据为「${t.title}」备好创作方向与完整逐字稿，右侧可直接念一遍。不满意就在这里继续跟我说，改到顺口为止；确认后点右上角进审稿与封面。`, nowStr).run();
      }
      await db.prepare("UPDATE topics SET status = 'used', project_id = ?, updated_at = ? WHERE id = ?").bind(pid, nowStr, t.id).run();
      return json({ projectId: pid, title: t.title, stage, prefilled: hasScript }, 201);
    }

    return fail('接口不存在', 404);
  } catch (e) {
    // 业务校验错误（saveIngestedContent 抛出带 status 的 Error）按其状态码原样返回；其余按 500
    return fail(e?.status ? (e.message || '请求失败') : ('服务端错误：' + (e?.message || String(e))), e?.status || 500);
  }
}
