// 数据年龄诊断引擎（纯规则、可配置、零模型成本）
// 口径：只跟「同平台 + 同数据年龄窗口」的历史基线比，不拿 1 小时数据跟 3 天比。

export const DEFAULT_CONFIG = {
  minBaselineSamples: 3,
  motherCompletionMultiplier: 1.5,
  bounce2sHighPct: 35,
  finish5sLowPct: 40,
  warmupWindows: { '0-2h': 120, '2-24h': 1440 }
};

export const WINDOW_LABELS = {
  '0-2h': '0–2 小时',
  '2-24h': '2–24 小时',
  '24h+': '24 小时以上'
};

export const FIELD_TYPES = {
  bounce2s: 'pct', finish5s: 'pct', completion: 'pct',
  economic_views_ratio: 'pct', avg_duration: 'sec'
};

export function getWindow(dataAgeMinutes, config = DEFAULT_CONFIG) {
  const w = config.warmupWindows || DEFAULT_CONFIG.warmupWindows;
  if (dataAgeMinutes <= w['0-2h']) return '0-2h';
  if (dataAgeMinutes <= w['2-24h']) return '2-24h';
  return '24h+';
}

export function formatDataAge(minutes) {
  if (minutes < 0) return '发布时间晚于回填时间（请检查）';
  if (minutes < 60) return `发布后 ${Math.round(minutes)} 分钟`;
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  if (h < 24) return m ? `发布后 ${h} 小时 ${m} 分` : `发布后 ${h} 小时`;
  const d = Math.floor(h / 24);
  return `发布后 ${d} 天 ${h % 24} 小时`;
}

export function median(values) {
  const nums = values.filter(v => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b);
  if (!nums.length) return null;
  const mid = Math.floor(nums.length / 2);
  return nums.length % 2 ? nums[mid] : (nums[mid - 1] + nums[mid]) / 2;
}

export function formatValue(value, key, fieldTypes = {}) {
  if (value === null || value === undefined) return '—';
  const type = fieldTypes[key] || FIELD_TYPES[key] || 'int';
  if (type === 'pct') return `${round(value, 1)}%`;
  if (type === 'sec') return `${round(value, 1)} 秒`;
  return Math.round(value).toLocaleString('zh-CN');
}

function round(n, digits = 1) {
  const p = Math.pow(10, digits);
  return Math.round(n * p) / p;
}

function compareLine(key, label, value, baseline, fieldTypes = {}) {
  if (value === null || value === undefined) return null;
  const isPct = (fieldTypes[key] || FIELD_TYPES[key] || 'int') === 'pct';
  let status = 'neutral';
  let deltaText = '';
  let delta = null;
  if (baseline !== null && baseline !== undefined) {
    if (isPct) {
      delta = round(value - baseline, 1);
      deltaText = delta === 0 ? '与基线持平' : `比基线${delta > 0 ? '高' : '低'} ${Math.abs(delta)} 个百分点`;
    } else {
      delta = baseline > 0 ? round(value / baseline, 2) : null;
      deltaText = delta === null ? '' : `为基线的 ${Math.round(delta * 100)}%`;
    }
  }
  return { key, label, value, baseline, display: formatValue(value, key, fieldTypes), baselineDisplay: formatValue(baseline, key, fieldTypes), deltaText, delta, status };
}

// 每个指标背后的「说明什么」——把数字翻译成因果，不靠空泛形容词
const METRIC_READING = {
  bounce2s: { good: '开头第一句把人接住了，划走的人比基线少', bad: '开头第一句没接住人，前两秒就大量划走', stage: '开头' },
  finish5s: { good: '前 5 秒信息密度够，人愿意继续听', bad: '前 5 秒没给到具体东西，人还没进内容就走', stage: '开头' },
  completion: { good: '中段节奏撑得住，结构没有明显断层', bad: '中段掉人，后半段留不住完整观看', stage: '中段' },
  avg_duration: { good: '停留够长，字数和深度层数匹配', bad: '停留偏短，内容密度或时长没对上', stage: '中段' },
  likes: { good: '观点/情绪被认可，有人愿意表态', bad: '没打到认同点，看完没有表态动作', stage: '价值' },
  favorites: { good: '有能截屏带走的东西，值得存下来', bad: '缺可复用的判断或做法，不值得收藏', stage: '价值' },
  comments: { good: '结尾认领到了同类，有人愿意开口', bad: '没给观众接话的口子，或结尾在收结论', stage: '收尾' },
  views: { good: '拿到更多推荐量，选题与冷启动都成立', bad: '推荐量没起来，先回头查选题和第一句', stage: '分发' },
  economic_views_ratio: { good: '推给的人更对，流量不是泛的', bad: '人群偏泛，看的人不是这条要找的人', stage: '分发' },
  followers_gained: { good: '账号价值立住了，看完愿意留下', bad: '单条看完即走，没让人记住「这个号是干嘛的」', stage: '涨粉' }
};

