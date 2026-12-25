// 全自动创作流水线：一个选题进来，自己把「对标研究 → 方向 → 逐字稿 → 门槛审稿 → 打回重写 → 发布包」跑完，
// 只在「验收」这一步等人。每一步落库、可断点续跑（前端每次 tick 只推进一步，任何一次请求都不会超时）。

export const STAGES = ['gather', 'research', 'angle', 'script', 'critique', 'revise', 'package', 'done'];
export const STAGE_LABELS = {
  gather: '装配素材', research: '对标研究', angle: '定方向', script: '写逐字稿',
  critique: '门槛审稿', revise: '打回重写', package: '发布包', done: '待验收'
};
export const MAX_ROUNDS = 3; // 初稿 + 最多重写 2 次
export const PASS_SCORE = 75;

// ───────────────────────── 机器可判定的硬规则（不花模型调用，先筛一遍） ─────────────────────────
const BANNED = ['干货', '建议收藏', '记得收藏', '点赞关注', '点个赞', '希望对你有帮助', '今天给大家', '大家好我是', '大家好，我是', '家人们', '宝子们', '综上所述', '总而言之', '首先', '其次', '最后一点'];
const END_ASKS = ['点赞', '关注', '收藏', '转发', '三连', '评论区见'];

export function ruleCheck(script) {
  const text = String(script || '').trim();
  const plain = text.replace(/\s+/g, '');
  const chars = plain.length;
  const seconds = Math.round(chars / 4.7);
  const paras = text.split(/\n+/).map(s => s.trim()).filter(Boolean);
  const sentences = text.split(/[。！？!?…]+/).map(s => s.trim()).filter(Boolean);
  const first = sentences[0] || '';
  const last = paras[paras.length - 1] || '';
  const hasNumber = /\d|[一二三四五六七八九十百千万]+(?:块|元|天|年|个月|小时|分钟|次|条|个)/.test(text);
  const issues = [];
  if (chars < 120) issues.push({ code: 'too_short', msg: `全文只有 ${chars} 字（约 ${seconds} 秒），撑不起一条内容` });
  if (chars > 900) issues.push({ code: 'too_long', msg: `全文 ${chars} 字（约 ${seconds} 秒），口播太长，中段容易掉人` });
  // 第一句按「去掉空白与标点后的字数」算，口播里逗号停顿不占字数
  const firstLen = first.replace(/[\s，,、；;：:]/g, '').length;
  if (first && firstLen > 24) issues.push({ code: 'opening_long', msg: `第一句 ${firstLen} 字，超过 22–24 字，前 2 秒接不住人：「${first.slice(0, 30)}…」` });
  if (!hasNumber) issues.push({ code: 'no_l1', msg: '全文没有一处一级素材（数字 / 金额 / 时间 / 地点 / 具体结果）' });
  if (!/[我咱]/.test(text)) issues.push({ code: 'no_first_person', msg: '全文没有「我」，主语不是人' });
  const bannedHits = BANNED.filter(w => plain.includes(w));
  if (bannedHits.length) issues.push({ code: 'banned', msg: `出现禁用词：${bannedHits.join('、')}` });
  const tail = last.slice(-40);
  const endAsks = END_ASKS.filter(w => tail.includes(w));
  if (endAsks.length) issues.push({ code: 'ending_ask', msg: `结尾在要东西（${endAsks.join('/')}），判据⑨要求结尾是状态不是索取` });
  return { chars, seconds, paragraphs: paras.length, sentences: sentences.length, firstSentence: first, bannedHits, endAsks, hasNumber, issues };
}

function parseJsonLoose(text) {
  if (!text) return null;
  let s = String(text).trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(s.slice(a, b + 1)); } catch { return null; }
}

