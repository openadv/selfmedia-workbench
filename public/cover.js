// 封面工坊：纯前端 Canvas 渲染，AI 只出文字，不出图
window.CoverStudio = (() => {
  const SIZES = {
    '3:4': [900, 1200],
    '4:3': [1200, 900],
    '9:16': [900, 1600]
  };
  const TEMPLATES = {
    bold: '大字报',
    bar: '底部横条',
    center: '居中留白'
  };

  function wrap(ctx, text, maxWidth) {
    const lines = [];
    for (const para of String(text || '').split('\n')) {
      let line = '';
      for (const ch of para) {
        if (ctx.measureText(line + ch).width > maxWidth && line) {
          lines.push(line); line = ch;
        } else line += ch;
      }
      if (line) lines.push(line);
    }
    return lines;
  }

  function render(canvas, opts = {}) {
    const { title = '把标题写在这里', subtitle = '', template = 'bold', ratio = '3:4' } = opts;
    const [w, h] = SIZES[ratio] || SIZES['3:4'];
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d');

    const bg = ctx.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, '#0b1022');
    bg.addColorStop(0.55, '#141b36');
    bg.addColorStop(1, '#1c1338');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);

    // 光晕
    const glow = ctx.createRadialGradient(w * 0.85, h * 0.18, 10, w * 0.85, h * 0.18, w * 0.8);
    glow.addColorStop(0, 'rgba(124,140,255,0.34)');
    glow.addColorStop(0.5, 'rgba(34,211,238,0.10)');
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow; ctx.fillRect(0, 0, w, h);

    // 细网格
    ctx.strokeStyle = 'rgba(148,163,184,0.07)'; ctx.lineWidth = 1;
    const step = Math.round(w / 12);
    for (let x = step; x < w; x += step) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
    for (let y = step; y < h; y += step) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }

    const pad = Math.round(w * 0.09);
    ctx.textBaseline = 'top';

    if (template === 'bold') {
      // 大字报：左侧竖条 + 大标题居中偏上
      ctx.fillStyle = '#22d3ee'; ctx.fillRect(pad, h * 0.17, 8, Math.round(h * 0.06));
      ctx.font = `700 ${Math.round(w * 0.095)}px "PingFang SC","Microsoft YaHei",sans-serif`;
      const lines = wrap(ctx, title, w - pad * 2);
      let y = h * 0.27;
      for (const l of lines) {
        ctx.fillStyle = '#f8fafc'; ctx.fillText(l, pad, y);
        y += Math.round(w * 0.115);
      }
      if (subtitle) {
        ctx.font = `500 ${Math.round(w * 0.042)}px "PingFang SC","Microsoft YaHei",sans-serif`;
        ctx.fillStyle = '#a5b4fc';
        const subs = wrap(ctx, subtitle, w - pad * 2);
        let sy = Math.max(y + 24, h * 0.72);
        for (const l of subs.slice(0, 3)) { ctx.fillText(l, pad, sy); sy += Math.round(w * 0.06); }
      }
    } else if (template === 'bar') {
      // 底部横条：底部深色玻璃条承托标题
      const barH = Math.round(h * 0.36);
      ctx.fillStyle = 'rgba(6,10,22,0.78)';
      ctx.fillRect(0, h - barH, w, barH);
      ctx.fillStyle = '#7c8cff'; ctx.fillRect(0, h - barH, w, 6);
      ctx.font = `700 ${Math.round(w * 0.075)}px "PingFang SC","Microsoft YaHei",sans-serif`;
      const lines = wrap(ctx, title, w - pad * 2);
      let y = h - barH + Math.round(h * 0.055);
      for (const l of lines.slice(0, 3)) { ctx.fillStyle = '#f8fafc'; ctx.fillText(l, pad, y); y += Math.round(w * 0.095); }
      if (subtitle) {
        ctx.font = `500 ${Math.round(w * 0.036)}px "PingFang SC","Microsoft YaHei",sans-serif`;
        ctx.fillStyle = '#a5b0c8'; ctx.fillText(subtitle.slice(0, 26), pad, Math.min(y + 8, h - 54));
      }
    } else {
      // 居中留白：极简大留白，标题居中
      ctx.textAlign = 'center';
      ctx.font = `700 ${Math.round(w * 0.082)}px "PingFang SC","Microsoft YaHei",sans-serif`;
      const lines = wrap(ctx, title, w - pad * 2);
      const lh = Math.round(w * 0.108);
      let y = h / 2 - (lines.length * lh) / 2 - (subtitle ? 20 : 0);
      for (const l of lines) { ctx.fillStyle = '#f8fafc'; ctx.fillText(l, w / 2, y); y += lh; }
      if (subtitle) {
        ctx.font = `500 ${Math.round(w * 0.038)}px "PingFang SC","Microsoft YaHei",sans-serif`;
        ctx.fillStyle = '#67e8f9'; ctx.fillText(subtitle.slice(0, 26), w / 2, y + 16);
      }
      ctx.fillStyle = 'rgba(124,140,255,0.65)'; ctx.fillRect(w / 2 - 40, h * 0.84, 80, 4);
      ctx.textAlign = 'left';
    }
    return canvas;
  }

  function download(canvas, filename = 'cover.png') {
    const a = document.createElement('a');
    a.download = filename;
    a.href = canvas.toDataURL('image/png');
    a.click();
  }

  return { SIZES, TEMPLATES, render, download };
})();
