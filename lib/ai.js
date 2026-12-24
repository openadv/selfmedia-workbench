// 内置判据内核（源自 openadv/selfmedia 的 koubo-live skill，可在档案中心覆盖）
export const BUILTIN_CRITERIA = `# 口播活人感判据（内核）

## 铁律
1. 素材分三级：一级=数字、金额、时间、地点、具体结果，只能来自本人真实经历，绝不许编；二级=人人遇得到的通用场景，可用本人视角写，不许加独家细节；三级=看法和感受，不许写成有画面的独家经历。一条稿至少一处一级素材。
2. 三道门槛不过不许交：有动作（我做了什么，不是我想了什么）、有能带走的东西（一个做法/一句话/一个数/一个词）、有一句别人说不出来的话（把「我」换成同行还成立吗）。
3. 九条软检查逐条修：①第一句交代「我在什么位置」（诉求/怀疑/数字/痛点，不报幕不铺垫）②主语是人不是事 ③有具体的数或动作 ④有不确定（不许全篇笃定）⑤露弱点 ⑥句子会断、句尾有语气词 ⑦有一句只有他会说的话（语言指纹）⑧结尾是状态不是结论 ⑨对观众说话（称呼+认领同类+邀请，不是索取点赞关注）。
4. 去 AI 味：假对比、排比三连、总结收尾、抽象名词、书面连接词，一个不留。
5. 动笔前读原文语料，写完把第一段跟原文并排看；写之前读两篇原文，看不出是一个人写的就重写。
6. 两类稿都不许升华：有事型交付东西不交付情绪；闲话型交付一个平的态度不交付感悟。
7. 不许默认讲账号、讲数据、讲怎么涨粉；不许抢话，对方递什么话头就顺着讲。
8. 默认有事型（我遇到一件事→卡住→我做了什么→结果→这个东西给你），闲话型偶尔为之（看见一件事→有点想法→说说）。

## 缺素材时的正确动作
- 缺具体事件就不写它，往回收一格用共同经验顶上；不许停下要资料，不许编独家细节。
- 缺一个能交付的东西，给三个独立成立的版本让用户挑。
- 一条稿最多问一次，问两次以上就是没写好。
- 交付时稿子在前，说明不超过五行；附字数与预计秒数（每秒 4.7 字）、一级素材出处、需确认处、自检结果。

## 交付格式
全文按口播断句排，一段一句或两句。不要「今天给大家拆解一下」「一定收藏起来」「希望对你有帮助」这类教学腔与总结收尾。`;

export const DEFAULT_PROFILE = {
  criteria: BUILTIN_CRITERIA,
  about: '网络与新媒体本科在读，自己真在跑号。账号两条线：主线「我是如何做自媒体的」，辅线随拍生活记录与感悟。最看重「说的是看法，才是频道；说的是方法，就是教程」。',
  fingerprint: '口头语、方言句式、固定收尾、禁用词（由用户填写）',
  corpus: '（在此粘贴 2–4 篇原文逐字稿，一字不改；有改后文可成对附上，标注「原文 / 改后」）'
};

export const STAGE_LABELS = {
  topic: '选题',
  angle: '脚本方向',
  script: '逐字稿',
  review: '审稿',
  cover: '封面文字'
};

// 轻量任务走 Spark Lite，写作/审稿全量走 Agnes；任一缺失自动回退到另一家
export function routeModel(stage, env = {}) {
  const light = stage === 'topic' || stage === 'cover' || stage === 'classify';
  const preferred = light ? 'spark' : 'agnes';
  const providers = {
    spark: {
      id: 'spark',
      label: '讯飞星火 Spark Lite',
      apiKey: env.SPARK_API_KEY || '',
      baseUrl: (env.SPARK_BASE_URL || 'https://spark-api-open.xf-yun.com/v1').replace(/\/$/, ''),
      model: env.SPARK_MODEL || 'lite'
    },
    agnes: {
      id: 'agnes',
      label: 'Agnes 3.0-flash',
      apiKey: env.AGNES_API_KEY || '',
      baseUrl: (env.AGNES_BASE_URL || 'https://api.agnes-ai.cn/v1').replace(/\/$/, ''),
      model: env.AGNES_MODEL || 'agnes-3.0-flash'
    }
  };
  const p = providers[preferred];
  if (p.apiKey) return { ...p, fallback: false };
  const other = providers[preferred === 'spark' ? 'agnes' : 'spark'];
  if (other.apiKey) return { ...other, fallback: true };
  return null;
}

export function modelStatus(env = {}) {
  return {
    spark: Boolean(env.SPARK_API_KEY),
    agnes: Boolean(env.AGNES_API_KEY),
    agnesBaseUrl: env.AGNES_BASE_URL || 'https://api.agnes-ai.cn/v1',
    sparkBaseUrl: env.SPARK_BASE_URL || 'https://spark-api-open.xf-yun.com/v1'
  };
}

