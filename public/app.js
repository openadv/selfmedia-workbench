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
const toLocalInput = (iso) => {
  const d = iso ? new Date(iso) : new Date();
  const p = (x) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};
const unitOf = (type) => type === 'pct' ? '%' : type === 'sec' ? '秒' : '';
const formatMetric = (v, type) => v === null || v === undefined ? '—' : type === 'pct' ? `${Number(v).toFixed(1)}%` : type === 'sec' ? `${Number(v).toFixed(1)} 秒` : num(v);

const state = {
  accessCode: sessionStorage.getItem('wb_access_code') || '',
  data: null,
  view: 'overview',
  platformFilter: 'all'
};

const VIEW_TITLES = {
  overview: ['账号总览', '五平台数据手动回填，按「发布后几小时」诊断'],
  analysis: ['内容分析', '每期诊断报告与爆款母体判断'],
  calendar: ['工作日历', 'V2 接入：已发 / 待发 / 计划'],
  pipeline: ['创作流水线', 'V2 接入：选题 → 脚本方向 → 逐字稿 → 封面设计'],
  archive: ['素材与档案', 'V2 接入：生活素材本、语料库、一级素材台账'],
  settings: ['设置', '诊断阈值、五平台字段模板、账号总览数字'],
  today: ['今日', '待回填提醒与最近内容'],
  topics: ['选题', 'V2 接入：母体裂变 / 对话 / 热榜观察区'],
  materials: ['素材', 'V2 接入：语音随手记一句话素材'],
  mine: ['我的', '账号数据快照与诊断报告']
};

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
  clearTimeout(toast._t); toast._t = setTimeout(() => el.classList.add('hidden'), 2600);
}
function showGate() {
  $('#access-gate').classList.remove('hidden');
  $('#access-input').focus();
}
function closeModal() { $('#modal').classList.add('hidden'); }
function closeDrawer() { $('#drawer').classList.add('hidden'); }
function openModal(html) { $('#modal-panel').innerHTML = html; $('#modal').classList.remove('hidden'); }
function openDrawer(html) { $('#drawer-panel').innerHTML = html; $('#drawer').classList.remove('hidden'); }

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
  const typeOf = Object.fromEntries((state.data?.platforms || []).flatMap(p => p.fields.map(f => [f.key, f.type])));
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
      ? `<td class="title-cell">${esc(c.title)}</td><td>${shortTime(c.publish_at)}</td><td>${esc(age)}</td><td>${m.views !== undefined ? num(m.views) : '—'}</td><td>${status}</td>`
      : `<td class="title-cell">${esc(c.title)}</td><td>${esc(platformName[c.platform] || c.platform)}</td><td>${shortTime(c.publish_at)}</td><td>${esc(age)}</td><td>${m.views !== undefined ? num(m.views) : '—'}</td><td>${m.likes !== undefined ? num(m.likes) : '—'}</td><td>${m.completion !== undefined ? formatMetric(m.completion, 'pct') : '—'}</td><td>${status}</td>`;
    return `<tr data-content="${c.id}">${cells}</tr>`;
  }).join('');
  return `<div class="table-wrap"><table><thead>${head}</thead><tbody>${body}</tbody></table></div>`;
}

