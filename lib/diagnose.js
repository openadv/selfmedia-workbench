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
  if (baseline !== null && baseline !== undefined) {
    if (isPct) {
      const diff = round(value - baseline, 1);
      deltaText = diff === 0 ? '与基线持平' : `比基线${diff > 0 ? '高' : '低'} ${Math.abs(diff)} 个百分点`;
    } else {
      const ratio = baseline > 0 ? round(value / baseline, 2) : null;
      deltaText = ratio === null ? '' : `为基线的 ${Math.round(ratio * 100)}%`;
    }
  }
  return { key, label, value, baseline, display: formatValue(value, key, fieldTypes), baselineDisplay: formatValue(baseline, key, fieldTypes), deltaText, status };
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
    mother
  };
}
