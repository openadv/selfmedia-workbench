// Agnes 图像模型：给封面工坊生成底图（文字仍由前端 Canvas 叠加，不交给生图模型）
// 官方文档：https://wiki.agnes-ai.cn/zh-Hans/docs/agnes-image-25-flash
// agnes-image-2.0/2.1/2.5-flash 当前「天使用户体验价」均为 ¥0（含 1K–4K 输出与输入参考图）
// 默认取最新一代 2.5-flash；可用 AGNES_IMAGE_MODEL 覆盖为 2.0 / 2.1-flash
export const DEFAULT_IMAGE_MODEL = 'agnes-image-2.5-flash';
export const IMAGE_RATIOS = ['1:1', '3:4', '4:3', '16:9', '9:16', '2:3', '3:2', '21:9'];
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function clean(v, max) {
  return String(v || '').replace(/\s+/g, ' ').trim().slice(0, max);
}

// 生图模型写中文容易出乱码，所以明确禁止任何文字，只让它出「画面」，标题由 Canvas 后期叠
// 构图按封面模板给：竖版上字下图 → 主体居中偏下；横版左/右文 → 主体居中、视线朝文字侧
const TEMPLATE_COMPOSITION = {
  top: '构图：人物半身或生活场景主体居中，完整保留头部与肩部，不切头不切手，四周留一点呼吸空间',
  left: '构图：人物半身或生活场景主体居中，完整保留头部与肩部，视线可略朝画面左侧',
  right: '构图：人物半身或生活场景主体居中，完整保留头部与肩部，视线可略朝画面右侧',
  bar: '构图：主体居中偏上，画面下方三分之一保持干净、低细节（后期会压深色标题条）',
  center: '构图：主体偏一侧或偏下，留出大面积干净、低细节的区域用于后期叠加中文标题'
};

// 从真实文案里读出具体场景，避免所有封面都生成同一张「大学生桌面」
export const SCENE_CUES = [
  { key: 'sunset', words: ['日落', '夕阳', '落日', '黄昏', '晚霞', '看海', '海边', '傍晚', '橘子海'],
    cue: '具体场景：黄昏海边或天台，低角度暖橘色夕阳、海面反光，一个人背着光望向远处，治愈安静的电影感' },
  { key: 'data', words: ['播放', '点赞', '数据', '复盘', '流量', '后台', '涨粉', '万赞', '百万', '算法', '完播'],
    cue: '具体场景：夜晚书桌前对着笔记本电脑屏幕复盘数据，屏幕只给柔和冷光不出现可读文字，手边有笔记本和咖啡，安静专注' },
  { key: 'phone', words: ['自媒体', '账号', '镜头', '拍摄', '剪辑', '发布', '视频', '随拍', '记录', '更新', '停更'],
    cue: '具体场景：大学生举着手机随手拍摄生活片段或对着手机自拍口播，自然光，浅景深，真实不摆拍' },
  { key: 'desk', words: ['桌面', '学习', '笔记', '电脑', '咖啡', '自习', '宿舍', '期末', '论文', '考试', '图书馆'],
    cue: '具体场景：靠窗的学习桌面，摊开的笔记本、笔、咖啡杯和电脑，清晨或午后自然光斜照进来' },
  { key: 'campus', words: ['大学', '本科', '校园', '操场', '面试', '实习', '毕业', '找工作', '被拒', '简历'],
    cue: '具体场景：大学校园操场或教学楼外，背着包的年轻人走在树影与阳光之间，青春但带一点真实疲惫' },
  { key: 'night', words: ['夜', '凌晨', '路灯', '街头', '失眠', '情绪', '一个人', '坐了', '下雨', '雨'],
    cue: '具体场景：雨后的夜晚街头，暖黄路灯与湿漉漉的路面反光，一个人安静站在路边，氛围孤独克制' }
];

export function sceneCueFromCopy(text = '') {
  const s = String(text || '').toLowerCase();
  return SCENE_CUES.find(x => x.words.some(w => s.includes(w)))?.cue || '';
}