// ───────────────────────── gather：把上游各模块的资源装进上下文 ─────────────────────────
export async function gatherContext(db, topic) {
  const [noteRows, prefRows, benchRows, myRows, diagRows, contentRows] = await Promise.all([
    db.prepare('SELECT kind, text, source, used FROM notes ORDER BY used ASC, created_at DESC LIMIT 24').all(),
    db.prepare('SELECT scope, rule, replacement FROM preferences ORDER BY created_at DESC LIMIT 40').all(),
    db.prepare("SELECT c.title, c.caption, c.public_stats, c.publish_at, a.nickname FROM contents c JOIN accounts a ON a.id = c.account_id WHERE a.kind = 'benchmark' ORDER BY c.publish_at DESC LIMIT 40").all(),
    db.prepare("SELECT c.title, c.public_stats, c.publish_at FROM contents c JOIN accounts a ON a.id = c.account_id WHERE a.kind = 'mine' ORDER BY c.publish_at DESC LIMIT 30").all(),
    db.prepare('SELECT report_json FROM diagnoses ORDER BY created_at DESC LIMIT 12').all(),
    db.prepare("SELECT title FROM contents ORDER BY publish_at DESC LIMIT 15").all()
  ]);
  const noteList = (noteRows.results || []).map(n => `- [${n.kind === 'fact' ? '一级素材' : n.kind === 'life' ? '生活素材' : '想法'}] ${n.text}${n.source ? '（' + n.source + '）' : ''}`);
  const prefList = (prefRows.results || []).map(p => `- [${p.scope}] ${p.rule}${p.replacement ? ' → ' + p.replacement : ''}`);
  const heat = (s) => (s.likes || 0) + (s.favorites || 0) * 2 + (s.comments || 0) * 3 + (s.shares || 0) * 4;
  const bench = (benchRows.results || []).map(r => {
    let s = {}; try { s = JSON.parse(r.public_stats || '{}'); } catch {}
    return { title: r.title || '', caption: String(r.caption || '').slice(0, 80), author: r.nickname || '', s, heat: heat(s) };
  }).sort((a, b) => b.heat - a.heat).slice(0, 8);
  const mineStats = (myRows.results || []).map(r => { let s = {}; try { s = JSON.parse(r.public_stats || '{}'); } catch {} return { title: r.title, s }; });
  const withLikes = mineStats.map(x => x.s.likes).filter(v => typeof v === 'number' && v > 0).sort((a, b) => a - b);
  const myMedian = withLikes.length ? withLikes[Math.floor(withLikes.length / 2)] : null;
  const lessons = [];
  for (const d of (diagRows.results || [])) {
    try {
      const rep = JSON.parse(d.report_json || '{}');
      for (const st of (rep.strengths || []).slice(0, 2)) lessons.push(`优势：${st.evidence} → ${st.reading}`);
      for (const wk of (rep.weaknesses || []).slice(0, 2)) lessons.push(`短板：${wk.evidence} → ${wk.reading}`);
    } catch {}
  }
  const ctx = `【素材本（未用过的排前面）】
${noteList.join('\n') || '（暂无）'}
【我亲自纠正过的偏好】
${prefList.join('\n') || '（暂无）'}
【对标账号高互动样本（按互动排序）】
${bench.map((b, i) => `${i + 1}. ${b.title}${b.caption ? '｜' + b.caption : ''}｜赞${b.s.likes || 0} 藏${b.s.favorites || 0} 评${b.s.comments || 0}｜@${b.author}`).join('\n') || '（暂无：去「对标账号」添加并导入几条爆款链接）'}
【我账号的公开数据】中位点赞 ${myMedian ?? '—'}；近期作品：${mineStats.slice(0, 8).map(x => `${x.title}（赞${x.s.likes || 0}）`).join('、') || '（暂无）'}
【从我自己数据里学到的东西】
${lessons.slice(0, 6).join('\n') || '（暂无，等回填诊断）'}
【已发过、不要重复的题】
${(contentRows.results || []).map(c => c.title).join('、') || '（暂无）'}`;
  return { ctx, notes: noteRows.results || [], prefs: prefRows.results || [], hasBench: bench.length > 0, myMedian };
}