export function buildSystemPrompt(stage, profile = {}, notes = []) {
  const criteria = profile.criteria || BUILTIN_CRITERIA;
  const about = profile.about || '';
  const fingerprint = profile.fingerprint || '';
  const corpus = profile.corpus || '';
  const material = notes.length
    ? notes.map(n => `- [${n.kind === 'fact' ? '一级素材' : n.kind === 'life' ? '生活素材' : '想法'}] ${n.text}${n.source ? '（出处：' + n.source + '）' : ''}`).join('\n')
    : '（暂无已记录素材，优先用共同经验顶上，绝不编造独家经历）';

  const base = `你是「自媒体工作台」里的写作搭档，严格按下面的判据工作。
判据是地板不是天花板，但任何铁律都不许破。

【使用者档案】
${about}
【语言指纹】
${fingerprint}
【原文语料（只学怎么说，不学说什么）】
${corpus}
【已记录素材】
${material}
【判据】
${criteria}`;

  const task = {
    topic: `任务：根据使用者的输入与已记录素材，给出 2–3 个选题方向，每个四行：一句话选题 / 靠什么被看到（具体·疼·词）/ 能带走的一个东西 / 一句别人说不出来的判断。优先从已记录素材和母体裂变出发；若借热榜，必须说明能落回哪条真实素材，否则标「仅参考」。不写空泛建议，不超过 250 字。`,
    angle: `任务：把选定选题收窄成一个角度。给出：①一句核心判断（把「我」换成同行还成立吗）②三层（事→因→理）③位置句（第一句交代「我在什么位置」）④结构骨架（有事型五段或闲话型三段）⑤一级素材清单与出处。不超过 350 字。`,
    script: `任务：按确认的角度写一条能直接念的逐字稿。动笔前对照原文语料，写完把第一段与原文并排比。输出：①全文（按口播断句排，一段一句或两句，稿子在前）②字数与预计秒数（4.7 字/秒）③一级素材用了哪几处、出处④需要本人确认的地方⑤三道门槛与九条软检查自检结果（标过/不过）。不许写「今天给大家拆解一下」「一定收藏起来」「希望对你有帮助」。`,
    review: `任务：审稿，只判不改，一个字都不许动。逐条对照三道门槛与九条软检查，输出：①三道门槛过/不过及依据②九条逐条判定与具体句子证据③最该改的三处（指出原句、为什么、怎么改的方向，但不替他重写全文）④一句话总评。要狠、要具体到句子，不许空泛点评。`,
    cover: `任务：基于逐字稿与标题，给 3 组封面文字方案。每组含：主标题（不超过 12 字，直接、有落差或判断）、副标题（不超过 18 字，可选）、建议模板（大字报 / 底部横条 / 居中留白）。不要「干货分享」「建议收藏」这类词。只输出可直接使用的一句话，不要解释。`,
    chat: `任务：使用者正在对当前产物提出修改意见。按判据给出修改建议或 revised 版本；保持使用者原有口吻，不把人话洗成书面语。若用户只是确认方向，直接回应并收口，不要反复问「要不要继续」。`
  };
  return `${base}\n\n${task[stage] || task.chat}`;
}

export async function callAI({ env, stage, messages, profile = {}, notes = [] }) {
  let model = routeModel(stage, env);
  if (!model) {
    throw new Error('尚未配置模型密钥：请在 Cloudflare 项目「变量和密钥」中添加 AGNES_API_KEY 或 SPARK_API_KEY');
  }
  const system = buildSystemPrompt(stage, profile, notes);
  // Spark Lite 仅 8K 上下文；档案与原文语料装不下时自动切到 Agnes，避免报错
  const totalChars = system.length + messages.reduce((n, m) => n + String(m.content || '').length, 0);
  if (model.id === 'spark' && totalChars > 9000 && env.AGNES_API_KEY) {
    model = { ...routeModel('script', env), fallback: true };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 55000);
  try {
    const res = await fetch(`${model.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${model.apiKey}`
      },
      body: JSON.stringify({
        model: model.model,
        messages: [{ role: 'system', content: system }, ...messages],
        temperature: stage === 'review' ? 0.3 : 0.7
      }),
      signal: controller.signal
    });
    const raw = await res.text();
    let data = {};
    try { data = JSON.parse(raw); } catch {}
    if (!res.ok) {
      const msg = data?.error?.message || raw.slice(0, 160) || `HTTP ${res.status}`;
      throw new Error(`${model.label} 调用失败：${msg}`);
    }
    const text = data?.choices?.[0]?.message?.content;
    if (!text) throw new Error(`${model.label} 返回为空，请稍后重试`);
    return { text, model: model.label, fallback: model.fallback };
  } catch (e) {
    if (e?.name === 'AbortError') throw new Error(`${model.label} 响应超时，请重试`);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}
