// AI 深度复盘：把规则证据链 + 公开互动 + 账号内基线 + 对标样本 + 逐字稿/文案 一起交给模型，
// 输出「数据读数 / 为什么好 / 为什么不好 / 逐句批注 / 定点改法 / 下一条实验 / 预防规则 / 母体裂变」。
import { callAI } from './ai.js';

function parseObj(s) {
  if (s && typeof s === 'object') return s;
  try { return JSON.parse(s || '{}') || {}; } catch { return {}; }
}
const heat = (s) => (s.likes || 0) + (s.favorites || 0) * 2 + (s.comments || 0) * 3 + (s.shares || 0) * 4;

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

export function buildDeepContext({ content = {}, report = {}, metrics = {}, fieldLabels = {}, fieldTypes = {}, account = {}, accountMedian = null, accountSamples = 0, bench = [], teardown = null }) {
  const baseline = formatBaseline(report);
  const funnel = (report.funnel?.steps || []).map(s =>
    `- ${s.label}：${s.display}${s.baselineDisplay ? `（基线 ${s.baselineDisplay}，${s.deltaText}）` : ''}${s.reading ? ` → ${s.reading}` : ''}`
  ).join('\n');
  const strengths = (report.strengths || []).map(s => `- [${s.stage}] ${s.evidence} → ${s.reading}`).join('\n');
  const weaknesses = (report.weaknesses || []).map(w => `- [${w.stage}] ${w.evidence} → ${w.reading}`).join('\n');
  const rules = (report.rootCause || []).map(r => `- ${r.chain}`).join('\n');
  const motherRule = report.mother?.qualified
    ? `规则判定：够格入母体。${report.mother.criteria || ''}`
    : `规则判定：暂不入母体。${report.mother?.reason || ''}${report.mother?.gap ? '｜' + report.mother.gap : ''}`;
  const script = String(content.transcript || content.caption || '').trim();

  const pub = parseObj(content.public_stats);
  const pubBits = [];
  if (pub.views !== undefined) pubBits.push(`播放 ${pub.views}`);
  if (pub.likes !== undefined) pubBits.push(`点赞 ${pub.likes}`);
  if (pub.favorites !== undefined) pubBits.push(`收藏 ${pub.favorites}`);
  if (pub.comments !== undefined) pubBits.push(`评论 ${pub.comments}`);
  if (pub.shares !== undefined) pubBits.push(`转发 ${pub.shares}`);
  const likeN = Number(pub.likes) || 0;
  const ratios = likeN > 0 ? [
    pub.favorites !== undefined ? `收藏/点赞 ${(pub.favorites / likeN * 100).toFixed(1)}%` : '',
    pub.comments !== undefined ? `评论/点赞 ${(pub.comments / likeN * 100).toFixed(1)}%` : '',
    pub.shares !== undefined ? `转发/点赞 ${(pub.shares / likeN * 100).toFixed(1)}%` : ''
  ].filter(Boolean).join('｜') : '';

  const meta = parseObj(account.meta);
  const acctBits = [];
  if (account.nickname) acctBits.push(`账号：${account.nickname}`);
  if (meta.followers !== undefined) acctBits.push(`粉丝 ${meta.followers}`);
  if (meta.totalFavorited !== undefined) acctBits.push(`总获赞 ${meta.totalFavorited}`);
  if (meta.awemeCount !== undefined) acctBits.push(`作品 ${meta.awemeCount} 条`);
  if (accountMedian?.likes) acctBits.push(`账号内其他作品 ${accountSamples} 条，中位点赞 ${accountMedian.likes}`);

  const benchLines = (bench || []).slice(0, 6).map((b, i) =>
    `${i + 1}. ${b.title || '未命名'}${b.caption ? '｜' + b.caption.slice(0, 50) : ''}｜赞 ${b.s?.likes || 0} 藏 ${b.s?.favorites || 0} 评 ${b.s?.comments || 0} 转 ${b.s?.shares || 0}｜@${b.author || ''}`
  ).join('\n');

  const td = teardown || null;
  const tdLines = td ? [
    td.gist ? `在说什么：${td.gist}` : '',
    td.hook ? `开头钩子：${td.hook}` : '',
    Array.isArray(td.structure) && td.structure.length ? '结构：' + td.structure.map(x => typeof x === 'string' ? x : `${x.step || ''}${x.what ? '：' + x.what : ''}`).join(' → ') : '',
    td.emotion ? `情绪：${td.emotion}` : ''
  ].filter(Boolean).join('\n') : '';

  return `【这条视频】
标题：${content.title || '（未填）'}
平台：${content.platform || ''}｜发布时间：${content.publish_at || ''}｜数据年龄：${report.dataAgeText || '—'}（${report.windowLabel || ''}）
视频链接：${content.video_url || '（无）'}
备注：${content.note || '（无）'}
${content.caption ? `平台文案：${String(content.caption).slice(0, 300)}` : ''}

【公开互动数据（不用登录就能看到的）】
${pubBits.join(' · ') || '（没有抓到公开互动）'}${ratios ? `\n互动结构：${ratios}` : ''}

【账号背景】
${acctBits.join(' · ') || '（未绑定账号或没有账号资料）'}

【本条指标 vs 基线（同平台同窗口 ${report.baselineSamples || 0} 条｜口径 ${report.baselineScope === 'account' ? '账号内 ' + (report.accountSamples || 0) + ' 条其他作品中位数' : report.baselineScope === 'window' ? '同窗口历史' : '无'}）】
${formatMetricContext(metrics, baseline, fieldLabels, fieldTypes) || '（未回填后台数字：没有播放/完播/2s 跳出，只能用公开互动与文案判断）'}

【转化漏斗】
${funnel || '（数据不足，无法拆漏斗：不要假造漏斗数字）'}

【规则层识别出的强项】
${strengths || '（暂无明显强项）'}

【规则层识别出的短板】
${weaknesses || '（暂无明显短板）'}

【规则层因果链】
${rules || '（暂无）'}

【母体判定】
${motherRule}

【这条已做过的内容拆解（若有）】
${tdLines || '（还没拆解）'}

【同平台对标高互动样本（只作参照，能借结构不能借内容）】
${benchLines || '（暂无对标样本）'}

【这条视频实际讲了什么（文案 / 逐字稿）】
${script || '（尚未录入逐字稿或文案。诚实说明：没有逐字稿时只能定位到「开头 / 中段 / 结尾」这些位置，lineNotes 必须是空数组，不要编造具体句子。）'}`;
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
    const tags = ['强', '正常', '弱', '缺数据'];
    return {
      verdict: String(obj.verdict || '').trim(),
      dataRead: Array.isArray(obj.dataRead) ? obj.dataRead.map(x => ({
        metric: String(x?.metric || ''), value: String(x?.value || ''),
        baseline: String(x?.baseline || ''), reading: String(x?.reading || ''),
        tag: tags.includes(x?.tag) ? x.tag : '正常'
      })).filter(x => x.metric || x.reading) : [],
      whyGood: Array.isArray(obj.whyGood) ? obj.whyGood.map(x => ({
        evidence: String(x?.evidence || ''), why: String(x?.why || ''), keep: String(x?.keep || '')
      })).filter(x => x.evidence || x.why) : [],
      whyBad: Array.isArray(obj.whyBad) ? obj.whyBad.map(x => ({
        evidence: String(x?.evidence || ''), why: String(x?.why || ''), stage: String(x?.stage || '')
      })).filter(x => x.evidence || x.why) : [],
      lineNotes: Array.isArray(obj.lineNotes) ? obj.lineNotes.map(x => ({
        quote: String(x?.quote || ''), issue: String(x?.issue || ''), fix: String(x?.fix || '')
      })).filter(x => x.quote && (x.issue || x.fix)) : [],
      fixes: Array.isArray(obj.fixes) ? obj.fixes.map(x => ({
        evidence: String(x?.evidence || ''), cause: String(x?.cause || ''),
        locate: String(x?.locate || ''), rewrite: String(x?.rewrite || ''),
        prevent: String(x?.prevent || ''),
        scope: ['topic', 'angle', 'voice', 'cover'].includes(x?.scope) ? x.scope : 'voice'
      })).filter(x => x.cause || x.rewrite) : [],
      nextExperiments: Array.isArray(obj.nextExperiments) ? obj.nextExperiments.map(x => ({
        test: String(x?.test || ''), how: String(x?.how || ''), watch: String(x?.watch || '')
      })).filter(x => x.test || x.how) : [],
      mother: {
        qualified: Boolean(obj.mother?.qualified),
        reusable: Array.isArray(obj.mother?.reusable) ? obj.mother.reusable.map(String).filter(Boolean) : [],
        splits: Array.isArray(obj.mother?.splits) ? obj.mother.splits.map(x => ({
          title: String(x?.title || ''), evidence: String(x?.evidence || ''), judgement: String(x?.judgement || '')
        })).filter(x => x.title) : [],
        gap: String(obj.mother?.gap || '')
      },
      honestLimits: Array.isArray(obj.honestLimits) ? obj.honestLimits.map(String).filter(Boolean) : []
    };
  } catch {
    return null;
  }
}