function deriveRate(numerators, denominator) {
  const num = numerators.reduce((s, v) => s + (typeof v === 'number' && Number.isFinite(v) ? v : 0), 0);
  if (typeof denominator !== 'number' || !Number.isFinite(denominator) || denominator <= 0) return null;
  const hasAny = numerators.some(v => typeof v === 'number' && Number.isFinite(v));
  return hasAny ? round(num / denominator * 100, 2) : null;
}

// 转化漏斗：每一步的「本条 / 基线 / 解读」，并找出最大异常环节
function buildFunnel(metrics, baseline) {
  const steps = [];
  const RATE_READING = {
    save_rate: { good: '给到了能带走的东西，值得存', bad: '没给到能截屏带走的东西' },
    comment_rate: { good: '结尾认领到了同类，有人接话', bad: '结尾没给观众接话的口子' },
    follow_rate: { good: '账号价值立住了，看完愿意留下', bad: '看完即走，没让人记住这个号' }
  };
  const push = (key, label, value, base, type = 'pct') => {
    if (value === null || value === undefined) return;
    const line = compareLine(key, label, value, base, { [key]: type });
    let status = 'neutral';
    if (base !== null && base !== undefined) {
      const d = value - base;
      if (Math.abs(d) >= (type === 'pct' ? 0.3 : 0.01)) status = d > 0 ? 'good' : 'bad';
    }
    const r = METRIC_READING[key] || RATE_READING[key];
    steps.push({
      key, label, value, baseline: base, display: line.display,
      baselineDisplay: line.baselineDisplay, deltaText: line.deltaText, status,
      reading: status === 'neutral' || !r ? '' : r[status]
    });
  };
  if (metrics.bounce2s !== undefined) {
    const b2 = 100 - metrics.bounce2s;
    const bb = baseline.bounce2s !== null && baseline.bounce2s !== undefined ? 100 - baseline.bounce2s : null;
    push('retain2s', '2s 留存', round(b2, 1), bb === null ? null : round(bb, 1));
  }
  push('finish5s', '5s 完播', metrics.finish5s, baseline.finish5s);
  push('completion', '完整完播', metrics.completion, baseline.completion);
  push('save_rate', '赞藏率', deriveRate([metrics.likes, metrics.favorites], metrics.views), deriveRate([baseline.likes, baseline.favorites], baseline.views));
  push('comment_rate', '评论率', deriveRate([metrics.comments], metrics.views), deriveRate([baseline.comments], baseline.views));
  push('follow_rate', '吸粉率', deriveRate([metrics.followers_gained], metrics.views), deriveRate([baseline.followers_gained], baseline.views));
  // 找最大流失环节：相对基线跌幅最大的 bad 节点
  let worst = null;
  for (const s of steps) {
    if (s.status !== 'bad' || s.baseline === null || s.baseline === undefined || s.baseline <= 0) continue;
    const drop = (s.baseline - s.value) / s.baseline;
    if (!worst || drop > worst.drop) worst = { step: s.label, key: s.key, drop: round(drop * 100, 1), display: s.display, baselineDisplay: s.baselineDisplay, reading: s.reading };
  }
  return { steps, worst };
}

