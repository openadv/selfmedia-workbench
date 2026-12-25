import { callAI } from './ai.js';

// 四段标记比长 JSON 更稳：逐字稿常有换行与引号，免费闪模型也不容易破坏结构
const MARKS = ['【创作方向】', '【逐字稿】', '【审稿】', '【封面文字】'];
const REV_MARKS = {
  '【变更说明】': 'summary',
  '【选题】': 'title',
  '【真实落点】': 'evidence',
  '【要逼出的判断】': 'judgement',
  '【创作方向】': 'angle',
  '【逐字稿】': 'script',
  '【审稿】': 'review',
  '【封面文字】': 'cover'
};

function splitByMarks(text, markMap) {
  const positions = Object.keys(markMap)
    .map(m => ({ key: m, at: text.indexOf(m) }))
    .filter(x => x.at >= 0)
    .sort((a, b) => a.at - b.at);
  const out = {};
  for (let i = 0; i < positions.length; i++) {
    const cur = positions[i];
    const end = i + 1 < positions.length ? positions[i + 1].at : text.length;
    out[markMap[cur.key]] = text.slice(cur.at + cur.key.length, end).trim();
  }
  return out;
}

export function parseDraft(raw) {
  const text = String(raw || '').trim();
  const map = { '【创作方向】': 'angle', '【逐字稿】': 'script', '【审稿】': 'review', '【封面文字】': 'cover' };
  const out = splitByMarks(text, map);
  return out.script ? out : null;
}

// 源头纠偏：只输出受影响的段，按标记解析后由服务端决定写回哪些字段
export function parseRevision(raw) {
  const text = String(raw || '').trim();
  const out = splitByMarks(text, REV_MARKS);
  return out;
}

