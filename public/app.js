const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];
// 界面版本：部署后在侧栏底部显示，用来确认浏览器加载的是不是最新前端（不是旧缓存）
const APP_VERSION = '20261225e';
console.log('[workbench] app.js version', APP_VERSION);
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
  topicsTab: 'pool',
  topicFilter: 'all',
  topicCategory: 'all',
  hotPlatform: 'all',
  pipelineProjectId: null,
  pipelineStage: 'topic',
  expandAccountWorks: {},
  cover: { title: '', subtitle: '', template: 'top', ratio: '3:4', options: [], bgImage: '', showGuides: true },
  topicCover: null,
  reviseLevel: 'angle',
  reviseLevelManual: false,
  editingSentence: null
};

const VIEW_TITLES = {
  overview: ['账号总览', '导入视频文案 + 后台数字回填，按数据年龄做深度诊断'],
  analysis: ['内容分析', '数据归因 · 为什么好/不好 · 定点改法 · 母体裂变'],
  calendar: ['工作日历', '已发内容与创作计划按日期排布'],
  pipeline: ['创作流水线', '选题 → 脚本方向 → 逐字稿 → 审稿 → 封面，全程带档案与判据'],
  archive: ['素材与档案', '生活素材本、一级素材台账与判据内核'],
  settings: ['设置', '模型状态、诊断口径、五平台字段模板'],
  topiclib: ['选题库', 'AI 自动选题 → 定方向 → 写逐字稿 → 做封面，你只确认与纠偏'],
  hotlist: ['热榜观察', 'ISAS 五家热榜 · 不当选题，只做对照物与压力测试'],
  today: ['今日', '待回填提醒与随手记'],
  topics: ['选题', '选题库与热榜观察'],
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
function closeDrawer() { $('#drawer').classList.add('hidden'); state.drawerContentId = null; }
function openModal(html) { $('#modal-panel').innerHTML = html; $('#modal').classList.remove('hidden'); }
function openDrawer(html) { $('#drawer-panel').innerHTML = html; $('#drawer').classList.remove('hidden'); }
// 兜底：任何没被 try/catch 接住的异步/脚本错误都弹出来，不再「点了没反应」
window.addEventListener('unhandledrejection', (e) => {
  const msg = e?.reason?.message || String(e?.reason || '');
  console.error('[unhandledrejection]', e?.reason);
  toast('出错了：' + msg);
});
window.addEventListener('error', (e) => {
  if (!e?.message) return;
  console.error('[window error]', e.error || e.message);
  toast('脚本出错：' + e.message + '（若刚部署，请 Ctrl+Shift+R 强制刷新）');
});
let draftLoopRunning = false;
async function load() {
  state.data = await api('bootstrap');
  render();
  if (state.data.pendingDrafts > 0 && !draftLoopRunning) finishDrafts(true);
}

function deepHtml(deep, contentId) {
  if (!deep) return `<div class="deep-callout"><div><b>✦ AI 深度复盘</b><div style="font-size:12px;color:var(--sub);margin-top:3px">把数据、漏斗和逐字稿对上：为什么好、为什么不好、定位到哪句改、怎么防止再犯。</div></div>
    <button class="btn primary sm" data-action="deep-diagnose" data-id="${contentId}">生成深度复盘</button></div>`;
  const good = (deep.whyGood || []).map(g => `<div class="deep-item"><div class="evi">${esc(g.evidence)}</div><div>${esc(g.why)}</div>${g.keep ? `<div class="keep">保留动作：${esc(g.keep)}</div>` : ''}</div>`).join('') || '<div class="muted">暂无明显强项</div>';
  const bad = (deep.whyBad || []).map(b => `<div class="deep-item"><div class="evi">${esc(b.evidence)}</div><div>${esc(b.why)}</div>${b.stage ? `<div class="stage">环节：${esc(b.stage)}</div>` : ''}</div>`).join('') || '<div class="muted">暂无明显短板</div>';
  const fixes = (deep.fixes || []).map((f, i) => `<div class="fix-card">
    <div class="fix-evi">${esc(f.evidence || f.cause)}</div>
    ${f.cause ? `<div><b>病因</b>${esc(f.cause)}</div>` : ''}
    ${f.locate ? `<div><b>定位</b>${esc(f.locate)}</div>` : ''}
    ${f.rewrite ? `<div><b>改成</b>${esc(f.rewrite)}</div>` : ''}
    ${f.prevent ? `<div class="fix-prevent"><span>下次预防：${esc(f.prevent)}</span><button class="btn sm" data-action="save-prevent" data-id="${contentId}" data-index="${i}">记入 AI 记忆</button></div>` : ''}
  </div>`).join('');
  const m = deep.mother || {};
  const motherBlock = (m.reusable?.length || m.splits?.length || m.gap) ? `<div class="report-section"><h5>母体复用与裂变</h5>
    ${m.reusable?.length ? `<div class="reuse-list">${m.reusable.map(r => `<div>· ${esc(r)}</div>`).join('')}</div>` : ''}
    ${m.splits?.length ? `<div class="split-list">${m.splits.map((s, i) => `<div class="split-item"><b>${i + 1}. ${esc(s.title)}</b><div>依据：${esc(s.evidence || '')}</div>${s.judgement ? `<div>判断：${esc(s.judgement)}</div>` : ''}</div>`).join('')}</div>` : ''}
    ${m.gap ? `<div class="notes">${esc(m.gap)}</div>` : ''}
    ${m.splits?.length ? `<div class="form-actions" style="margin-top:10px"><button class="btn primary sm" data-action="mother-split" data-id="${contentId}">裂变选题一键入选题库并成稿</button></div>` : ''}
  </div>` : '';
  return `<div class="deep-report">
    <div class="deep-verdict">${esc(deep.verdict || '深度复盘完成')}</div>
    <div class="deep-grid"><div class="deep-col good"><h5>为什么好 · 数据证据</h5>${good}</div><div class="deep-col bad"><h5>为什么不好 · 数据证据</h5>${bad}</div></div>
    ${fixes ? `<div class="report-section"><h5>具体怎么改（只改问题处，不整条重做）</h5>${fixes}</div>` : ''}
    ${motherBlock}
    <div class="form-actions"><button class="btn sm" data-action="deep-diagnose" data-id="${contentId}">重新深度复盘</button></div>
  </div>`;
}

function reportHtml(report, contentId = '') {
  if (!report) return '<div class="empty">暂无诊断</div>';
  const chips = (report.comparisons || []).map(c => {
    const cls = c.status === 'good' ? 'good' : c.status === 'bad' ? 'bad' : '';
    return `<span class="chip ${cls}">${esc(c.label)} ${esc(c.display)}${c.deltaText ? ' · ' + esc(c.deltaText) : ''}</span>`;
  }).join('');
  const funnel = (report.funnel?.steps || []).length ? `<div class="funnel-row">${report.funnel.steps.map(s =>
    `<div class="funnel-step ${s.status}"><span>${esc(s.label)}</span><b>${esc(s.display)}</b>${s.deltaText ? `<small>${esc(s.deltaText)}</small>` : ''}</div>`
  ).join('')}</div>` : '';
  const chains = (report.rootCause || []).filter(r => !['开头', '中段', '价值', '收尾', '分发', '涨粉'].includes(r.stage) || report.window !== '0-2h').map(r =>
    `<div class="cause-chain"><b>${esc(r.stage)}</b>${esc(r.chain)}</div>`
  ).join('');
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
    ${funnel ? `<div class="report-section"><h5>转化漏斗</h5>${funnel}</div>` : ''}
    ${chains ? `<div class="report-section"><h5>数据证据链 · 好在哪 / 断在哪</h5>${chains}</div>` : ''}
    <div class="report-section"><h5>问题落在哪一步</h5>${issues}</div>
    <div class="report-section"><h5>下次怎么改</h5>${actions}</div>
    <div class="report-section"><h5>是否够格入母体</h5>
      <div class="mother ${mother.qualified ? 'yes' : ''}"><b>${mother.qualified ? '✅ 够格入母体' : '暂不入母体'}</b><div>${esc(mother.reason || '')}</div>${mother.criteria ? `<div style="margin-top:4px;opacity:.8">判定线：${esc(mother.criteria)}</div>` : ''}${mother.gap ? `<div style="margin-top:4px;color:var(--amber)">${esc(mother.gap)}</div>` : ''}${mother.splitHints?.length ? `<div style="margin-top:6px">${mother.splitHints.map(h => `· ${esc(h)}`).join('<br>')}</div>` : ''}</div>
    </div>
    ${contentId ? deepHtml(report.deep, contentId) : ''}
    ${(report.notes || []).length ? `<div class="notes">${report.notes.map(n => `<div>· ${esc(n)}</div>`).join('')}</div>` : ''}
  </div>`;
}

function contentRows(items, { compact = false } = {}) {
  if (!items.length) return '<div class="empty"><b>还没有定稿视频</b>点右上角「导入视频 / 文案」，贴链接或逐字稿即可。</div>';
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
    const titleCell = `<button class="linkbtn" data-action="content-detail" data-id="${c.id}">${esc(c.title)}</button>${(c.transcript || c.caption) ? ' <span class="tag" style="font-size:10px">有文案</span>' : ''}`;
    const cells = compact
      ? `<td class="title-cell">${titleCell}</td><td>${shortTime(c.publish_at)}</td><td>${esc(age)}</td><td>${num(m.views)}</td><td>${status}</td>`
      : `<td class="title-cell">${titleCell}</td><td>${esc(platformName[c.platform] || c.platform)}</td><td>${shortTime(c.publish_at)}</td><td>${esc(age)}</td><td>${num(m.views)}</td><td>${num(m.likes)}</td><td>${formatMetric(m.completion, 'pct')}</td><td>${status}</td>`;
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
  const accounts = renderAccounts();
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
  return hero + accounts + `<div class="platform-grid">${cards}</div>
    <div class="card"><div class="card-head"><h2>全平台作品</h2>${filter}</div>${contentRows(filtered)}</div>`;
}

// 「账号总览」里绑定账号、免登录抓作品列表，最近 1 周重点展示、历史折叠
function renderAccounts() {
  const accounts = state.data.accounts || [];
  const contents = state.data.contents || [];
  const nowIso = new Date().toISOString();
  const weekAgo = new Date(Date.now() - 7 * 86400000).toISOString();
  const accountCards = accounts.map(a => {
    const works = contents.filter(c => c.account_id === a.id && c.platform === a.platform);
    const recent = works.filter(c => c.publish_at >= weekAgo && c.publish_at <= nowIso)
      .sort((x, y) => (y.publish_at || '').localeCompare(x.publish_at || ''));
    const older = works.filter(c => !(c.publish_at >= weekAgo))
      .sort((x, y) => (y.publish_at || '').localeCompare(x.publish_at || ''));
    const expanded = state.expandAccountWorks?.[a.id];
    const workRows = (list, highlight) => list.map(c => {
      const m = c.latest_snapshot?.metrics || c.public_stats || {};
      const like = c.public_stats?.likes ?? m.likes;
      const fav = c.public_stats?.favorites ?? m.favorites;
      const com = c.public_stats?.comments ?? m.comments;
      const age = c.latest_report ? c.latest_report.dataAgeText : (c.latest_snapshot ? `回填 ${c.latest_snapshot.data_age_minutes} 分钟` : '—');
      const status = c.latest_report ? '<span class="tag blue">已诊断</span>' : (c.publish_at >= weekAgo ? '<span class="tag amber">待刷新</span>' : '<span class="tag">历史</span>');
      return `<tr class="${highlight ? 'work-recent' : 'work-older'}" data-content="${c.id}">
        <td class="title-cell"><button class="linkbtn" data-action="content-detail" data-id="${c.id}">${esc(c.title || '未命名视频')}</button></td>
        <td>${shortTime(c.publish_at)}</td>
        <td>${num(like)}</td><td>${num(fav)}</td><td>${num(com)}</td>
        <td>${esc(age)}</td><td>${status}</td>
      </tr>`;
    }).join('');
    const olderBlock = !older.length ? ''
      : (expanded
        ? `<div style="font-size:11px;color:var(--sub);margin:8px 0 4px">更早作品（点开单条会按需刷新）</div>
          <div class="table-wrap"><table><thead><tr><th>标题</th><th>发布时间</th><th>点赞</th><th>收藏</th><th>评论</th><th>数据年龄</th><th>状态</th></tr></thead><tbody>${workRows(older, false)}</tbody></table></div>`
        : `<button class="linkbtn" data-action="toggle-account-works" data-id="${a.id}">展开更早 ${older.length} 条 →</button>`);
    return `<div class="card acct-card">
      <div class="card-head"><h2>📺 ${esc(a.nickname || a.home_url || '未命名账号')}</h2>
        <span class="tag ${a.platform === 'douyin' ? 'purple' : 'blue'}">${esc(a.platform)}</span></div>
      <div class="acct-meta">
        <span>抓取 ${num(a.fetch_limit || 30)} 条</span>
        <span>最近更新：${a.last_fetched_at ? shortTime(a.last_fetched_at) : '尚未抓取'}</span>
        ${a.last_error ? `<span class="acct-err">⚠ ${esc(a.last_error)}</span>` : ''}
      </div>
      <div class="form-actions" style="flex-wrap:wrap">
        <button class="btn sm" data-action="refresh-account" data-id="${a.id}">↻ 刷新最近作品</button>
        <button class="btn sm" data-action="del-account" data-id="${a.id}">解绑</button>
      </div>
      <div style="font-size:12px;color:var(--sub);margin:10px 0 6px"><b>最近 1 周（${recent.length}）</b> · 高亮展示，自动生成诊断快照</div>
      ${recent.length ? `<div class="table-wrap"><table><thead><tr><th>标题</th><th>发布时间</th><th>点赞</th><th>收藏</th><th>评论</th><th>数据年龄</th><th>状态</th></tr></thead><tbody>${workRows(recent, true)}</tbody></table></div>` : '<div class="empty" style="padding:12px 0">最近 1 周还没有抓到新作品，点「刷新最近作品」按发布节奏更新</div>'}
      ${olderBlock}
    </div>`;
  }).join('');
  return `<div class="section-band"><h3>已绑定账号（免登录抓作品列表）</h3><button class="btn sm primary" data-action="bind-account">＋ 绑定账号</button></div>
    ${accountCards || '<div class="card"><div class="empty"><div class="big">📺</div><b>还没绑定账号</b>贴账号主页链接（douyin.com/user/... 形式），系统按发布节奏自动拉最近作品；播放量仍需后台回填。</div></div>'}`;
}

function renderAnalysis() {
  const items = state.data.contents.filter(c => c.latest_report);
  if (!items.length) return '<div class="card"><div class="empty"><div class="big">◎</div><b>还没有诊断报告</b>导入视频链接或回填一次后台数字，报告会立刻生成。</div></div>';
  return items.map(c => `<div class="card"><div class="card-head"><h2>${esc(c.title)}</h2>
    <div style="display:flex;gap:6px;flex-wrap:wrap"><button class="btn sm" data-action="content-detail" data-id="${c.id}">看文案 / 逐字稿</button><button class="btn sm" data-action="detail" data-id="${c.id}">查看时间轴</button></div></div>
    ${reportHtml(c.latest_report, c.id)}</div>`).join('');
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
    ${diagnosed.length ? diagnosed.map(c => reportHtml(c.latest_report, c.id)).join('') : '<div class="empty">还没有诊断报告</div>'}</div>`;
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
      <div class="note-item" style="margin:0"><div><div class="txt">讯飞星火 Spark Lite</div><div class="meta">选题 / 热榜筛选 / 封面文字轻任务 · ${ai.spark ? '已配置 SPARK_API_KEY' : '缺少 SPARK_API_KEY'}</div></div><span class="tag ${ai.spark ? 'green' : 'amber'}">${ai.spark ? '在线' : '待配'}</span></div>
      <div class="note-item" style="margin:0"><div><div class="txt">起零数据 ISAS 热榜</div><div class="meta">抖音 / 头条 / B站 / 腾讯 / 网易五家 · ${ai.isas ? '已配置 ISAS_TOKEN' : '缺少 ISAS_TOKEN'}</div></div><span class="tag ${ai.isas ? 'green' : 'amber'}">${ai.isas ? '在线' : '待配'}</span></div>
      <div class="note-item" style="margin:0"><div><div class="txt">免登录公开数据直采</div><div class="meta">抖音 / B 站标题·文案·标签·点赞收藏评论分享 · 内置，无需配置</div></div><span class="tag green">在线</span></div>
      <div class="note-item" style="margin:0"><div><div class="txt">解析服务兜底（可选）</div><div class="meta">小红书 / 视频号等 · ${ai.parser ? '已配置 PARSE_API_BASE' : '未配置，抖音B站仍走内置直采'}</div></div><span class="tag ${ai.parser ? 'green' : 'amber'}">${ai.parser ? '在线' : '可选'}</span></div>
    </div>
    <div style="margin-top:12px;display:flex;gap:8px;align-items:center;flex-wrap:wrap">
      <span style="font-size:12px;color:var(--sub)">模型优先级：</span>
      ${[['auto', '自动（轻任务 Spark / 长文 Agnes）'], ['agnes', '优先 Agnes'], ['spark', '优先 Spark']].map(([k, l]) => `<button class="btn sm ${(ai.prefer || 'auto') === k ? 'primary' : ''}" data-action="set-ai-prefer" data-id="${k}">${l}</button>`).join('')}
    </div>
    <div style="font-size:11px;color:var(--muted);margin-top:6px">任一家限流（1015）或故障会<b>自动切到另一家</b>再试，不用手动干预；这里只决定平时先用谁。Agnes 3.0-flash 更会写长稿；Spark Lite 更快、更省、上下文 8K。</div>
    <div class="notes" style="margin-top:10px">内置直采：贴抖音 / B 站链接免登录取标题、文案、标签与点赞/收藏/评论/分享；小红书等其它平台可配 PARSE_API_BASE 兜底（自建 Douyin_TikTok_Download_API 或合规按次 API，环境变量 PARSE_API_BASE / PARSE_API_TOKEN / PARSE_API_MODE）。注意：抖音详情接口不返回播放量，后台独有指标（播放量、2s 跳出率、5s 完播率、完播率、平均播放时长、经济播放占比、吸粉量）仍需从创作者后台回填。</div>
    <p style="font-size:12px;color:var(--sub);margin:14px 0 0">在 Cloudflare 项目「变量和密钥」里点「添加密钥」：名称填 <b>AGNES_API_KEY</b> / <b>SPARK_API_KEY</b> / <b>ISAS_TOKEN</b>，值为各自密钥，保存后<b>重新部署一次</b>。热榜 Token 只存服务端环境变量，不进前端与聊天。可选自定义 <b>AGNES_BASE_URL</b>、<b>AGNES_MODEL</b>、<b>SPARK_BASE_URL</b>、<b>SPARK_MODEL</b>。模型只配一家也能跑，会自动回退。</p>
    <div style="margin-top:12px;display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end">
      <div class="field" style="flex:1;min-width:220px;margin:0">
        <label>热榜 Token（ISAS_TOKEN）—— 环境变量读不到时直接填这里（存 D1，立刻生效、不用重新部署）</label>
        <input id="isas-token" type="password" placeholder="${ai.isas ? (ai.isasFromDb ? '已存入数据库（重填可覆盖）' : '环境变量已生效；想在页面覆盖可在此重填') : '粘贴起零数据 api.istero.com 的 Bearer Token'}">
      </div>
      <button class="btn sm primary" data-action="save-isas-token">保存 Token</button>
    </div>
    <div class="notes" style="margin-top:10px"><b>环境变量体检（后端实际可见，只列变量名、不列值）</b><br>
      可见变量：${(ai.env?.keys || []).length ? (ai.env.keys || []).map(k => esc(k)).join(' · ') : '（空，后端没收到任何变量）'}<br>
      热榜 Token：${ai.isas ? `已读到（${ai.isasFromDb ? '数据库 settings.isas_token' : '环境变量 ' + esc(ai.env?.isasKey || 'ISAS_TOKEN')}）` : `<b style="color:var(--amber)">未读到</b> —— 变量存在=${(ai.env?.keys || []).includes('ISAS_TOKEN') ? '是' : '否'}，类型 ${esc(ai.env?.isasRawType || '?')}，原始长度 ${ai.env?.isasRawLen ?? '?'}，解析后长度 ${ai.env?.isasTokenLen ?? '?'}。解析后长度为 0 说明值没填/只有空白；若长度正常则是名称不一致。也可开 /api/env-check?probe=1 直接试调一次。`}<br>
      图像模型：复用 <b>AGNES_API_KEY</b>，无需另配，当前 <b>${esc(ai.imageModel || 'agnes-image-2.5-flash')}</b>（Agnes 天使用户体验价 ¥0，可用 AGNES_IMAGE_MODEL 切换）。</div></div>
  <div class="card"><h3>诊断口径（攒够 5–10 条真实数据后再校准）</h3>
    <div class="form-grid"><div class="field"><label>启用基线所需同窗口样本数</label><input type="number" min="1" id="cfg-min" value="${cfg.minBaselineSamples}"></div>
    <div class="field"><label>入母体完播率倍率</label><input type="number" min="1" step="0.1" id="cfg-mother" value="${cfg.motherCompletionMultiplier}"></div>
    <div class="field"><label>2s 跳出经验高阈值（%）</label><input type="number" min="0" step="0.1" id="cfg-bounce" value="${cfg.bounce2sHighPct}"></div>
    <div class="field"><label>5s 完播经验低阈值（%）</label><input type="number" min="0" step="0.1" id="cfg-finish" value="${cfg.finish5sLowPct}"></div></div>
    <div class="form-actions"><button class="btn primary sm" data-action="save-config">保存口径</button></div></div>${platformCards}
  <div class="card"><div class="card-head"><h3>已学纠偏记忆（${(state.data.preferences || []).length} 条）</h3><span class="tag purple">对话改源头 · 改一句 · 改封面，都会记在这里</span></div>
    <p style="font-size:12px;color:var(--sub);margin:0 0 10px">AI 之后每次自动选题、定方向、写逐字稿、做封面都会带上这些规则，不用重复纠正。</p>
    ${(state.data.preferences || []).map(p => `<div class="note-item"><div><div class="meta"><span class="tag">${esc(PREF_SCOPE_LABELS[p.scope] || p.scope)}</span> · ${shortTime(p.created_at)}</div>
      <div class="txt">${esc(p.rule)}${p.replacement ? ` <span style="color:var(--accent2)">→ ${esc(p.replacement)}</span>` : ''}</div></div>
      <button class="btn sm danger" data-action="del-pref" data-id="${p.id}">删除</button></div>`).join('') || '<div class="empty">还没有纠偏记忆。去选题库改一次选题、改一句稿或改封面文字，AI 就会记住。</div>'}
    <div class="form-actions" style="flex-wrap:wrap">
      <input id="pref-rule" placeholder="手动加一条：比如「别用其实开头」" style="flex:1;min-width:200px">
      <select id="pref-scope">${Object.entries(PREF_SCOPE_LABELS).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>
      <button class="btn sm primary" data-action="add-pref">添加规则</button>
    </div></div>`;
}

function currentProject() {
  const projects = state.data.projects || [];
  if (!projects.length) return null;
  return projects.find(p => p.id === state.pipelineProjectId) || projects[0];
}

function renderCoverStudio(p) {
  const spec = coverFromData(p);
  if (state.cover._pid !== p.id || !state.cover.title) {
    state.cover = {
      ...spec,
      bgImage: state.cover._pid === p.id ? (state.cover.bgImage || '') : '',
      showGuides: state.cover.showGuides !== false,
      _pid: p.id
    };
  }
  return coverStudioHtml(state.cover, 'pipeline');
}

function renderPipeline() {
  const projects = state.data.projects || [];
  const p = currentProject();
  if (!p) return `<div class="card"><div class="empty"><div class="big">✦</div><b>还没有创作项目</b>点右上角「新建创作」，选个题或甩一句素材，AI 带着你的档案和判据陪你一路做完。</div></div>`;
  const stageDef = STAGES.find(s => s.key === state.pipelineStage) || STAGES[0];
  const stageIdx = STAGES.findIndex(s => s.key === state.pipelineStage);
  const tabs = STAGES.map((s, i) => `<button class="stage-tab ${s.key === state.pipelineStage ? 'active' : ''} ${p[s.field] ? 'done' : ''}" data-action="stage-tab" data-id="${s.key}"><span class="n">${i + 1}</span>${s.label}</button>`).join('');
  const artifact = p[stageDef.field];
  const artifactHtml = stageDef.key === 'cover' ? renderCoverStudio(p)
    : stageDef.key === 'script' && artifact
      ? `<div class="hint-strip">点每句末尾「改这句」，只改这一句并让 AI 记住，不整篇重写；要从源头改说话方式，在左侧直接说。</div>${sentenceRowsHtml(artifact, 'project')}`
      : (artifact ? nl2br(artifact) : `<div class="empty" style="display:block"><div class="big">${stageIdx === 0 ? '💡' : '✦'}</div><b>${stageDef.label}还没生成</b>${esc(stageDef.hint)}</div>`);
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

const HOT_SOURCE_NAMES = {
  douyin: '抖音', toutiao: '今日头条', bilibili: '哔哩哔哩',
  tencent: '腾讯新闻', netease: '网易新闻'
};
const TOPIC_SOURCE_LABELS = {
  mother: '母体裂变', dialogue: '对话选题', material: '生活素材', hot: '热榜观察', keyword: '关键词爆款'
};
const HOT_VERDICT_LABELS = {
  fit: '可做候选', reference: '仅参考', skipped: '没跟', pooled: '已入选题库', unscreened: '未筛选'
};

function draftBadge(t) {
  if (t.draft_status === 'ready') return '<span class="tag green">成稿已就绪</span>';
  if (t.draft_status === 'failed') return '<span class="tag amber">成稿待重试</span>';
  return '<span class="tag blue">AI 成稿中…</span>';
}
const snippet = (s, n = 110) => {
  const clean = String(s || '').replace(/\s+/g, ' ').trim();
  return clean.length > n ? clean.slice(0, n) + '…' : clean;
};

// 封面文字行：主标题｜副标题｜模板｜尺寸
// 模板：top 竖版·上字下图 / bar 竖版·底部横条 / left 横版·左文右图 / right 横版·右文左图 / center 居中留白
const COVER_TPL = {
  '上字下图': 'top', '底部横条': 'bar', '居中留白': 'center', '左文右图': 'left', '右文左图': 'right', '大字报': 'top',
  top: 'top', bar: 'bar', center: 'center', left: 'left', right: 'right', bold: 'top'
};
const COVER_RATIOS = ['3:4', '4:3', '9:16'];
const COVER_RATIO_HINTS = {
  '3:4': '3:4 竖版：小红书 / 抖音主页网格通用，上方两排标题、下方人物画面',
  '9:16': '9:16 竖版：抖音全屏封面；抖音主页网格会按 3:4 居中裁切，主要在主页展示建议用 3:4',
  '4:3': '4:3 横版：横屏视频 / B 站；一侧两排标题、另一侧人物画面'
};
function coverSafeTpl(tpl, ratio) {
  const CS = window.CoverStudio;
  if (!CS) return tpl || 'top';
  return CS.normalizeTemplate(COVER_TPL[tpl] || tpl, ratio);
}
const PREF_SCOPE_LABELS = { topic: '选题偏好', angle: '方向偏好', voice: '说话方式', sentence: '逐句改法', cover: '封面文字' };
const REVISE_LEVELS = {
  topic: { label: '调选题', desc: '选题 + 方向 + 稿 + 审稿 + 封面全部从源头重算', chain: '选题 → 方向 → 逐字稿 → 审稿 → 封面' },
  angle: { label: '调方向', desc: '选题不动，方向 + 稿 + 审稿 + 封面重算', chain: '方向 → 逐字稿 → 审稿 → 封面' },
  voice: { label: '调说话方式', desc: '选题与方向不动，只重算逐字稿 + 审稿 + 封面', chain: '逐字稿 → 审稿 → 封面' }
};

function parseCoverLine(line) {
  const parts = String(line || '').split(/[｜|]/).map(s => s.trim());
  const out = { title: parts[0] || '', subtitle: '', template: '', ratio: '' };
  for (const p of parts.slice(1)) {
    if (!p) continue;
    if (COVER_RATIOS.includes(p)) out.ratio = p;
    else if (COVER_TPL[p]) out.template = COVER_TPL[p];
    else if (/^副标题[：:]/.test(p)) out.subtitle = p.replace(/^副标题[：:]/, '').trim();
    else if (!out.subtitle) out.subtitle = p;
  }
  return out;
}
function coverLine(spec) {
  const ratio = COVER_RATIOS.includes(spec.ratio) ? spec.ratio : '3:4';
  return [spec.title || '', spec.subtitle || '', coverSafeTpl(spec.template, ratio), ratio].join('｜');
}
function coverFromData(raw) {
  const opts = Array.isArray(raw?.cover_texts) ? raw.cover_texts : [];
  const p = parseCoverLine(opts[0] || '');
  const ratio = COVER_RATIOS.includes(raw?.cover_ratio) ? raw.cover_ratio : (COVER_RATIOS.includes(p.ratio) ? p.ratio : '3:4');
  const wanted = COVER_TPL[raw?.cover_template] || COVER_TPL[p.template] || '';
  return {
    title: p.title || raw?.title || '',
    subtitle: p.subtitle || '',
    template: coverSafeTpl(wanted, ratio),
    ratio,
    options: opts
  };
}
// 没手动选级别时，按纠偏内容自动判断该从哪一层改起
function guessReviseLevel(msg) {
  const s = String(msg || '');
  if (/选题|题目|话题|主题|换个题|不该做这个|跑题|离题|换成.*那件事/.test(s)) return 'topic';
  if (/说话|语气|口吻|口语|教学腔|书面|语气词|断句|措辞|念起来/.test(s)) return 'voice';
  if (/方向|角度|切入点|立场|判断|别讲方法|换成生活感悟|骨架/.test(s)) return 'angle';
  return 'angle';
}
function sentenceRowsHtml(script, scope) {
  const lines = String(script || '').split('\n').map(s => s.trim()).filter(Boolean);
  return lines.map((line, i) => `<div class="sentence-row" data-line="${i}">
    <div class="sentence-txt">${esc(line)}</div>
    <button class="linkbtn" data-action="edit-sentence" data-scope="${scope}" data-idx="${i}">改这句</button>
  </div>`).join('') || '<div class="empty">暂无逐字稿</div>';
}
function coverStudioHtml(spec, scope) {
  const CS = window.CoverStudio;
  const ratio = COVER_RATIOS.includes(spec.ratio) ? spec.ratio : '3:4';
  const tplKey = CS ? CS.normalizeTemplate(spec.template, ratio) : spec.template;
  const tplList = CS ? CS.templatesFor(ratio) : [];
  const tplBtns = tplList
    .map(t => `<button class="cover-opt ${tplKey === t.key ? 'active' : ''}" data-action="cover-tpl" data-scope="${scope}" data-id="${t.key}" title="${esc(t.desc)}">${t.label}</button>`).join('');
  const curTpl = tplList.find(t => t.key === tplKey) || { desc: '' };
  const sizeBtns = COVER_RATIOS
    .map(k => `<button class="cover-opt ${ratio === k ? 'active' : ''}" data-action="cover-size" data-scope="${scope}" data-id="${k}">${k}</button>`).join('');
  const guidesOn = spec.showGuides !== false;
  const opts = spec.options.length > 1
    ? `<div style="font-size:11px;color:var(--muted);margin-bottom:6px">备选封面（点一下套用）</div>
       <div class="suggest-row">${spec.options.map((o, i) => `<button class="suggest" data-action="apply-cover-opt" data-scope="${scope}" data-id="${i}">方案 ${i + 1}</button>`).join('')}</div>`
    : '';
  const bgRow = spec.bgImage
    ? `<div style="font-size:11px;color:var(--muted);margin-top:6px">底图由 Agnes 图像模型生成（当前免费），中文标题仍在这里叠加，改字不用重跑 AI。<button class="linkbtn" data-action="clear-cover-bg" data-scope="${scope}">清除底图</button></div>`
    : `<div style="font-size:11px;color:var(--muted);margin-top:6px">目前是纯色模板底图，画面区是人物剪影占位。点「AI 生成底图」按当前版式（${esc(curTpl.label || '当前模板')}）出真实场景底图，文字照常叠上。</div>`;
  return `<div class="cover-studio">
    <div class="cover-left"><div class="cover-preview-wrap"><canvas id="cover-canvas-${scope}" class="cover-canvas"></canvas></div>
      <div style="display:flex;gap:8px;margin-top:10px"><button class="btn pink sm" style="flex:1" data-action="ai-cover-bg" data-scope="${scope}">${spec.bgImage ? '✦ 换一张底图' : '✦ AI 生成底图'}</button><button class="btn primary sm" style="flex:1" data-action="download-cover" data-scope="${scope}">下载 PNG</button></div>${bgRow}</div>
    <div class="cover-right">${opts}
      <div class="field"><label>封面主标题（点字直接改，不重跑 AI）</label><textarea id="cover-title-${scope}" rows="2">${esc(spec.title)}</textarea></div>
      <div class="field" style="margin-top:10px"><label>副标题（可选）</label><input id="cover-subtitle-${scope}" value="${esc(spec.subtitle)}"></div>
      <div style="margin-top:14px"><div class="cover-label">尺寸比例</div><div class="cover-options">${sizeBtns}</div>
        <div class="cover-hint">${esc(COVER_RATIO_HINTS[ratio] || '')}</div></div>
      <div><div class="cover-label">版式模板（文字与人物都在安全区内，不会被裁切）</div><div class="cover-options">${tplBtns}</div>
        <div class="cover-hint">${esc(curTpl.desc || '')}</div></div>
      <div class="cover-guides-row"><button class="cover-opt ${guidesOn ? 'active' : ''}" data-action="toggle-cover-guides" data-scope="${scope}">安全区参考线：${guidesOn ? '开' : '关'}</button><span class="cover-hint" style="margin:0">参考线只用于预览，下载的 PNG 不含参考线</span></div>
      <div class="form-actions"><button class="btn sm" data-action="save-cover-text" data-scope="${scope}">保存封面文字</button></div>
    </div>
  </div>`;
}
function drawCover(scope = 'pipeline', spec = null) {
  const canvas = $(`#cover-canvas-${scope}`);
  if (!canvas || !window.CoverStudio) return;
  const s = spec || (scope === 'pipeline' ? state.cover : state.topicCover);
  window.CoverStudio.render(canvas, { ...s, guides: s.showGuides !== false });
}
function getCoverSpec(scope) {
  const prefix = `#cover-${scope}`;
  const base = scope === 'pipeline' ? state.cover : state.topicCover;
  return {
    ...base,
    title: $(prefix + '-title')?.value ?? base.title,
    subtitle: $(prefix + '-subtitle')?.value ?? base.subtitle
  };
}

function renderTopicLib() {
  const topics = state.data.topics || [];
  const hotlist = state.data.hotlist || { items: [] };
  const categories = state.data.topicCategories || ['生活', '时政', '科技', '财经', '知识', '美食', '情感', '方法论', '其他'];
  const skipped = (hotlist.items || []).filter(i => i.verdict === 'skipped');
  const pending = topics.filter(t => t.status === 'pooled').length;
  const used = topics.filter(t => t.status === 'used').length;
  const ready = topics.filter(t => t.draft_status === 'ready').length;
  const filters = [
    ['all', '全部'], ['mother', '母体裂变'], ['dialogue', '对话选题'],
    ['material', '生活素材'], ['hot', '热榜观察'], ['keyword', '关键词爆款'], ['used', '已转创作']
  ];
  const list = topics.filter(t => {
    const srcOk = state.topicFilter === 'all'
      || (state.topicFilter === 'used' ? t.status === 'used' : t.source === state.topicFilter);
    const catOk = state.topicCategory === 'all' || (t.category || '其他') === state.topicCategory;
    return srcOk && catOk;
  });
  const catTabs = [['all', '全部类目'], ...categories.map(c => [c, c])]
    .map(([k, l]) => `<button class="sub-tab cat ${state.topicCategory === k ? 'active' : ''}" data-action="topic-category" data-id="${k}">${l}</button>`).join('');
  const srcColor = (s) => s === 'mother' ? 'green' : s === 'hot' ? 'amber' : s === 'keyword' ? 'pink' : 'purple';
  const rows = list.map(t => {
    const chars = String(t.script || '').replace(/\s+/g, '').length;
    const seconds = Math.round(chars / 4.7);
    return `<div class="topic-card" data-action="open-topic" data-id="${t.id}" style="cursor:pointer">
    <div class="topic-top"><div class="topic-title">${esc(t.title)}</div>
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        ${draftBadge(t)}
        <span class="tag" style="background:rgba(255,255,255,.05);color:var(--sub)">${esc(t.category || '未分类')}</span>
        <span class="tag ${srcColor(t.source)}">${esc(TOPIC_SOURCE_LABELS[t.source] || t.source)}</span>
        ${t.confirmed ? '<span class="tag green">已确认</span>' : ''}
        ${t.status === 'used' ? '<span class="tag blue">已转创作</span>' : ''}
      </div></div>
    ${t.evidence ? `<div class="topic-line"><b>真实落点</b>${esc(t.evidence)}</div>` : ''}
    ${t.judgement ? `<div class="topic-line"><b>要逼出的判断</b>${esc(t.judgement)}</div>` : ''}
    ${t.angle ? `<div class="topic-line"><b>创作方向</b>${esc(snippet(t.angle, 120))}</div>` : ''}
    ${t.script ? `<div class="topic-line"><b>逐字稿</b>${esc(snippet(t.script, 140))}<span style="color:var(--muted)"> · ${chars} 字 / 约 ${seconds} 秒</span></div>` : ''}
    ${t.draft_error ? `<div class="topic-line" style="color:var(--amber)"><b>生成失败</b>${esc(t.draft_error)}</div>` : ''}
    <div class="topic-actions">
      <button class="btn sm primary" data-action="open-topic" data-id="${t.id}">确认 / 纠偏这条</button>
      ${t.status === 'used' ? `<button class="btn sm" data-action="open-project" data-id="${t.project_id}">继续创作</button>`
        : `<button class="btn sm" data-action="start-topic" data-id="${t.id}">用这条开始创作 →</button>`}
      <button class="btn sm" data-action="redraft-topic" data-id="${t.id}">重新生成</button>
      <button class="btn sm danger" data-action="del-topic" data-id="${t.id}">删除</button>
    </div>
  </div>`;
  }).join('') || `<div class="empty"><div class="big">❖</div><b>选题库还是空的</b>
    点「✦ AI 生成选题与成稿」按档案/素材/热榜筛；或点「⚡ 关键词扒爆款」，免登录抓爆款参考库近一周高互动作品、扒结构写原创成稿。</div>`;

  return `<div class="hero-strip">
    <div class="hero-stat"><div class="k">选题库总数</div><div class="v">${num(topics.length)}</div><div class="s">AI 主动筛出 + 母体裂变</div></div>
    <div class="hero-stat"><div class="k">成稿已就绪</div><div class="v">${num(ready)}</div><div class="s">点开即可看方向与逐字稿</div></div>
    <div class="hero-stat"><div class="k">已转创作</div><div class="v">${num(used)}</div><div class="s">已挂进创作流水线</div></div>
    <div class="hero-stat"><div class="k">主动没跟</div><div class="v">${num(skipped.length)}</div><div class="s">攒久了就是判断档案</div></div>
  </div>
  ${pending ? `<div class="issue"><b>还有 ${pending} 条选题在排队成稿</b><p>AI 正逐条补写创作方向与逐字稿，点「补齐全部成稿」可继续；不用手动出题。</p></div>` : ''}
  <div class="card"><div class="card-head"><h2>选题库 · 每条自带完整成稿</h2>
    <button class="btn sm pink" data-action="keyword-topics">⚡ 关键词扒爆款</button></div>
    <div class="sub-tabs">${filters.map(([k, l]) => `<button class="sub-tab ${state.topicFilter === k ? 'active' : ''}" data-action="topic-filter" data-id="${k}">${l}</button>`).join('')}</div>
    <div class="sub-tabs" style="margin-top:6px">${catTabs}</div>
    ${rows}
  </div>
  <div class="card"><h3>素材里的一句话 · 选题入口</h3>
    <p style="font-size:12px;color:var(--sub);margin:0 0 10px">把自己随手记的一句话直接变成选题，AI 会自动补上方向与逐字稿。</p>
    ${(state.data.notes || []).slice(0, 4).map(n => `<div class="note-item"><div class="txt">${nl2br(n.text)}</div><button class="btn sm" data-action="use-note" data-id="${n.id}">拿去创作</button></div>`).join('') || '<div class="empty">先去「素材」记一句</div>'}
  </div>`;
}

function renderHotlist() {
  const hot = state.data.hotlist || {};
  const items = hot.items || [];
  const sources = hot.sources || [];
  const batchAt = hot.fetchedAt || '';
  const current = items.filter(i => !batchAt || i.batch_at === batchAt);
  const skipped = items.filter(i => i.verdict === 'skipped');
  const fitCount = current.filter(i => i.verdict === 'fit' || i.verdict === 'pooled').length;
  const platformTabs = [['all', '全部'], ...sources.map(s => [s.id, `${s.name}${s.ok ? '' : '（暂不可用）'}`])];
  const shown = state.hotPlatform === 'all' ? current : current.filter(i => i.platform === state.hotPlatform);
  const tokenBar = hot.configured
    ? `<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
        <span class="tag blue">ISAS 已连接 · ${hot.fetchedAt ? '更新于 ' + fmtTime(hot.fetchedAt) : '尚未拉取'}</span>
        <button class="btn sm" data-action="refresh-hotlist">刷新热榜</button>
        <button class="btn sm primary" data-action="screen-hotlist">AI 筛选选题</button>
      </div>`
    : `<div class="issue"><b>后端没读到可用的 ISAS_TOKEN</b>
        <p>变量存在=${(state.data.aiStatus?.env?.keys || []).includes('ISAS_TOKEN') ? '是' : '否'}，类型 ${esc(state.data.aiStatus?.env?.isasRawType || '?')}，原始长度 ${state.data.aiStatus?.env?.isasRawLen ?? '?'}，解析后长度 ${state.data.aiStatus?.env?.isasTokenLen ?? '?'}。<br>
        <b>解析后长度为 0 = 值没填进去/只有空白</b>：回 Cloudflare「变量和密钥」把 ISAS_TOKEN 的值填上（起零数据 api.istero.com 的 Bearer Token），加密变量改完必须重新部署一次。改完回来点「刷新热榜」。探测原始返回可开 /api/env-check?probe=1。</p></div>`;
  const cards = shown.map(i => {
    const v = i.verdict || 'unscreened';
    const cls = v === 'fit' || v === 'pooled' ? 'green' : v === 'skipped' ? 'amber' : '';
    return `<div class="hot-item">
      <div class="hot-top"><span class="hot-rank">${i.rank}</span>
        <div class="hot-title">${esc(i.title)}</div>
        <span class="tag ${cls}">${esc(HOT_VERDICT_LABELS[v] || v)}</span>
      </div>
      <div class="hot-meta">${esc(HOT_SOURCE_NAMES[i.platform] || i.platform)}${i.hot ? ' · 热度 ' + esc(i.hot) : ''}${i.tag ? ' · ' + esc(i.tag) : ''}${i.is_news ? ' · 资讯榜（传播案例）' : ''}</div>
      ${i.evidence || i.judgement || i.path || i.reason ? `<div class="hot-analysis">
        ${i.evidence ? `<div><b>真实落点</b>${esc(i.evidence)}</div>` : ''}
        ${i.judgement ? `<div><b>逼出的判断</b>${esc(i.judgement)}</div>` : ''}
        ${i.path ? `<div><b>结合路径</b>${esc(i.path)}</div>` : ''}
        ${i.reason ? `<div><b>理由</b>${esc(i.reason)}</div>` : ''}
      </div>` : ''}
      <div class="topic-actions">
        ${v !== 'pooled' ? `<button class="btn sm primary" data-action="hot-decision" data-id="${i.id}" data-decision="pool">入选题库</button>` : '<span class="tag green">已入选题库</span>'}
        ${v !== 'reference' ? `<button class="btn sm" data-action="hot-decision" data-id="${i.id}" data-decision="reference">仅参考</button>` : ''}
        ${v !== 'skipped' ? `<button class="btn sm" data-action="hot-decision" data-id="${i.id}" data-decision="skip">没跟</button>` : ''}
      </div>
    </div>`;
  }).join('') || `<div class="empty"><div class="big">⚡</div><b>${hot.configured ? '本批热榜还没有条目' : '热榜还没接上'}</b>${hot.configured ? '点「刷新热榜」拉取 ISAS 五家榜单。' : '配置 ISAS_TOKEN 后即可拉取并让 AI 逐条筛选。'}</div>`;

  return `<div class="card"><div class="card-head"><h2>热榜观察区</h2>${tokenBar}</div>
    <p style="font-size:12px;color:var(--sub);margin:0 0 12px">热榜不是选题，是<b>对照物</b>和<b>压力测试</b>：主线写「我为什么没跟 / 它靠什么」，生活线用它当公共入口再落回真实见闻，专业身份用它当课本对照的活体案例。腾讯、网易是泛新闻榜，主要当传播案例和标题机制样本。AI 筛选后你点确认，才进选题库。</p>
    <div class="sub-tabs">${platformTabs.map(([k, l]) => `<button class="sub-tab ${state.hotPlatform === k ? 'active' : ''}" data-action="hot-platform" data-id="${k}">${esc(l)}</button>`).join('')}</div>
    ${cards}
  </div>
  <div class="card"><div class="card-head"><h3>主动没跟记录（${skipped.length}）</h3><span class="tag amber">判断档案</span></div>
    ${skipped.length ? skipped.map(i => `<div class="note-item"><div><div class="txt">${esc(i.title)}</div><div class="meta">${esc(HOT_SOURCE_NAMES[i.platform] || i.platform)}${i.reason ? ' · ' + esc(i.reason) : ''}</div></div></div>`).join('')
      : '<div class="empty">还没有「没跟」记录。遇到不想蹭的热点点一下「没跟」，理由攒久了本身就是一期内容。</div>'}
  </div>`;
}

function renderTopics() {
  return `<div class="sub-tabs">
    <button class="sub-tab ${state.topicsTab === 'pool' ? 'active' : ''}" data-action="topics-tab" data-id="pool">选题库</button>
    <button class="sub-tab ${state.topicsTab === 'hot' ? 'active' : ''}" data-action="topics-tab" data-id="hot">热榜观察</button>
  </div>` + (state.topicsTab === 'pool' ? renderTopicLib() : renderHotlist());
}

function renderTopActions() {
  const map = {
    overview: '<button class="btn" data-action="add-content">＋ 导入视频 / 文案</button><button class="btn" data-action="bind-account">＋ 绑定账号</button><button class="btn primary" data-action="fill">回填后台数字</button>',
    analysis: '<button class="btn primary" data-action="fill">回填数据</button>',
    calendar: '<button class="btn primary" data-action="new-project">＋ 新建创作</button>',
    topiclib: '<button class="btn" data-action="mother-topics">✦ 从母体裂变</button><button class="btn" data-action="auto-topics">✦ AI 生成选题与成稿</button><button class="btn primary" data-action="draft-pending">补齐全部成稿</button>',
    hotlist: '<button class="btn" data-action="refresh-hotlist">刷新热榜</button><button class="btn primary" data-action="screen-hotlist">AI 筛选选题</button>',
    pipeline: '<button class="btn primary" data-action="new-project">＋ 新建创作</button>',
    archive: '<button class="btn primary" data-action="archive-tab" data-id="life">＋ 记一条素材</button>',
    settings: '',
    today: '<button class="btn primary" data-action="fill">回填数据</button>',
    topics: state.topicsTab === 'hot'
      ? '<button class="btn" data-action="refresh-hotlist">刷新热榜</button><button class="btn primary" data-action="screen-hotlist">AI 筛选选题</button>'
      : '<button class="btn" data-action="auto-topics">✦ AI 生成选题与成稿</button><button class="btn primary" data-action="draft-pending">补齐全部成稿</button>',
    materials: '',
    mine: ''
  };
  $('#top-actions').innerHTML = map[state.view] || '';
}

function render() {
  if (!state.data) return;
  try {
    renderInner();
  } catch (e) {
    // 渲染失败不再静默：把错误弹出来，通常是前端 JS 版本过旧或文件缺失
    console.error('render failed:', e);
    toast('页面渲染失败：' + e.message + '（若刚部署，请 Ctrl+Shift+R 强制刷新或清缓存）');
  }
}

function renderInner() {
  const [title, sub] = VIEW_TITLES[state.view] || ['', ''];
  $('#page-title').textContent = title;
  $('#page-sub').textContent = sub;
  $$('#side-nav button').forEach(b => b.classList.toggle('active', b.dataset.view === state.view));
  $$('#bottom-nav button').forEach(b => b.classList.toggle('active', b.dataset.view === state.view));
  const ai = state.data.aiStatus || {};
  const pill = $('#ai-pill');
  pill.classList.toggle('ready', Boolean(ai.spark || ai.agnes));
  pill.lastElementChild.textContent = ai.agnes && ai.spark ? 'Agnes + 星火 已就绪' : ai.agnes ? 'Agnes 已就绪' : ai.spark ? '星火已就绪' : '待配置模型密钥';
  const foot = $('.side-foot');
  if (foot) foot.innerHTML = '云端同步 · 仅自己可见<br>界面版本 ' + APP_VERSION;
  renderTopActions();
  const root = $('#view-root');
  root.innerHTML = ({
    overview: renderOverview, analysis: renderAnalysis, calendar: renderCalendar,
    topiclib: renderTopicLib, hotlist: renderHotlist,
    pipeline: renderPipeline, archive: renderArchive, settings: renderSettings,
    today: renderToday, topics: renderTopics, materials: renderMaterials, mine: renderMine
  }[state.view] || renderOverview)();
  if (state.view === 'pipeline' && state.pipelineStage === 'cover') drawCover();
}

function openAddModal() {
  const options = state.data.platforms.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('');
  openModal(`<div class="panel-head"><h2>导入定稿视频</h2><button class="close-btn" data-close>×</button></div>
    <div class="import-hint">✓ 内置免登录直采：贴抖音 / B 站链接会自动带出标题、文案、标签与点赞/收藏/评论/分享，无需登录；拿不到时仍可把文案/逐字稿粘进第 ② 栏，AI 一样能逐句复盘。抖音详情接口不返回播放量（平台限制），播放量仍需从创作者后台回填。</div>
    <div class="field"><label>① 视频分享链接 / 口令（整段粘贴即可）</label><textarea id="ing-url" rows="2" placeholder="把 App 里「分享 → 复制链接」整段粘进来"></textarea></div>
    <div class="form-grid" style="margin-top:12px"><div class="field"><label>平台（贴链接会自动识别）</label><select id="ing-platform"><option value="">自动识别 / 手动选</option>${options}</select></div>
    <div class="field"><label>发布时间（留空取解析结果或当前时间）</label><input id="ing-publish" type="datetime-local"></div></div>
    <div class="field" style="margin-top:12px"><label>② 视频文案 / 逐字稿（AI 深度复盘会逐句对照数据）</label><textarea id="ing-transcript" rows="5" placeholder="视频里说了什么，一字不改贴进来；若解析服务带转写会自动填好"></textarea></div>
    <div class="field" style="margin-top:12px"><label>标题（留空自动取）</label><input id="ing-title" placeholder="可留空"></div>
    <div class="field" style="margin-top:12px"><label>备注（可选）</label><input id="ing-note" placeholder="深度层数 / 对应选题"></div>
    <div class="form-actions"><button class="btn" data-close>取消</button><button class="btn primary" id="save-new">导入并自动复盘 →</button></div>`);
  $('#save-new').onclick = async () => {
    const el = $('#save-new'); el.disabled = true; const old = el.textContent; el.textContent = '导入中…';
    const payload = {
      url: $('#ing-url').value.trim(),
      platform: $('#ing-platform').value,
      transcript: $('#ing-transcript').value.trim(),
      title: $('#ing-title').value.trim(),
      note: $('#ing-note').value.trim(),
      publish_at: $('#ing-publish').value ? new Date($('#ing-publish').value).toISOString() : null
    };
    try {
      const r = await api('ingest', { method: 'POST', body: JSON.stringify(payload) });
      closeModal(); await load();
      if (r.warning) toast(r.warning);
      if (r.autoSnapshot || Object.keys(state.data.contents.find(c => c.id === r.content.id)?.latest_snapshot?.metrics || {}).length) {
        runDeepDiagnose(r.content.id, false);
      } else {
        toast('已导入。回填后台数字后会自动做深度复盘，也可直接点「生成深度复盘」分析文案');
      }
    } catch (e) { toast(e.message); }
    finally { el.disabled = false; el.textContent = old; }
  };
}

function openBindAccountModal() {
  // 平台列表兼容数组 / 对象 / 缺失，任何数据形状都不能让「点绑定账号」打不开弹窗
  const rawPlatforms = state.data?.platforms;
  const platformList = Array.isArray(rawPlatforms)
    ? rawPlatforms
    : (rawPlatforms && typeof rawPlatforms === 'object' ? Object.values(rawPlatforms) : []);
  const platformOpts = platformList
    .filter(p => p && p.id && p.id !== 'douyin')
    .map(p => `<option value="${esc(p.id)}">${esc(p.name || p.id)}</option>`)
    .join('');
  openModal(`<div class="panel-head"><h2>绑定账号 · 自动抓作品列表</h2><button class="close-btn" data-close>×</button></div>
    <div class="import-hint">✓ 免登录直采：贴账号主页链接（douyin.com/user/MS4wLjABAAAA...），系统按你设的抓取条数拉最近作品，最近 1 周自动生成诊断快照；更早的历史作品只存档，点开单条才按需刷新。播放量公开接口拿不到，仍需后台回填。</div>
    <div class="field"><label>账号名称（可选，留空自动取）</label><input id="ba-nickname" placeholder="比如：我的主账号 / 某领域爆款号"></div>
    <div class="form-grid" style="margin-top:12px"><div class="field"><label>平台</label><select id="ba-platform"><option value="douyin">抖音（支持自动抓作品列表）</option>${platformOpts}</select></div>
    <div class="field"><label>抓取条数（接口允许 1–60，默认 30）</label><input id="ba-limit" type="number" min="1" max="60" value="30"></div></div>
    <div class="field" style="margin-top:12px"><label>账号主页链接 / sec_uid</label><input id="ba-url" placeholder="粘贴 douyin.com/user/... 主页链接"></div>
    <div class="field" style="margin-top:12px"><label>爆款参考关键词（可选，逗号分隔）</label><input id="ba-keywords" placeholder="比如：自媒体,生活,副业">
      <div style="font-size:11px;color:var(--sub);margin-top:4px">填了关键词的账号会进「爆款参考库」，在选题库点「⚡ 关键词扒爆款」时会优先抓它们近一周的高互动作品</div></div>
    <div class="form-actions"><button class="btn" data-close>取消</button><button class="btn primary" id="ba-save">绑定并抓取 →</button></div>`);
  $('#ba-save').onclick = async () => {
    const el = $('#ba-save'); el.disabled = true; const old = el.textContent; el.textContent = '保存中…';
    const payload = {
      platform: $('#ba-platform').value || 'douyin',
      nickname: $('#ba-nickname').value.trim(),
      url: $('#ba-url').value.trim(),
      keywords: $('#ba-keywords').value.trim(),
      fetch_limit: Number($('#ba-limit').value) || 30
    };
    try {
      // 两步走：先保存（立刻有反馈），再单独抓取（即使慢也不会像「点了没反应」）
      const saved = await api('accounts', { method: 'POST', body: JSON.stringify({ ...payload, defer_fetch: true }) });
      const acctId = saved.account?.id;
      closeModal(); await load();
      toast('账号已保存，正在抓取最近作品…');
      if (!acctId) return;
      el.textContent = '抓取中…';
      const r = await api(`accounts/${acctId}/refresh`, { method: 'POST', body: JSON.stringify({}) });
      await load();
      toast(`抓取完成：共 ${r.works || 0} 条，新增 ${r.created || 0}、刷新 ${r.refreshed || 0}${r.snapshotted ? `，生成 ${r.snapshotted} 条诊断快照` : ''}`);
    } catch (e) {
      toast('绑定/抓取失败：' + (e.message || e));
      try { await load(); } catch {}
    } finally { el.disabled = false; el.textContent = old; }
  };
}

function openKeywordModal() {
  const categories = state.data.topicCategories || ['生活', '时政', '科技', '财经', '知识', '美食', '情感', '方法论', '其他'];
  const libs = (state.data.accounts || []).filter(a => (a.keywords || '').trim());
  const libHint = libs.length
    ? `已绑定 ${libs.length} 个爆款参考库：${libs.map(l => esc(l.nickname || l.home_url)).join('、')}。会先匹配关键词、抓它们近一周的高互动作品再扒结构。`
    : '还没绑定爆款参考库：可先去「账号总览 → 绑定账号」填 1–3 个领域爆款账号并勾选关键词，否则只能用你这次输入的关键词临时抓。';
  openModal(`<div class="panel-head"><h2>⚡ 关键词扒爆款 · 原创成稿</h2><button class="close-btn" data-close>×</button></div>
    <div class="import-hint">免登录抓爆款参考库近一周高互动作品 → AI 扒它们的结构（开头钩子 / 节奏 / 落点 / 标题机制）→ 结合你「生活记录 / 我如何做自媒体」的定位与真实素材，写一条既有爆款底子、又是你原创的选题与逐字稿。学结构不抄内容。</div>
    <div class="field"><label>关键词（搜什么主题）</label><input id="kw-key" placeholder="比如：自媒体 / vlog / 副业 / 生活记录"></div>
    <div class="field" style="margin-top:12px"><label>归入类目</label><select id="kw-cat">${categories.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('')}</select></div>
    <div class="field" style="margin-top:12px"><label>额外关键词（可选，逗号分隔，扩大样本）</label><input id="kw-extra" placeholder="比如：自媒体,涨粉,运营"></div>
    <div style="font-size:12px;color:var(--sub);margin-top:12px">${libHint}</div>
    <div class="form-actions"><button class="btn" data-close>取消</button><button class="btn primary pink" id="kw-save">扒爆款并生成原创成稿 →</button></div>`);
  $('#kw-save').onclick = async () => {
    const kw = $('#kw-key').value.trim();
    if (!kw) return toast('先填一个关键词');
    const el = $('#kw-save'); el.disabled = true; const old = el.textContent; el.textContent = 'AI 扒爆款 + 写原创成稿中…';
    try {
      const r = await api('topics/keyword', { method: 'POST', body: JSON.stringify({
        keyword: kw,
        category: $('#kw-cat').value,
        extraKeywords: $('#kw-extra').value.trim()
      }) });
      closeModal(); await load();
      toast(`已扒 ${r.samples} 条爆款样本（来自 ${r.libraries} 个参考库，命中 ${r.hit} 个），原创成稿就绪`);
      openTopicDrawer(r.topic.id);
    } catch (e) { toast(e.message); }
    finally { el.disabled = false; el.textContent = old; }
  };
}

function openContentDrawer(id) {
  const c = (state.data.contents || []).find(x => x.id === id);
  if (!c) return;
  state.drawerContentId = id;
  const platform = (state.data.platforms || []).find(p => p.id === c.platform);
  const stats = c.public_stats || {};
  const statText = Object.entries(stats).map(([k, v]) => `${k}: ${num(v)}`).join(' · ');
  const weekAgo = new Date(Date.now() - 7 * 86400000).toISOString();
  const isStaleWork = Boolean(c.account_id) && !c.latest_snapshot && (c.publish_at || '') < weekAgo && c.video_url;
  const body = `<div class="panel-head"><h2>${esc(c.title)}</h2><button class="close-btn" data-close>×</button></div>
    ${isStaleWork ? `<div class="stale-hint">这条是更早抓取的历史作品，公开数据可能偏旧。点下方「刷新公开数据」即可按需更新并生成一次诊断快照。</div>` : ''}
    <div style="font-size:12px;color:var(--sub);margin-bottom:12px">${esc(platform?.name || c.platform)} · 发布于 ${fmtTime(c.publish_at)}${c.author ? ' · ' + esc(c.author) : ''}</div>
    ${c.cover_url ? `<img src="${esc(c.cover_url)}" alt="封面" style="width:100%;max-height:240px;object-fit:contain;border-radius:10px;margin-bottom:12px">` : ''}
    ${c.video_url ? `<div style="margin-bottom:12px"><a class="btn sm" href="${esc(c.video_url)}" target="_blank" rel="noopener">↗ 打开原视频</a></div>` : ''}
    ${statText ? `<div class="notes">解析到的公开数据：${esc(statText)}</div>` : ''}
    <div class="report-section"><h5>视频文案 / 逐字稿（可改，保存后记入 AI）</h5>
      <textarea id="content-transcript" rows="10" placeholder="把视频里说的话贴进来，AI 深度复盘会定位到具体句子">${esc(c.transcript || c.caption || '')}</textarea>
      <div class="form-actions"><button class="btn sm primary" data-action="save-transcript" data-id="${c.id}">保存文案并深度复盘</button></div>
    </div>
    <div class="form-actions" style="flex-wrap:wrap">
      ${c.video_url ? `<button class="btn sm" data-action="refresh-public" data-id="${c.id}">↻ 刷新公开数据</button>` : ''}
      <button class="btn sm" data-action="fill" data-id="${c.id}">回填后台数字</button>
      ${c.latest_report ? `<button class="btn sm primary" data-action="deep-diagnose" data-id="${c.id}">✦ AI 深度复盘</button>` : ''}
      <button class="btn sm" data-close>关闭</button>
    </div>`;
  openDrawer(body);
}

async function runDeepDiagnose(id, quiet = false) {
  try {
    const r = await api(`contents/${id}/deep-diagnose`, { method: 'POST', body: JSON.stringify({}) });
    await load();
    if (!quiet) toast('AI 深度复盘已生成');
    if (state.drawerContentId === id) {
      const c = (state.data.contents || []).find(x => x.id === id);
      if (c?.latest_report) openDrawer(`<div class="panel-head"><h2>诊断报告 · ${esc(c.title)}</h2><button class="close-btn" data-close>×</button></div>${reportHtml(c.latest_report, id)}`);
    }
    return r.deep;
  } catch (e) {
    if (!quiet) toast(e.message);
    return null;
  }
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
      closeModal(); state.pipelineProjectId = r.id; state.pipelineStage = 'topic'; state.cover = { title: '', subtitle: '', template: 'top', ratio: '3:4', showGuides: state.cover.showGuides !== false };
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
      <div class="empty"><b>还没有定稿视频</b>先导入一条视频，再回来填数字。<div style="margin-top:12px"><button class="btn primary" id="fill-add-content">＋ 导入视频 / 文案</button></div></div>`);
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
      state.drawerContentId = content.id;
      openDrawer(`<div class="panel-head"><h2>诊断报告 · ${esc(content.title)}</h2><button class="close-btn" data-close>×</button></div>${reportHtml(r.report, content.id)}`);
      toast('规则诊断已生成，AI 正在做深度复盘…');
      await runDeepDiagnose(content.id, true);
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
    state.cover = { title: '', subtitle: '', template: state.cover.template || 'top', ratio: state.cover.ratio || '3:4', showGuides: state.cover.showGuides !== false };
    await load();
    toast(`已生成 · ${r.model}`);
  } catch (e) { toast(e.message); }
  finally { if (btn) { btn.disabled = false; btn.textContent = '发送并生成 →'; } }
}

function openAddTopicModal() {
  openModal(`<div class="panel-head"><h2>手动加选题</h2><button class="close-btn" data-close>×</button></div>
    <div class="field"><label>选题（一句话）</label><input id="at-title" placeholder="比如：我为什么没跟今天的热榜"></div>
    <div class="field" style="margin-top:12px"><label>来源</label><select id="at-source">
      <option value="dialogue">与 AI 对话</option><option value="material">生活素材</option>
      <option value="mother">母体裂变</option><option value="hot">热榜观察</option></select></div>
    <div class="field" style="margin-top:12px"><label>真实落点（可选，哪条经历或素材撑得住）</label><input id="at-evidence" placeholder="没有就留空，写稿时按判据处理"></div>
    <div class="field" style="margin-top:12px"><label>要逼出的判断（可选）</label><input id="at-judgement" placeholder="一句别人说不出来的话"></div>
    <div class="form-actions"><button class="btn" data-close>取消</button><button class="btn primary" id="at-save">加入选题库</button></div>`);
  $('#at-save').onclick = async () => {
    const title = $('#at-title').value.trim();
    if (!title) return toast('先写一句选题');
    try {
      await api('topics', { method: 'POST', body: JSON.stringify({
        title, source: $('#at-source').value, evidence: $('#at-evidence').value.trim(), judgement: $('#at-judgement').value.trim()
      }) });
      closeModal(); await load(); toast('已进选题库');
    } catch (e) { toast(e.message); }
  };
}

function openTopicDrawer(id, resetCover = false) {
  const t = (state.data.topics || []).find(x => x.id === id);
  if (!t) return;
  const chars = String(t.script || '').replace(/\s+/g, '').length;
  const cover = coverFromData(t);
  if (resetCover || !state.topicCover || state.topicCover._tid !== id) {
    state.topicCover = {
      ...cover,
      bgImage: state.topicCover?._tid === id ? (state.topicCover.bgImage || '') : '',
      showGuides: state.topicCover?.showGuides !== false,
      _tid: id
    };
  }
  const chats = (state.data.topicChats?.[id] || []).slice(-6);
  const prefs = state.data.preferences || [];
  const editField = state.topicEditing?.tid === id ? state.topicEditing.field : '';
  const levelBtns = Object.entries(REVISE_LEVELS).map(([k, v]) =>
    `<button class="revise-lvl ${state.reviseLevel === k ? 'active' : ''}" data-action="revise-level" data-id="${k}" title="${esc(v.desc)}">${v.label}</button>`).join('');

  const titleBlock = editField === 'title'
    ? `<div class="inline-editor">
        <div class="field"><label>选题</label><input id="te-title" value="${esc(t.title)}"></div>
        <div class="field" style="margin-top:8px"><label>真实落点</label><input id="te-evidence" value="${esc(t.evidence || '')}"></div>
        <div class="field" style="margin-top:8px"><label>要逼出的判断</label><input id="te-judgement" value="${esc(t.judgement || '')}"></div>
        <div class="form-actions"><button class="btn sm" data-action="topic-cancel-edit">取消</button><button class="btn primary sm" data-action="topic-save-text" data-field="title">保存选题</button></div>
      </div>`
    : `<div class="topic-line"><b>选题</b>${esc(t.title)} <button class="linkbtn" data-action="topic-edit-text" data-field="title">改文字</button></div>
       ${t.evidence ? `<div class="topic-line"><b>真实落点</b>${esc(t.evidence)}</div>` : ''}
       ${t.judgement ? `<div class="topic-line"><b>要逼出的判断</b>${esc(t.judgement)}</div>` : ''}`;

  const angleBlock = editField === 'angle'
    ? `<div class="inline-editor"><textarea id="te-angle" rows="6">${esc(t.angle || '')}</textarea>
        <div class="form-actions"><button class="btn sm" data-action="topic-cancel-edit">取消</button><button class="btn primary sm" data-action="topic-save-text" data-field="angle">保存方向</button></div></div>`
    : `<div class="artifact compact">${nl2br(t.angle || '（未生成）')}</div>
       <div style="margin-top:6px;text-align:right"><button class="linkbtn" data-action="topic-edit-text" data-field="angle">改文字</button></div>`;

  const ready = t.draft_status === 'ready';
  const body = ready ? `
    <div class="confirm-section">
      <div class="section-head"><h5>① 选题 · 源头</h5>
        <button class="btn sm" data-action="revise-level" data-id="topic" data-focus="1">对话调选题 → 全链路重算</button></div>
      ${titleBlock}
    </div>
    <div class="confirm-section">
      <div class="section-head"><h5>② 创作方向</h5>
        <button class="btn sm" data-action="revise-level" data-id="angle" data-focus="1">对话调方向 → 下游重算</button></div>
      ${angleBlock}
    </div>
    <div class="confirm-section">
      <div class="section-head"><h5>③ 逐字稿 <span class="muted-inline">${chars} 字 · 约 ${Math.round(chars / 4.7)} 秒</span></h5>
        <button class="btn sm" data-action="revise-level" data-id="voice" data-focus="1">对话调说话方式 → 只重算稿</button></div>
      <div class="hint-strip">哪一句不满意，点那句「改这句」保存即可，只改这一句并让 AI 记住这个改法。</div>
      <div class="sentence-list">${sentenceRowsHtml(t.script, 'topic')}</div>
    </div>
    ${t.review ? `<div class="confirm-section"><div class="section-head"><h5>④ 审稿（只判不改）</h5></div><div class="artifact compact">${nl2br(t.review)}</div></div>` : ''}
    <div class="confirm-section">
      <div class="section-head"><h5>⑤ 封面设计</h5><span class="muted-inline">样式 AI 已配好，点字直接改，不重跑 AI</span></div>
      ${coverStudioHtml(state.topicCover, 'topic')}
    </div>
    <div class="revise-box">
      <div class="revise-head"><b>✦ 对话纠偏源头</b><span>${state.reviseLevelManual ? '手动指定：' : '按内容自动判断 · '}${esc(REVISE_LEVELS[state.reviseLevel].chain)}</span></div>
      <div class="revise-levels">${levelBtns}</div>
      <div class="hint-strip">${esc(REVISE_LEVELS[state.reviseLevel].desc)}。纠偏会自动记住，之后 AI 出题与写稿不再重复这个偏差。</div>
      <textarea id="revise-input" rows="2" placeholder="比如：这个角度太像教程了，换成随拍里我真实遇到的那件事"></textarea>
      <div class="form-actions"><button class="btn primary sm" data-action="revise-send" data-id="${id}">发送并只重算受影响部分 →</button></div>
    </div>
    ${chats.length ? `<div class="confirm-section"><div class="section-head"><h5>这条的纠偏记录</h5></div>
      <div class="chat-log compact">${chats.map(c => `<div class="msg ${c.role}"><div class="who">${c.role === 'user' ? '我' : 'AI'}</div>${nl2br(c.content)}</div>`).join('')}</div></div>` : ''}
  ` : `<div class="issue"><b>${t.draft_status === 'failed' ? '这条成稿没成功' : 'AI 正在写这条的完整方向与逐字稿'}</b>
      <p>${esc(t.draft_error || '不用你出题，稍等片刻或点下方「重新生成」即可。')}</p></div>`;

  openDrawer(`<div class="panel-head"><h2>${esc(t.title)}</h2><button class="close-btn" data-close>×</button></div>
    <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px">
      ${draftBadge(t)}<span class="tag purple">${esc(TOPIC_SOURCE_LABELS[t.source] || t.source)}</span>
      ${t.confirmed ? '<span class="tag green">已确认</span>' : ''}
      ${t.status === 'used' ? '<span class="tag blue">已转创作</span>' : ''}
      ${prefs.length ? `<span class="tag">已学纠偏 ${prefs.length} 条</span>` : ''}
      ${ready ? `<button class="btn sm ${t.confirmed ? '' : 'primary'}" data-action="confirm-topic" data-id="${id}">${t.confirmed ? '已确认 ✓' : '✓ 确认这条'}</button>` : ''}
    </div>
    ${t.note ? `<div class="topic-line"><b>备注</b>${esc(t.note)}</div>` : ''}
    ${body}
    <div class="form-actions" style="flex-wrap:wrap">
      ${t.status === 'used' ? `<button class="btn primary" data-action="open-project" data-id="${t.project_id}">继续跟 AI 改这条</button>`
        : `<button class="btn primary" data-action="start-topic" data-id="${id}">用这条开始创作 →</button>`}
      <button class="btn" data-action="redraft-topic" data-id="${id}">整条重新生成</button>
      <button class="btn" data-close>关闭</button>
    </div>`);
  if (ready) drawCover('topic', state.topicCover);
}

async function finishDrafts(silent = false) {
  if (draftLoopRunning) return;
  draftLoopRunning = true;
  try {
    for (let round = 0; round < 8; round++) {
      try {
        const r = await api('topics/draft-batch', { method: 'POST', body: JSON.stringify({}) });
        await load();
        if (!r.remaining) {
          if (!silent && r.done) toast(`已补齐 ${r.done} 条选题的完整成稿`);
          return;
        }
      } catch (e) { if (!silent) toast(e.message); return; }
    }
    if (!silent) toast('还有选题在排队，稍后再点「补齐全部成稿」');
  } finally { draftLoopRunning = false; }
}

function openHotDecisionModal(id, decision) {
  const item = (state.data.hotlist?.items || []).find(x => x.id === id);
  if (!item) return;
  const label = decision === 'pool' ? '入选题库' : decision === 'skip' ? '记一条「没跟」' : '标为仅参考';
  const hint = decision === 'pool' ? '这条会带着上面的真实落点与判断进选题库，确认后才开写。'
    : decision === 'skip' ? '写下为什么主动没碰，攒久了就是你的判断档案。'
    : '当传播案例或标题机制样本留着，不进正式选题。';
  openModal(`<div class="panel-head"><h2>${label}</h2><button class="close-btn" data-close>×</button></div>
    <div style="font-size:13px;margin-bottom:8px"><b>${esc(item.title)}</b></div>
    <p style="font-size:12px;color:var(--sub);margin:0 0 14px">${hint}</p>
    <div class="field"><label>${decision === 'skip' ? '为什么没跟（可选，建议写一句）' : '补充说明（可选）'}</label>
      <textarea id="hd-reason" rows="2" placeholder="${decision === 'skip' ? '比如：没有真实落点，硬蹭会变成通稿' : ''}"></textarea></div>
    <div class="form-actions"><button class="btn" data-close>取消</button><button class="btn primary" id="hd-save">确认</button></div>`);
  $('#hd-save').onclick = async () => {
    try {
      await api('hotlist/decision', { method: 'POST', body: JSON.stringify({ id, action: decision, reason: $('#hd-reason').value.trim() }) });
      closeModal(); await load(); toast(decision === 'pool' ? '已入选题库，可去「选题库」开始创作' : '已记录');
    } catch (e) { toast(e.message); }
  };
}

document.addEventListener('click', async (e) => {
  try {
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
  else if (action === 'fill') { closeDrawer(); openFillModal(id); }
  else if (action === 'fill-platform') {
    const first = state.data.contents.find(c => c.platform === id) || state.data.contents[0];
    openFillModal(first?.id);
  } else if (action === 'detail') await openDetail(id);
  else if (action === 'content-detail') openContentDrawer(id);
  else if (action === 'deep-diagnose') {
    el.disabled = true; const old = el.textContent; el.textContent = 'AI 复盘中…';
    await runDeepDiagnose(id, false);
    el.disabled = false; el.textContent = old;
  }
  else if (action === 'refresh-public') {
    el.disabled = true; const old = el.textContent; el.textContent = '抓取中…';
    try {
      const r = await api(`contents/${id}/refresh-public`, { method: 'POST', body: JSON.stringify({}) });
      await load();
      openContentDrawer(id);
      toast(r.autoSnapshot ? '已刷新公开数据并生成新快照' : '已刷新公开数据（未新增指标快照）');
      if (r.autoSnapshot) runDeepDiagnose(id, true);
    } catch (err) {
      toast(err.message);
      await load(); openContentDrawer(id);
    } finally { el.disabled = false; el.textContent = old; }
  }
  else if (action === 'set-ai-prefer') {
    const r = await api('settings', { method: 'PUT', body: JSON.stringify({ ai_prefer: id }) });
    await load();
    toast('模型优先级已设为：' + ({ auto: '自动', agnes: '优先 Agnes', spark: '优先 Spark' }[r.prefer] || r.prefer));
  }
  else if (action === 'save-isas-token') {
    const val = ($('#isas-token')?.value || '').trim();
    if (!val) { toast('先在输入框粘贴 Token 再点保存'); }
    else {
      await api('settings', { method: 'PUT', body: JSON.stringify({ isas_token: val }) });
      await load();
      toast('热榜 Token 已保存到数据库并立即生效，去「热榜观察」点刷新热榜试试');
    }
  }
  else if (action === 'bind-account') openBindAccountModal();
  else if (action === 'refresh-account') {
    el.disabled = true; const old = el.textContent; el.textContent = '抓取中…';
    try {
      const r = await api(`accounts/${id}/refresh`, { method: 'POST', body: JSON.stringify({}) });
      await load();
      toast(`已刷新：抓取 ${r.works} 条，新增 ${r.created}、刷新 ${r.refreshed}，近 1 周 ${r.snapshotted} 条生成快照`);
    } catch (err) { toast(err.message); await load(); }
    finally { el.disabled = false; el.textContent = old; }
  }
  else if (action === 'del-account') {
    if (confirm('解绑这个账号？已抓取的作品不会删除，只是不再自动刷新。')) {
      await api('accounts/' + id, { method: 'DELETE' });
      await load(); toast('已解绑账号');
    }
  }
  else if (action === 'toggle-account-works') {
    state.expandAccountWorks = state.expandAccountWorks || {};
    state.expandAccountWorks[id] = !state.expandAccountWorks[id];
    render();
  }
  else if (action === 'save-prevent') {
    const c = state.data.contents.find(x => x.id === id);
    const fix = c?.latest_report?.deep?.fixes?.[Number(el.dataset.index || 0)];
    if (!fix?.prevent) return toast('这条没有可沉淀的预防规则');
    try {
      await api('preferences', { method: 'POST', body: JSON.stringify({ scope: fix.scope || 'voice', rule: fix.prevent, origin: `深度复盘 · ${c.title}` }) });
      await load(); toast('已记入 AI 记忆，下次写稿前会自动检查');
    } catch (err) { toast(err.message); }
  }
  else if (action === 'mother-split') {
    el.disabled = true; const old = el.textContent; el.textContent = '母体裁变与成稿中…';
    try {
      const r = await api(`contents/${id}/mother-split`, { method: 'POST', body: JSON.stringify({}) });
      await load();
      toast(`已裂变 ${r.created.length} 条选题入选题库，${r.done} 条成稿已完成`);
    } catch (err) { toast(err.message); }
    finally { el.disabled = false; el.textContent = old; }
  }
  else if (action === 'save-transcript') {
    const text = $('#content-transcript')?.value.trim();
    try {
      await api('contents/' + id, { method: 'PATCH', body: JSON.stringify({ transcript: text }) });
      await load(); openContentDrawer(id);
      toast('文案已保存，开始 AI 深度复盘');
      await runDeepDiagnose(id, true);
      if (state.drawerContentId === id) openContentDrawer(id);
    } catch (err) { toast(err.message); }
  }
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
    if (!n) return;
    try {
      const r = await api('topics', { method: 'POST', body: JSON.stringify({
        title: n.text.slice(0, 60), source: n.kind === 'fact' ? 'material' : 'material',
        evidence: n.kind === 'fact' ? n.text : '', judgement: n.kind === 'idea' ? n.text : ''
      }) });
      await load(); toast('已进选题库，AI 正在补写方向与逐字稿');
      await finishDrafts(true); openTopicDrawer(r.id);
    } catch (err) { toast(err.message); }
  } else if (action === 'new-project') openNewProjectModal();
  else if (action === 'open-project') { state.pipelineProjectId = id; state.pipelineStage = currentProject()?.stage || 'topic'; state.cover = { title: '', subtitle: '', template: 'top', ratio: '3:4', showGuides: state.cover.showGuides !== false }; state.view = 'pipeline'; render(); }
  else if (action === 'del-project') { if (confirm('删除这个项目及全部对话与版本？')) { await api('projects/' + id, { method: 'DELETE' }); state.pipelineProjectId = null; await load(); toast('已删除'); } }
  else if (action === 'stage-tab') { state.pipelineStage = id; state.cover = { title: '', subtitle: '', template: state.cover.template || 'top', ratio: state.cover.ratio || '3:4', showGuides: state.cover.showGuides !== false }; const p = currentProject(); if (p) await api('projects/' + p.id, { method: 'PATCH', body: JSON.stringify({ stage: id }) }); render(); }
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
  } else if (action === 'ai-cover-bg') {
    const scope = el.dataset.scope || 'pipeline';
    const target = scope === 'pipeline' ? state.cover : state.topicCover;
    if (!target) return;
    const spec = getCoverSpec(scope);
    Object.assign(target, spec);
    const old = el.textContent; el.disabled = true; el.textContent = '生成底图中…（约 10–40 秒）';
    try {
      const r = await api('cover/generate', { method: 'POST', body: JSON.stringify({
        title: spec.title, subtitle: spec.subtitle, ratio: spec.ratio, template: spec.template
      }) });
      await window.CoverStudio.preloadBackground(r.image);
      target.bgImage = r.image;
      toast('底图已生成：' + (r.model || 'Agnes 图像模型') + '（免费），中文标题照常叠在上面');
      if (scope === 'pipeline') { render(); drawCover('pipeline', state.cover); }
      else { openTopicDrawer(target._tid); drawCover('topic', state.topicCover); }
    } catch (err) { toast('封面底图生成失败：' + (err?.message || String(err))); }
    finally { el.disabled = false; el.textContent = old; }
  } else if (action === 'clear-cover-bg') {
    const scope = el.dataset.scope || 'pipeline';
    const target = scope === 'pipeline' ? state.cover : state.topicCover;
    if (!target) return;
    Object.assign(target, getCoverSpec(scope));
    target.bgImage = '';
    if (scope === 'pipeline') { render(); drawCover('pipeline', state.cover); }
    else { openTopicDrawer(target._tid); drawCover('topic', state.topicCover); }
    toast('已清除底图，回到纯色模板');
  } else if (action === 'cover-tpl' || action === 'cover-size') {
    const scope = el.dataset.scope || 'pipeline';
    const target = scope === 'pipeline' ? state.cover : state.topicCover;
    if (action === 'cover-tpl') target.template = id;
    else {
      target.ratio = id;
      // 换比例后原模板不适用（如竖版上字下图 → 横版），自动切到该比例的默认模板
      if (!window.CoverStudio.templatesFor(id).some(t => t.key === target.template)) {
        target.template = window.CoverStudio.defaultTemplate(id);
      }
    }
    Object.assign(target, getCoverSpec(scope));
    if (scope === 'pipeline') render(); else openTopicDrawer(target._tid);
  } else if (action === 'toggle-cover-guides') {
    const scope = el.dataset.scope || 'pipeline';
    const target = scope === 'pipeline' ? state.cover : state.topicCover;
    if (!target) return;
    Object.assign(target, getCoverSpec(scope));
    target.showGuides = target.showGuides === false;
    if (scope === 'pipeline') render(); else openTopicDrawer(target._tid);
  } else if (action === 'download-cover') {
    const scope = el.dataset.scope || 'pipeline';
    const spec = getCoverSpec(scope);
    const canvas = $(`#cover-canvas-${scope}`);
    if (!canvas || !window.CoverStudio) return;
    // 导出前重绘一次、关掉安全区参考线；下载完再恢复预览（带参考线）
    if (spec.bgImage) await window.CoverStudio.preloadBackground(spec.bgImage);
    window.CoverStudio.render(canvas, { ...spec, guides: false });
    window.CoverStudio.download(canvas, '封面-' + spec.ratio.replace(':', 'x') + '.png');
    drawCover(scope, spec);
    toast('已下载 PNG（' + spec.ratio + '，不含安全区参考线）');
  } else if (action === 'save-cover-text') {
    const scope = el.dataset.scope || 'pipeline';
    const spec = getCoverSpec(scope);
    const line = coverLine(spec);
    if (scope === 'pipeline') {
      const p = currentProject();
      const before = coverFromData(p).title;
      await api('projects/' + p.id, { method: 'PATCH', body: JSON.stringify({ cover_texts: [line], cover_template: coverSafeTpl(spec.template, spec.ratio), cover_ratio: spec.ratio }) });
      if (spec.title !== before) await api('preferences', { method: 'POST', body: JSON.stringify({ scope: 'cover', rule: `封面文字用「${spec.title}」这类写法${before ? `，不要「${before}」` : ''}` }) });
      await load(); toast('封面文字已保存，AI 已记住这个改法');
    } else {
      const tid = state.topicCover._tid;
      const t = (state.data.topics || []).find(x => x.id === tid);
      const before = coverFromData(t).title;
      await api('topics/' + tid, { method: 'PATCH', body: JSON.stringify({
        cover_texts: [line, ...(state.topicCover.options || []).slice(1)],
        cover_template: coverSafeTpl(spec.template, spec.ratio), cover_ratio: spec.ratio,
        coverPatch: { before, after: spec.title }
      }) });
      await load(); openTopicDrawer(tid, true); toast('封面文字已保存，不重跑 AI');
    }
  } else if (action === 'apply-cover-opt') {
    const scope = el.dataset.scope || 'pipeline';
    const target = scope === 'pipeline' ? state.cover : state.topicCover;
    const opts = target.options || [];
    const parsed = parseCoverLine(opts[Number(id)] || '');
    if (parsed.title) target.title = parsed.title;
    if (parsed.subtitle) target.subtitle = parsed.subtitle;
    if (parsed.ratio && COVER_RATIOS.includes(parsed.ratio)) target.ratio = parsed.ratio;
    if (parsed.template) target.template = parsed.template;
    target.template = coverSafeTpl(target.template, target.ratio);
    if (scope === 'pipeline') render(); else openTopicDrawer(target._tid);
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
  } else if (action === 'topics-tab') { state.topicsTab = id; render(); }
  else if (action === 'topic-filter') { state.topicFilter = id; render(); }
  else if (action === 'topic-category') { state.topicCategory = id; render(); }
  else if (action === 'keyword-topics') openKeywordModal();
  else if (action === 'hot-platform') { state.hotPlatform = id; render(); }
  else if (action === 'add-topic') openAddTopicModal();
  else if (action === 'open-topic') openTopicDrawer(id);
  else if (action === 'confirm-topic') {
    await api(`topics/${id}`, { method: 'PATCH', body: JSON.stringify({ confirmed: 1 }) });
    await load(); openTopicDrawer(id); toast('已确认，可转创作或继续纠偏');
  }
  else if (action === 'topic-edit-text') {
    state.topicEditing = { tid: state.topicCover?._tid, field: el.dataset.field };
    openTopicDrawer(state.topicEditing.tid);
  }
  else if (action === 'topic-cancel-edit') {
    state.topicEditing = null; openTopicDrawer(state.topicCover?._tid);
  }
  else if (action === 'topic-save-text') {
    const tid = state.topicCover?._tid, field = el.dataset.field;
    const patch = field === 'title'
      ? { title: $('#te-title')?.value.trim(), evidence: $('#te-evidence')?.value.trim(), judgement: $('#te-judgement')?.value.trim() }
      : { angle: $('#te-angle')?.value.trim() };
    if (!Object.values(patch).some(Boolean)) return toast('内容不能为空');
    state.topicEditing = null;
    await api(`topics/${tid}`, { method: 'PATCH', body: JSON.stringify(patch) });
    await load(); openTopicDrawer(tid); toast('已保存，未重跑下游');
  }
  else if (action === 'edit-sentence') {
    const scope = el.dataset.scope || 'topic';
    const row = el.closest('.sentence-row');
    const original = row.querySelector('.sentence-txt')?.textContent || '';
    state.editingSentence = { scope, original, tid: scope === 'topic' ? state.topicCover?._tid : null };
    row.innerHTML = `<textarea class="sentence-input" rows="3">${esc(original)}</textarea>
      <div class="form-actions" style="margin-top:6px">
        <button class="btn sm" data-action="cancel-sentence">取消</button>
        <button class="btn primary sm" data-action="save-sentence">保存这一句</button>
      </div>`;
    row.querySelector('textarea')?.focus();
  }
  else if (action === 'cancel-sentence') {
    const scope = state.editingSentence?.scope || 'topic';
    if (scope === 'topic') openTopicDrawer(state.editingSentence?.tid); else render();
  }
  else if (action === 'save-sentence') {
    const ed = state.editingSentence;
    if (!ed) return;
    const replacement = el.closest('.sentence-row')?.querySelector('textarea')?.value.trim();
    if (!replacement) return toast('改后内容不能为空');
    if (replacement === ed.original) return toast('没有改动');
    if (ed.scope === 'topic') {
      await api(`topics/${ed.tid}`, { method: 'PATCH', body: JSON.stringify({ scriptPatch: { original: ed.original, replacement } }) });
      await load(); openTopicDrawer(ed.tid); toast('只改了这一句，AI 已记住这个改法');
    } else {
      const p = currentProject();
      const next = String(p.script || '').replace(ed.original, replacement);
      await api(`projects/${p.id}`, { method: 'PATCH', body: JSON.stringify({ script: next }) });
      await api('preferences', { method: 'POST', body: JSON.stringify({ scope: 'sentence', rule: ed.original, replacement }) });
      await load(); render(); toast('只改了这一句，AI 已记住这个改法');
    }
    state.editingSentence = null;
  }
  else if (action === 'revise-level') {
    const tid = state.topicCover?._tid;
    state.reviseLevel = id || 'angle';
    state.reviseLevelManual = true;
    const draftText = $('#revise-input')?.value || '';
    openTopicDrawer(tid);
    if (el.dataset.focus) { $('#revise-input').value = draftText; $('#revise-input').focus(); }
  }
  else if (action === 'revise-send') {
    const tid = id || state.topicCover?._tid;
    const message = $('#revise-input')?.value.trim();
    if (!message) return toast('说说哪里不对、想怎么改');
    const level = state.reviseLevelManual ? state.reviseLevel : guessReviseLevel(message);
    state.reviseLevel = level;
    el.disabled = true; const old = el.textContent; el.textContent = 'AI 从源头重算中…';
    try {
      const r = await api(`topics/${tid}/revise`, { method: 'POST', body: JSON.stringify({ level, message }) });
      await load(); openTopicDrawer(tid, true);
      toast(`从「${REVISE_LEVELS[level].label}」改起：${r.recomputed.join(' → ')}${r.summary ? '｜' + r.summary : ''}`);
    } catch (err) { toast(err.message); }
    finally { el.disabled = false; el.textContent = old; }
  }
  else if (action === 'add-pref') {
    const rule = $('#pref-rule')?.value.trim();
    if (!rule) return toast('先写一条规则');
    await api('preferences', { method: 'POST', body: JSON.stringify({ scope: $('#pref-scope')?.value || 'voice', rule }) });
    await load(); toast('已记住，下次 AI 自动遵守');
  }
  else if (action === 'del-pref') {
    await api('preferences/' + id, { method: 'DELETE' }); await load(); toast('已删除这条记忆');
  }
  else if (action === 'redraft-topic') {
    el.disabled = true; const old = el.textContent; el.textContent = 'AI 写作中…';
    try {
      await api(`topics/${id}/draft`, { method: 'POST', body: JSON.stringify({}) });
      await load(); openTopicDrawer(id, true); toast('已重新生成方向与逐字稿');
    } catch (err) { toast(err.message); }
    finally { el.disabled = false; el.textContent = old; }
  } else if (action === 'auto-topics' || action === 'draft-pending') {
    el.disabled = true; const old = el.textContent; el.textContent = action === 'auto-topics' ? 'AI 筛题中…' : '补齐成稿中…';
    try {
      if (action === 'auto-topics') {
        const r = await api('topics/auto', { method: 'POST', body: JSON.stringify({}) });
        await load(); toast(`已筛出 ${r.created} 条适合账号的选题，正在补写完整成稿`);
        await finishDrafts(true);
      } else await finishDrafts();
    } catch (err) { toast(err.message); }
    finally { el.disabled = false; el.textContent = old; }
  } else if (action === 'hot-decision') openHotDecisionModal(id, el.dataset.decision);
  else if (action === 'del-topic') { await api('topics/' + id, { method: 'DELETE' }); await load(); toast('已从选题库删除'); }
  else if (action === 'start-topic') {
    try {
      const r = await api(`topics/${id}/start`, { method: 'POST' });
      state.pipelineProjectId = r.projectId; state.pipelineStage = r.stage || 'script';
      state.cover = { title: '', subtitle: '', template: 'top', ratio: '3:4', showGuides: state.cover.showGuides !== false };
      await load(); state.view = 'pipeline'; render();
      toast(r.prefilled ? '方向与逐字稿已预填，直接念一遍或继续改' : '已进创作流水线');
    } catch (err) { toast(err.message); }
  } else if (action === 'refresh-hotlist' || action === 'screen-hotlist' || action === 'mother-topics') {
    const busy = action === 'refresh-hotlist' ? '拉取中…' : action === 'screen-hotlist' ? 'AI 筛选中…' : '裂变中…';
    el.disabled = true; const old = el.textContent; el.textContent = busy;
    try {
      if (action === 'refresh-hotlist') {
        await api('hotlist?refresh=1'); await load(); toast('热榜已更新');
      } else if (action === 'screen-hotlist') {
        const r = await api('hotlist/screen', { method: 'POST', body: JSON.stringify({}) });
        await load(); toast(`筛选 ${r.screened} 条，自动入选题库 ${r.added} 条${r.remaining ? `；还剩 ${r.remaining} 条待筛` : ''}`);
        await finishDrafts(true);
      } else {
        const r = await api('topics/mother', { method: 'POST', body: JSON.stringify({}) });
        await load(); toast(`已从母体裂变出 ${r.created.length} 个选题，正在补写完整成稿`);
        await finishDrafts(true);
      }
    } catch (err) { toast(err.message); }
    finally { el.disabled = false; el.textContent = old; }
  }
  } catch (err) {
    console.error('[action error]', err);
    toast('操作失败：' + (err?.message || String(err)));
  }
});