// historicalMetrics: 同平台、同窗口、且早于本次回填的历史 metrics 数组
export function diagnose({ platform, metrics, dataAgeMinutes, historicalMetrics = [], fieldLabels = {}, fieldTypes = {}, config = DEFAULT_CONFIG }) {
  const cfg = { ...DEFAULT_CONFIG, ...(config || {}) };
  const window = getWindow(dataAgeMinutes, cfg);
  const baselineReady = historicalMetrics.length >= cfg.minBaselineSamples;
  const issues = [];
  const actions = [];
  const notes = [];

  const keys = Object.keys(metrics).filter(k => metrics[k] !== null && metrics[k] !== undefined);
  const baseline = {};
  for (const k of keys) {
    const vals = historicalMetrics.map(m => m[k]).filter(v => typeof v === 'number' && Number.isFinite(v));
    baseline[k] = vals.length >= cfg.minBaselineSamples ? median(vals) : null;
  }

  const labelOf = (key) => fieldLabels[key] || key;

  const comparisons = keys.map(k => {
    const line = compareLine(k, labelOf(k), metrics[k], baseline[k], fieldTypes);
    if (line && baseline[k] !== null) {
      // 高优指标：跳出率越低越好，其余越高越好
      const lowerIsBetter = ['bounce2s'].includes(k);
      const diff = lowerIsBetter ? baseline[k] - metrics[k] : metrics[k] - baseline[k];
      if (diff > 0) line.status = 'good';
      else if (diff < 0) line.status = 'bad';
    }
    return line;
  }).filter(Boolean);

  const b2 = metrics.bounce2s, f5 = metrics.finish5s, cr = metrics.completion;
  const views = metrics.views, likes = metrics.likes, favorites = metrics.favorites, comments = metrics.comments;
  const avg = metrics.avg_duration;

  // 开头异常在 0–2h 与 2–24h 都要复核：开头问题不会过了 2 小时就消失
  const checkOpening = () => {
    const b2Bad = baselineReady && baseline.bounce2s !== null
      ? b2 !== undefined && b2 > baseline.bounce2s + 2
      : b2 !== undefined && b2 > cfg.bounce2sHighPct;
    if (b2Bad) {
      const evidence = baseline.bounce2s !== null
        ? `2s 跳出 ${formatValue(b2, 'bounce2s')}，${compareLine('bounce2s', '', b2, baseline.bounce2s).deltaText}`
        : `2s 跳出 ${formatValue(b2, 'bounce2s')}，高于经验阈值 ${cfg.bounce2sHighPct}%`;
      issues.push({ title: '问题落在开头第一句', evidence, rule: '判据 4：第一句能不能把人接住' });
      actions.push('第一句压到 22 字内，直接扔判断或数字；别用需要解释的事实开场。');
    }
    const f5Bad = baselineReady && baseline.finish5s !== null
      ? f5 !== undefined && f5 < baseline.finish5s - 5
      : f5 !== undefined && f5 < cfg.finish5sLowPct;
    if (f5Bad) {
      const evidence = baseline.finish5s !== null
        ? `5s 完播 ${formatValue(f5, 'finish5s')}，${compareLine('finish5s', '', f5, baseline.finish5s).deltaText}`
        : `5s 完播 ${formatValue(f5, 'finish5s')}，低于经验阈值 ${cfg.finish5sLowPct}%`;
      issues.push({ title: '前 5 秒信息密度不够', evidence, rule: '判据 6：句子按呼吸断，不铺垫' });
      actions.push('第二句立刻给一个具体动作或数字，删掉所有铺垫句。');
    }
  };

  if (window === '0-2h') {
    notes.push('0–2 小时播放量低属正常，不据此判失败；本窗口只看开头留没留住人。');
    checkOpening();
    if (!issues.length && (b2 !== undefined || f5 !== undefined)) {
      issues.push({ title: '开头留住了人', evidence: '2s 跳出与 5s 完播未见异常，先别急着改开头。', rule: '0–2 小时窗口' });
    }
  } else if (window === '2-24h') {
    notes.push('2–24 小时看密度与「能带走的东西」，同时复核开头异常，暂不据此定性爆不爆。');
    checkOpening();
    if (baselineReady && baseline.completion !== null && cr !== undefined && cr < baseline.completion - 3) {
      issues.push({ title: '中段掉人', evidence: `完播率 ${formatValue(cr, 'completion')}，${compareLine('completion', '', cr, baseline.completion).deltaText}`, rule: '判据 5：每 30 秒得有新东西' });
      actions.push('每 30 秒补一个新东西：卡点、反例或别人拿不走的土味细节。');
    }
    if (baselineReady && baseline.avg_duration !== null && avg !== undefined && avg < baseline.avg_duration * 0.85) {
      issues.push({ title: '停留时长偏短', evidence: `平均播放时长 ${formatValue(avg, 'avg_duration')}，为基线的 ${Math.round(avg / baseline.avg_duration * 100)}%`, rule: '判据 2：按深度层数定字数' });
      actions.push('按深度层数定字数（30 秒 / 45–60 秒 / 90 秒 / 2–3 分钟），不按分钟灌字。');
    }
    if (baselineReady && baseline.likes !== null && views && likes !== undefined) {
      const eng = (likes + (favorites || 0)) / views;
      const baseEng = (baseline.likes + (baseline.favorites || 0)) / baseline.views;
      if (baseEng > 0 && eng < baseEng * 0.8) {
        issues.push({ title: '没给出能带走的东西', evidence: `赞藏率 ${round(eng * 100, 2)}%，低于基线 ${round(baseEng * 100, 2)}%`, rule: '判据 3：能带走的一条判断' });
        actions.push('补一句别人能截屏带走的判断，或一个真实的一级素材（数字 / 时间 / 地点 / 结果）。');
      }
    }
    if (baselineReady && baseline.comments !== null && comments !== undefined && comments < baseline.comments * 0.7) {
      issues.push({ title: '结尾没认领同类', evidence: `评论 ${formatValue(comments, 'comments')}，为基线的 ${Math.round(comments / baseline.comments * 100)}%`, rule: '判据 9：对观众说话' });
      actions.push('结尾一句认领「跟我一样……的人」，别写「点赞关注」。');
    }
    if (!issues.length) notes.push('本窗口各项未见明显短板，等 24 小时后再判断是否入母体。');
  } else {
    notes.push('24 小时以上按同平台同窗口基线判总量与互动，平台推流有偶然，不单条定生死。');
    if (baselineReady && baseline.views !== null && views !== undefined && views < baseline.views * 0.7) {
      issues.push({ title: '播放总量低于基线', evidence: `播放 ${formatValue(views, 'views')}，为基线的 ${Math.round(views / baseline.views * 100)}%`, rule: '回头查选题与第一句' });
      actions.push('回看选题是否落回真实一级素材；同一判断换第一句再试一次。');
    }
  }

  // 爆款母体判定（不只看播放量）
  let mother = { qualified: false, reason: '', criteria: '' };
  if (!baselineReady) {
    mother.reason = `基线样本不足（同平台同窗口当前 ${historicalMetrics.length} 条，需 ≥${cfg.minBaselineSamples} 条），暂不判母体。`;
  } else if (window !== '24h+') {
    mother.reason = '数据年龄未满 24 小时，暂不判母体；等次日回填一次再定。';
  } else if (baseline.completion === null || cr === undefined) {
    mother.reason = '缺少本条或基线的「完播率」，无法判定母体。';
  } else {
    const threshold = round(baseline.completion * cfg.motherCompletionMultiplier, 1);
    const b2Ok = (baseline.bounce2s === null || b2 === undefined) ? true : b2 <= baseline.bounce2s;
    const crOk = cr >= threshold;
    mother.criteria = `完播率 ≥ 基线 ${formatValue(baseline.completion, 'completion')} × ${cfg.motherCompletionMultiplier} = ${threshold}%，且 2s 跳出不高于基线`;
    mother.qualified = crOk && b2Ok;
    if (mother.qualified) {
      mother.reason = '够格入母体：存下卡点、第一句、判断句、一级素材与结构，按「同一判断换生活场景 / 补反例与边界 / 拆成系列」裂变 2–3 个新选题。';
    } else {
      mother.reason = !crOk
        ? `完播率 ${formatValue(cr, 'completion')} 未达母体线 ${threshold}%，不收进母体。`
        : `完播达标但 2s 跳出 ${formatValue(b2, 'bounce2s')} 高于基线 ${formatValue(baseline.bounce2s, 'bounce2s')}，靠推流偶然性大，暂不收进母体。`;
    }
  }

  if (!baselineReady) {
    notes.unshift(`基线样本不足（同平台同窗口 ${historicalMetrics.length} 条，需 ≥${cfg.minBaselineSamples} 条），本次仅作绝对值参考，不启用基线对比。`);
  }

  // 数据证据链：把每个偏离基线的指标翻译成「说明什么」
  const strengths = [], weaknesses = [];
  for (const c of comparisons) {
    const r = METRIC_READING[c.key];
    if (!r || c.status === 'neutral') continue;
    const item = {
      key: c.key, label: c.label, stage: r.stage, status: c.status,
      evidence: `${c.label} ${c.display}${c.deltaText ? '，' + c.deltaText : ''}`,
      reading: r[c.status]
    };
    (c.status === 'good' ? strengths : weaknesses).push(item);
  }
  const funnel = buildFunnel(metrics, baseline);
  if (baselineReady) {
    const derived = [
      { key: 'save_rate', label: '赞藏率', value: deriveRate([likes, favorites], views), base: deriveRate([baseline.likes, baseline.favorites], baseline.views), good: '给到了能带走的东西，值得存', bad: '没给到能截屏带走的东西' },
      { key: 'comment_rate', label: '评论率', value: deriveRate([comments], views), base: deriveRate([baseline.comments], baseline.views), good: '结尾认领到了同类，有人接话', bad: '结尾没给观众接话的口子' },
      { key: 'follow_rate', label: '吸粉率', value: deriveRate([metrics.followers_gained], views), base: deriveRate([baseline.followers_gained], baseline.views), good: '账号价值立住了，看完愿意留下', bad: '看完即走，没让人记住这个号' }
    ];
    for (const d of derived) {
      if (d.value === null || d.base === null || d.base <= 0) continue;
      const status = d.value > d.base ? 'good' : d.value < d.base ? 'bad' : 'neutral';
      if (status === 'neutral') continue;
      const item = { key: d.key, label: d.label, status, evidence: `${d.label} ${round(d.value, 2)}%（基线 ${round(d.base, 2)}%）`, reading: d[status] };
      (status === 'good' ? strengths : weaknesses).push(item);
    }
  }

  // 根因归并：按数据路径串起来，而不是各说各话
  const STAGE_OF = { bounce2s: '开头', finish5s: '开头', completion: '中段', avg_duration: '中段', likes: '价值', favorites: '价值', comments: '收尾', views: '分发', economic_views_ratio: '分发', followers_gained: '涨粉' };
  const rootCause = [];
  for (const w of weaknesses) {
    const chain = w.stage === '开头'
      ? `${w.evidence} → ${w.reading} → 后面内容再好也进不了更大推荐池`
      : w.stage === '中段'
        ? `${w.evidence} → ${w.reading} → 影响完播与后续分发`
        : w.stage === '价值'
          ? `${w.evidence} → ${w.reading} → 互动率压低，下一轮推荐受限`
          : `${w.evidence} → ${w.reading}`;
    rootCause.push({ stage: w.stage, title: w.label, evidence: w.evidence, chain });
  }
  if (baselineReady && funnel.worst && !rootCause.some(r => r.title === funnel.worst.step)) {
    rootCause.unshift({ stage: '最大流失', title: funnel.worst.step, evidence: `${funnel.worst.display}（基线 ${funnel.worst.baselineDisplay}）`, chain: `漏斗上跌幅最大的环节是「${funnel.worst.step}」，低于基线 ${funnel.worst.drop}% → ${funnel.worst.reading || '优先修这一环'}` });
  }

  // 母体裂变线索 + 未达标差距量化
  if (mother.qualified) {
    const strongKeys = strengths.map(s => s.key);
    const hints = [];
    if (strongKeys.includes('bounce2s') || strongKeys.includes('finish5s')) hints.push('第一句与开场节奏已验证有效：保留这个位置句和前 5 秒结构，换生活场景复用');
    if (strongKeys.includes('completion') || strongKeys.includes('avg_duration')) hints.push('中段结构撑得住：保留「事→因→理」骨架，换同一判断的另一件事重讲');
    if (strongKeys.includes('favorites') || strongKeys.includes('likes')) hints.push('可带走的东西被验证了：把这句判断抽出来，补一个反例或边界再裂变一条');
    hints.push('同一判断换生活场景 / 补反例与边界 / 拆成系列，裂变 2–3 条新选题');
    mother.splitHints = hints;
  } else if (baselineReady && baseline.completion !== null && cr !== undefined) {
    const threshold = round(baseline.completion * cfg.motherCompletionMultiplier, 1);
    const gap = round(Math.max(0, threshold - cr), 1);
    const b2gap = (baseline.bounce2s !== null && b2 !== undefined) ? round(Math.max(0, b2 - baseline.bounce2s), 1) : 0;
    mother.gap = `完播率还差 ${gap} 个百分点到母体线 ${threshold}%${b2gap > 0 ? `，2s 跳出还需降 ${b2gap} 个百分点` : ''}`;
  }

  const headline = issues.length
    ? `${formatDataAge(dataAgeMinutes)}｜${issues[0].title}`
    : `${formatDataAge(dataAgeMinutes)}｜未见明显硬伤`;

  return {
    platform,
    dataAgeMinutes: Math.round(dataAgeMinutes),
    dataAgeText: formatDataAge(dataAgeMinutes),
    window,
    windowLabel: WINDOW_LABELS[window],
    baselineSamples: historicalMetrics.length,
    baselineReady,
    headline,
    comparisons,
    issues,
    actions: actions.slice(0, 3),
    notes,
    funnel,
    strengths,
    weaknesses,
    rootCause,
    mother
  };
}
