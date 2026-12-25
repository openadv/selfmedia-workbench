// 爆款拆解：输入一条视频的标题/文案/（可选）逐字稿 + 公开互动数据，输出结构化拆解，
// 让「不知道它到底说了什么」变成「它靠什么被记住、我能拿走哪一层结构」。
import { callAI } from './ai.js';

export function buildTeardownContext({ content = {}, stats = {}, account = {}, median = null } = {}) {
  const text = String(content.transcript || '').trim();
  const caption = String(content.caption || '').trim();
  const tags = Array.isArray(content.hashtags) ? content.hashtags.join(' ') : '';
  const s = stats || content.public_stats || {};
  const ratio = s.likes ? `收藏/点赞 ${(100 * (s.favorites || 0) / s.likes).toFixed(1)}%｜评论/点赞 ${(100 * (s.comments || 0) / s.likes).toFixed(2)}%｜转发/点赞 ${(100 * (s.shares || 0) / s.likes).toFixed(2)}%` : '';
  const med = median && median.likes ? `｜同账号点赞中位数 ${Math.round(median.likes).toLocaleString('zh-CN')}` : '';
  return `【要拆解的视频】
标题/文案：${content.title || '（无）'}
【完整文案】
${caption || '（无）'}
【话题标签】${tags || '（无）'}
【口播逐字稿】
${text || '（尚未拿到逐字稿：只能依据标题、文案与互动结构推断，推断不到的地方写「需看原视频确认」，不许编造具体台词）'}
【公开数据】
点赞 ${s.likes ?? '—'}｜收藏 ${s.favorites ?? '—'}｜评论 ${s.comments ?? '—'}｜转发 ${s.shares ?? '—'}${med}
${ratio ? `【互动结构】${ratio}` : ''}
【所属账号】${account.nickname || content.author || '（未知）'}${account.kind === 'benchmark' ? '（对标账号）' : '（我的账号）'}
发布时间：${String(content.publish_at || '').slice(0, 10)}`;
}

export function parseTeardown(text) {
  if (!text) return null;
  let s = String(text).trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try {
    const o = JSON.parse(s.slice(a, b + 1));
    if (!o || typeof o !== 'object') return null;
    const arr = (v) => (Array.isArray(v) ? v.map(x => (typeof x === 'string' ? { text: x } : x)).filter(x => x && (x.text || x.title)) : []);
    return {
      gist: String(o.gist || '').trim(),
      hook: String(o.hook || '').trim(),
      structure: arr(o.structure).map(x => ({ step: String(x.step || x.title || ''), what: String(x.what || x.text || '') })),
      emotion: String(o.emotion || '').trim(),
      mechanism: arr(o.mechanism).map(x => String(x.text || x.title || '')),
      takeaways: arr(o.takeaways).map(x => String(x.text || x.title || '')),
      notCopy: arr(o.notCopy).map(x => String(x.text || x.title || '')),
      angles: arr(o.angles).map(x => ({ title: String(x.title || x.text || ''), evidence: String(x.evidence || ''), judgement: String(x.judgement || '') })),
      confidence: String(o.confidence || '').trim()
    };
  } catch { return null; }
}

export async function generateTeardown({ env, content, stats, account, median, profile = {}, notes = [], prefs = [] }) {
  const ctx = buildTeardownContext({ content, stats, account, median });
  const result = await callAI({
    env, stage: 'teardown', profile, notes, prefs,
    messages: [{
      role: 'user',
      content: ctx + `\n\n把这条内容拆成「我能拿走的结构」。只输出一个 JSON 对象，不要解释、不要代码围栏：
{
  "gist": "这条到底在说什么、对谁说的（60 字内）",
  "hook": "开头第一句/第一画面用了什么钩子（没有原文就按标题与文案推断并注明「推断」）",
  "structure": [{"step":"第 1 段 / 第 2 段…","what":"这一段承担什么作用（抛问题/给反例/给结论…）"}],
  "emotion": "它戳的是哪种情绪或身份认同",
  "mechanism": ["能被复用的机制，例如：先否定常识再给做法 / 用具体数字开头 / 结尾把选择权交给观众"],
  "takeaways": ["我能直接拿走的一招（具体到写稿动作）"],
  "notCopy": ["不能照搬的部分（别人的经历、别人的身份、别人的独家素材）"],
  "angles": [{"title":"落回我账号的选题","evidence":"用我素材本里哪条或哪类共同经验","judgement":"要逼出的一句我自己的判断"}],
  "confidence": "high / medium / low —— 取决于有没有逐字稿"
}
铁律：不许编造视频里没出现过的台词；没有逐字稿时 confidence 必须是 low 或 medium；angles 至少 2 条，必须落回我的定位（生活随拍感悟 / 我是如何做自媒体），不能照抄别人的题。`
    }]
  });
  const parsed = parseTeardown(result.text);
  if (!parsed) throw new Error('AI 拆解输出解析失败，请重试');
  parsed.model = result.model;
  return parsed;
}
