// 封面工坊：按真实文案解析「场景 / 情绪 / 数字」，自动排出设计感封面
// 有 AGNES_API_KEY 时可用 AI 生成真实场景底图；没有也能纯 Canvas 出主题化设计图，不再是一块空白背景
// 版式模板：
//   竖版（3:4 / 9:16）：上字下图（默认）、底部横条、居中留白
//   横版（4:3）：左文右图（默认）、右文左图、居中留白
// 所有文字与画面主体都画在比例对应的「安全区」内，避免在平台主页网格 / 全屏页被裁切
window.CoverStudio = (() => {
  const FONT = '"PingFang SC","Microsoft YaHei","Noto Sans SC",sans-serif';

  const SIZES = {
    '3:4': [900, 1200],
    '4:3': [1200, 900],
    '9:16': [900, 1600]
  };

  // 安全区：按画布宽高的内缩比例（x 左右、top 上、bottom 下）
  // 9:16 底部是平台文案/按钮区，留得更宽；所有比例都留出 7%~9% 边距防裁切
  const SAFE = {
    '3:4': { x: 0.075, top: 0.075, bottom: 0.085 },
    '4:3': { x: 0.065, top: 0.075, bottom: 0.08 },
    '9:16': { x: 0.085, top: 0.09, bottom: 0.14 }
  };

  const TEMPLATES = {
    top: { label: '竖版·上字下图', orient: 'portrait', desc: '上方两排大标题，下方是按文案生成的场景插画 / 人物画面；文字与主体都在安全区内' },
    bar: { label: '竖版·底部横条', orient: 'portrait', desc: '按文案生成的场景铺满整张，标题压在底部深色横条，文字落在安全区内' },
    center: { label: '居中留白', orient: 'any', desc: '大字居中 + 主题几何构图，适合纯文字或极简底图' },
    left: { label: '横版·左文右图', orient: 'landscape', desc: '左侧两排大标题，右侧是按文案生成的场景画面；文字与主体都在安全区内' },
    right: { label: '横版·右文左图', orient: 'landscape', desc: '右侧两排大标题，左侧是按文案生成的场景画面；文字与主体都在安全区内' }
  };

  const OLD_TEMPLATE_MAP = { bold: 'top', 大字报: 'top' };

  function templatesFor(ratio) {
    const o = ratio === '4:3' ? 'landscape' : 'portrait';
    return Object.keys(TEMPLATES)
      .filter(k => TEMPLATES[k].orient === o || TEMPLATES[k].orient === 'any')
      .map(k => ({ key: k, ...TEMPLATES[k] }));
  }
  function defaultTemplate(ratio) {
    return ratio === '4:3' ? 'left' : 'top';
  }
  function normalizeTemplate(tpl, ratio) {
    const r = SIZES[ratio] ? ratio : '3:4';
    const t = OLD_TEMPLATE_MAP[tpl] || tpl;
    if (!TEMPLATES[t]) return defaultTemplate(r);
    if (!templatesFor(r).some(x => x.key === t)) return defaultTemplate(r);
    return t;
  }
  function safeRect(ratio, w, h) {
    const s = SAFE[ratio] || SAFE['3:4'];
    const x = Math.round(w * s.x);
    const y = Math.round(h * s.top);
    return { x, y, w: w - x * 2, h: h - y - Math.round(h * s.bottom) };
  }

  // ---------- 底图缓存 ----------
  const imgCache = new Map();
  const imgPending = new Map();
  function preloadBackground(src) {
    if (!src) return Promise.resolve(null);
    if (imgCache.has(src)) return Promise.resolve(imgCache.get(src));
    if (imgPending.has(src)) return imgPending.get(src);
    const p = new Promise(resolve => {
      const img = new Image();
      img.onload = () => { imgCache.set(src, img); imgPending.delete(src); resolve(img); };
      img.onerror = () => { imgPending.delete(src); resolve(null); };
      img.src = src;
    });
    imgPending.set(src, p);
    return p;
  }

  // ---------- 文案解析：从真实标题/副标题里读场景、数字、情绪 ----------
  const MOTIFS = [
    { key: 'sunset', hue: 22, tag: '日落 · 生活随拍', kicker: '生活随拍 · 治愈瞬间',
      words: ['日落', '夕阳', '落日', '黄昏', '晚霞', '看海', '海边', '海风', '橘子海', '傍晚', '天空', '云'] },
    { key: 'data', hue: 264, tag: '后台 · 数据复盘', kicker: '自媒体实战 · 数据复盘',
      words: ['播放', '点赞', '数据', '复盘', '流量', '后台', '涨粉', '爆了', '百万', '万赞', '算法', '推荐', '完播', '转化', '粉丝', '火'] },
    { key: 'phone', hue: 326, tag: '镜头 · 自媒体', kicker: '我是如何做自媒体',
      words: ['自媒体', '账号', '镜头', '拍摄', '剪辑', '发布', '视频', '随拍', '记录', '拍了', '开拍', '更新', '停更', '封面', '选题'] },
    { key: 'desk', hue: 198, tag: '桌面 · 日常记录', kicker: '普通本科生的日常',
      words: ['桌面', '学习', '笔记', '电脑', '咖啡', '自习', '宿舍', '看书', '书', '期末', '论文', '考试', '作业', '熬夜', '图书馆'] },
    { key: 'campus', hue: 158, tag: '校园 · 成长现场', kicker: '校园与成长 · 真实经历',
      words: ['大学', '本科', '校园', '操场', '面试', '实习', '毕业', '找工作', '被拒', 'offer', '简历', '上课', '同学', '学校'] },
    { key: 'night', hue: 232, tag: '夜色 · 情绪片段', kicker: '情绪片段 · 一个人',
      words: ['夜', '凌晨', '路灯', '街头', '失眠', '情绪', '一个人', '坐了', '难过', '累', 'emo', '内耗', '崩溃', '安静', '下雨', '雨'] }
  ];

  function hashText(s) {
    let h = 0;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360;
    return h;
  }
  function hueFromText(text = '') {
    const s = String(text || '').trim();
    if (!s) return 222;
    const m = MOTIFS.find(x => x.words.some(w => s.includes(w)));
    return m ? ((m.hue + (hashText(s) % 11) - 5) + 360) % 360 : 200 + (hashText(s) % 120);
  }

  function analyzeCopy(title = '', subtitle = '') {
    const raw = `${title || ''} ${subtitle || ''}`.trim();
    const s = raw.toLowerCase();
    let motif = MOTIFS.find(m => m.words.some(w => s.includes(w.toLowerCase()))) || null;
    if (!motif) motif = { key: 'editorial', hue: 222, tag: '主线 · 个人表达', kicker: '生活记录 · 真实想法', words: [] };
    const hit = motif.words.filter(w => s.includes(w.toLowerCase())).slice(0, 2);
    const metric = (title || '').match(/(\d+(?:\.\d+)?\s*(?:万|千|百|%|分钟|小时|天|个月|年|条|次|个|块))/)
      || (subtitle || '').match(/(\d+(?:\.\d+)?\s*(?:万|千|百|%|分钟|小时|天|个月|年|条|次|个|块))/);
    // 关键词标签：优先取命中的文案词，其次取标题里的短句
    const chips = hit.length ? hit : Array.from(String(title || '').replace(/[，。！？、,.!?:：;；\s]+/g, ' ').trim().split(/\s+/))
      .filter(x => x.length >= 2 && x.length <= 6).slice(0, 2);
    return {
      motif: motif.key,
      tag: hit.length ? `${hit.join(' · ')} · ${motif.tag.split(' · ').pop()}` : motif.tag,
      kicker: motif.kicker,
      hue: ((motif.hue + (hashText(raw) % 11) - 5) + 360) % 360,
      metric: metric ? metric[1] : '',
      chips: chips.slice(0, 2),
      title: String(title || '').trim()
    };
  }

  function themeHue(hue) {
    const c = ((Number(hue) % 360) + 360) % 360 || 222;
    return {
      hue: c,
      bg0: `hsl(${c} 46% 9%)`,
      bg1: `hsl(${(c + 34) % 360} 42% 14%)`,
      bg2: `hsl(${(c + 70) % 360} 46% 12%)`,
      accent: `hsl(${(c + 18) % 360} 92% 64%)`,
      accentDeep: `hsl(${c} 82% 46%)`,
      accentSoft: `hsla(${(c + 18) % 360} 92% 64% / 0.16)`,
      glow: `hsla(${c} 90% 66% / 0.42)`
    };
  }

  function roundRectPath(ctx, x, y, w, h, r) {
    if (w < 0 || h < 0) return;
    const rr = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  function drawBackdrop(ctx, w, h, hue, copy) {
    const t = themeHue(hue);
    const bg = ctx.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, t.bg0);
    bg.addColorStop(0.55, t.bg1);
    bg.addColorStop(1, t.bg2);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // 大柔光：右上 + 左下两团，拉开层次
    let glow = ctx.createRadialGradient(w * 0.86, h * 0.14, 10, w * 0.86, h * 0.14, w * 0.9);
    glow.addColorStop(0, t.glow);
    glow.addColorStop(0.5, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);
    glow = ctx.createRadialGradient(w * 0.08, h * 0.96, 10, w * 0.08, h * 0.96, w * 0.8);
    glow.addColorStop(0, `hsla(${(t.hue + 40) % 360} 85% 60% / 0.22)`);
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);

    // 细网格 + 按文案变化的肌理（点阵或斜线）
    ctx.strokeStyle = 'rgba(148,163,184,0.05)';
    ctx.lineWidth = 1;
    const step = Math.round(w / 12);
    for (let x = step; x < w; x += step) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
    for (let y = step; y < h; y += step) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }

    ctx.save();
    ctx.globalAlpha = 0.5;
    ctx.strokeStyle = t.accent;
    ctx.lineWidth = Math.max(3, Math.round(w * 0.004));
    ctx.beginPath(); ctx.arc(w * 0.9, h * 0.08, Math.round(w * 0.05), 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.arc(w * 0.9, h * 0.08, Math.round(w * 0.022), 0, Math.PI * 2);
    ctx.fillStyle = t.accent; ctx.fill();
    for (let i = 0; i < 3; i++) {
      const bx = w * (0.06 + i * 0.05), by = h * (0.9 - i * 0.045);
      ctx.fillStyle = i % 2 ? t.accentSoft : `hsla(${(t.hue + 40) % 360} 80% 60% / 0.10)`;
      roundRectPath(ctx, bx, by, Math.round(w * 0.04), Math.round(h * 0.028), 8);
      ctx.fill();
    }
    ctx.restore();

    // 文案里出现具体数字时，背景压一枚超大半透明数字印章，增强「真实数据」辨识度
    if (copy?.metric) {
      ctx.save();
      ctx.globalAlpha = 0.07;
      ctx.fillStyle = t.accent;
      ctx.font = `900 ${Math.round(Math.min(w, h) * 0.34)}px ${FONT}`;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'bottom';
      ctx.fillText(copy.metric, w * 0.98, h * 0.98);
      ctx.restore();
    }
  }

  // ---------- 场景插画：没有 AI 底图时，按文案画出对应的真实构图 ----------
  function chip(ctx, text, x, y, fs, t, solid = false) {
    const str = String(text || '').trim();
    if (!str) return 0;
    ctx.save();
    ctx.font = `700 ${fs}px ${FONT}`;
    const padX = Math.round(fs * 0.62);
    const w = Math.ceil(ctx.measureText(str).width + padX * 2);
    const h = Math.round(fs * 1.72);
    roundRectPath(ctx, x, y, w, h, h / 2);
    ctx.fillStyle = solid ? t.accent : 'rgba(8,12,26,0.58)';
    ctx.fill();
    if (!solid) {
      ctx.strokeStyle = `hsla(${(t.hue + 18) % 360} 90% 70% / 0.55)`;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    ctx.fillStyle = solid ? '#0b1022' : '#f8fafc';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(str, x + padX, y + h / 2 + 1);
    ctx.restore();
    return w;
  }

  function sceneSunset(ctx, x, y, w, h, t, copy) {
    const sky = ctx.createLinearGradient(x, y, x, y + h * 0.66);
    sky.addColorStop(0, `hsl(${(t.hue + 320) % 360} 58% 36%)`);
    sky.addColorStop(0.52, `hsl(${(t.hue + 345) % 360} 82% 55%)`);
    sky.addColorStop(1, `hsl(${(t.hue + 20) % 360} 94% 70%)`);
    ctx.fillStyle = sky;
    ctx.fillRect(x, y, w, h);

    const sx = x + w * 0.62, sy = y + h * 0.48, sr = Math.min(w, h) * 0.15;
    const sunGlow = ctx.createRadialGradient(sx, sy, sr * 0.2, sx, sy, sr * 3.2);
    sunGlow.addColorStop(0, 'hsla(42 100% 72% / 0.55)');
    sunGlow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = sunGlow;
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = 'hsl(42 100% 78%)';
    ctx.beginPath(); ctx.arc(sx, sy, sr, 0, Math.PI * 2); ctx.fill();

    // 云带
    ctx.fillStyle = 'hsla(18 90% 88% / 0.32)';
    for (let i = 0; i < 3; i++) {
      const cy = y + h * (0.2 + i * 0.11);
      roundRectPath(ctx, x + w * (0.08 + i * 0.12), cy, w * (0.34 - i * 0.04), Math.max(8, h * 0.018), 20);
      ctx.fill();
    }
    // 远山
    const hy = y + h * 0.62;
    ctx.fillStyle = 'hsla(250 34% 20% / 0.72)';
    ctx.beginPath();
    ctx.moveTo(x, hy);
    ctx.quadraticCurveTo(x + w * 0.22, hy - h * 0.1, x + w * 0.46, hy);
    ctx.quadraticCurveTo(x + w * 0.74, hy - h * 0.07, x + w, hy);
    ctx.lineTo(x + w, hy + h * 0.06); ctx.lineTo(x, hy + h * 0.06); ctx.closePath(); ctx.fill();
    // 海面与反光
    const sea = ctx.createLinearGradient(x, hy, x, y + h);
    sea.addColorStop(0, `hsl(${(t.hue + 250) % 360} 48% 28%)`);
    sea.addColorStop(1, `hsl(${(t.hue + 235) % 360} 55% 12%)`);
    ctx.fillStyle = sea;
    ctx.fillRect(x, hy, w, y + h - hy);
    for (let i = 0; i < 7; i++) {
      const rw = sr * (1.8 - i * 0.16);
      ctx.fillStyle = `hsla(42 100% 76% / ${0.52 - i * 0.06})`;
      roundRectPath(ctx, sx - rw / 2, hy + h * (0.035 + i * 0.045), rw, Math.max(4, h * 0.012), 6);
      ctx.fill();
    }
    // 岸边看海的人（剪影，落在画面中下部）
    const px = x + w * 0.22, py = y + h * 0.78, u = Math.min(w, h);
    ctx.fillStyle = 'rgba(12,10,26,0.86)';
    ctx.beginPath(); ctx.arc(px, py, u * 0.045, 0, Math.PI * 2); ctx.fill();
    roundRectPath(ctx, px - u * 0.06, py + u * 0.05, u * 0.12, u * 0.19, u * 0.05); ctx.fill();
    ctx.fillRect(x, y + h * 0.93, w, h * 0.07);
    // 飞鸟
    ctx.strokeStyle = 'rgba(30,20,45,0.55)';
    ctx.lineWidth = Math.max(2, u * 0.005);
    for (let i = 0; i < 3; i++) {
      const bx = x + w * (0.28 + i * 0.08), by = y + h * (0.24 + i * 0.03);
      ctx.beginPath(); ctx.moveTo(bx - u * 0.02, by); ctx.lineTo(bx, by - u * 0.012); ctx.lineTo(bx + u * 0.02, by); ctx.stroke();
    }
  }

  function sceneDesk(ctx, x, y, w, h, t, copy) {
    const wall = ctx.createLinearGradient(x, y, x + w, y + h);
    wall.addColorStop(0, `hsl(${t.hue} 38% 26%)`);
    wall.addColorStop(1, `hsl(${(t.hue + 30) % 360} 42% 16%)`);
    ctx.fillStyle = wall;
    ctx.fillRect(x, y, w, h);
    // 窗户与斜射日光
    const wx = x + w * 0.56, wy = y + h * 0.06, ww = w * 0.36, wh = h * 0.42;
    ctx.fillStyle = `hsl(${(t.hue + 40) % 360} 70% 74% / 0.42)`;
    roundRectPath(ctx, wx, wy, ww, wh, 10); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(wx + ww / 2, wy); ctx.lineTo(wx + ww / 2, wy + wh); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(wx, wy + wh / 2); ctx.lineTo(wx + ww, wy + wh / 2); ctx.stroke();
    ctx.fillStyle = 'rgba(255,244,214,0.08)';
    ctx.beginPath(); ctx.moveTo(wx, wy + wh); ctx.lineTo(wx + ww, wy + wh); ctx.lineTo(x + w * 0.6, y + h); ctx.lineTo(x, y + h); ctx.closePath(); ctx.fill();
    // 桌面
    const dy = y + h * 0.66;
    ctx.fillStyle = `hsl(28 34% 38%)`;
    ctx.fillRect(x, dy, w, y + h - dy);
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    ctx.fillRect(x, dy, w, Math.max(4, h * 0.01));
    // 笔记本电脑
    const lx = x + w * 0.16, ly = y + h * 0.3, lw = w * 0.36, lh = h * 0.3;
    ctx.fillStyle = '#1e293b';
    roundRectPath(ctx, lx, ly, lw, lh, 10); ctx.fill();
    ctx.fillStyle = `hsl(${(t.hue + 10) % 360} 62% 48% / 0.5)`;
    roundRectPath(ctx, lx + 10, ly + 10, lw - 20, lh - 20, 5); ctx.fill();
    for (let i = 0; i < 4; i++) {
      ctx.fillStyle = 'rgba(255,255,255,0.42)';
      roundRectPath(ctx, lx + 22, ly + 24 + i * (lh - 40) / 4, (lw - 56) * (i % 2 ? 0.72 : 0.94), 6, 3); ctx.fill();
    }
    ctx.fillStyle = '#334155';
    roundRectPath(ctx, lx - 16, ly + lh, lw + 32, h * 0.035, 6); ctx.fill();
    // 笔记本 + 笔
    const nx = x + w * 0.59, ny = dy - h * 0.05;
    ctx.fillStyle = '#f1f5f9';
    roundRectPath(ctx, nx, ny, w * 0.22, h * 0.14, 6); ctx.fill();
    ctx.strokeStyle = 'rgba(71,85,105,0.35)'; ctx.lineWidth = 2;
    for (let i = 0; i < 4; i++) {
      ctx.beginPath(); ctx.moveTo(nx + 14, ny + 18 + i * 14); ctx.lineTo(nx + w * 0.19, ny + 18 + i * 14); ctx.stroke();
    }
    ctx.strokeStyle = t.accent; ctx.lineWidth = 6;
    ctx.beginPath(); ctx.moveTo(nx + w * 0.08, ny - h * 0.04); ctx.lineTo(nx + w * 0.23, ny + h * 0.06); ctx.stroke();
    // 咖啡杯 + 热气
    const cx = x + w * 0.84, cy = dy - h * 0.12;
    ctx.fillStyle = '#f8fafc';
    roundRectPath(ctx, cx, cy, w * 0.085, h * 0.13, 10); ctx.fill();
    ctx.strokeStyle = '#f8fafc'; ctx.lineWidth = 6;
    ctx.beginPath(); ctx.arc(cx + w * 0.085, cy + h * 0.065, h * 0.032, -Math.PI / 2, Math.PI / 2); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.5)'; ctx.lineWidth = 3;
    for (let i = 0; i < 2; i++) {
      ctx.beginPath();
      ctx.moveTo(cx + w * (0.025 + i * 0.035), cy - 8);
      ctx.quadraticCurveTo(cx + w * (0.01 + i * 0.035), cy - 26, cx + w * (0.03 + i * 0.035), cy - 44);
      ctx.stroke();
    }
  }

  function sceneData(ctx, x, y, w, h, t, copy) {
    const bg = ctx.createLinearGradient(x, y, x + w, y + h);
    bg.addColorStop(0, `hsl(${t.hue} 52% 20%)`);
    bg.addColorStop(1, `hsl(${(t.hue + 40) % 360} 48% 10%)`);
    ctx.fillStyle = bg;
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = 'rgba(255,255,255,0.06)'; ctx.lineWidth = 1;
    for (let i = 1; i < 8; i++) {
      ctx.beginPath(); ctx.moveTo(x + w * i / 8, y); ctx.lineTo(x + w * i / 8, y + h); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x, y + h * i / 8); ctx.lineTo(x + w, y + h * i / 8); ctx.stroke();
    }
    // 主数据卡片
    const cx = x + w * 0.1, cy = y + h * 0.16, cw = w * 0.8, ch = h * 0.68;
    ctx.fillStyle = 'rgba(10,14,34,0.62)';
    roundRectPath(ctx, cx, cy, cw, ch, Math.round(Math.min(w, h) * 0.035)); ctx.fill();
    ctx.strokeStyle = `hsla(${(t.hue + 18) % 360} 90% 70% / 0.4)`; ctx.lineWidth = 2; ctx.stroke();
    // 柱状图
    const bars = [0.28, 0.42, 0.35, 0.62, 0.86];
    const bw = cw * 0.1, gap = cw * 0.06;
    const baseY = cy + ch * 0.82;
    bars.forEach((v, i) => {
      const bx = cx + cw * 0.1 + i * (bw + gap);
      const bh = ch * 0.58 * v;
      const g = ctx.createLinearGradient(bx, baseY - bh, bx, baseY);
      g.addColorStop(0, i === bars.length - 1 ? t.accent : `hsla(${(t.hue + 18) % 360} 90% 66% / 0.65)`);
      g.addColorStop(1, `hsla(${t.hue} 90% 56% / 0.12)`);
      ctx.fillStyle = g;
      roundRectPath(ctx, bx, baseY - bh, bw, bh, 8); ctx.fill();
    });
    // 折线趋势
    ctx.save();
    ctx.strokeStyle = t.accent; ctx.lineWidth = Math.max(3, Math.round(w * 0.006));
    ctx.beginPath();
    bars.forEach((v, i) => {
      const px = cx + cw * 0.1 + i * (bw + gap) + bw / 2;
      const py = baseY - ch * 0.58 * v - ch * 0.06;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    });
    ctx.stroke();
    ctx.restore();
    // 大数字徽章
    if (copy.metric) {
      const fs = Math.round(Math.min(w, h) * 0.12);
      ctx.save();
      ctx.font = `900 ${fs}px ${FONT}`;
      ctx.textAlign = 'left'; ctx.textBaseline = 'top';
      ctx.fillStyle = '#f8fafc';
      ctx.fillText(copy.metric, cx + cw * 0.08, cy + ch * 0.07);
      ctx.restore();
    }
    // 右上三个小圆点（窗口装饰）
    for (let i = 0; i < 3; i++) {
      ctx.fillStyle = i === 0 ? t.accent : 'rgba(148,163,184,0.4)';
      ctx.beginPath(); ctx.arc(cx + cw - 28 - i * 26, cy + 26, 7, 0, Math.PI * 2); ctx.fill();
    }
  }

  function scenePhone(ctx, x, y, w, h, t, copy) {
    const bg = ctx.createRadialGradient(x + w * 0.5, y + h * 0.45, 10, x + w * 0.5, y + h * 0.5, Math.max(w, h) * 0.7);
    bg.addColorStop(0, `hsla(${t.hue} 78% 42% / 0.6)`);
    bg.addColorStop(1, `hsl(${(t.hue + 35) % 360} 50% 10%)`);
    ctx.fillStyle = bg;
    ctx.fillRect(x, y, w, h);
    // 手机
    const u = Math.min(w, h);
    const pw = u * 0.36, ph = u * 0.62;
    const px = x + (w - pw) / 2, py = y + (h - ph) / 2;
    ctx.fillStyle = '#0f172a';
    roundRectPath(ctx, px, py, pw, ph, u * 0.05); ctx.fill();
    ctx.strokeStyle = `hsla(${(t.hue + 18) % 360} 90% 70% / 0.8)`; ctx.lineWidth = 3; ctx.stroke();
    const inner = u * 0.018;
    const sg = ctx.createLinearGradient(px, py, px, py + ph);
    sg.addColorStop(0, `hsl(${(t.hue + 30) % 360} 60% 36%)`);
    sg.addColorStop(1, `hsl(${(t.hue + 350) % 360} 55% 18%)`);
    ctx.fillStyle = sg;
    roundRectPath(ctx, px + inner, py + inner, pw - inner * 2, ph - inner * 2, u * 0.038); ctx.fill();
    // 取景框四角
    const c = u * 0.035, m = u * 0.075;
    ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = Math.max(3, u * 0.007);
    const corners = [[px + m, py + m * 1.4, 1, 1], [px + pw - m, py + m * 1.4, -1, 1], [px + m, py + ph - m, 1, -1], [px + pw - m, py + ph - m, -1, -1]];
    for (const [cx, cy, dx, dy] of corners) {
      ctx.beginPath(); ctx.moveTo(cx + dx * c, cy); ctx.lineTo(cx, cy); ctx.lineTo(cx, cy + dy * c); ctx.stroke();
    }
    // 播放键
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.beginPath();
    ctx.moveTo(px + pw * 0.44, py + ph * 0.42);
    ctx.lineTo(px + pw * 0.44, py + ph * 0.58);
    ctx.lineTo(px + pw * 0.61, py + ph * 0.5);
    ctx.closePath(); ctx.fill();
    // 进度条
    ctx.fillStyle = 'rgba(255,255,255,0.32)';
    roundRectPath(ctx, px + m, py + ph - m * 0.85, pw - m * 2, 5, 3); ctx.fill();
    ctx.fillStyle = t.accent;
    roundRectPath(ctx, px + m, py + ph - m * 0.85, (pw - m * 2) * 0.62, 5, 3); ctx.fill();
    // 悬浮分镜卡片
    ctx.fillStyle = 'rgba(255,255,255,0.1)';
    roundRectPath(ctx, x + w * 0.06, y + h * 0.22, u * 0.18, u * 0.22, 10); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    roundRectPath(ctx, x + w * 0.77, y + h * 0.6, u * 0.16, u * 0.2, 10); ctx.fill();
  }

  function sceneNight(ctx, x, y, w, h, t, copy) {
    const sky = ctx.createLinearGradient(x, y, x, y + h);
    sky.addColorStop(0, `hsl(${t.hue} 55% 16%)`);
    sky.addColorStop(0.68, `hsl(${(t.hue + 18) % 360} 50% 26%)`);
    sky.addColorStop(1, `hsl(${t.hue} 42% 10%)`);
    ctx.fillStyle = sky;
    ctx.fillRect(x, y, w, h);
    // 月亮与星点
    ctx.fillStyle = 'hsla(50 95% 84% / 0.92)';
    ctx.beginPath(); ctx.arc(x + w * 0.76, y + h * 0.2, Math.min(w, h) * 0.055, 0, Math.PI * 2); ctx.fill();
    for (let i = 0; i < 18; i++) {
      ctx.fillStyle = `rgba(255,255,255,${0.2 + (i % 4) * 0.16})`;
      ctx.beginPath(); ctx.arc(x + w * ((i * 37) % 100) / 100, y + h * ((i * 23) % 55) / 100, 2 + (i % 3), 0, Math.PI * 2); ctx.fill();
    }
    // 远处楼群与窗灯
    const base = y + h * 0.72;
    for (let i = 0; i < 7; i++) {
      const bw = w * 0.14, bh = h * (0.16 + (i % 3) * 0.08);
      const bx = x + i * bw * 0.96;
      ctx.fillStyle = 'rgba(10,14,34,0.78)';
      ctx.fillRect(bx, base - bh, bw, bh);
      ctx.fillStyle = 'hsla(44 95% 72% / 0.65)';
      for (let r = 0; r < 3; r++) for (let c = 0; c < 2; c++) {
        if ((i + r + c) % 3 === 0) ctx.fillRect(bx + 12 + c * bw * 0.42, base - bh + 14 + r * 26, 12, 16);
      }
    }
    // 路灯与光晕
    ctx.fillStyle = '#0b1022';
    [0.25, 0.63].forEach(p => {
      const lx = x + w * p;
      ctx.fillRect(lx, y + h * 0.34, 5, h * 0.52);
      const g = ctx.createRadialGradient(lx, y + h * 0.34, 2, lx, y + h * 0.34, w * 0.14);
      g.addColorStop(0, 'hsla(44 100% 75% / 0.72)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g; ctx.fillRect(x, y, w, h);
      ctx.fillStyle = '#0b1022';
    });
    // 湿路面反光
    ctx.fillStyle = 'rgba(8,12,28,0.86)';
    ctx.fillRect(x, base, w, y + h - base);
    for (let i = 0; i < 5; i++) {
      ctx.fillStyle = `hsla(44 95% 74% / ${0.22 - i * 0.03})`;
      roundRectPath(ctx, x + w * (0.18 + i * 0.15), base + h * (0.04 + i * 0.03), w * 0.09, 5, 3); ctx.fill();
    }
  }

  function sceneCampus(ctx, x, y, w, h, t, copy) {
    const sky = ctx.createLinearGradient(x, y, x, y + h * 0.7);
    sky.addColorStop(0, `hsl(${(t.hue + 190) % 360} 62% 40%)`);
    sky.addColorStop(1, `hsl(${(t.hue + 30) % 360} 72% 76%)`);
    ctx.fillStyle = sky; ctx.fillRect(x, y, w, h);
    ctx.fillStyle = 'hsla(48 100% 80% / 0.75)';
    ctx.beginPath(); ctx.arc(x + w * 0.78, y + h * 0.22, Math.min(w, h) * 0.07, 0, Math.PI * 2); ctx.fill();
    // 教学楼剪影
    ctx.fillStyle = `hsl(${t.hue} 32% 30%)`;
    ctx.fillRect(x + w * 0.08, y + h * 0.34, w * 0.42, h * 0.38);
    ctx.fillRect(x + w * 0.56, y + h * 0.43, w * 0.32, h * 0.29);
    ctx.fillStyle = 'hsla(48 95% 82% / 0.62)';
    for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) {
      ctx.fillRect(x + w * (0.12 + i * 0.09), y + h * (0.4 + j * 0.09), w * 0.05, h * 0.04);
    }
    // 操场跑道 + 草坪
    ctx.fillStyle = `hsl(${t.hue} 42% 34%)`;
    ctx.beginPath(); ctx.ellipse(x + w * 0.5, y + h * 0.94, w * 0.72, h * 0.22, 0, Math.PI, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'hsla(18 80% 72% / 0.85)'; ctx.lineWidth = Math.max(4, h * 0.012);
    ctx.beginPath(); ctx.ellipse(x + w * 0.5, y + h * 0.98, w * 0.62, h * 0.16, 0, Math.PI, Math.PI * 2); ctx.stroke();
    // 飘起的纸张 / 信封（面试、简历意象）
    ctx.save();
    ctx.translate(x + w * 0.72, y + h * 0.26);
    ctx.rotate(-0.16);
    ctx.fillStyle = '#f8fafc';
    roundRectPath(ctx, -w * 0.09, -h * 0.07, w * 0.18, h * 0.14, 8); ctx.fill();
    ctx.strokeStyle = 'rgba(71,85,105,0.35)'; ctx.lineWidth = 3;
    for (let i = 0; i < 3; i++) {
      ctx.beginPath(); ctx.moveTo(-w * 0.06, -h * 0.035 + i * 16); ctx.lineTo(w * 0.06, -h * 0.035 + i * 16); ctx.stroke();
    }
    ctx.restore();
  }

  function sceneEditorial(ctx, x, y, w, h, t, copy) {
    const bg = ctx.createLinearGradient(x, y, x + w, y + h);
    bg.addColorStop(0, `hsl(${t.hue} 52% 24%)`);
    bg.addColorStop(1, `hsl(${(t.hue + 48) % 360} 48% 12%)`);
    ctx.fillStyle = bg; ctx.fillRect(x, y, w, h);
    // 巨型低透明主文字水印
    const chars = Array.from(String(copy.title || '记录').replace(/\s+/g, '')).slice(0, 2);
    ctx.save();
    ctx.font = `900 ${Math.round(Math.min(w, h) * 0.48)}px ${FONT}`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = `hsla(${(t.hue + 18) % 360} 90% 72% / 0.16)`;
    ctx.fillText(chars.join(''), x + w * 0.5, y + h * 0.48);
    ctx.restore();
    // 斜切色块 + 同心圆 + 点阵
    ctx.save();
    ctx.fillStyle = `hsla(${(t.hue + 18) % 360} 92% 64% / 0.22)`;
    ctx.beginPath();
    ctx.moveTo(x, y + h * 0.72); ctx.lineTo(x + w * 0.68, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w * 0.3, y + h); ctx.lineTo(x, y + h);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = `hsla(${(t.hue + 18) % 360} 92% 70% / 0.5)`;
    ctx.lineWidth = Math.max(3, Math.round(Math.min(w, h) * 0.006));
    for (let i = 0; i < 3; i++) {
      ctx.beginPath(); ctx.arc(x + w * 0.78, y + h * 0.28, Math.min(w, h) * (0.1 + i * 0.07), 0, Math.PI * 2); ctx.stroke();
    }
    const dot = Math.max(10, Math.round(Math.min(w, h) * 0.022));
    ctx.fillStyle = `hsla(${(t.hue + 18) % 360} 92% 74% / 0.35)`;
    for (let r = 0; r < 4; r++) for (let c = 0; c < 6; c++) {
      ctx.beginPath(); ctx.arc(x + w * 0.08 + c * dot * 1.8, y + h * 0.8 + r * dot * 1.8, dot * 0.28, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  const SCENES = {
    sunset: sceneSunset, desk: sceneDesk, data: sceneData,
    phone: scenePhone, night: sceneNight, campus: sceneCampus,
    editorial: sceneEditorial
  };

  // 画面区统一的设计标注：左下角文案标签 + 右下角数字印章 + 取景角标
  function decorateScene(ctx, x, y, w, h, t, copy) {
    const fs = Math.max(18, Math.round(Math.min(w, h) * 0.036));
    const label = copy.chips.length ? `${copy.chips[0]} · ${copy.tag.split(' · ').pop()}` : copy.tag;
    chip(ctx, label, x + Math.round(w * 0.045), y + h - fs * 2.3, fs, t, false);
    if (copy.metric) {
      const mfs = Math.round(fs * 1.15);
      ctx.save();
      ctx.font = `900 ${mfs}px ${FONT}`;
      const mw = Math.ceil(ctx.measureText(copy.metric).width + mfs * 0.9);
      const mh = Math.round(mfs * 1.5);
      const mx = x + w - mw - Math.round(w * 0.045), my = y + h - mh - Math.round(h * 0.035);
      roundRectPath(ctx, mx, my, mw, mh, mh / 2);
      ctx.fillStyle = t.accent; ctx.fill();
      ctx.fillStyle = '#0b1022';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(copy.metric, mx + mw / 2, my + mh / 2 + 1);
      ctx.restore();
    }
  }

  // 没底图时的「画面区」：按文案画真实场景，不再用空白渐变 + 人物剪影
  function drawPlaceholder(ctx, x, y, w, h, opt = {}, t = themeHue(222), copy = null) {
    const c = copy || analyzeCopy(opt.title || '', opt.subtitle || '');
    const draw = SCENES[c.motif] || sceneEditorial;
    ctx.save();
    ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
    draw(ctx, x, y, w, h, t, c);
    // 轻微压暗，便于和整体色调融合
    const v = ctx.createLinearGradient(x, y, x, y + h);
    v.addColorStop(0, 'rgba(6,10,22,0.04)');
    v.addColorStop(0.7, 'rgba(6,10,22,0.02)');
    v.addColorStop(1, 'rgba(6,10,22,0.26)');
    ctx.fillStyle = v;
    ctx.fillRect(x, y, w, h);
    decorateScene(ctx, x, y, w, h, t, c);
    ctx.restore();
  }

  // 画面卡片：按 cover 方式裁剪填满，人物主体居中偏上，绝不拉伸变形
  function drawImageCard(ctx, img, x, y, w, h, radius, t = themeHue(222), opt = {}) {
    ctx.save();
    roundRectPath(ctx, x, y, w, h, radius);
    ctx.clip();
    if (img && img.width && img.height) {
      const scale = Math.max(w / img.width, h / img.height);
      const dw = img.width * scale;
      const dh = img.height * scale;
      ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) * 0.42, dw, dh);
      const v = ctx.createLinearGradient(0, y, 0, y + h);
      v.addColorStop(0, 'rgba(6,10,22,0.05)');
      v.addColorStop(0.65, 'rgba(6,10,22,0)');
      v.addColorStop(1, 'rgba(6,10,22,0.34)');
      ctx.fillStyle = v;
      ctx.fillRect(x, y, w, h);
      if (opt.copy) decorateScene(ctx, x, y, w, h, t, opt.copy);
    } else {
      drawPlaceholder(ctx, x, y, w, h, opt.placeholder || {}, t, opt.copy);
    }
    ctx.restore();
    if (opt.border !== false) {
      ctx.save();
      roundRectPath(ctx, x, y, w, h, radius);
      ctx.strokeStyle = `hsla(${(t.hue + 20) % 360} 80% 70% / 0.42)`;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
    }
  }

  // ---------- 文字排版 ----------
  // 把「1.8万」「40分钟」这类数字量词当成一个整体词元，避免换行把它劈成两半
  const ATOM_RE = /\d+(?:\.\d+)?\s*(?:万|千|百|%|分钟|小时|天|个月|年|条|次|个|块)?|./gu;
  function atomsOf(para) {
    return Array.from(para.match(ATOM_RE) || []);
  }
  function wrap(ctx, text, maxWidth) {
    const lines = [];
    for (const para of String(text || '').split('\n')) {
      let line = '';
      for (const atom of atomsOf(para)) {
        if (line && ctx.measureText(line + atom).width > maxWidth) {
          lines.push(line);
          line = atom;
        } else {
          line += atom;
        }
      }
      if (line) lines.push(line);
    }
    return lines.length ? lines : [''];
  }

  // 两行时尽量均分（6 字 → 3+3 而不是 4+2），版面更稳
  function wrapBalanced(ctx, text, maxWidth, maxLines) {
    const lines = wrap(ctx, text, maxWidth);
    if (lines.length <= 1 || lines.length > maxLines) return lines;
    const atoms = atomsOf(String(text || '').replace(/\s+/g, ' ').trim());
    for (let k = lines.length; k <= maxLines; k++) {
      const per = Math.ceil(atoms.length / k);
      const parts = [];
      for (let i = 0; i < atoms.length; i += per) parts.push(atoms.slice(i, i + per).join(''));
      if (parts.length <= maxLines && parts.every(p => ctx.measureText(p).width <= maxWidth)) return parts;
    }
    return lines;
  }

  // 在限定宽高内找最大字号，最多 maxLines 行；实在放不下就缩到最小字号并截断
  function fitTitle(ctx, text, opts) {
    const { maxW, maxH, start, min = 44, maxLines = 2, weight = 800, lineRatio = 1.16 } = opts;
    const raw = String(text || '').replace(/\s+/g, ' ').trim() || '把标题写在这里';
    for (let fs = start; fs >= min; fs -= 2) {
      ctx.font = `${weight} ${fs}px ${FONT}`;
      const lines = wrapBalanced(ctx, raw, maxW, maxLines);
      if (lines.length <= maxLines && lines.length * Math.round(fs * lineRatio) <= maxH) {
        return { fontSize: fs, lines };
      }
    }
    ctx.font = `${weight} ${min}px ${FONT}`;
    let lines = wrapBalanced(ctx, raw, maxW, maxLines);
    if (lines.length > maxLines) {
      lines = lines.slice(0, maxLines);
      const last = lines[maxLines - 1];
      lines[maxLines - 1] = last.length > 1 ? last.slice(0, -1) + '…' : last;
    }
    return { fontSize: min, lines };
  }

  function drawTitleLines(ctx, lines, fontSize, x, top, opt = {}) {
    const { align = 'left', lineRatio = 1.16, color = '#f8fafc', weight = 800 } = opt;
    const lh = Math.round(fontSize * lineRatio);
    ctx.save();
    ctx.font = `${weight} ${fontSize}px ${FONT}`;
    ctx.textAlign = align;
    ctx.textBaseline = 'top';
    ctx.fillStyle = color;
    ctx.shadowColor = 'rgba(0,0,0,0.42)';
    ctx.shadowBlur = Math.round(fontSize * 0.16);
    ctx.shadowOffsetY = Math.round(fontSize * 0.05);
    lines.forEach((l, i) => ctx.fillText(l, x, top + i * lh));
    ctx.restore();
    return lines.length * lh;
  }

  function measureSubtitle(ctx, text, maxW, fontSize) {
    const raw = String(text || '').replace(/\s+/g, ' ').trim();
    if (!raw) return null;
    ctx.save();
    ctx.font = `600 ${fontSize}px ${FONT}`;
    const padX = Math.round(fontSize * 0.62);
    const chars = Array.from(raw);
    let t = raw;
    if (ctx.measureText(t).width + padX * 2 > maxW) {
      while (chars.length > 1) {
        chars.pop();
        t = chars.join('') + '…';
        if (ctx.measureText(t).width + padX * 2 <= maxW) break;
      }
    }
    const w = Math.min(maxW, Math.ceil(ctx.measureText(t).width + padX * 2));
    const h = Math.round(fontSize * 1.72);
    ctx.restore();
    return { text: t, w, h, padX, fontSize };
  }

  function drawSubtitlePill(ctx, pill, x, y, t = themeHue(222)) {
    if (!pill) return 0;
    ctx.save();
    roundRectPath(ctx, x, y, pill.w, pill.h, pill.h / 2);
    ctx.fillStyle = t.accentSoft;
    ctx.fill();
    ctx.strokeStyle = `hsla(${(t.hue + 20) % 360} 80% 64% / 0.5)`;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = t.accent;
    ctx.font = `600 ${pill.fontSize}px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(pill.text, x + pill.padX, y + pill.h / 2 + 1);
    ctx.restore();
    return pill.h;
  }

  // 标题上方的小眉标：来自文案语义，让每张封面都有「栏目感」
  function drawKicker(ctx, text, x, y, fs, t) {
    ctx.save();
    ctx.font = `700 ${fs}px ${FONT}`;
    ctx.fillStyle = t.accent;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(String(text || ''), x, y);
    ctx.restore();
    return Math.round(fs * 1.45);
  }

  // ---------- 版式：竖版·上字下图 ----------
  function layoutTop(ctx, w, h, ratio, opts, img, hue, copy) {
    const t = themeHue(hue);
    const safe = safeRect(ratio, w, h);
    const zoneRatio = ratio === '9:16' ? 0.27 : 0.325;
    const zoneH = Math.round(h * zoneRatio);
    const kickerFs = Math.max(18, Math.round(w * 0.028));
    const kickerH = Math.round(kickerFs * 1.6);
    const shiftX = safe.x + Math.round(w * 0.062);
    const fitW = safe.w - Math.round(w * 0.062);
    const subFs = Math.round(w * 0.042);
    const pill = opts.subtitle ? measureSubtitle(ctx, opts.subtitle, Math.min(fitW, Math.round(w * 0.72)), subFs) : null;
    const subGap = pill ? Math.round(w * 0.022) : 0;
    const titleMaxH = Math.max(70, zoneH - kickerH - (pill ? pill.h + subGap : 0));
    const fit = fitTitle(ctx, opts.title, {
      maxW: fitW, maxH: titleMaxH,
      start: Math.round(w * 0.14), min: Math.round(w * 0.05), maxLines: 2, weight: 800
    });
    const lh = Math.round(fit.fontSize * 1.16);
    const titleH = fit.lines.length * lh;
    const blockH = kickerH + titleH + (pill ? subGap + pill.h : 0);
    const top = safe.y + Math.max(0, Math.round((zoneH - blockH) / 2));
    // 主标题前的小色条（主题色）
    ctx.save();
    roundRectPath(ctx, safe.x, top + kickerH + Math.round(fit.fontSize * 0.28), Math.round(w * 0.05), Math.round(w * 0.05), Math.round(w * 0.014));
    ctx.fillStyle = t.accent;
    ctx.fill();
    ctx.restore();
    drawKicker(ctx, copy.kicker, shiftX, top, kickerFs, t);
    const titleTop = top + kickerH;
    drawTitleLines(ctx, fit.lines, fit.fontSize, shiftX, titleTop, { align: 'left' });
    if (pill) { const pw = measureSubtitle(ctx, opts.subtitle, fitW, subFs); drawSubtitlePill(ctx, pw, shiftX, titleTop + titleH + subGap, t); }

    // 下方画面卡片：横向铺满安全区，底边落在安全区内
    const gap = Math.round(w * 0.034);
    const imgY = safe.y + zoneH + gap;
    const imgH = safe.y + safe.h - imgY;
    drawImageCard(ctx, img, safe.x, imgY, safe.w, imgH, Math.round(w * 0.036), t, { copy });
  }

  // ---------- 版式：横版·左文右图 / 右文左图 ----------
  function layoutSide(ctx, w, h, ratio, tpl, opts, img, hue, copy) {
    const t = themeHue(hue);
    const safe = safeRect(ratio, w, h);
    const gap = Math.round(w * 0.032);
    const textW = Math.round(safe.w * 0.46);
    const imgW = safe.w - textW - gap;
    const isLeftText = tpl === 'left';
    const imgX = isLeftText ? safe.x + textW + gap : safe.x;
    const textX = isLeftText ? safe.x : safe.x + imgW + gap;
    drawImageCard(ctx, img, imgX, safe.y, imgW, safe.h, Math.round(w * 0.024), t, { copy });

    const kickerFs = Math.max(16, Math.round(w * 0.02));
    const kickerH = Math.round(kickerFs * 1.6);
    const decoH = Math.round(h * 0.032);
    const decoGap = Math.round(h * 0.024);
    const subFs = Math.round(w * 0.03);
    const pill = opts.subtitle ? measureSubtitle(ctx, opts.subtitle, textW, subFs) : null;
    const subGap = pill ? Math.round(h * 0.024) : 0;
    const maxTitleH = Math.max(80, Math.round(safe.h * 0.54) - (pill ? pill.h + subGap : 0));
    const fit = fitTitle(ctx, opts.title, {
      maxW: textW, maxH: maxTitleH,
      start: Math.round(w * 0.1), min: Math.round(w * 0.04), maxLines: 2, weight: 800
    });
    const lh = Math.round(fit.fontSize * 1.16);
    const titleH = fit.lines.length * lh;
    const blockH = kickerH + decoH + decoGap + titleH + (pill ? subGap + pill.h : 0);
    const top = safe.y + Math.round((safe.h - blockH) / 2);

    drawKicker(ctx, copy.kicker, textX, top, kickerFs, t);
    const decoTop = top + kickerH + Math.round(kickerFs * 0.35);
    ctx.save();
    roundRectPath(ctx, textX, decoTop, Math.round(textW * 0.24), decoH, decoH / 2);
    ctx.fillStyle = t.accent;
    ctx.fill();
    ctx.restore();

    const titleTop = decoTop + decoH + decoGap;
    drawTitleLines(ctx, fit.lines, fit.fontSize, textX, titleTop, { align: 'left' });
    if (pill) drawSubtitlePill(ctx, pill, textX, titleTop + titleH + subGap, t);
  }

  // ---------- 版式：底部横条（画面铺满，文字在安全区内） ----------
  function layoutBar(ctx, w, h, ratio, opts, img, hue, copy) {
    const t = themeHue(hue);
    const safe = safeRect(ratio, w, h);
    const barTop = Math.round(h * (ratio === '9:16' ? 0.62 : 0.64));
    if (img) {
      drawImageCard(ctx, img, 0, 0, w, h, 0, t, { border: false, copy });
      const shade = ctx.createLinearGradient(0, 0, 0, h);
      shade.addColorStop(0, 'rgba(6,10,22,0.10)');
      shade.addColorStop(0.45, 'rgba(6,10,22,0.22)');
      shade.addColorStop(1, 'rgba(6,10,22,0.86)');
      ctx.fillStyle = shade;
      ctx.fillRect(0, 0, w, h);
    } else {
      drawPlaceholder(ctx, 0, 0, w, barTop, { title: opts.title, subtitle: opts.subtitle }, t, copy);
      const shade = ctx.createLinearGradient(0, 0, 0, barTop);
      shade.addColorStop(0, 'rgba(6,10,22,0)');
      shade.addColorStop(0.7, 'rgba(6,10,22,0.12)');
      shade.addColorStop(1, 'rgba(6,10,22,0.5)');
      ctx.fillStyle = shade;
      ctx.fillRect(0, 0, w, barTop);
    }

    const barH = h - barTop;
    ctx.save();
    const g = ctx.createLinearGradient(0, barTop, 0, h);
    g.addColorStop(0, 'rgba(8,12,26,0.72)');
    g.addColorStop(1, 'rgba(8,12,26,0.94)');
    ctx.fillStyle = g;
    ctx.fillRect(0, barTop, w, barH);
    ctx.fillStyle = t.accent;
    ctx.fillRect(0, barTop, w, Math.max(6, Math.round(h * 0.005)));
    ctx.restore();

    // 文字区：横条内、且左右与底部都不越过安全区
    const areaTop = barTop + Math.round(h * 0.028);
    const areaBottom = safe.y + safe.h;
    const kickerFs = Math.max(18, Math.round(w * 0.028));
    const kickerH = Math.round(kickerFs * 1.5);
    const subFs = Math.round(w * 0.036);
    const pill = opts.subtitle ? measureSubtitle(ctx, opts.subtitle, safe.w, subFs) : null;
    const subGap = pill ? Math.round(h * 0.016) : 0;
    const maxTitleH = Math.max(70, areaBottom - areaTop - kickerH - (pill ? pill.h + subGap : 0));
    const fit = fitTitle(ctx, opts.title, {
      maxW: safe.w, maxH: maxTitleH,
      start: Math.round(w * 0.1), min: Math.round(w * 0.045), maxLines: 2, weight: 800
    });
    const lh = Math.round(fit.fontSize * 1.16);
    const titleH = fit.lines.length * lh;
    const blockH = kickerH + titleH + (pill ? subGap + pill.h : 0);
    const top = areaTop + Math.max(0, Math.round((areaBottom - areaTop - blockH) / 2));
    drawKicker(ctx, copy.kicker, safe.x, top, kickerFs, t);
    const titleTop = top + kickerH;
    drawTitleLines(ctx, fit.lines, fit.fontSize, safe.x, titleTop, { align: 'left' });
    if (pill) drawSubtitlePill(ctx, pill, safe.x, titleTop + titleH + subGap, t);
  }

  // ---------- 版式：居中留白 ----------
  function layoutCenter(ctx, w, h, ratio, opts, img, hue, copy) {
    const t = themeHue(hue);
    const safe = safeRect(ratio, w, h);
    if (img) {
      drawImageCard(ctx, img, 0, 0, w, h, 0, t, { border: false, copy });
      ctx.fillStyle = 'rgba(6,10,22,0.58)';
      ctx.fillRect(0, 0, w, h);
    } else {
      // 用几何构图承接文案，不留白块
      const g = ctx.createRadialGradient(w * 0.5, h * 0.45, 10, w * 0.5, h * 0.45, w * 0.75);
      g.addColorStop(0, `hsla(${(t.hue + 18) % 360} 80% 52% / 0.22)`);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
      ctx.save();
      ctx.strokeStyle = `hsla(${(t.hue + 18) % 360} 90% 70% / 0.3)`;
      ctx.lineWidth = Math.max(3, Math.round(w * 0.005));
      for (let i = 0; i < 3; i++) {
        ctx.beginPath(); ctx.arc(w * 0.5, h * 0.5, Math.min(w, h) * (0.28 + i * 0.11), 0, Math.PI * 2); ctx.stroke();
      }
      ctx.restore();
    }
    const kickerFs = Math.max(18, Math.round(w * 0.028));
    const kickerH = Math.round(kickerFs * 1.6);
    const subFs = Math.round(w * 0.036);
    const pill = opts.subtitle ? measureSubtitle(ctx, opts.subtitle, Math.min(safe.w, Math.round(w * 0.8)), subFs) : null;
    const subGap = pill ? Math.round(h * 0.02) : 0;
    const maxTitleH = Math.max(80, safe.h - kickerH - (pill ? pill.h + subGap : 0) - Math.round(h * 0.06));
    const fit = fitTitle(ctx, opts.title, {
      maxW: safe.w, maxH: maxTitleH,
      start: Math.round(w * 0.11), min: Math.round(w * 0.05), maxLines: 2, weight: 800
    });
    const lh = Math.round(fit.fontSize * 1.16);
    const titleH = fit.lines.length * lh;
    const blockH = kickerH + titleH + (pill ? subGap + pill.h : 0);
    const top = safe.y + Math.round((safe.h - blockH) / 2);

    ctx.save();
    ctx.font = `700 ${kickerFs}px ${FONT}`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    ctx.fillStyle = t.accent;
    ctx.fillText(copy.kicker, w / 2, top);
    ctx.font = `800 ${fit.fontSize}px ${FONT}`;
    ctx.fillStyle = '#f8fafc';
    ctx.shadowColor = 'rgba(0,0,0,0.4)';
    ctx.shadowBlur = Math.round(fit.fontSize * 0.16);
    ctx.shadowOffsetY = Math.round(fit.fontSize * 0.05);
    const titleTop = top + kickerH;
    fit.lines.forEach((l, i) => ctx.fillText(l, w / 2, titleTop + i * lh));
    ctx.restore();
    if (pill) drawSubtitlePill(ctx, pill, Math.round(w / 2 - pill.w / 2), titleTop + titleH + subGap, t);

    // 底部装饰短线 + 文案标签（主题色，安全区内）
    ctx.save();
    const lineY = Math.min(safe.y + safe.h - 12, titleTop + titleH + (pill ? subGap + pill.h : 0) + Math.round(h * 0.05));
    roundRectPath(ctx, w / 2 - 48, lineY, 96, 6, 3);
    ctx.fillStyle = t.accent;
    ctx.fill();
    ctx.restore();
    if (copy.metric) {
      const mfs = Math.round(Math.min(w, h) * 0.045);
      chip(ctx, copy.metric, safe.x, safe.y + safe.h - mfs * 1.9, mfs, t, true);
    }
  }

  // ---------- 安全区参考线（只用于预览，导出时关闭） ----------
  function drawGuides(ctx, w, h, ratio) {
    const s = safeRect(ratio, w, h);
    const fs = Math.max(22, Math.round(w * 0.032));
    ctx.save();
    ctx.setLineDash([Math.round(w * 0.018), Math.round(w * 0.012)]);
    ctx.strokeStyle = 'rgba(94,234,212,0.82)';
    ctx.lineWidth = Math.max(3, Math.round(w * 0.004));
    ctx.strokeRect(s.x, s.y, s.w, s.h);
    ctx.setLineDash([]);
    ctx.strokeStyle = 'rgba(94,234,212,0.95)';
    ctx.lineWidth = Math.max(4, Math.round(w * 0.006));
    const c = Math.round(w * 0.04);
    const corners = [
      [s.x, s.y, 1, 1],
      [s.x + s.w, s.y, -1, 1],
      [s.x, s.y + s.h, 1, -1],
      [s.x + s.w, s.y + s.h, -1, -1]
    ];
    for (const [cx, cy, dx, dy] of corners) {
      ctx.beginPath();
      ctx.moveTo(cx + dx * c, cy);
      ctx.lineTo(cx, cy);
      ctx.lineTo(cx, cy + dy * c);
      ctx.stroke();
    }
    ctx.font = `600 ${fs}px ${FONT}`;
    ctx.textBaseline = 'bottom';
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(153,246,228,0.95)';
    ctx.fillText('安全区：文字与人物主体请留在框内', s.x + 2, s.y - Math.round(fs * 0.32));
    ctx.restore();
  }

  function drawBase(canvas, opts = {}, bgImg = null) {
    const ratio = SIZES[opts.ratio] ? opts.ratio : '3:4';
    const [w, h] = SIZES[ratio];
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    const template = normalizeTemplate(opts.template, ratio);
    const spec = { ...opts, ratio, template };
    const copy = analyzeCopy(opts.title, opts.subtitle);
    const hue = opts.hue !== undefined ? opts.hue : copy.hue;
    drawBackdrop(ctx, w, h, hue, copy);
    if (template === 'top') layoutTop(ctx, w, h, ratio, spec, bgImg, hue, copy);
    else if (template === 'left' || template === 'right') layoutSide(ctx, w, h, ratio, template, spec, bgImg, hue, copy);
    else if (template === 'bar') layoutBar(ctx, w, h, ratio, spec, bgImg, hue, copy);
    else layoutCenter(ctx, w, h, ratio, spec, bgImg, hue, copy);
    if (opts.guides) drawGuides(ctx, w, h, ratio);
    return canvas;
  }

  // 底图先经 preloadBackground 缓存，render 才是同步的，下载 PNG 时不会画到一半
  function render(canvas, opts = {}) {
    const ratio = SIZES[opts.ratio] ? opts.ratio : '3:4';
    const template = normalizeTemplate(opts.template, ratio);
    const spec = { ...opts, ratio, template };
    const cached = opts.bgImage ? (imgCache.get(opts.bgImage) || null) : null;
    drawBase(canvas, spec, cached);
    if (opts.bgImage && !cached) {
      preloadBackground(opts.bgImage).then(img => { if (img) drawBase(canvas, spec, img); });
    }
    return canvas;
  }

  function download(canvas, filename = 'cover.png') {
    const a = document.createElement('a');
    a.download = filename;
    a.href = canvas.toDataURL('image/png');
    a.click();
  }

  return {
    SIZES, SAFE, TEMPLATES, MOTIFS,
    templatesFor, defaultTemplate, normalizeTemplate, safeRect,
    analyzeCopy, hueFromText, themeHue,
    render, download, preloadBackground
  };
})();