document.addEventListener('change', (e) => {
  if (e.target.id === 'filter-platform') { state.platformFilter = e.target.value; render(); }
  if (e.target.id === 'project-select') { state.pipelineProjectId = e.target.value; const p = currentProject(); state.pipelineStage = p?.stage || 'topic'; state.cover = { title: '', subtitle: '', template: 'top', ratio: '3:4', showGuides: state.cover.showGuides !== false }; render(); }
});
document.addEventListener('input', (e) => {
  if (e.target.id === 'cover-title-pipeline' || e.target.id === 'cover-subtitle-pipeline') {
    state.cover.title = $('#cover-title-pipeline')?.value || '';
    state.cover.subtitle = $('#cover-subtitle-pipeline')?.value || '';
    drawCover('pipeline', state.cover);
  } else if (e.target.id === 'cover-title-topic' || e.target.id === 'cover-subtitle-topic') {
    state.topicCover.title = $('#cover-title-topic')?.value || '';
    state.topicCover.subtitle = $('#cover-subtitle-topic')?.value || '';
    drawCover('topic', state.topicCover);
  }
});
document.addEventListener('keydown', (e) => {
  if (e.target.id === 'access-input' && e.key === 'Enter') $('#access-submit').click();
  if (e.target.id === 'chat-input' && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); $('[data-action="send-ai"]')?.click(); }
  if (e.target.id === 'revise-input' && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); $('[data-action="revise-send"]')?.click(); }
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
