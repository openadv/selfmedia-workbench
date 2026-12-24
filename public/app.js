const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (n) => (n === null || n === undefined) ? '—' : Number(n).toLocaleString('zh-CN');
const fmtTime = (iso) => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const p = (x) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};
const shortTime = (iso) => fmtTime(iso).slice(5, 16);
const dayOf = (iso) => (iso || '').slice(0, 10);
const toLocalInput = (iso) => {
  const d = iso ? new Date(iso) : new Date();
  const p = (x) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};
const unitOf = (type) => type === 'pct' ? '%' : type === 'sec' ? '秒' : '';
const formatMetric = (v, type) => v === null || v === undefined ? '—' : type === 'pct' ? `${Number(v).toFixed(1)}%` : type === 'sec' ? `${Number(v).toFixed(1)} 秒` : num(v);
const nl2br = (s) => esc(s).replace(/\n/g, '<br>');

const state = {
  accessCode: sessionStorage.getItem('wb_access_code') || '',
  data: null,
  view: 'overview',
  platformFilter: 'all',
  archiveTab: 'life',
  pipelineProjectId: null,
  pipelineStage: 'topic',
  cover: { title: '', subtitle: '', template: 'bold', ratio: '3:4' }
};

const VIEW_TITLES = {
  overview: ['账号总览', '五平台数据手动回填，按「发布后几小时」诊断'],
  analysis: ['内容分析', '每期诊断报告与爆款母体判断'],
  calendar: ['工作日历', '已发内容与创作计划按日期排布'],
  pipeline: ['创作流水线', '选题 → 脚本方向 → 逐字稿 → 审稿 → 封面，全程带档案与判据'],
  archive: ['素材与档案', '生活素材本、一级素材台账与判据内核'],
  settings: ['设置', '模型状态、诊断口径、五平台字段模板'],
  today: ['今日', '待回填提醒与随手记'],
  topics: ['选题', '项目池与 AI 选题'],
  materials: ['素材', '一句话随手记'],
  mine: ['我的', '账号数据快照与诊断报告']
};

const STAGES = [
  { key: 'topic', label: '选题', field: 'topic', hint: '说个话题，或从素材本挑一条，让 AI 出 2–3 个方向' },
  { key: 'angle', label: '脚本方向', field: 'angle', hint: '把选题收窄成一句别人说不出来的判断与骨架' },
  { key: 'script', label: '逐字稿', field: 'script', hint: '按判据写全文，可继续对话逐句优化直到定稿' },
  { key: 'review', label: '审稿', field: 'review', hint: '只判不改：三道门槛 + 九条软检查逐条过' },
  { key: 'cover', label: '封面设计', field: 'cover_texts', hint: '出封面文字候选，选定后点字修改、换模板与尺寸、下载 PNG' }
];

async function api(path, options = {}) {
  const res = await fetch('/api/' + path, {
    ...options,
    headers: { 'Content-Type': 'application/json', 'X-Access-Code': state.accessCode, ...(options.headers || {}) }
  });
  if (res.status === 401) { showGate(); throw new Error('需要访问口令'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `请求失败 (${res.status})`);
  return data;
}
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg; el.classList.remove('hidden');
  clearTimeout(toast._t); toast._t = setTimeout(() => el.classList.add('hidden'), 3200);
}
function showGate() { $('#access-gate').classList.remove('hidden'); $('#access-input').focus(); }
function closeModal() { $('#modal').classList.add('hidden'); }
function closeDrawer() { $('#drawer').classList.add('hidden'); }
function openModal(html) { $('#modal-panel').innerHTML = html; $('#modal').classList.remove('hidden'); }
function openDrawer(html) { $('#drawer-panel').innerHTML = html; $('#drawer').classList.remove('hidden'); }
async function load() { state.data = await api('bootstrap'); render(); }

function reportHtml(report) {
  if (!report) return '<div class="empty">暂无诊断</div>';
  const chips = (report.comparisons || []).map(c => {
    const cls = c.status === 'good' ? 'good' : c.status === 'bad' ? 'bad' : '';
    return `<span class="chip ${cls}">${esc(c.label)} ${esc(c.display)}${c.deltaText ? ' · ' + esc(c.deltaText) : ''}</span>`;
  }).join('');
  const issues = (report.issues || []).map(i =>
    `<div class="issue ${i.rule?.includes('0–2') ? 'ok' : ''}"><b>${esc(i.title)}</b><p>${esc(i.evidence)} <span style="opacity:.7">｜${esc(i.rule || '')}</span></p></div>`
  ).join('');
  const actions = (report.actions || []).length
    ? `<ol class="actions-list">${report.actions.map(a => `<li>${esc(a)}</li>`).join('')}</ol>`
    : '<div style="color:var(--muted);font-size:12px">本窗口暂无需要执行的修改动作。</div>';
  const mother = report.mother || {};
  return `<div class="report">
    <div class="report-head"><h4>${esc(report.headline)}</h4><span class="tag ${report.baselineReady ? 'blue' : 'amber'}">${esc(report.windowLabel)} · ${report.baselineReady ? '基线已启用' : '基线不足'}</span></div>
    <div style="font-size:12px;color:var(--sub)">${esc(report.dataAgeText)}｜同平台同窗口历史样本 ${report.baselineSamples} 条</div>
    <div class="metric-chips">${chips || '<span class="chip">未填写指标</span>'}</div>
    <div class="report-section"><h5>问题落在哪一步</h5>${issues}</div>
    <div class="report-section"><h5>下次怎么改</h5>${actions}</div>
    <div class="report-section"><h5>是否够格入母体</h5>
      <div class="mother ${mother.qualified ? 'yes' : ''}"><b>${mother.qualified ? '✅ 够格入母体' : '暂不入母体'}</b><div>${esc(mother.reason || '')}</div>${mother.criteria ? `<div style="margin-top:4px;opacity:.8">判定线：${esc(mother.criteria)}</div>` : ''}</div>
    </div>
    ${(report.notes || []).length ? `<div class="notes">${report.notes.map(n => `<div>· ${esc(n)}</div>`).join('')}</div>` : ''}
  </div>`;
}

