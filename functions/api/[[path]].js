import { diagnose, getWindow, DEFAULT_CONFIG } from '../../lib/diagnose.js';

const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
});
const fail = (message, status = 400) => json({ error: message }, status);
const now = () => new Date().toISOString();
const uid = () => crypto.randomUUID();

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

  // 访问口令：在 Cloudflare Pages 环境变量设置 ACCESS_CODE 后启用，避免链接裸奔公网
  if (env.ACCESS_CODE && request.headers.get('X-Access-Code') !== env.ACCESS_CODE) {
    return fail('访问口令不正确', 401);
  }

  const db = env.DB;
  if (!db) return fail('D1 数据库未绑定，请检查 Cloudflare Pages 的 D1 绑定', 500);

  try {
    // GET /api/bootstrap（也兼容 /api/）
    if (request.method === 'GET' && (parts.length === 0 || (parts.length === 1 && parts[0] === 'bootstrap'))) {
      const [platformRows, settingRows, contentRows, snapshotRows, diagnosisRows] = await Promise.all([
        db.prepare('SELECT * FROM platforms ORDER BY rowid').all(),
        db.prepare('SELECT * FROM settings').all(),
        db.prepare('SELECT * FROM contents ORDER BY publish_at DESC, created_at DESC').all(),
        db.prepare('SELECT * FROM snapshots ORDER BY filled_at ASC').all(),
        db.prepare('SELECT * FROM diagnoses ORDER BY created_at ASC').all()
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
      for (const d of (diagnosisRows.results || [])) {
        diagBySnapshot[d.snapshot_id] = parseReport(d);
      }

      const contents = (contentRows.results || []).map(c => {
        const snaps = snapsByContent[c.id] || [];
        const latest = snaps[snaps.length - 1] || null;
        return {
          ...c,
          snapshots: snaps,
          snapshot_count: snaps.length,
          latest_snapshot: latest,
          latest_report: latest ? (diagBySnapshot[latest.id] || null) : null
        };
      });

      const since30 = new Date(Date.now() - 30 * 86400000).toISOString();
      const platformMap = Object.fromEntries(platforms.map(p => [p.id, p]));
      const overview = platforms.map(p => {
        const items = contents.filter(c => c.platform === p.id && c.publish_at >= since30);
        const recentViews = items.reduce((sum, c) => sum + (c.latest_snapshot?.metrics?.views || 0), 0);
        const lastFilled = items.map(c => c.latest_snapshot?.filled_at).filter(Boolean).sort().pop() || null;
        return {
          ...p,
          recent_30d_views: recentViews,
          content_count_30d: items.length,
          last_filled_at: lastFilled
        };
      });

      return json({ platforms, diagnoseConfig, contents, overview });
    }

    // POST /api/contents
    if (request.method === 'POST' && parts.length === 1 && parts[0] === 'contents') {
      const body = await readBody(request);
      const title = String(body.title || '').trim();
      const platform = String(body.platform || '');
      const publishAt = body.publish_at ? new Date(body.publish_at).toISOString() : null;
      if (!title || !platform || !publishAt || Number.isNaN(Date.parse(publishAt))) {
        return fail('标题、平台、发布时间必填');
      }
      const exists = await db.prepare('SELECT id FROM platforms WHERE id = ?').bind(platform).first();
      if (!exists) return fail('未知平台');
      const t = now();
      const id = uid();
      await db.prepare('INSERT INTO contents (id, title, platform, publish_at, status, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(id, title, platform, publishAt, body.status || 'published', String(body.note || ''), t, t).run();
      return json({ id, title, platform, publish_at: publishAt }, 201);
    }

    // /api/contents/:id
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

    // POST /api/contents/:id/snapshots —— 核心：只填数字 → 算数据年龄 → 出诊断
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
      const publishAt = content.publish_at;
      const dataAgeMinutes = Math.max(0, (Date.parse(filledAt) - Date.parse(publishAt)) / 60000);
      const settingRow = await db.prepare("SELECT value FROM settings WHERE key = 'diagnose_config'").first();
      let config = DEFAULT_CONFIG;
      try { config = { ...DEFAULT_CONFIG, ...JSON.parse(settingRow?.value || '{}') }; } catch {}
      const window = getWindow(dataAgeMinutes, config);

      // 同平台、同数据年龄窗口的历史快照（不含本次）
      const histRows = await db.prepare('SELECT metrics_json FROM snapshots WHERE platform = ? AND window = ? AND filled_at < ?')
        .bind(content.platform, window, filledAt).all();
      const historicalMetrics = (histRows.results || []).map(parseMetrics);

      const report = diagnose({
        platform: content.platform,
        metrics,
        dataAgeMinutes,
        historicalMetrics,
        fieldLabels: labelMap(fields),
        fieldTypes: typeMap(fields),
        config
      });
      const snapId = uid(), diagId = uid(), t = now();
      await db.prepare('INSERT INTO snapshots (id, content_id, platform, filled_at, data_age_minutes, window, metrics_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(snapId, id, content.platform, filledAt, Math.round(dataAgeMinutes), window, JSON.stringify(metrics), t).run();
      await db.prepare('INSERT INTO diagnoses (id, snapshot_id, content_id, report_json, created_at) VALUES (?, ?, ?, ?, ?)')
        .bind(diagId, snapId, id, JSON.stringify(report), t).run();
      return json({ snapshot: { id: snapId, filled_at: filledAt, data_age_minutes: Math.round(dataAgeMinutes), window, metrics }, report }, 201);
    }

    // PATCH /api/platforms/:id —— 更新字段模板或粉丝/获赞总览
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

    // PUT /api/settings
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