export function buildCoverPrompt({ title = '', subtitle = '', angle = '', ratio = '3:4', template = '' } = {}) {
  const t = clean(title, 60);
  const s = clean(subtitle, 60);
  const a = clean(angle, 120);
  const orient = ratio === '9:16' ? '竖版短视频封面' : ratio === '4:3' ? '横版封面' : '竖版封面';
  const comp = TEMPLATE_COMPOSITION[template] || TEMPLATE_COMPOSITION[ratio === '4:3' ? 'left' : 'top'];
  const scene = sceneCueFromCopy(`${t} ${s} ${a}`);
  const parts = [
    `为一档「生活记录 + 我是如何做自媒体」的个人频道做一张${orient}底图`,
    t ? `主题意象：${t}` : '',
    s ? `补充意象：${s}` : '',
    a ? `内容氛围参考：${a}` : '',
    scene || '画面：真实日常场景或真人半身口播（大学生桌面、手机随拍、笔记本、咖啡、窗外自然光、街头随手拍一类）',
    '自然光，浅景深，电影级写实，柔和低饱和色调，干净构图',
    comp,
    '主体必须完整落在画面中央 70% 的安全范围内，不要贴边、不要被裁切',
    '严禁：任何文字、字母、汉字、数字、logo、水印、字幕、UI 界面、拼贴、边框、二维码'
  ].filter(Boolean);
  return parts.join('；') + '。';
}

// 封面底图实际要填进「画面卡片」，生图比例按卡片形状给，避免横图裁进竖框丢主体
export function coverImageRatio(ratio = '3:4', template = '') {
  const r = IMAGE_RATIOS.includes(ratio) ? ratio : '3:4';
  if (template === 'left' || template === 'right') return '3:4'; // 横版侧栏画面是竖长卡片
  if (template === 'top') return r === '9:16' ? '1:1' : '4:3'; // 竖版下方画面偏横 / 近方
  return r;
}

function bytesToBase64(buf) {
  const bytes = new Uint8Array(buf);
  const chunk = 0x8000;
  let bin = '';
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

// 上游偶尔给 URL 而不是 b64_json：后端再取回转成 data URI，避免前端 canvas 被跨域图片污染
async function urlToDataUri(imageUrl, fetchImpl) {
  const res = await fetchImpl(imageUrl);
  if (!res.ok) throw new Error(`底图下载失败：HTTP ${res.status}`);
  const ct = res.headers?.get?.('content-type') || 'image/png';
  const buf = await res.arrayBuffer();
  return `data:${ct.split(';')[0]};base64,${bytesToBase64(buf)}`;
}

export async function generateCoverImage({ env = {}, prompt, ratio = '3:4', size = '1K', fetchImpl = fetch, wait = sleep, retries = 3 } = {}) {
  const apiKey = typeof env.AGNES_API_KEY === 'string' ? env.AGNES_API_KEY.trim() : '';
  if (!apiKey) throw new Error('尚未配置 AGNES_API_KEY，封面底图与写稿共用同一个 Agnes 密钥');
  if (!prompt) throw new Error('缺少画面描述');
  const baseUrl = (env.AGNES_BASE_URL || 'https://api.agnes-ai.cn/v1').replace(/\/$/, '');
  const model = env.AGNES_IMAGE_MODEL || DEFAULT_IMAGE_MODEL;
  const r = IMAGE_RATIOS.includes(ratio) ? ratio : '3:4';
  const body = {
    model,
    prompt: String(prompt).slice(0, 1200),
    size: ['1K', '2K', '3K', '4K'].includes(size) ? size : '1K',
    ratio: r,
    return_base64: true
  };
  let lastErr = '';
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0) await wait(Math.min(1000 * 2 ** (attempt - 1), 8000));
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 90000);
    try {
      const res = await fetchImpl(`${baseUrl}/images/generations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify(body),
        signal: controller.signal
      });
      const raw = await res.text();
      let data = {};
      try { data = JSON.parse(raw); } catch {}
      const msg = data?.error?.message || raw.slice(0, 160) || `HTTP ${res.status}`;
      if (res.ok) {
        const first = data?.data?.[0];
        let image = '';
        if (first?.b64_json) image = `data:image/png;base64,${String(first.b64_json).replace(/^data:image\/[^;]+;base64,/, '')}`;
        else if (first?.url) image = await urlToDataUri(first.url, fetchImpl);
        if (!image) throw new Error('图像接口返回为空，请重试');
        return { image, model, ratio: r, size: body.size, prompt: body.prompt };
      }
      lastErr = msg.includes('1015') ? `Agnes 网关限流（1015）：${msg}` : msg;
      const retryable = res.status === 429 || res.status >= 500 || /1015|rate.?limit|限流/i.test(msg);
      if (!retryable) throw new Error(`封面底图生成失败：${lastErr}`);
    } catch (e) {
      if (e?.name === 'AbortError') lastErr = '图像生成超时（90 秒）';
      else if (e?.message?.startsWith('封面底图生成失败：') || e?.message?.startsWith('图像接口返回为空') || e?.message?.startsWith('底图下载失败')) throw e;
      else lastErr = e?.message || '请求失败';
      if (attempt >= retries) break;
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error(`封面底图生成失败：${lastErr || '未知错误'}。若是 1015 限流，等 30–60 秒再试一次。`);
}