function contentRows(items, { compact = false } = {}) {
  if (!items.length) return '<div class="empty"><b>还没有定稿视频</b>先点右上角「新增定稿视频」，再回填后台数字。</div>';
  const platformName = Object.fromEntries((state.data?.platforms || []).map(p => [p.id, p.name]));
  const head = compact
    ? '<tr><th>内容</th><th>发布时间</th><th>数据年龄</th><th>播放</th><th>状态</th></tr>'
    : '<tr><th>标题</th><th>平台</th><th>发布时间</th><th>数据年龄</th><th>播放</th><th>点赞</th><th>完播率</th><th>状态</th></tr>';
  const body = items.map(c => {
    const m = c.latest_snapshot?.metrics || {};
    const r = c.latest_report;
    const age = r ? r.dataAgeText : (c.latest_snapshot ? `回填 ${c.latest_snapshot.data_age_minutes} 分钟` : '—');
    const status = !c.snapshot_count ? '<span class="tag amber">待回填</span>'
      : r?.mother?.qualified ? '<span class="tag green">已入母体</span>'
      : '<span class="tag blue">已诊断</span>';
    const cells = compact
      ? `<td class="title-cell">${esc(c.title)}</td><td>${shortTime(c.publish_at)}</td><td>${esc(age)}</td><td>${num(m.views)}</td><td>${status}</td>`
      : `<td class="title-cell">${esc(c.title)}</td><td>${esc(platformName[c.platform] || c.platform)}</td><td>${shortTime(c.publish_at)}</td><td>${esc(age)}</td><td>${num(m.views)}</td><td>${num(m.likes)}</td><td>${formatMetric(m.completion, 'pct')}</td><td>${status}</td>`;
    return `<tr data-content="${c.id}">${cells}</tr>`;
  }).join('');
  return `<div class="table-wrap"><table><thead>${head}</thead><tbody>${body}</tbody></table></div>`;
}

