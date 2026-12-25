// 封面工坊：AI 出底图（Agnes 免费图像模型）+ 前端 Canvas 排版（文字 + 画面分区）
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
    top: { label: '竖版·上字下图', orient: 'portrait', desc: '上方两排大标题，下方是人物 / 视频画面；文字与人物都在安全区内' },
    bar: { label: '竖版·底部横条', orient: 'portrait', desc: '画面铺满整张，标题压在底部深色横条，文字落在安全区内' },
    center: { label: '居中留白', orient: 'any', desc: '标题居中，适合纯文字或极简底图' },
    left: { label: '横版·左文右图', orient: 'landscape', desc: '左侧两排大标题，右侧是人物 / 视频画面；文字与人物都在安全区内' },
    right: { label: '横版·右文左图', orient: 'landscape', desc: '右侧两排大标题，左侧是人物 / 视频画面；文字与人物都在安全区内' }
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

  // ---------- 基础绘制工具 ----------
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

  function drawBackdrop(ctx, w, h) {
    const bg = ctx.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, '#0b1022');
    bg.addColorStop(0.55, '#141b36');
    bg.addColorStop(1, '#1c1338');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);
    const glow = ctx.createRadialGradient(w * 0.85, h * 0.16, 10, w * 0.85, h * 0.16, w * 0.85);
    glow.addColorStop(0, 'rgba(124,140,255,0.32)');
    glow.addColorStop(0.5, 'rgba(34,211,238,0.10)');
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(148,163,184,0.06)';
    ctx.lineWidth = 1;
    const step = Math.round(w / 12);
    for (let x = step; x < w; x += step) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
    for (let y = step; y < h; y += step) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }
  }

  // 没有底图时的「画面区」占位：人物剪影 + 说明，让版式一眼能看懂
  function drawPlaceholder(ctx, x, y, w, h, opt = {}) {
    const figureY = opt.figureY ?? 0.42;
    const hintY = opt.hintY ?? 0.88;
    const hint = opt.hint === undefined ? '人物 / 视频画面区' : opt.hint;
    const g = ctx.createLinearGradient(x, y, x + w, y + h);
    g.addColorStop(0, '#1a2450');
    g.addColorStop(0.55, '#202a5c');
    g.addColorStop(1, '#2c1f52');
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = 'rgba(148,163,184,0.10)';
    ctx.lineWidth = 1;
    const step = Math.max(48, Math.round(Math.min(w, h) / 7));
    for (let gx = x + step; gx < x + w; gx += step) { ctx.beginPath(); ctx.moveTo(gx, y); ctx.lineTo(gx, y + h); ctx.stroke(); }
    for (let gy = y + step; gy < y + h; gy += step) { ctx.beginPath(); ctx.moveTo(x, gy); ctx.lineTo(x + w, gy); ctx.stroke(); }
    const cx = x + w / 2;
    const cy = y + h * figureY;
    const unit = Math.min(w, h);
    const r = unit * 0.08;
    const sh = unit * 0.24;
    ctx.fillStyle = 'rgba(165,180,252,0.32)';
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath();
    ctx.ellipse(cx, cy + r + unit * 0.03 + sh / 2, unit * 0.18, sh / 2, 0, Math.PI, Math.PI * 2, false);
    ctx.closePath(); ctx.fill();
    if (hint) {
      ctx.fillStyle = 'rgba(203,213,225,0.72)';
      ctx.font = `500 ${Math.round(unit * 0.046)}px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(hint, cx, y + h * hintY);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
    }
  }

  // 画面卡片：按 cover 方式裁剪填满，人物主体居中偏上，绝不拉伸变形
  function drawImageCard(ctx, img, x, y, w, h, radius, opt = {}) {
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
    } else {
      drawPlaceholder(ctx, x, y, w, h, opt.placeholder || {});
    }
    ctx.restore();
    if (opt.border !== false) {
      ctx.save();
      roundRectPath(ctx, x, y, w, h, radius);
      ctx.strokeStyle = 'rgba(255,255,255,0.14)';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
    }
  }

  // ---------- 文字排版 ----------
  function wrap(ctx, text, maxWidth) {
    const lines = [];
    for (const para of String(text || '').split('\n')) {
      let line = '';
      for (const ch of para) {
        if (line && ctx.measureText(line + ch).width > maxWidth) {
          lines.push(line);
          line = ch;
        } else {
          line += ch;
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
    const chars = Array.from(String(text || '').replace(/\s+/g, ' ').trim());
    for (let k = lines.length; k <= maxLines; k++) {
      const per = Math.ceil(chars.length / k);
      const parts = [];
      for (let i = 0; i < chars.length; i += per) parts.push(chars.slice(i, i + per).join(''));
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

  function drawSubtitlePill(ctx, pill, x, y) {
    if (!pill) return 0;
    ctx.save();
    roundRectPath(ctx, x, y, pill.w, pill.h, pill.h / 2);
    ctx.fillStyle = 'rgba(34,211,238,0.14)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(94,234,212,0.42)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = '#99f6e4';
    ctx.font = `600 ${pill.fontSize}px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(pill.text, x + pill.padX, y + pill.h / 2 + 1);
    ctx.restore();
    return pill.h;
  }

  // ---------- 版式：竖版·上字下图 ----------
  function layoutTop(ctx, w, h, ratio, opts, img) {
    const safe = safeRect(ratio, w, h);
    const zoneRatio = ratio === '9:16' ? 0.27 : 0.325;
    const zoneH = Math.round(h * zoneRatio);
    const subFs = Math.round(w * 0.042);
    const pill = opts.subtitle ? measureSubtitle(ctx, opts.subtitle, Math.min(safe.w, Math.round(w * 0.72)), subFs) : null;
    const subGap = pill ? Math.round(w * 0.022) : 0;
    const titleMaxH = Math.max(80, zoneH - (pill ? pill.h + subGap : 0));
    const fit = fitTitle(ctx, opts.title, {
      maxW: safe.w,
      maxH: titleMaxH,
      start: Math.round(w * 0.15),
      min: Math.round(w * 0.05),
      maxLines: 2,
      weight: 800
    });
    const lh = Math.round(fit.fontSize * 1.16);
    const titleH = fit.lines.length * lh;
    const blockH = titleH + (pill ? subGap + pill.h : 0);
    const top = safe.y + Math.max(0, Math.round((zoneH - blockH) / 2));
    drawTitleLines(ctx, fit.lines, fit.fontSize, safe.x, top, { align: 'left' });
    if (pill) drawSubtitlePill(ctx, pill, safe.x, top + titleH + subGap);

    // 下方画面卡片：横向铺满安全区，底边落在安全区内
    const gap = Math.round(w * 0.034);
    const imgY = safe.y + zoneH + gap;
    const imgH = safe.y + safe.h - imgY;
    drawImageCard(ctx, img, safe.x, imgY, safe.w, imgH, Math.round(w * 0.036));
  }

  // ---------- 版式：横版·左文右图 / 右文左图 ----------
  function layoutSide(ctx, w, h, ratio, tpl, opts, img) {
    const safe = safeRect(ratio, w, h);
    const gap = Math.round(w * 0.032);
    const textW = Math.round(safe.w * 0.46);
    const imgW = safe.w - textW - gap;
    const isLeftText = tpl === 'left';
    const imgX = isLeftText ? safe.x + textW + gap : safe.x;
    const textX = isLeftText ? safe.x : safe.x + imgW + gap;
    drawImageCard(ctx, img, imgX, safe.y, imgW, safe.h, Math.round(w * 0.024));

    const decoH = Math.round(h * 0.04);
    const decoGap = Math.round(h * 0.028);
    const subFs = Math.round(w * 0.03);
    const pill = opts.subtitle ? measureSubtitle(ctx, opts.subtitle, textW, subFs) : null;
    const subGap = pill ? Math.round(h * 0.024) : 0;
    const maxTitleH = Math.max(80, Math.round(safe.h * 0.58) - (pill ? pill.h + subGap : 0));
    const fit = fitTitle(ctx, opts.title, {
      maxW: textW,
      maxH: maxTitleH,
      start: Math.round(w * 0.105),
      min: Math.round(w * 0.04),
      maxLines: 2,
      weight: 800
    });
    const lh = Math.round(fit.fontSize * 1.16);
    const titleH = fit.lines.length * lh;
    const blockH = decoH + decoGap + titleH + (pill ? subGap + pill.h : 0);
    const top = safe.y + Math.round((safe.h - blockH) / 2);

    // 装饰短横条
    ctx.save();
    roundRectPath(ctx, textX, top, Math.round(textW * 0.24), decoH, decoH / 2);
    ctx.fillStyle = '#22d3ee';
    ctx.fill();
    ctx.restore();

    const titleTop = top + decoH + decoGap;
    drawTitleLines(ctx, fit.lines, fit.fontSize, textX, titleTop, { align: 'left' });
    if (pill) drawSubtitlePill(ctx, pill, textX, titleTop + titleH + subGap);
  }

  // ---------- 版式：底部横条（画面铺满，文字在安全区内） ----------
  function layoutBar(ctx, w, h, ratio, opts, img) {
    const safe = safeRect(ratio, w, h);
    if (img) {
      drawImageCard(ctx, img, 0, 0, w, h, 0, { border: false });
      const shade = ctx.createLinearGradient(0, 0, 0, h);
      shade.addColorStop(0, 'rgba(6,10,22,0.10)');
      shade.addColorStop(0.45, 'rgba(6,10,22,0.22)');
      shade.addColorStop(1, 'rgba(6,10,22,0.86)');
      ctx.fillStyle = shade;
      ctx.fillRect(0, 0, w, h);
    } else {
      drawPlaceholder(ctx, 0, 0, w, h, { figureY: 0.30, hintY: 0.54 });
      const shade = ctx.createLinearGradient(0, 0, 0, h);
      shade.addColorStop(0, 'rgba(6,10,22,0)');
      shade.addColorStop(0.5, 'rgba(6,10,22,0.28)');
      shade.addColorStop(1, 'rgba(6,10,22,0.9)');
      ctx.fillStyle = shade;
      ctx.fillRect(0, 0, w, h);
    }

    const barTop = Math.round(h * (ratio === '9:16' ? 0.62 : 0.64));
    const barH = h - barTop;
    ctx.save();
    const g = ctx.createLinearGradient(0, barTop, 0, h);
    g.addColorStop(0, 'rgba(8,12,26,0.72)');
    g.addColorStop(1, 'rgba(8,12,26,0.94)');
    ctx.fillStyle = g;
    ctx.fillRect(0, barTop, w, barH);
    ctx.fillStyle = '#22d3ee';
    ctx.fillRect(0, barTop, w, Math.max(6, Math.round(h * 0.005)));
    ctx.restore();

    // 文字区：横条内、且左右与底部都不越过安全区
    const areaTop = barTop + Math.round(h * 0.028);
    const areaBottom = safe.y + safe.h;
    const subFs = Math.round(w * 0.036);
    const pill = opts.subtitle ? measureSubtitle(ctx, opts.subtitle, safe.w, subFs) : null;
    const subGap = pill ? Math.round(h * 0.016) : 0;
    const maxTitleH = Math.max(80, areaBottom - areaTop - (pill ? pill.h + subGap : 0));
    const fit = fitTitle(ctx, opts.title, {
      maxW: safe.w,
      maxH: maxTitleH,
      start: Math.round(w * 0.1),
      min: Math.round(w * 0.045),
      maxLines: 2,
      weight: 800
    });
    const lh = Math.round(fit.fontSize * 1.16);
    const titleH = fit.lines.length * lh;
    const blockH = titleH + (pill ? subGap + pill.h : 0);
    const top = areaTop + Math.max(0, Math.round((areaBottom - areaTop - blockH) / 2));
    drawTitleLines(ctx, fit.lines, fit.fontSize, safe.x, top, { align: 'left' });
    if (pill) drawSubtitlePill(ctx, pill, safe.x, top + titleH + subGap);
  }

  // ---------- 版式：居中留白 ----------
  function layoutCenter(ctx, w, h, ratio, opts, img) {
    const safe = safeRect(ratio, w, h);
    if (img) {
      drawImageCard(ctx, img, 0, 0, w, h, 0, { border: false });
      ctx.fillStyle = 'rgba(6,10,22,0.58)';
      ctx.fillRect(0, 0, w, h);
    }
    const subFs = Math.round(w * 0.036);
    const pill = opts.subtitle ? measureSubtitle(ctx, opts.subtitle, Math.min(safe.w, Math.round(w * 0.8)), subFs) : null;
    const subGap = pill ? Math.round(h * 0.02) : 0;
    const maxTitleH = Math.max(80, safe.h - (pill ? pill.h + subGap : 0) - Math.round(h * 0.06));
    const fit = fitTitle(ctx, opts.title, {
      maxW: safe.w,
      maxH: maxTitleH,
      start: Math.round(w * 0.11),
      min: Math.round(w * 0.05),
      maxLines: 2,
      weight: 800
    });
    const lh = Math.round(fit.fontSize * 1.16);
    const titleH = fit.lines.length * lh;
    const blockH = titleH + (pill ? subGap + pill.h : 0);
    const top = safe.y + Math.round((safe.h - blockH) / 2);

    ctx.save();
    ctx.font = `800 ${fit.fontSize}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#f8fafc';
    ctx.shadowColor = 'rgba(0,0,0,0.4)';
    ctx.shadowBlur = Math.round(fit.fontSize * 0.16);
    ctx.shadowOffsetY = Math.round(fit.fontSize * 0.05);
    fit.lines.forEach((l, i) => ctx.fillText(l, w / 2, top + i * lh));
    ctx.restore();
    if (pill) drawSubtitlePill(ctx, pill, Math.round(w / 2 - pill.w / 2), top + titleH + subGap);

    // 底部装饰短线（安全区内）
    ctx.save();
    const lineY = Math.min(safe.y + safe.h - 12, top + blockH + Math.round(h * 0.05));
    roundRectPath(ctx, w / 2 - 48, lineY, 96, 6, 3);
    ctx.fillStyle = 'rgba(124,140,255,0.75)';
    ctx.fill();
    ctx.restore();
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
    drawBackdrop(ctx, w, h);
    if (template === 'top') layoutTop(ctx, w, h, ratio, spec, bgImg);
    else if (template === 'left' || template === 'right') layoutSide(ctx, w, h, ratio, template, spec, bgImg);
    else if (template === 'bar') layoutBar(ctx, w, h, ratio, spec, bgImg);
    else layoutCenter(ctx, w, h, ratio, spec, bgImg);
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
    SIZES, SAFE, TEMPLATES,
    templatesFor, defaultTemplate, normalizeTemplate, safeRect,
    render, download, preloadBackground
  };
})();
