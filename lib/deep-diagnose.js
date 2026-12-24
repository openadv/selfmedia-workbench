// AI 深度复盘：把规则证据链 + 逐字稿/文案 + 基线一起交给模型，
// 输出「为什么好 / 为什么不好 / 定位到句子的改法 / 预防规则 / 母体裂变」结构化报告。
import { callAI } from './ai.js';

export function formatMetricContext(metrics = {}, baseline = {}, fieldLabels = {}, fieldTypes = {}) {
  const keys = Array.from(new Set([...Object.keys(metrics), ...Object.keys(baseline)]));
  return keys.map(k => {
    const label = fieldLabels[k] || k;
    const type = fieldTypes[k] || 'int';
    const fmt = (v) => v === null || v === undefined ? '—' : type === 'pct' ? `${v}%` : type === 'sec' ? `${v} 秒` : String(v);
    const b = baseline[k];
    const diff = (metrics[k] !== undefined && b !== undefined && b !== null)
      ? (type === 'pct' ? `（比基线 ${metrics[k] - b > 0 ? '+' : ''}${(metrics[k] - b).toFixed(1)} 个百分点）` : `（为基线的 ${b > 0 ? Math.round(metrics[k] / b * 100) : '—'}%）`)
      : '';
    return `- ${label}：${fmt(metrics[k])}${b !== undefined ? `｜基线 ${fmt(b)}${diff}` : ''}`;
  }).join('\n');
}

export function formatBaseline(report = {}) {
  const out = {};
  for (const c of (report.comparisons || [])) {
    if (c.baseline !== null && c.baseline !== undefined) out[c.key] = c.baseline;
  }
  return out;
}

export function buildDeepContext({ content = {}, report = {}, metrics = {}, fieldLabels = {}, fieldTypes = {} }) {
  const baseline = formatBaseline(report);
  const funnel = (report.funnel?.steps || []).map(s =>
    `- ${s.label}：${s.display}${s.baselineDisplay ? `（基线 ${s.baselineDisplay}，${s.deltaText}）` : ''}${s.reading ? ` → ${s.reading}` : ''}`
  ).join('\n');
  const strengths = (report.strengths || []).map(s => `- [${s.stage}] ${s.evidence} → ${s.reading}`).join('\n');
  const weaknesses = (report.weaknesses || []).map(s => `- [${s.stage}] ${s.evidence} → ${s.reading}`).join('\n');
  const rules = (report.rootCause || []).map(r => `- ${r.chain}`).join('\n');
  const motherRule = report.mother?.qualified
    ? `规则判定：够格入母体。${report.mother.criteria || ''}`
    : `规则判定：暂不入母体。${report.mother?.reason || ''}${report.mother?.gap ? '｜' + report.mother.gap : ''}`;
  const script = String(content.transcript || content.caption || '').trim();
  return `【这条视频】
标题：${content.title || '（未填）'}
平台：${content.platform || ''}｜发布时间：${content.publish_at || ''}｜数据年龄：${report.dataAgeText || '—'}（${report.windowLabel || ''}）
视频链接：${content.video_url || '（无）'}
备注：${content.note || '（无）'}

【本条指标 vs 同平台同窗口基线（${report.baselineSamples || 0} 条样本）】
${formatMetricContext(metrics, baseline, fieldLabels, fieldTypes) || '（未回填数字）'}

【转化漏斗】
${funnel || '（数据不足，无法拆漏斗）'}

【规则层识别出的强项】
${strengths || '（暂无明显强项）'}

【规则层识别出的短板】
${weaknesses || '（暂无明显短板）'}

【规则层因果链】
${rules || '（暂无）'}

【母体判定】
${motherRule}

【这条视频实际讲了什么（文案 / 逐字稿）】
${script || '（尚未录入逐字稿或文案。诚实说明：没有逐字稿时只能定位到「开头 / 中段 / 结尾」这些位置，不要编造具体句子。）'}`;
}