function renderOverview() {
  const { overview, contents } = state.data;
  const totalViews = overview.reduce((s, p) => s + (p.recent_30d_views || 0), 0);
  const totalFollowers = overview.reduce((s, p) => s + (p.followers || 0), 0);
  const pending = contents.filter(c => !c.snapshot_count).length;
  const mothers = contents.filter(c => c.latest_report?.mother?.qualified).length;
  const hero = `<div class="hero-strip">
    <div class="hero-stat"><div class="k">近 30 天总播放</div><div class="v">${num(totalViews)}</div><div class="s">来自已回填快照</div></div>
    <div class="hero-stat"><div class="k">五平台总粉丝</div><div class="v">${num(totalFollowers)}</div><div class="s">设置页手动更新</div></div>
    <div class="hero-stat"><div class="k">待回填内容</div><div class="v">${num(pending)}</div><div class="s">发布后 1–2h / 当晚 / 次日</div></div>
    <div class="hero-stat"><div class="k">已入母体</div><div class="v">${num(mothers)}</div><div class="s">可作为下一轮选题母体</div></div>
  </div>`;
  const cards = overview.map(p => `<div class="platform-card">
    <div class="pname"><span>${esc(p.name)}</span><span class="tag">${p.content_count_30d} 条</span></div>
    <div class="pstats"><div><span>粉丝</span><b>${num(p.followers)}</b></div><div><span>近30天播放</span><b>${num(p.recent_30d_views)}</b></div></div>
    <div class="pfoot"><span>${p.last_filled_at ? '更新于 ' + shortTime(p.last_filled_at) : '暂无回填'}</span><button class="linkbtn" data-action="fill-platform" data-id="${p.id}">去回填 →</button></div>
  </div>`).join('');
  const filtered = state.platformFilter === 'all' ? contents : contents.filter(c => c.platform === state.platformFilter);
  const filter = `<select id="filter-platform" style="padding:6px 10px;font-size:12px">
    <option value="all" ${state.platformFilter === 'all' ? 'selected' : ''}>全部平台</option>
    ${overview.map(p => `<option value="${p.id}" ${state.platformFilter === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
  </select>`;
  return hero + `<div class="platform-grid">${cards}</div>
    <div class="card"><div class="card-head"><h2>全平台作品</h2>${filter}</div>${contentRows(filtered)}</div>`;
}

function renderAnalysis() {
  const items = state.data.contents.filter(c => c.latest_report);
  if (!items.length) return '<div class="card"><div class="empty"><div class="big">◎</div><b>还没有诊断报告</b>在「回填数据」里填一次后台数字，报告会立刻生成。</div></div>';
  return items.map(c => `<div class="card"><div class="card-head"><h2>${esc(c.title)}</h2><button class="btn sm" data-action="detail" data-id="${c.id}">查看时间轴</button></div>${reportHtml(c.latest_report)}</div>`).join('');
}

function quickNoteHtml(kindDefault = 'life') {
  return `<div class="field"><textarea id="quick-note-text" rows="2" placeholder="路上看到什么、突然想到什么，一句话记下来…"></textarea></div>
    <div style="display:flex;gap:8px;margin-top:8px;align-items:center;flex-wrap:wrap">
      <select id="quick-note-kind" style="padding:7px 10px;font-size:12px">
        <option value="life" ${kindDefault === 'life' ? 'selected' : ''}>生活素材</option>
        <option value="fact" ${kindDefault === 'fact' ? 'selected' : ''}>一级素材（真实数字/时间/结果）</option>
        <option value="idea" ${kindDefault === 'idea' ? 'selected' : ''}>想法 / 选题</option>
      </select>
      <input id="quick-note-source" placeholder="出处（可选）" style="flex:1;min-width:120px;padding:7px 10px;font-size:12px">
      <button class="btn primary sm" data-action="save-note">保存素材</button>
    </div>`;
}

function renderToday() {
  const items = state.data.contents;
  const pending = items.filter(c => !c.snapshot_count);
  const recent = items.slice(0, 6);
  return `<div class="card"><div class="card-head"><h2>待回填（${pending.length}）</h2><button class="btn sm primary" data-action="fill">去回填</button></div>
    ${pending.length ? contentRows(pending.slice(0, 5), { compact: true }) : '<div class="empty">全部已回填</div>'}</div>
    <div class="card"><div class="card-head"><h2>一句话随手记</h2></div>${quickNoteHtml()}</div>
    <div class="card"><div class="card-head"><h2>最近内容</h2></div>${contentRows(recent, { compact: true })}</div>`;
}

function renderMine() {
  const { overview, contents } = state.data;
  const cards = overview.map(p => `<div class="platform-card"><div class="pname">${esc(p.name)}</div>
    <div class="pstats"><div><span>粉丝</span><b>${num(p.followers)}</b></div><div><span>30天播放</span><b>${num(p.recent_30d_views)}</b></div></div></div>`).join('');
  const diagnosed = contents.filter(c => c.latest_report).slice(0, 3);
  return `<div class="platform-grid">${cards}</div>
    <div class="card"><div class="card-head"><h2>最近诊断</h2><button class="btn sm primary" data-action="fill">回填数据</button></div>
    ${diagnosed.length ? diagnosed.map(c => reportHtml(c.latest_report)).join('') : '<div class="empty">还没有诊断报告</div>'}</div>`;
}

function renderCalendar() {
  const { contents, projects } = state.data;
  const now = new Date();
  const y = now.getFullYear(), m = now.getMonth();
  const first = new Date(y, m, 1).getDay();
  const days = new Date(y, m + 1, 0).getDate();
  const byDay = {};
  for (const c of contents) (byDay[dayOf(c.publish_at)] ||= []).push({ kind: 'published', title: c.title });
  for (const p of projects) (byDay[dayOf(p.updated_at)] ||= []).push({ kind: 'project', title: p.title });
  let cells = '';
  for (let i = 0; i < first; i++) cells += '<div class="cal-cell muted"></div>';
  for (let d = 1; d <= days; d++) {
    const key = `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const list = byDay[key] || [];
    const isToday = key === `${y}-${String(m + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    cells += `<div class="cal-cell ${isToday ? 'today' : ''}"><div class="d">${d}</div>${list.slice(0, 2).map(x => `<div class="cal-dot ${x.kind}" title="${esc(x.title)}">${esc(x.title.slice(0, 12))}</div>`).join('')}${list.length > 2 ? `<div class="cal-more">+${list.length - 2}</div>` : ''}</div>`;
  }
  const upcoming = projects.slice(0, 6).map(p => `<div class="note-item"><div><div class="txt"><b>${esc(p.title)}</b></div><div class="meta">阶段：${STAGES.find(s => s.key === p.stage)?.label || p.stage} · 更新于 ${shortTime(p.updated_at)}</div></div><button class="btn sm" data-action="open-project" data-id="${p.id}">继续</button></div>`).join('') || '<div class="empty">还没有创作项目</div>';
  return `<div class="card"><div class="card-head"><h2>${y} 年 ${m + 1} 月</h2><span class="tag blue">已发 ${contents.length} · 创作中 ${projects.length}</span></div>
    <div class="cal-grid"><div class="cal-head">日</div><div class="cal-head">一</div><div class="cal-head">二</div><div class="cal-head">三</div><div class="cal-head">四</div><div class="cal-head">五</div><div class="cal-head">六</div>${cells}</div></div>
    <div class="card"><div class="card-head"><h3>创作项目</h3><button class="btn sm primary" data-action="new-project">＋ 新建项目</button></div>${upcoming}</div>`;
}

function notesList(kind) {
  const items = state.data.notes.filter(n => n.kind === kind);
  if (!items.length) return '<div class="empty">还没有记录，随手存一条吧</div>';
  return items.map(n => `<div class="note-item"><div><div class="txt">${nl2br(n.text)}</div><div class="meta">${fmtTime(n.created_at)}${n.source ? ' · 出处：' + esc(n.source) : ''}${n.used ? ' · 已用' : ''}</div></div>
    <div style="display:flex;gap:6px"><button class="btn sm" data-action="use-note" data-id="${n.id}">拿去创作</button><button class="btn sm danger" data-action="del-note" data-id="${n.id}">删</button></div></div>`).join('');
}

function renderArchive() {
  const tabs = [['life', '生活素材本'], ['fact', '一级素材台账'], ['idea', '想法 / 选题'], ['profile', '档案与判据']];
  const bar = `<div class="sub-tabs">${tabs.map(([k, l]) => `<button class="sub-tab ${state.archiveTab === k ? 'active' : ''}" data-action="archive-tab" data-id="${k}">${l}</button>`).join('')}</div>`;
  if (state.archiveTab === 'profile') {
    const p = state.data.profile;
    return bar + `<div class="card"><h3>判据内核（三门槛 / 九条软检查 / 三级素材）</h3>
      <div class="field"><textarea id="pf-criteria" rows="12">${esc(p.criteria)}</textarea></div>
      <div class="form-actions"><button class="btn sm" data-action="reset-criteria">恢复内置判据</button><button class="btn primary sm" data-action="save-profile">保存档案</button></div></div>
      <div class="card"><h3>档案信息</h3><div class="field"><label>我是谁 / 账号两条线 / 在愁什么</label><textarea id="pf-about" rows="4">${esc(p.about)}</textarea></div>
      <div class="field" style="margin-top:12px"><label>语言指纹（口头语、方言句式、固定收尾、禁用词）</label><textarea id="pf-fingerprint" rows="3">${esc(p.fingerprint)}</textarea></div>
      <div class="field" style="margin-top:12px"><label>原文语料（一字不改贴 2–4 篇；有改后文请成对附上）</label><textarea id="pf-corpus" rows="10">${esc(p.corpus)}</textarea></div>
      <div class="form-actions"><button class="btn primary sm" data-action="save-profile">保存档案</button></div></div>`;
  }
  return bar + `<div class="card"><div class="card-head"><h2>${tabs.find(t => t[0] === state.archiveTab)[1]}</h2></div>${quickNoteHtml(state.archiveTab)}</div>
    <div class="card">${notesList(state.archiveTab)}</div>`;
}

function renderMaterials() {
  return `<div class="card"><div class="card-head"><h2>一句话随手记</h2></div>${quickNoteHtml('life')}</div>
    <div class="card"><div class="card-head"><h3>最近素材</h3></div>
      ${(state.data.notes || []).slice(0, 12).map(n => `<div class="note-item"><div><div class="txt">${nl2br(n.text)}</div><div class="meta">${n.kind === 'fact' ? '一级素材' : n.kind === 'life' ? '生活素材' : '想法'} · ${shortTime(n.created_at)}</div></div></div>`).join('') || '<div class="empty">还没有素材</div>'}
    </div>`;
}

function renderSettings() {
  const ai = state.data.aiStatus;
  const cfg = state.data.diagnoseConfig;
  const keyHints = 'views 播放量 · likes 点赞 · favorites 收藏 · comments 评论 · bounce2s 2s跳出率 · finish5s 5s完播率 · completion 完播率 · avg_duration 平均播放时长 · economic_views_ratio 经济播放占比 · followers_gained 吸粉量';
  const platformCards = state.data.platforms.map(p => `<div class="card">
    <div class="card-head"><h3>${esc(p.name)} · 字段模板</h3><span class="tag ${p.id === 'douyin' ? 'green' : 'amber'}">${p.id === 'douyin' ? '已按后台定稿' : '待照后台确认'}</span></div>
    <div class="form-grid"><div class="field"><label>当前粉丝数</label><input type="number" min="0" id="ov-followers-${p.id}" value="${p.followers}"></div>
    <div class="field"><label>当前获赞数</label><input type="number" min="0" id="ov-likes-${p.id}" value="${p.total_likes}"></div></div>
    <div class="field" style="margin-top:12px"><label>字段模板：每行一条 key|显示名|类型（int / pct / sec）</label>
      <textarea id="fields-${p.id}" rows="${Math.max(3, p.fields.length + 1)}">${esc(p.fields.map(f => `${f.key}|${f.label}|${f.type}`).join('\n'))}</textarea></div>
    <div style="font-size:11px;color:var(--muted);margin-top:5px">可用 key：${keyHints}</div>
    <div class="form-actions"><button class="btn sm" data-action="save-platform" data-id="${p.id}">保存 ${esc(p.name)}</button></div>
  </div>`).join('');
  return `<div class="card"><div class="card-head"><h2>AI 模型状态</h2><span class="tag ${ai.spark || ai.agnes ? 'green' : 'amber'}">${ai.spark || ai.agnes ? '已就绪' : '未配置'}</span></div>
    <div class="form-grid">
      <div class="note-item" style="margin:0"><div><div class="txt">Agnes 3.0-flash</div><div class="meta">写稿 / 审稿主力 · ${ai.agnes ? '已配置 AGNES_API_KEY' : '缺少 AGNES_API_KEY'}</div></div><span class="tag ${ai.agnes ? 'green' : 'amber'}">${ai.agnes ? '在线' : '待配'}</span></div>
      <div class="note-item" style="margin:0"><div><div class="txt">讯飞星火 Spark Lite</div><div class="meta">选题 / 封面文字轻任务 · ${ai.spark ? '已配置 SPARK_API_KEY' : '缺少 SPARK_API_KEY'}</div></div><span class="tag ${ai.spark ? 'green' : 'amber'}">${ai.spark ? '在线' : '待配'}</span></div>
    </div>
    <p style="font-size:12px;color:var(--sub);margin:14px 0 0">在 Cloudflare 项目「变量和密钥」里点「添加密钥」：名称填 <b>AGNES_API_KEY</b> / <b>SPARK_API_KEY</b>，值为各自 API Key，保存后重新部署一次。可选自定义 <b>AGNES_BASE_URL</b>、<b>AGNES_MODEL</b>、<b>SPARK_BASE_URL</b>、<b>SPARK_MODEL</b>。只配一家也能跑，会自动回退。</p></div>
  <div class="card"><h3>诊断口径（攒够 5–10 条真实数据后再校准）</h3>
    <div class="form-grid"><div class="field"><label>启用基线所需同窗口样本数</label><input type="number" min="1" id="cfg-min" value="${cfg.minBaselineSamples}"></div>
    <div class="field"><label>入母体完播率倍率</label><input type="number" min="1" step="0.1" id="cfg-mother" value="${cfg.motherCompletionMultiplier}"></div>
    <div class="field"><label>2s 跳出经验高阈值（%）</label><input type="number" min="0" step="0.1" id="cfg-bounce" value="${cfg.bounce2sHighPct}"></div>
    <div class="field"><label>5s 完播经验低阈值（%）</label><input type="number" min="0" step="0.1" id="cfg-finish" value="${cfg.finish5sLowPct}"></div></div>
    <div class="form-actions"><button class="btn primary sm" data-action="save-config">保存口径</button></div></div>${platformCards}`;
}

function currentProject() {
  const projects = state.data.projects || [];
  if (!projects.length) return null;
  return projects.find(p => p.id === state.pipelineProjectId) || projects[0];
}

function renderCoverStudio(p, raw) {
  const options = Array.isArray(raw) ? raw : (raw ? [String(raw)] : []);
  const first = options[0] || '';
  const lines = first.split('\n').map(s => s.trim()).filter(Boolean);
  const guessTitle = lines.find(s => /主标题|封面一句|标题[：:]/.test(s))?.replace(/^.*[：:]/, '') || lines[0] || p.title;
  const guessSub = lines.find(s => /副标题[：:]/.test(s))?.replace(/^.*[：:]/, '') || '';
  if (!state.cover.title) state.cover.title = guessTitle;
  if (!state.cover.subtitle) state.cover.subtitle = guessSub;
  const opts = options.length ? `<div style="font-size:11px;color:var(--muted);margin-bottom:6px">AI 给的封面文字候选（点一下套用）</div><div class="suggest-row">${options.map((o, i) => `<button class="suggest" data-action="apply-cover-opt" data-id="${i}">方案 ${i + 1}</button>`).join('')}</div>` : '';
  const tplBtns = Object.entries(window.CoverStudio.TEMPLATES).map(([k, l]) => `<button class="cover-opt ${state.cover.template === k ? 'active' : ''}" data-action="cover-tpl" data-id="${k}">${l}</button>`).join('');
  const sizeBtns = Object.keys(window.CoverStudio.SIZES).map(k => `<button class="cover-opt ${state.cover.ratio === k ? 'active' : ''}" data-action="cover-size" data-id="${k}">${k}</button>`).join('');
  return `<div class="cover-studio">
    <div><div class="cover-preview-wrap"><canvas id="cover-canvas"></canvas></div>
      <div style="display:flex;gap:8px;margin-top:10px"><button class="btn primary sm" style="flex:1" data-action="download-cover">下载 PNG</button></div></div>
    <div>
      ${opts}
      <div class="field"><label>封面主标题（点字直接改）</label><textarea id="cover-title" rows="2">${esc(state.cover.title)}</textarea></div>
      <div class="field" style="margin-top:10px"><label>副标题（可选）</label><input id="cover-subtitle" value="${esc(state.cover.subtitle)}"></div>
      <div style="margin-top:14px"><div style="font-size:11px;color:var(--muted);margin-bottom:6px">模板</div><div class="cover-options">${tplBtns}</div></div>
      <div><div style="font-size:11px;color:var(--muted);margin-bottom:6px">尺寸</div><div class="cover-options">${sizeBtns}</div></div>
      <div class="form-actions"><button class="btn sm" data-action="save-cover-text">保存封面文字</button></div>
    </div>
  </div>`;
}

function drawCover() {
  const canvas = $('#cover-canvas');
  if (!canvas || !window.CoverStudio) return;
  window.CoverStudio.render(canvas, state.cover);
}

function renderPipeline() {
  const projects = state.data.projects || [];
  const p = currentProject();
  if (!p) return `<div class="card"><div class="empty"><div class="big">✦</div><b>还没有创作项目</b>点右上角「新建创作」，选个题或甩一句素材，AI 带着你的档案和判据陪你一路做完。</div></div>`;
  const stageDef = STAGES.find(s => s.key === state.pipelineStage) || STAGES[0];
  const stageIdx = STAGES.findIndex(s => s.key === state.pipelineStage);
  const tabs = STAGES.map((s, i) => `<button class="stage-tab ${s.key === state.pipelineStage ? 'active' : ''} ${p[s.field] ? 'done' : ''}" data-action="stage-tab" data-id="${s.key}"><span class="n">${i + 1}</span>${s.label}</button>`).join('');
  const artifact = p[stageDef.field];
  const artifactHtml = stageDef.key === 'cover' ? renderCoverStudio(p, artifact) :
    (artifact ? nl2br(artifact) : `<div class="empty" style="display:block"><div class="big">${stageIdx === 0 ? '💡' : '✦'}</div><b>${stageDef.label}还没生成</b>${esc(stageDef.hint)}</div>`);
  const chats = (p.chats || []).map(c => `<div class="msg ${c.role}"><div class="who">${c.role === 'user' ? '我' : 'AI 搭档'}</div>${nl2br(c.content)}</div>`).join('');
  const versions = (p.versions || []).slice(-8).reverse().map(v => `<div class="version-item"><span>${esc(v.stage)} · ${shortTime(v.created_at)}</span><button class="linkbtn" data-action="view-version" data-id="${v.id}">查看</button></div>`).join('') || '<div style="color:var(--muted);font-size:11px">暂无历史版本</div>';
  const suggestions = {
    topic: ['根据素材本给我 3 个选题', '从「我是如何做自媒体的」出 3 个方向', '我最近在想：随拍和生活感悟怎么跟主线接上'],
    angle: ['按这个选题挖一句别人说不出来的判断', '把角度收窄成有事型五段骨架', '换成生活感悟的闲话型角度'],
    script: ['按确认的角度写完整逐字稿', '第一句再短一点，直接扔判断', '把教学腔去掉，句子按呼吸断'],
    review: ['按三门槛和九条软检查审一遍，只判不改', '重点查第一句和结尾', '指出最该改的三处'],
    cover: ['给 3 组封面文字方案', '主标题压到 10 字以内，别用「干货」', '再给一组带反差的判断句']
  }[state.pipelineStage] || [];

  return `<div class="card" style="padding:14px 18px"><div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
    <span style="font-size:12px;color:var(--sub)">当前项目</span>
    <select id="project-select" style="flex:1;min-width:180px;padding:7px 10px;font-size:13px">${projects.map(x => `<option value="${x.id}" ${x.id === p.id ? 'selected' : ''}>${esc(x.title)}</option>`).join('')}</select>
    <button class="btn sm danger" data-action="del-project" data-id="${p.id}">删除项目</button>
  </div></div>
  <div class="stage-tabs">${tabs}</div>
  <div class="pipeline-layout">
    <div class="chat-col">
      <div class="card-head"><h3>✦ 与 AI 对话</h3><span class="tag purple">${state.data.aiStatus.agnes || state.data.aiStatus.spark ? '档案已挂载' : '未配密钥'}</span></div>
      <div class="chat-log" id="chat-log">${chats || '<div class="empty" style="padding:24px 8px">直接说你想做什么，产物会出现在右侧。</div>'}</div>
      <div class="suggest-row">${suggestions.map(s => `<button class="suggest" data-action="suggest" data-text="${esc(s)}">${esc(s)}</button>`).join('')}</div>
      <div class="chat-input-row"><textarea id="chat-input" placeholder="${esc(stageDef.hint)}"></textarea></div>
      <div style="display:flex;gap:8px;margin-top:8px;justify-content:flex-end">
        <button class="btn sm" data-action="save-manual">手动保存产物</button>
        <button class="btn primary sm" data-action="send-ai">发送并生成 →</button>
      </div>
      <div style="margin-top:14px;padding-top:12px;border-top:1px solid var(--line)"><div style="font-size:11px;color:var(--muted);margin-bottom:6px">版本存档（可查看后回填）</div><div class="version-list">${versions}</div></div>
    </div>
    <div class="artifact-col">
      <div class="card-head"><h3>${stageDef.label} · 产物</h3><div style="display:flex;gap:6px">
        ${stageIdx < STAGES.length - 1 ? `<button class="btn sm primary" data-action="next-stage">确认并进入下一步 →</button>` : '<span class="tag green">已完成</span>'}
      </div></div>
      <div class="artifact ${artifact ? '' : 'placeholder'}" id="artifact-box">${artifactHtml}</div>
    </div>
  </div>`;
}

function renderTopics() {
  const projects = state.data.projects || [];
  const list = projects.map(p => `<div class="note-item"><div><div class="txt"><b>${esc(p.title)}</b></div><div class="meta">阶段：${STAGES.find(s => s.key === p.stage)?.label || p.stage} · 来源：${esc(p.source)}</div></div>
    <button class="btn sm primary" data-action="open-project" data-id="${p.id}">进入</button></div>`).join('') || '<div class="empty">还没有选题，点右上角新建创作</div>';
  return `<div class="card"><div class="card-head"><h2>选题与项目池</h2><span class="tag purple">母体裂变 &gt; 对话 &gt; 热榜</span></div>${list}</div>
    <div class="card"><div class="card-head"><h3>素材里的一句话</h3></div>
      ${(state.data.notes || []).slice(0, 5).map(n => `<div class="note-item"><div class="txt">${nl2br(n.text)}</div><button class="btn sm" data-action="use-note" data-id="${n.id}">拿去创作</button></div>`).join('') || '<div class="empty">先去「素材」记一句</div>'}
    </div>`;
}

function renderTopActions() {
  const map = {
    overview: '<button class="btn" data-action="add-content">＋ 新增定稿视频</button><button class="btn primary" data-action="fill">回填数据</button>',
    analysis: '<button class="btn primary" data-action="fill">回填数据</button>',
    calendar: '<button class="btn primary" data-action="new-project">＋ 新建创作</button>',
    pipeline: '<button class="btn primary" data-action="new-project">＋ 新建创作</button>',
    archive: '<button class="btn primary" data-action="archive-tab" data-id="life">＋ 记一条素材</button>',
    settings: '',
    today: '<button class="btn primary" data-action="fill">回填数据</button>',
    topics: '<button class="btn primary" data-action="new-project">＋ 新建创作</button>',
    materials: '',
    mine: ''
  };
  $('#top-actions').innerHTML = map[state.view] || '';
}

function render() {
  if (!state.data) return;
  const [title, sub] = VIEW_TITLES[state.view] || ['', ''];
  $('#page-title').textContent = title;
  $('#page-sub').textContent = sub;
  $$('#side-nav button').forEach(b => b.classList.toggle('active', b.dataset.view === state.view));
  $$('#bottom-nav button').forEach(b => b.classList.toggle('active', b.dataset.view === state.view));
  const ai = state.data.aiStatus;
  const pill = $('#ai-pill');
  pill.classList.toggle('ready', Boolean(ai.spark || ai.agnes));
  pill.lastElementChild.textContent = ai.agnes && ai.spark ? 'Agnes + 星火 已就绪' : ai.agnes ? 'Agnes 已就绪' : ai.spark ? '星火已就绪' : '待配置模型密钥';
  renderTopActions();
  const root = $('#view-root');
  root.innerHTML = ({
    overview: renderOverview, analysis: renderAnalysis, calendar: renderCalendar,
    pipeline: renderPipeline, archive: renderArchive, settings: renderSettings,
    today: renderToday, topics: renderTopics, materials: renderMaterials, mine: renderMine
  }[state.view] || renderOverview)();
  if (state.view === 'pipeline' && state.pipelineStage === 'cover') drawCover();
}

function openAddModal() {
  const options = state.data.platforms.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('');
  openModal(`<div class="panel-head"><h2>新增定稿视频</h2><button class="close-btn" data-close>×</button></div>
    <div class="field"><label>标题</label><input id="new-title" placeholder="这条视频的标题"></div>
    <div class="form-grid" style="margin-top:12px"><div class="field"><label>平台</label><select id="new-platform">${options}</select></div>
    <div class="field"><label>发布时间（只填一次，之后回填自动沿用）</label><input id="new-publish" type="datetime-local" value="${toLocalInput()}"></div></div>
    <div class="field" style="margin-top:12px"><label>备注（可选）</label><input id="new-note" placeholder="深度层数 / 对应选题"></div>
    <div class="form-actions"><button class="btn" data-close>取消</button><button class="btn primary" id="save-new">保存</button></div>`);
  $('#save-new').onclick = async () => {
    const title = $('#new-title').value.trim();
    if (!title) return toast('请填标题');
    try {
      await api('contents', { method: 'POST', body: JSON.stringify({ title, platform: $('#new-platform').value, publish_at: new Date($('#new-publish').value).toISOString(), note: $('#new-note').value }) });
      closeModal(); await load(); toast('已保存，可以回填数据了');
    } catch (e) { toast(e.message); }
  };
}

function openNewProjectModal(prefill = '') {
  openModal(`<div class="panel-head"><h2>新建创作</h2><button class="close-btn" data-close>×</button></div>
    <div class="field"><label>先给这个项目起个名 / 或写一句想聊的事</label><input id="np-title" value="${esc(prefill)}" placeholder="比如：我为什么没跟今天的热榜"></div>
    <div class="field" style="margin-top:12px"><label>来源</label><select id="np-source"><option value="dialogue">与 AI 对话</option><option value="mother">母体裂变</option><option value="material">生活素材</option><option value="hot">热榜观察</option></select></div>
    <div class="form-actions"><button class="btn" data-close>取消</button><button class="btn primary" id="np-save">创建并开始 →</button></div>`);
  $('#np-save').onclick = async () => {
    const title = $('#np-title').value.trim() || '未命名选题';
    try {
      const r = await api('projects', { method: 'POST', body: JSON.stringify({ title, source: $('#np-source').value }) });
      closeModal(); state.pipelineProjectId = r.id; state.pipelineStage = 'topic'; state.cover = { title: '', subtitle: '', template: 'bold', ratio: '3:4' };
      state.view = 'pipeline'; await load(); toast('项目已创建，直接说你想做什么');
    } catch (e) { toast(e.message); }
  };
}

function fillFormHtml(content, lastSnapshot) {
  const platform = state.data.platforms.find(p => p.id === content.platform);
  const last = lastSnapshot?.metrics || {};
  const fields = platform.fields.map(f => {
    const unit = unitOf(f.type);
    const hint = last[f.key] !== undefined ? `上次 ${formatMetric(last[f.key], f.type)}` : '';
    return `<div class="num-item"><label>${esc(f.label)}${hint ? `<span class="hint">${esc(hint)}</span>` : ''}</label>
      <div class="num-wrap"><input type="number" min="0" step="any" inputmode="decimal" data-metric="${f.key}" placeholder="只填数字，留空跳过"><span class="num-unit">${unit}</span></div></div>`;
  }).join('');
  return `<div class="panel-head"><h2>回填数据 · ${esc(platform.name)}</h2><button class="close-btn" data-close>×</button></div>
    <div style="font-size:13px;margin-bottom:4px"><b>${esc(content.title)}</b></div>
    <div style="font-size:12px;color:var(--sub);margin-bottom:14px">发布时间 ${fmtTime(content.publish_at)} · 提交后自动算数据年龄并诊断</div>
    <div class="number-grid">${fields}</div>
    <div class="form-actions"><button class="btn" data-close>取消</button><button class="btn primary" id="submit-fill">提交并生成诊断</button></div>`;
}

function openFillModal(contentId) {
  const contents = state.data.contents;
  const content = contents.find(c => c.id === contentId) || contents[0];
  if (!content) {
    openModal(`<div class="panel-head"><h2>回填数据</h2><button class="close-btn" data-close>×</button></div>
      <div class="empty"><b>还没有定稿视频</b>先新增一条定稿视频，再回来填数字。<div style="margin-top:12px"><button class="btn primary" id="fill-add-content">＋ 新增定稿视频</button></div></div>`);
    $('#fill-add-content').onclick = () => { closeModal(); openAddModal(); };
    return;
  }
  const last = [...(content.snapshots || [])].pop();
  openModal(fillFormHtml(content, last));
  if (contents.length > 1) {
    $('#modal-panel').insertAdjacentHTML('beforeend', `<div class="field" style="margin-top:12px"><label>切换视频</label><select id="fill-picker">${contents.map(c => `<option value="${c.id}" ${c.id === content.id ? 'selected' : ''}>${esc(c.title)}</option>`).join('')}</select></div>`);
    $('#fill-picker').addEventListener('change', (e) => openFillModal(e.target.value));
  }
  $('#submit-fill').onclick = async () => {
    const metrics = {};
    $$('#modal-panel [data-metric]').forEach(inp => { if (inp.value !== '') metrics[inp.dataset.metric] = Number(inp.value); });
    if (!Object.keys(metrics).length) return toast('至少填一个数字');
    try {
      const r = await api(`contents/${content.id}/snapshots`, { method: 'POST', body: JSON.stringify({ metrics }) });
      closeModal(); await load();
      openDrawer(`<div class="panel-head"><h2>诊断报告</h2><button class="close-btn" data-close>×</button></div>${reportHtml(r.report)}`);
    } catch (e) { toast(e.message); }
  };
}

async function openDetail(id) {
  const c = state.data.contents.find(x => x.id === id);
  if (!c) return;
  const r = await api(`contents/${id}`);
  const timeline = r.snapshots.map((s, i) => `<div class="timeline-item"><b>第 ${i + 1} 次回填 · ${fmtTime(s.filled_at)}</b>
    <div style="font-size:11px;color:var(--muted)">数据年龄 ${s.data_age_minutes} 分钟 · ${esc(s.window)}</div>${reportHtml(s.report)}</div>`).join('');
  openDrawer(`<div class="panel-head"><h2>${esc(c.title)}</h2><button class="close-btn" data-close>×</button></div>
    <div style="font-size:12px;color:var(--sub);margin-bottom:14px">发布于 ${fmtTime(c.publish_at)} · 共 ${r.snapshots.length} 次回填，不覆盖历史</div>
    <div class="timeline">${timeline || '<div class="empty">暂无回填</div>'}</div>`);
}

async function sendToAI(message, stage = state.pipelineStage) {
  const p = currentProject();
  if (!p) return toast('先新建一个创作项目');
  const btn = $('[data-action="send-ai"]');
  if (btn) { btn.disabled = true; btn.textContent = 'AI 思考中…'; }
  try {
    const r = await api(`projects/${p.id}/ai`, { method: 'POST', body: JSON.stringify({ stage, message }) });
    state.cover = { title: '', subtitle: '', template: state.cover.template, ratio: state.cover.ratio };
    await load();
    toast(`已生成 · ${r.model}`);
  } catch (e) { toast(e.message); }
  finally { if (btn) { btn.disabled = false; btn.textContent = '发送并生成 →'; } }
}

document.addEventListener('click', async (e) => {
  const close = e.target.closest('[data-close]');
  if (close) { closeModal(); closeDrawer(); return; }
  const nav = e.target.closest('[data-view]');
  if (nav) { state.view = nav.dataset.view; render(); return; }
  const el = e.target.closest('[data-action]');
  if (!el) {
    const row = e.target.closest('tr[data-content]');
    if (row) openDetail(row.dataset.content);
    return;
  }
  const action = el.dataset.action, id = el.dataset.id;
  if (action === 'add-content') openAddModal();
  else if (action === 'fill') openFillModal();
  else if (action === 'fill-platform') {
    const first = state.data.contents.find(c => c.platform === id) || state.data.contents[0];
    openFillModal(first?.id);
  } else if (action === 'detail') await openDetail(id);
  else if (action === 'archive-tab') { state.archiveTab = id; state.view = 'archive'; render(); }
  else if (action === 'save-note') {
    const text = $('#quick-note-text')?.value.trim();
    if (!text) return toast('先写一句');
    try {
      await api('notes', { method: 'POST', body: JSON.stringify({ text, kind: $('#quick-note-kind')?.value || 'life', source: $('#quick-note-source')?.value || '' }) });
      await load(); toast('已存进素材本');
    } catch (err) { toast(err.message); }
  } else if (action === 'del-note') { await api('notes/' + id, { method: 'DELETE' }); await load(); toast('已删除'); }
  else if (action === 'use-note') {
    const n = state.data.notes.find(x => x.id === id);
    if (n) openNewProjectModal(n.text.slice(0, 40));
  } else if (action === 'new-project') openNewProjectModal();
  else if (action === 'open-project') { state.pipelineProjectId = id; state.pipelineStage = currentProject()?.stage || 'topic'; state.cover = { title: '', subtitle: '', template: 'bold', ratio: '3:4' }; state.view = 'pipeline'; render(); }
  else if (action === 'del-project') { if (confirm('删除这个项目及全部对话与版本？')) { await api('projects/' + id, { method: 'DELETE' }); state.pipelineProjectId = null; await load(); toast('已删除'); } }
  else if (action === 'stage-tab') { state.pipelineStage = id; state.cover = { title: '', subtitle: '', template: state.cover.template, ratio: state.cover.ratio }; const p = currentProject(); if (p) await api('projects/' + p.id, { method: 'PATCH', body: JSON.stringify({ stage: id }) }); render(); }
  else if (action === 'next-stage') {
    const idx = STAGES.findIndex(s => s.key === state.pipelineStage);
    if (idx < STAGES.length - 1) { state.pipelineStage = STAGES[idx + 1].key; const p = currentProject(); if (p) await api('projects/' + p.id, { method: 'PATCH', body: JSON.stringify({ stage: state.pipelineStage }) }); render(); toast('已推进到「' + STAGES[idx + 1].label + '」'); }
  } else if (action === 'suggest') { $('#chat-input').value = el.dataset.text; await sendToAI(el.dataset.text); }
  else if (action === 'send-ai') { const msg = $('#chat-input').value.trim(); if (!msg) return toast('说点什么再发'); $('#chat-input').value = ''; await sendToAI(msg); }
  else if (action === 'save-manual') {
    const p = currentProject(), s = STAGES.find(x => x.key === state.pipelineStage);
    if (!p || !s) return;
    const val = state.pipelineStage === 'cover' ? [state.cover.title + (state.cover.subtitle ? '\n副标题：' + state.cover.subtitle : '')] : ($('#artifact-box').innerText || '');
    await api('projects/' + p.id, { method: 'PATCH', body: JSON.stringify({ [s.field]: val }) }); await load(); toast('已手动保存');
  } else if (action === 'view-version') {
    const p = currentProject(), v = (p.versions || []).find(x => x.id === id);
    if (v) openModal(`<div class="panel-head"><h2>历史版本 · ${esc(v.stage)}</h2><button class="close-btn" data-close>×</button></div><div class="artifact">${nl2br(v.content)}</div><div class="form-actions"><button class="btn primary" id="restore-version">用这版覆盖当前产物</button></div>`);
    $('#restore-version')?.addEventListener('click', async () => {
      const s = STAGES.find(x => x.key === v.stage) || STAGES.find(x => x.key === state.pipelineStage);
      await api('projects/' + p.id, { method: 'PATCH', body: JSON.stringify({ [s.field]: s.key === 'cover' ? [v.content] : v.content }) });
      closeModal(); await load(); toast('已恢复该版本');
    });
  } else if (action === 'cover-tpl' || action === 'cover-size') {
    if (action === 'cover-tpl') state.cover.template = id; else state.cover.ratio = id;
    state.cover.title = $('#cover-title')?.value ?? state.cover.title;
    state.cover.subtitle = $('#cover-subtitle')?.value ?? state.cover.subtitle;
    render();
  } else if (action === 'download-cover') {
    state.cover.title = $('#cover-title')?.value || state.cover.title;
    state.cover.subtitle = $('#cover-subtitle')?.value || state.cover.subtitle;
    drawCover(); window.CoverStudio.download($('#cover-canvas'), '封面-' + state.cover.ratio.replace(':', 'x') + '.png');
  } else if (action === 'save-cover-text') {
    const p = currentProject();
    state.cover.title = $('#cover-title')?.value || '';
    state.cover.subtitle = $('#cover-subtitle')?.value || '';
    await api('projects/' + p.id, { method: 'PATCH', body: JSON.stringify({ cover_texts: [state.cover.title + (state.cover.subtitle ? '\n副标题：' + state.cover.subtitle : '')], cover_template: state.cover.template, cover_ratio: state.cover.ratio }) });
    await load(); toast('封面文字已保存');
  } else if (action === 'apply-cover-opt') {
    const p = currentProject(), opts = p.cover_texts || [];
    const lines = String(opts[Number(id)] || '').split('\n').map(s => s.trim()).filter(Boolean);
    state.cover.title = lines.find(s => /主标题|封面一句|标题[：:]/.test(s))?.replace(/^.*[：:]/, '') || lines[0] || '';
    state.cover.subtitle = lines.find(s => /副标题[：:]/.test(s))?.replace(/^.*[：:]/, '') || '';
    render();
  } else if (action === 'save-config') {
    await api('settings', { method: 'PUT', body: JSON.stringify({ diagnose_config: { minBaselineSamples: Number($('#cfg-min').value), motherCompletionMultiplier: Number($('#cfg-mother').value), bounce2sHighPct: Number($('#cfg-bounce').value), finish5sLowPct: Number($('#cfg-finish').value) } }) });
    await load(); toast('诊断口径已保存');
  } else if (action === 'save-platform') {
    const lines = $('#fields-' + id).value.split('\n').map(s => s.trim()).filter(Boolean);
    const fields = lines.map(l => { const [key, label, type] = l.split('|').map(s => s?.trim()); return { key, label, type: ['int', 'pct', 'sec'].includes(type) ? type : 'int' }; }).filter(f => f.key && f.label);
    await api('platforms/' + id, { method: 'PATCH', body: JSON.stringify({ fields, followers: Number($('#ov-followers-' + id).value), total_likes: Number($('#ov-likes-' + id).value) }) });
    await load(); toast('已保存');
  } else if (action === 'save-profile') {
    await api('profile', { method: 'PUT', body: JSON.stringify({ criteria: $('#pf-criteria').value, about: $('#pf-about').value, fingerprint: $('#pf-fingerprint').value, corpus: $('#pf-corpus').value }) });
    await load(); toast('档案已保存，下次生成即生效');
  } else if (action === 'reset-criteria') {
    await api('profile/reset', { method: 'POST' }); await load(); toast('已恢复内置判据');
  }
});

document.addEventListener('change', (e) => {
  if (e.target.id === 'filter-platform') { state.platformFilter = e.target.value; render(); }
  if (e.target.id === 'project-select') { state.pipelineProjectId = e.target.value; const p = currentProject(); state.pipelineStage = p?.stage || 'topic'; state.cover = { title: '', subtitle: '', template: 'bold', ratio: '3:4' }; render(); }
});
document.addEventListener('input', (e) => {
  if (e.target.id === 'cover-title' || e.target.id === 'cover-subtitle') {
    state.cover.title = $('#cover-title')?.value || '';
    state.cover.subtitle = $('#cover-subtitle')?.value || '';
    drawCover();
  }
});
document.addEventListener('keydown', (e) => {
  if (e.target.id === 'access-input' && e.key === 'Enter') $('#access-submit').click();
  if (e.target.id === 'chat-input' && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); $('[data-action="send-ai"]')?.click(); }
});

$('#access-submit').onclick = async () => {
  const code = $('#access-input').value.trim();
  if (!code) return;
  state.accessCode = code;
  try {
    await load();
    sessionStorage.setItem('wb_access_code', code);
    $('#access-gate').classList.add('hidden');
    $('#access-error').textContent = '';
  } catch (e) {
    $('#access-error').textContent = e?.message === '需要访问口令'
      ? '口令不正确，再试一次'
      : (e?.message || '连接失败，请稍后重试');
  }
};

(async () => {
  try { await load(); } catch (e) { if (e.message !== '需要访问口令') toast(e.message); }
})();