export async function generateDeepDiagnose({ env, content, report, metrics, fieldLabels = {}, fieldTypes = {}, profile = {}, notes = [], prefs = [], account = {}, accountMedian = null, accountSamples = 0, bench = [], teardown = null }) {
  const context = buildDeepContext({ content, report, metrics, fieldLabels, fieldTypes, account, accountMedian, accountSamples, bench, teardown });
  const result = await callAI({
    env, stage: 'deep_diagnose', profile, notes, prefs,
    messages: [{
      role: 'user',
      content: context + `\n\n你是做过几百条口播的复盘搭档，不是安慰者，也不是运营黑话生成器。你要像一个真看过片子的编导：先看数据，再回到逐字稿里找出是哪一句、哪个动作造成了这个数据，然后给出能直接照做的改法。
只输出一个 JSON 对象，不要任何解释性前后缀：
{
  "verdict": "一句话定性：这条为什么好 / 为什么没跑起来。必须同时包含最关键的一组数据和它对应到内容里的原因（不超过 60 字）",
  "dataRead": [{"metric":"指标名（完播率/2s跳出/点赞/收藏/评论/播放…）","value":"这条的值","baseline":"基线值或「无基线」，没有就写—","reading":"这个数字说明观众做了什么（一句，别写套话）","tag":"强|正常|弱|缺数据"}],
  "whyGood": [{"evidence":"具体数据证据（带数字和基线对比）","why":"因果解释：这个数据说明观众接受了什么","keep":"下次要原样保留的一个具体动作"}],
  "whyBad": [{"evidence":"具体数据证据","why":"因果解释：这个数据差说明哪一步断了","stage":"开头|中段|价值|收尾|分发|涨粉"}],
  "lineNotes": [{"quote":"逐字稿原句（必须一字不改摘录）","issue":"这句具体的问题：假对比/抽象名词/书面语/没信息/像念稿/抢在观众之前下结论…","fix":"改成什么（保留说话人的口吻，不要洗成书面语）"}],
  "fixes": [{"evidence":"对应的数据","cause":"病因，说人话","locate":"定位到逐字稿里的哪一句（引用原句；没有逐字稿就写开头/中段/结尾）","rewrite":"直接可替换的改写示例","prevent":"一句话预防规则，能直接当下次写稿的检查项","scope":"topic|angle|voice|cover"}],
  "nextExperiments": [{"test":"下一条要验证什么","how":"具体怎么做（只改一个变量，其余照旧）","watch":"盯哪个指标、看到什么算验证成立"}],
  "mother": {"qualified":true或false,"reusable":["可复用的第一句/结构/判断句/一级素材"],"splits":[{"title":"裂变出的新选题","evidence":"对应哪条强数据与可复用点","judgement":"要逼出的判断"}],"gap":"不够格时写清差在哪"},
  "honestLimits": ["这条判断看不到的东西（没回填播放/完播、没逐字稿、平台分发偶然性…），最多 3 条，用大白话"]
}
铁律：
① 每个结论必须挂在具体数字或逐字稿原句上；没有数据支撑的推测不许写成结论，放进 honestLimits。
② dataRead 只列真的拿到的指标（含公开互动）；拿不到的标 tag=缺数据 并写「需要回填」；不许编造任何数字。
③ lineNotes 只在有逐字稿/文案时输出，quote 必须原文摘录，2–5 条，挑最影响留存或最像 AI 的句子；没有逐字稿就输出空数组。
④ fixes 至少 1 条、最多 4 条；必须是「改哪句 → 改成什么」，不许写「加强开头」「提升价值感」这类空话。
⑤ nextExperiments 给 2–3 条，每条只改一个变量，下一条视频就能验证。
⑥ 不许用「平台有偶然性」收口；可控的部分要讲透，不可控的放进 honestLimits。
⑦ 用户嫌诊断不智能通常是因为空话多：你写的每一句都要能让他指着屏幕说「对，就是这句」。`
    }]
  });
  const parsed = parseDeepReport(result.text);
  if (!parsed) throw new Error('AI 深度复盘输出解析失败，请重试');
  return parsed;
}