// 把 run 的状态推进一步。返回更新后的 run 对象（不负责写库，由调用方保存）。
export async function runStep({ db, env, callAI, topic, run, profile, notes, prefs }) {
  const state = run.state || {};
  state.artifacts = state.artifacts || {};
  state.log = state.log || [];
  const started = Date.now();
  const log = (stage, note, ok = true) => state.log.push({ stage, note, ok, ms: Date.now() - started, at: new Date().toISOString() });
  const topicCtx = `【选题】${topic.title}
【真实落点】${topic.evidence || '（未填）'}
【要逼出的判断】${topic.judgement || '（未填）'}
【备注】${topic.note || ''}
【类目】${topic.category || '未分类'}`;

  let stage = run.stage;
  try {
    if (stage === 'gather') {
      const g = await gatherContext(db, topic);
      state.artifacts.context = g.ctx;
      state.artifacts.gatheredAt = new Date().toISOString();
      log('gather', `素材 ${g.notes.length} 条 · 偏好 ${g.prefs.length} 条 · 对标样本 ${g.hasBench ? '有' : '无'}`);
      return { ...run, stage: 'research', status: 'running', state };
    }

    if (stage === 'research') {
      const r = await callAI({
        env, stage: 'research', profile, notes, prefs,
        messages: [{ role: 'user', content: `${topicCtx}\n\n${state.artifacts.context || ''}\n\n请做动笔前的对标研究，按【可借结构 / 我的差异 / 要避的坑】三段，200 字内。` }]
      });
      state.artifacts.research = r.text.trim();
      log('research', `用 ${r.model}${r.fallback ? '（已自动切换）' : ''}`);
      return { ...run, stage: 'angle', status: 'running', state };
    }

    if (stage === 'angle') {
      const r = await callAI({
        env, stage: 'angle', profile, notes, prefs,
        messages: [{
          role: 'user',
          content: `${topicCtx}\n\n${state.artifacts.context || ''}\n\n【对标研究】\n${state.artifacts.research || '（无）'}\n\n把这条选题收窄成一个能直接开写的方向：核心判断 / 三层（事→因→理）/ 第一句位置句 / 结构骨架 / 一级素材清单与出处。不要解释，直接给这五项。`
        }]
      });
      state.artifacts.angle = r.text.trim();
      log('angle', `用 ${r.model}${r.fallback ? '（已自动切换）' : ''}`);
      return { ...run, stage: 'script', status: 'running', state };
    }

    if (stage === 'script') {
      const r = await callAI({
        env, stage: 'pipeline_script', profile, notes, prefs,
        messages: [{
          role: 'user',
          content: `${topicCtx}\n\n${state.artifacts.context || ''}\n\n【已定方向】\n${state.artifacts.angle || '（无）'}\n\n按这个方向写一条能直接念的逐字稿。只输出正文，不要任何标题、字数统计或说明。`
        }]
      });
      state.artifacts.script = cleanScript(r.text);
      state.artifacts.scriptModel = r.model;
      log('script', `${state.artifacts.script.replace(/\s+/g, '').length} 字 · ${r.model}${r.fallback ? '（已自动切换）' : ''}`);
      return { ...run, stage: 'critique', status: 'running', state };
    }

    if (stage === 'critique') {
      const rules = ruleCheck(state.artifacts.script);
      const r = await callAI({
        env, stage: 'critique', profile, notes, prefs,
        messages: [{
          role: 'user',
          content: `${topicCtx}\n\n【逐字稿】\n${state.artifacts.script}\n\n【机器预检发现的问题】\n${rules.issues.map(i => '- ' + i.msg).join('\n') || '（无）'}\n\n逐条判三道门槛与九条软检查，只判不改，按约定 JSON 输出。`
        }]
      });
      const judged = parseJsonLoose(r.text) || {};
      const gates = judged.gates || {};
      const gatePass = ['action', 'takeaway', 'unique'].every(k => gates[k]?.pass === true);
      const score = Number(judged.score) || 0;
      const ruleBlocks = rules.issues.filter(i => ['too_short', 'no_l1', 'banned', 'ending_ask', 'opening_long'].includes(i.code));
      const pass = gatePass && score >= PASS_SCORE && ruleBlocks.length === 0;
      state.artifacts.critique = {
        pass, score, summary: String(judged.summary || '').trim(),
        gates, checks: Array.isArray(judged.checks) ? judged.checks : [],
        verdicts: Array.isArray(judged.verdicts) ? judged.verdicts : [],
        rules, round: run.round, at: new Date().toISOString()
      };
      state.artifacts.history = state.artifacts.history || [];
      state.artifacts.history.push({ round: run.round, score, pass, script: state.artifacts.script });
      log('critique', `第 ${run.round} 轮：${pass ? '通过' : '未过'}（${score} 分，门槛${gatePass ? '过' : '未过'}，硬规则问题 ${ruleBlocks.length} 条）`, pass);
      // 过了，或已经用完重写次数 → 去发布包；否则打回重写
      if (pass) return { ...run, stage: 'package', status: 'running', state };
      if (run.round >= MAX_ROUNDS) {
        log('critique', `已重写 ${run.round - 1} 次仍未达线，按当前最佳版本交验收`, false);
        return { ...run, stage: 'package', status: 'running', state };
      }
      return { ...run, stage: 'revise', status: 'running', state };
    }

    if (stage === 'revise') {
      const c = state.artifacts.critique || {};
      const issues = [
        ...(c.rules?.issues || []).map(i => '- ' + i.msg),
        ...(c.verdicts || []).map(v => `- 原句「${v.quote || ''}」→ ${v.why || ''}（方向：${v.direction || ''}）`),
        ...(c.checks || []).filter(k => k.pass === false).map(k => `- ${k.name || ''}：${k.evidence || ''} → ${k.fix || ''}`)
      ];
      const r = await callAI({
        env, stage: 'revise', profile, notes, prefs,
        messages: [{
          role: 'user',
          content: `${topicCtx}\n\n【当前逐字稿】\n${state.artifacts.script}\n\n【审稿意见（必须逐条改掉，没点到的部分保持原样）】\n${issues.join('\n') || '- 提升第一句与素材具体度'}\n\n${run.feedback ? `【使用者打回意见（最高优先级）】\n${run.feedback}\n\n` : ''}【变更范围】源头＝说话方式：只重算【逐字稿】与【审稿】。\n\n只输出【逐字稿】正文，不要其他任何文字。`
        }]
      });
      const next = cleanScript(r.text);
      if (!next) throw new Error('重写没有返回逐字稿');
      state.artifacts.script = next;
      state.artifacts.history.push({ round: run.round + 1, script: next, revisedFrom: issues.length });
      log('revise', `第 ${run.round} 轮意见 ${issues.length} 条 → 重写 ${next.replace(/\s+/g, '').length} 字 · ${r.model}`);
      return { ...run, stage: 'critique', round: run.round + 1, feedback: '', status: 'running', state };
    }

    if (stage === 'package') {
      const rules = ruleCheck(state.artifacts.script);
      const r = await callAI({
        env, stage: 'package', profile, notes, prefs,
        messages: [{
          role: 'user',
          content: `${topicCtx}\n\n【逐字稿】\n${state.artifacts.script}\n\n【已定方向】\n${state.artifacts.angle || '（无）'}\n\n产出发布包，按约定 JSON 输出。`
        }]
      });
      const pk = parseJsonLoose(r.text) || {};
      state.artifacts.package = {
        titles: Array.isArray(pk.titles) ? pk.titles.filter(Boolean).slice(0, 3) : [],
        summary: String(pk.summary || ''),
        tags: Array.isArray(pk.tags) ? pk.tags.filter(Boolean).slice(0, 5) : [],
        pinned_comment: String(pk.pinned_comment || ''),
        publish_time_hint: String(pk.publish_time_hint || ''),
        cover_notes: String(pk.cover_notes || '')
      };
      state.artifacts.finalCheck = rules;
      state.artifacts.score = state.artifacts.critique?.score || 0;
      log('package', `标题 ${state.artifacts.package.titles.length} 个 · 标签 ${state.artifacts.package.tags.length} 个`);
      return { ...run, stage: 'done', status: 'awaiting_review', state, finished_at: new Date().toISOString() };
    }

    // 兜底：stage 不认识就当待验收
    return { ...run, stage: 'done', status: 'awaiting_review', state };
  } catch (e) {
    log(stage, String(e?.message || e).slice(0, 240), false);
    return { ...run, status: 'failed', state };
  }
}

// 模型有时会带「字数统计 / 自检表 / 说明」进来，砍掉非正文部分
export function cleanScript(raw) {
  let s = String(raw || '').trim();
  s = s.replace(/^【逐字稿】\s*/, '');
  const cut = s.search(/\n+\s*(?:【?(?:字数|预计时长|预计|自检|说明|备注))/);
  if (cut > 20) s = s.slice(0, cut);
  return s.replace(/^```[a-z]*\n?|```$/gim, '').trim();
}

// 验收通过后写回选题
export function buildApprovedTopic(run, topic) {
  const a = run.state?.artifacts || {};
  return {
    angle: a.angle || '',
    script: a.script || '',
    review: a.critique ? JSON.stringify(a.critique) : '',
    score: a.score || 0
  };
}