export function parseTopicList(raw) {
  const clean = String(raw || '').replace(/```(?:json)?/gi, '').trim();
  const start = clean.indexOf('['), end = clean.lastIndexOf(']');
  if (start === -1 || end <= start) return [];
  try {
    const arr = JSON.parse(clean.slice(start, end + 1));
    return Array.isArray(arr) ? arr.filter(x => x && typeof x === 'object' && String(x.title || '').trim()) : [];
  } catch { return []; }
}

// 关键词扒爆款：六段标记 → 结构化（结构拆解 + 原创选题/落点/判断/方向/逐字稿）
export function parseKeywordDraft(raw) {
  const marks = {
    '【爆款结构拆解】': 'structure',
    '【原创选题】': 'title',
    '【真实落点】': 'evidence',
    '【要逼出的判断】': 'judgement',
    '【创作方向】': 'angle',
    '【逐字稿】': 'script'
  };
  const out = splitByMarks(String(raw || '').trim(), marks);
  // 逐字稿是成稿的核心，没有就不算成功
  if (!out.script) return null;
  return out;
}

export function scriptStats(script) {
  const clean = String(script || '').replace(/\s+/g, '');
  const chars = clean.length;
  return { chars, seconds: Math.round(chars / 4.7) };
}

export function splitCoverOptions(cover) {
  return String(cover || '').split('\n').map(s => s.trim()).filter(Boolean).slice(0, 3);
}

const TEMPLATE_BY_NAME = {
  '上字下图': 'top', '底部横条': 'bar', '居中留白': 'center', '左文右图': 'left', '右文左图': 'right', '大字报': 'top',
  top: 'top', bar: 'bar', center: 'center', left: 'left', right: 'right', bold: 'top'
};
const RATIOS = ['3:4', '4:3', '9:16'];
export function defaultTemplateForRatio(ratio) {
  return ratio === '4:3' ? 'left' : 'top';
}
// 模板与画幅是否匹配：竖版用 top/bar，横版用 left/right，center 通用
export function templateFitsRatio(tpl, ratio) {
  if (!tpl) return false;
  if (tpl === 'center') return true;
  if (tpl === 'left' || tpl === 'right') return ratio === '4:3';
  if (tpl === 'top' || tpl === 'bar') return ratio !== '4:3';
  return false;
}

// 定稿封面「主标题｜副标题｜模板｜尺寸」
export function parseCoverSpec(line) {
  const parts = String(line || '').split(/[｜|]/).map(s => s.trim());
  const title = parts[0] || '';
  let subtitle = '', template = '', ratio = '';
  for (const p of parts.slice(1)) {
    if (!p) continue;
    if (RATIOS.includes(p)) ratio = p;
    else if (TEMPLATE_BY_NAME[p]) template = TEMPLATE_BY_NAME[p];
    else if (/^副标题[：:]/.test(p)) subtitle = p.replace(/^副标题[：:]/, '').trim();
    else if (!subtitle) subtitle = p;
  }
  const finalRatio = RATIOS.includes(ratio) ? ratio : '3:4';
  if (!template || !templateFitsRatio(template, finalRatio)) template = defaultTemplateForRatio(finalRatio);
  return { title, subtitle, template, ratio: finalRatio };
}

export function firstCover(coverTexts) {
  const arr = Array.isArray(coverTexts) ? coverTexts : (coverTexts ? [String(coverTexts)] : []);
  return { ...parseCoverSpec(arr[0] || ''), options: arr };
}

export function formatCoverSpec(spec) {
  const r = RATIOS.includes(spec.ratio) ? spec.ratio : '3:4';
  const t = TEMPLATE_BY_NAME[spec.template] && templateFitsRatio(TEMPLATE_BY_NAME[spec.template], r)
    ? TEMPLATE_BY_NAME[spec.template]
    : defaultTemplateForRatio(r);
  return [spec.title || '', spec.subtitle || '', t, r].join('｜');
}

// 局部改句：精确替换，绝不整篇重写；匹配不到就不动，避免误伤
export function patchSentence(script, original, replacement) {
  const src = String(script || '');
  const from = String(original || '').trim();
  const to = String(replacement || '').trim();
  if (!from || from === to) return { script: src, changed: false, matched: false };
  if (src.includes(from)) return { script: src.replace(from, to), changed: true, matched: true };
  const norm = (s) => String(s || '').replace(/\s+/g, '');
  const target = norm(from);
  const lines = src.split('\n');
  const idx = lines.findIndex(l => norm(l) === target || norm(l).includes(target));
  if (idx >= 0) {
    const updated = lines[idx].replace(from, to);
    lines[idx] = updated === lines[idx] ? to : updated;
    return { script: lines.join('\n'), changed: true, matched: true };
  }
  return { script: src, changed: false, matched: false };
}

const SCOPE_HINTS = {
  topic: '【变更范围】源头＝选题：重算选题、真实落点、判断、创作方向、逐字稿、审稿、封面文字。',
  angle: '【变更范围】源头＝创作方向：选题与真实落点保持不变，重算创作方向、逐字稿、审稿、封面文字。',
  voice: '【变更范围】源头＝说话方式：选题与创作方向保持不变，只重算逐字稿、审稿、封面文字。'
};

export async function generateTopicDraft({ env, topic, profile = {}, notes = [], prefs = [] }) {
  const user = `【选题】${topic.title}
【真实落点】${topic.evidence || '（未填，按判据用共同经验顶上，绝不许编独家经历）'}
【要逼出的判断】${topic.judgement || '（未填，从选题本身逼出一句自己的话）'}
【备注】${topic.note || ''}

请严格按四个标记分段输出，标记必须独占一行，标记之外不要任何说明文字。逐字稿部分只给可念的正文。`;
  const result = await callAI({ env, stage: 'draft', profile, notes, prefs, messages: [{ role: 'user', content: user }] });
  const parsed = parseDraft(result.text);
  if (!parsed) throw new Error('AI 未按要求输出完整四段，请点「重新生成」重试');
  const cover = parseCoverSpec(splitCoverOptions(parsed.cover)[0]);
  return {
    angle: parsed.angle,
    script: parsed.script,
    review: parsed.review,
    cover_texts: splitCoverOptions(parsed.cover),
    cover_template: cover.template || defaultTemplateForRatio(cover.ratio),
    cover_ratio: cover.ratio || '3:4',
    model: result.model
  };
}

// 源头对话纠偏：AI 只输出受影响的下游，服务端按 level 精确写回
export async function generateRevision({ env, topic, level, message, profile = {}, notes = [], prefs = [] }) {
  const user = `${SCOPE_HINTS[level] || SCOPE_HINTS.angle}
【当前选题】${topic.title}
【真实落点】${topic.evidence || '（无）'}
【要逼出的判断】${topic.judgement || '（无）'}
【当前创作方向】${topic.angle || '（无）'}
【当前逐字稿】${topic.script || '（无）'}
【当前封面文字】${(Array.isArray(topic.cover_texts) ? topic.cover_texts : []).join(' / ') || '（无）'}

【使用者的纠偏意见】
${message}

只输出【变更范围】里列出的标记段，未要求重算的部分一个字都不要输出。`;
  const result = await callAI({ env, stage: 'revise', profile, notes, prefs, messages: [{ role: 'user', content: user }] });
  const parsed = parseRevision(result.text);
  return { ...parsed, model: result.model };
}