function renderOverview() {
  const { overview, contents } = state.data;
  const cards = overview.map(p => `<div class="platform-card">
    <div class="pname"><span>${esc(p.name)}</span><span class="tag">${p.content_count_30d} 条</span></div>
    <div class="pstats"><div><b>${num(p.followers)}</b>粉丝</div><div><b>${num(p.total_likes)}</b>获赞</div><div><b>${num(p.recent_30d_views)}</b>近30天播放</div></div>
    <div class="pfoot"><span>${p.last_filled_at ? '更新于 ' + shortTime(p.last_filled_at) : '暂无回填'}</span><button class="linkbtn" data-fill-platform="${p.id}">去回填</button></div>
  </div>`).join('');
  const filtered = state.platformFilter === 'all' ? contents : contents.filter(c => c.platform === state.platformFilter);
  const filter = `<select id="filter-platform" style="border:1px solid var(--line);border-radius:8px;padding:6px 10px;background:#fff">
    <option value="all" ${state.platformFilter === 'all' ? 'selected' : ''}>全部平台</option>
    ${overview.map(p => `<option value="${p.id}" ${state.platformFilter === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
  </select>`;
  return `<div class="platform-grid">${cards}</div>
    <div class="card"><div class="card-head"><h2>全平台作品</h2>${filter}</div>${contentRows(filtered)}</div>`;
}

function renderAnalysis() {
  const items = state.data.contents.filter(c => c.latest_report);
  if (!items.length) return '<div class="card"><div class="empty"><b>还没有诊断报告</b>在「回填数据」里填一次后台数字，报告会立刻生成。</div></div>';
  return items.map(c => `<div class="card"><div class="card-head"><h2>${esc(c.title)}</h2><button class="btn sm" data-detail="${c.id}">查看时间轴</button></div>${reportHtml(c.latest_report)}</div>`).join('');
}

function renderToday() {
  const items = state.data.contents;
  const pending = items.filter(c => !c.snapshot_count);
  const recent = items.slice(0, 6);
  return `<div class="card"><div class="card-head"><h2>待回填（${pending.length}）</h2><button class="btn sm primary" data-fill>去回填</button></div>
    ${pending.length ? contentRows(pending.slice(0, 5), { compact: true }) : '<div class="empty">全部已回填</div>'}</div>
    <div class="card"><div class="card-head"><h2>最近内容</h2></div>${contentRows(recent, { compact: true })}</div>`;
}

function renderMine() {
  const { overview, contents } = state.data;
  const cards = overview.map(p => `<div class="platform-card"><div class="pname">${esc(p.name)}</div>
    <div class="pstats"><div><b>${num(p.followers)}</b>粉丝</div><div><b>${num(p.recent_30d_views)}</b>30天播放</div></div></div>`).join('');
  const diagnosed = contents.filter(c => c.latest_report).slice(0, 3);
  return `<div class="platform-grid">${cards}</div>
    <div class="card"><div class="card-head"><h2>最近诊断</h2><button class="btn sm primary" data-fill>回填数据</button></div>
    ${diagnosed.length ? diagnosed.map(c => reportHtml(c.latest_report)).join('') : '<div class="empty">还没有诊断报告</div>'}</div>`;
}

function renderSettings() {
  const cfg = state.data.diagnoseConfig;
  const keyHints = 'views 播放量 · likes 点赞 · favorites 收藏 · comments 评论 · bounce2s 2s跳出率 · finish5s 5s完播率 · completion 完播率 · avg_duration 平均播放时长 · economic_views_ratio 经济播放占比 · followers_gained 吸粉量';
  const platformCards = state.data.platforms.map(p => `<div class="card">
    <div class="card-head"><h3>${esc(p.name)} · 字段模板（顺序即填写格子的顺序）</h3><span class="tag ${p.id === 'douyin' ? 'green' : 'amber'}">${p.id === 'douyin' ? '已按后台定稿' : '待照后台确认'}</span></div>
    <div class="form-grid">
      <div class="field"><label>当前粉丝数</label><input type="number" min="0" id="ov-followers-${p.id}" value="${p.followers}"></div>
      <div class="field"><label>当前获赞数</label><input type="number" min="0" id="ov-likes-${p.id}" value="${p.total_likes}"></div>
    </div>
    <div class="field" style="margin-top:12px"><label>字段模板：每行一条，格式 key|显示名|类型（int / pct / sec）</label>
      <textarea id="fields-${p.id}" rows="${Math.max(3, p.fields.length + 1)}">${esc(p.fields.map(f => `${f.key}|${f.label}|${f.type}`).join('\n'))}</textarea></div>
    <div style="font-size:11px;color:var(--muted);margin-top:5px">可用 key：${keyHints}</div>
    <div class="form-actions"><button class="btn sm" data-save-platform="${p.id}">保存 ${esc(p.name)}</button></div>
  </div>`).join('');
  return `<div class="card"><h3>诊断口径（做成配置项，攒够 5–10 条真实数据后再校准）</h3>
    <div class="form-grid">
      <div class="field"><label>启用基线所需同窗口样本数</label><input type="number" min="1" id="cfg-min" value="${cfg.minBaselineSamples}"></div>
      <div class="field"><label>入母体完播率倍率</label><input type="number" min="1" step="0.1" id="cfg-mother" value="${cfg.motherCompletionMultiplier}"></div>
      <div class="field"><label>2s 跳出经验高阈值（%）</label><input type="number" min="0" step="0.1" id="cfg-bounce" value="${cfg.bounce2sHighPct}"></div>
      <div class="field"><label>5s 完播经验低阈值（%）</label><input type="number" min="0" step="0.1" id="cfg-finish" value="${cfg.finish5sLowPct}"></div>
    </div>
    <div class="form-actions"><button class="btn primary sm" id="save-config">保存口径</button></div>
  </div>${platformCards}`;
}

const PLACEHOLDERS = {
  calendar: ['📅', '工作日历', 'V2 接入：月/周视图，标「已发 / 待发 / 计划」，定稿自动进待发日历。'],
  pipeline: ['✍️', '创作流水线', 'V2 接入：选题库 → 脚本方向 → 逐字稿 → 封面设计，每步双栏对话确认后推进。'],
  archive: ['🗂️', '素材与档案', 'V2 接入：生活素材本、语料库原文/改后文成对、一级素材台账、档案中心。'],
  topics: ['💡', '选题', 'V2 接入：母体裂变 / 对话选题 / 热榜观察区（ISAS 五家）。'],
  materials: ['📝', '素材', 'V2 接入：语音随手记一句话，带日期，补上档案「七点五 生活素材」。']
};

function render() {
  if (!state.data) return;
  const [title, sub] = VIEW_TITLES[state.view] || ['', ''];
  $('#page-title').textContent = title;
  $('#page-sub').textContent = sub;
  $$('#side-nav button').forEach(b => b.classList.toggle('active', b.dataset.view === state.view));
  $$('#bottom-nav button').forEach(b => b.classList.toggle('active', b.dataset.view === state.view));
  const root = $('#view-root');
  if (PLACEHOLDERS[state.view]) {
    const [icon, head, desc] = PLACEHOLDERS[state.view];
    root.innerHTML = `<div class="card placeholder"><div class="big">${icon}</div><b>${head}</b>${desc}</div>`;
    return;
  }
  root.innerHTML = ({ overview: renderOverview, analysis: renderAnalysis, settings: renderSettings, today: renderToday, mine: renderMine }[state.view] || renderOverview)();
}

function openAddModal() {
  const options = state.data.platforms.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('');
  openModal(`<div class="panel-head"><h2>新增定稿视频</h2><button class="close-btn" data-close>×</button></div>
    <div class="field"><label>标题</label><input id="new-title" placeholder="这条视频的标题"></div>
    <div class="form-grid" style="margin-top:12px">
      <div class="field"><label>平台</label><select id="new-platform">${options}</select></div>
      <div class="field"><label>发布时间（只填一次，之后回填自动沿用）</label><input id="new-publish" type="datetime-local" value="${toLocalInput()}"></div>
    </div>
    <div class="field" style="margin-top:12px"><label>备注（可选）</label><input id="new-note" placeholder="深度层数 / 对应选题"></div>
    <div class="form-actions"><button class="btn" data-close>取消</button><button class="btn primary" id="save-new">保存</button></div>`);
  $('#save-new').onclick = async () => {
    const title = $('#new-title').value.trim();
    if (!title) return toast('请填标题');
    try {
      await api('contents', {
        method: 'POST',
        body: JSON.stringify({ title, platform: $('#new-platform').value, publish_at: new Date($('#new-publish').value).toISOString(), note: $('#new-note').value })
      });
      closeModal(); await load(); toast('已保存，可以回填数据了');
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

function bindFill(contentId) {
  const content = state.data.contents.find(c => c.id === contentId);
  if (!content) return toast('找不到这条内容');
  const last = content.snapshots?.[content.snapshots.length - 1];
  openModal(fillFormHtml(content, last));
  $('#submit-fill').onclick = async () => {
    const metrics = {};
    $$('#modal [data-metric]').forEach(inp => { if (inp.value.trim() !== '') metrics[inp.dataset.metric] = Number(inp.value); });
    if (!Object.keys(metrics).length) return toast('至少填一个数字');
    try {
      const res = await api(`contents/${contentId}/snapshots`, { method: 'POST', body: JSON.stringify({ metrics }) });
      await load();
      openModal(`<div class="panel-head"><h2>诊断已生成</h2><button class="close-btn" data-close>×</button></div>
        <div style="font-size:13px;margin-bottom:12px"><b>${esc(content.title)}</b></div>
        ${reportHtml(res.report)}
        <div class="form-actions"><button class="btn" data-close>关闭</button><button class="btn primary" id="fill-again">再回填一次</button></div>`);
      $('#fill-again').onclick = () => bindFill(contentId);
      toast('已回填并生成诊断');
    } catch (e) { toast(e.message); }
  };
}

function openFillModal(preselectPlatform) {
  const items = state.data.contents;
  if (!items.length) return openAddModal();
  const options = items.map(c => `<option value="${c.id}" ${preselectPlatform && c.platform === preselectPlatform ? 'selected' : ''}>${esc(c.title)}（${esc(c.platform)}）</option>`).join('');
  openModal(`<div class="panel-head"><h2>选择要回填的视频</h2><button class="close-btn" data-close>×</button></div>
    <div class="field"><label>已定稿视频</label><select id="fill-content">${options}</select></div>
    <div class="form-actions"><button class="btn" data-close>取消</button><button class="btn primary" id="fill-next">下一步：填数字</button></div>`);
  $('#fill-next').onclick = () => bindFill($('#fill-content').value);
}

async function openContentDrawer(contentId) {
  const res = await api(`contents/${contentId}`);
  const c = res.content;
  const timeline = res.snapshots.length ? res.snapshots.map((s, i) => `<div class="timeline-item">
      <b>第 ${i + 1} 次回填 · ${fmtTime(s.filled_at)}</b>
      <div style="font-size:11px;color:var(--muted)">数据年龄 ${s.data_age_minutes} 分钟 · ${esc(s.window)}</div>
      ${reportHtml(s.report)}
    </div>`).join('') : '<div class="empty">还没有回填过</div>';
  openDrawer(`<div class="panel-head"><h2>${esc(c.title)}</h2><button class="close-btn" data-close>×</button></div>
    <div style="font-size:12px;color:var(--sub);margin-bottom:14px">${esc(c.platform)} · 发布于 ${fmtTime(c.publish_at)}${c.note ? ' · ' + esc(c.note) : ''}</div>
    <div class="form-actions" style="margin-top:0"><button class="btn sm primary" data-fill-one="${c.id}">回填 / 再填一次</button><button class="btn sm danger" data-del="${c.id}">删除</button></div>
    <h3 style="margin-top:18px;color:var(--sub)">数据时间轴与历次诊断</h3><div class="timeline">${timeline}</div>`);
  $('[data-fill-one]', $('#drawer-panel')).onclick = () => { closeDrawer(); bindFill(contentId); };
  $('[data-del]', $('#drawer-panel')).onclick = async () => {
    if (!confirm('确认删除这条内容及其所有回填数据和诊断报告？')) return;
    await api(`contents/${contentId}`, { method: 'DELETE' });
    closeDrawer(); await load(); toast('已删除');
  };
}

async function load() {
  state.data = await api('bootstrap');
  render();
}

document.addEventListener('click', async (e) => {
  const close = e.target.closest('[data-close]');
  if (close) { closeModal(); closeDrawer(); return; }
  const nav = e.target.closest('[data-view]');
  if (nav) { state.view = nav.dataset.view; render(); return; }
  if (e.target.id === 'btn-add') return openAddModal();
  if (e.target.id === 'btn-fill') return openFillModal();
  const fp = e.target.closest('[data-fill-platform]');
  if (fp) return openFillModal(fp.dataset.fillPlatform);
  const fill = e.target.closest('[data-fill]');
  if (fill) return openFillModal();
  const detail = e.target.closest('[data-detail]');
  if (detail) return openContentDrawer(detail.dataset.detail);
  const row = e.target.closest('tr[data-content]');
  if (row) return openContentDrawer(row.dataset.content);
  const sp = e.target.closest('[data-save-platform]');
  if (sp) {
    const id = sp.dataset.savePlatform;
    const fields = $('#fields-' + id).value.split('\n').map(l => l.trim()).filter(Boolean).map(l => {
      const [key, label, type] = l.split('|').map(x => (x || '').trim());
      return { key, label, type: type || 'int' };
    });
    try {
      await api(`platforms/${id}`, { method: 'PATCH', body: JSON.stringify({
        fields,
        followers: Number($('#ov-followers-' + id).value),
        total_likes: Number($('#ov-likes-' + id).value)
      }) });
      await load(); toast('已保存');
    } catch (err) { toast(err.message); }
  }
});

document.addEventListener('change', (e) => {
  if (e.target.id === 'filter-platform') { state.platformFilter = e.target.value; render(); }
});

document.addEventListener('click', async (e) => {
  if (e.target.id !== 'save-config') return;
  try {
    await api('settings', { method: 'PUT', body: JSON.stringify({ diagnose_config: {
      minBaselineSamples: Number($('#cfg-min').value),
      motherCompletionMultiplier: Number($('#cfg-mother').value),
      bounce2sHighPct: Number($('#cfg-bounce').value),
      finish5sLowPct: Number($('#cfg-finish').value)
    } }) });
    await load(); toast('诊断口径已保存');
  } catch (err) { toast(err.message); }
});

$('#access-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') $('#access-submit').click();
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
  } catch { $('#access-error').textContent = '口令不正确，再试一次'; }
};

(async () => {
  try { await load(); }
  catch (e) { if (e.message !== '需要访问口令') toast(e.message); }
})();
