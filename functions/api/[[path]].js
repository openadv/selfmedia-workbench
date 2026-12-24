import { diagnose, getWindow, DEFAULT_CONFIG } from '../../lib/diagnose.js';
import { callAI, modelStatus, DEFAULT_PROFILE, BUILTIN_CRITERIA } from '../../lib/ai.js';

const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
});
const fail = (message, status = 400) => json({ error: message }, status);
const now = () => new Date().toISOString();
const uid = () => crypto.randomUUID();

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
  )`
];

const schemaReady = new WeakSet();
async function ensureSchema(db) {
  if (schemaReady.has(db)) return;
  for (const sql of NEW_TABLES) await db.prepare(sql).run();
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
  try { return JSON.parse(row.report_json); } catch { return null; }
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

export async function onRequest({ request, env }) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api\/?/, '').replace(/\/$/, '');
  const parts = path ? path.split('/') : [];

  const accessCode = typeof env.ACCESS_CODE === 'string' ? env.ACCESS_CODE.trim() : '';
  const givenCode = String(request.headers.get('X-Access-Code') || '').trim();
  if (accessCode && givenCode !== accessCode) {
    return fail(`访问口令不正确（云端记录长度 ${accessCode.length} 位）`, 401);
  }

  const db = env.DB;
  if (!db) return fail('D1 数据库未绑定，请检查 Cloudflare Pages 的 D1 绑定', 500);

  try {
    await ensureSchema(db);

    // GET /api/bootstrap
    if (request.method === 'GET' && (parts.length === 0 || (parts.length === 1 && parts[0] === 'bootstrap'))) {
      const [platformRows, settingRows, contentRows, snapshotRows, diagnosisRows, noteRows, projectRows, versionRows, chatRows, profileRows] = await Promise.all([
        db.prepare('SELECT * FROM platforms ORDER BY rowid').all(),
        db.prepare('SELECT * FROM settings').all(),
        db.prepare('SELECT * FROM contents ORDER BY publish_at DESC, created_at DESC').all(),
        db.prepare('SELECT * FROM snapshots ORDER BY filled_at ASC').all(),
        db.prepare('SELECT * FROM diagnoses ORDER BY created_at ASC').all(),
        db.prepare('SELECT * FROM notes ORDER BY created_at DESC').all(),
        db.prepare('SELECT * FROM projects ORDER BY updated_at DESC').all(),
        db.prepare('SELECT * FROM versions ORDER BY created_at ASC').all(),
        db.prepare('SELECT * FROM chats ORDER BY created_at ASC').all(),
        db.prepare('SELECT * FROM profile').all()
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
          ...c, snapshots: snaps, snapshot_count: snaps.length, latest_snapshot: latest,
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
      for (const c of (chatRows.results || [])) (chatsByProject[c.project_id] ||= []).push(c);
      const projects = (projectRows.results || []).map(p => ({
        ...p,
        cover_texts: parseJson(p.cover_texts, []),
        versions: versionsByProject[p.id] || [],
        chats: chatsByProject[p.id] || []
      }));

      const profile = { ...DEFAULT_PROFILE, ...Object.fromEntries((profileRows.results || []).map(r => [r.key, r.value])) };
      return json({
        platforms, diagnoseConfig, contents, overview,
        notes: noteRows.results || [],
        projects,
        profile,
        aiStatus: modelStatus(env)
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

      const [profileRows, noteRows] = await Promise.all([
        db.prepare('SELECT * FROM profile').all(),
        db.prepare('SELECT * FROM notes ORDER BY created_at DESC LIMIT 40').all()
      ]);
      const profile = { ...DEFAULT_PROFILE, ...Object.fromEntries((profileRows.results || []).map(r => [r.key, r.value])) };
      const notes = noteRows.results || [];

      // 组装上下文：让模型看到当前项目已有产物
      const context = `【当前项目】${p.title}\n当前阶段：${p.stage}\n选题：${p.topic || '（未定）'}\n角度：${p.angle || '（未定）'}\n逐字稿：${p.script || '（未写）'}\n`;
      const result = await callAI({
        env, stage, profile, notes,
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
      if (request.method === 'DELETE') {
        await db.prepare('DELETE FROM diagnoses WHERE content_id = ?').bind(id).run();
        await db.prepare('DELETE FROM snapshots WHERE content_id = ?').bind(id).run();
        await db.prepare('DELETE FROM contents WHERE id = ?').bind(id).run();
        return json({ ok: true });
      }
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
      const dataAgeMinutes = Math.max(0, (Date.parse(filledAt) - Date.parse(content.publish_at)) / 60000);
      const settingRow = await db.prepare("SELECT value FROM settings WHERE key = 'diagnose_config'").first();
      let config = DEFAULT_CONFIG;
      try { config = { ...DEFAULT_CONFIG, ...JSON.parse(settingRow?.value || '{}') }; } catch {}
      const window = getWindow(dataAgeMinutes, config);
      const histRows = await db.prepare('SELECT metrics_json FROM snapshots WHERE platform = ? AND window = ? AND filled_at < ?')
        .bind(content.platform, window, filledAt).all();
      const report = diagnose({
        platform: content.platform, metrics, dataAgeMinutes,
        historicalMetrics: (histRows.results || []).map(parseMetrics),
        fieldLabels: labelMap(fields), fieldTypes: typeMap(fields), config
      });
      const snapId = uid(), diagId = uid(), t = now();
      await db.prepare('INSERT INTO snapshots (id, content_id, platform, filled_at, data_age_minutes, window, metrics_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(snapId, id, content.platform, filledAt, Math.round(dataAgeMinutes), window, JSON.stringify(metrics), t).run();
      await db.prepare('INSERT INTO diagnoses (id, snapshot_id, content_id, report_json, created_at) VALUES (?, ?, ?, ?, ?)')
        .bind(diagId, snapId, id, JSON.stringify(report), t).run();
      return json({ snapshot: { id: snapId, filled_at: filledAt, data_age_minutes: Math.round(dataAgeMinutes), window, metrics }, report }, 201);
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
      if (body.diagnose_config && typeof body.diagnose_config === 'object') {
        const merged = { ...DEFAULT_CONFIG, ...body.diagnose_config };
        await db.prepare('INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
          .bind('diagnose_config', JSON.stringify(merged), now()).run();
        return json({ diagnoseConfig: merged });
      }
      return fail('没有可保存的设置');
    }

    return fail('接口不存在', 404);
  } catch (e) {
    return fail('服务端错误：' + (e?.message || String(e)), 500);
  }
}