export function parseDeepReport(text) {
  if (!text) return null;
  let s = String(text).trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  s = s.slice(start, end + 1);
  try {
    const obj = JSON.parse(s);
    if (!obj || typeof obj !== 'object') return null;
    return {
      verdict: String(obj.verdict || '').trim(),
      whyGood: Array.isArray(obj.whyGood) ? obj.whyGood.map(x => ({
        evidence: String(x?.evidence || ''), why: String(x?.why || ''), keep: String(x?.keep || '')
      })).filter(x => x.evidence || x.why) : [],
      whyBad: Array.isArray(obj.whyBad) ? obj.whyBad.map(x => ({
        evidence: String(x?.evidence || ''), why: String(x?.why || ''), stage: String(x?.stage || '')
      })).filter(x => x.evidence || x.why) : [],
      fixes: Array.isArray(obj.fixes) ? obj.fixes.map(x => ({
        evidence: String(x?.evidence || ''), cause: String(x?.cause || ''),
        locate: String(x?.locate || ''), rewrite: String(x?.rewrite || ''),
        prevent: String(x?.prevent || ''),
        scope: ['topic', 'angle', 'voice', 'cover'].includes(x?.scope) ? x.scope : 'voice'
      })).filter(x => x.cause || x.rewrite) : [],
      mother: {
        qualified: Boolean(obj.mother?.qualified),
        reusable: Array.isArray(obj.mother?.reusable) ? obj.mother.reusable.map(String).filter(Boolean) : [],
        splits: Array.isArray(obj.mother?.splits) ? obj.mother.splits.map(x => ({
          title: String(x?.title || ''), evidence: String(x?.evidence || ''), judgement: String(x?.judgement || '')
        })).filter(x => x.title) : [],
        gap: String(obj.mother?.gap || '')
      }
    };
  } catch {
    return null;
  }
}

export async function generateDeepDiagnose({ env, content, report, metrics, fieldLabels = {}, fieldTypes = {}, profile = {}, notes = [], prefs = [] }) {
  const context = buildDeepContext({ content, report, metrics, fieldLabels, fieldTypes });
  const result = await callAI({
    env, stage: 'deep_diagnose', profile, notes, prefs,
    messages: [{
      role: 'user',
      content: context + `\n\n你是复盘搭档，不是安慰者。严格按下面的要求，只输出一个 JSON 对象，不要任何解释性前后缀：
{
  "verdict": "一句话定性：这条为什么好 / 为什么没跑起来，必须带最关键的那组数据",
  "whyGood": [{"evidence":"具体数据证据（带数字和基线差值）","why":"因果解释：这个数据好说明观众接受了什么","keep":"下次要原样保留的一个具体动作"}],
  "whyBad": [{"evidence":"具体数据证据","why":"因果解释：这个数据差说明哪一步断了","stage":"开头|中段|价值|收尾|分发|涨粉"}],
  "fixes": [{"evidence":"对应的数据","cause":"病因，说人话","locate":"定位到逐字稿里的哪一句（尽量引用原句；没有逐字稿就写开头/中段/结尾）","rewrite":"直接可替换的改写示例，按使用者的口吻写，不许洗成书面语","prevent":"一句话预防规则，下次写稿前自动检查，避免同类问题再次出现","scope":"topic|angle|voice|cover"}],
  "mother": {"qualified":true或false,"reusable":["可复用的第一句/结构/判断句/一级素材"],"splits":[{"title":"裂变出的新选题","evidence":"对应哪条强数据与可复用点","judgement":"要逼出的判断"}],"gap":"不够格时写清差哪几个百分点、先改哪一步"}
}
铁律：①每个结论都必须挂在具体数字上，没有数据支撑的不要写。②fixes 必须具体到「改哪句 → 改成什么」，不许给「加强开头」这类空话。③prevent 要能当成下次写稿的检查规则直接用。④不许编造逐字稿里没有的句子；没拿到逐字稿就诚实按位置定位。⑤不许说「平台有偶然性」就收口，要把可控的部分讲透。`
    }]
  });
  const parsed = parseDeepReport(result.text);
  if (!parsed) throw new Error('AI 深度复盘输出解析失败，请重试');
  return parsed;
}
