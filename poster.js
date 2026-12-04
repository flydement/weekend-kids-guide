/**
 * 高清亮色「周末遛娃分享卡」Canvas 生成器
 * 配色严格采用纯净海洋蓝 + 清新薄荷绿 + 纯白 + 珊瑚粉（无任何淡黄/暖黄底色）
 */

function loadImage(src) {
  return new Promise((resolve) => {
    if (!src) {
      resolve(null);
      return;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function wrapText(ctx, text, maxWidth, maxLines = 3) {
  const chars = Array.from(String(text || ''));
  const lines = [];
  let line = '';
  for (const ch of chars) {
    if (ch === '\n') {
      lines.push(line);
      line = '';
      if (lines.length >= maxLines) break;
      continue;
    }
    const test = line + ch;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = ch;
      if (lines.length >= maxLines) break;
    } else {
      line = test;
    }
  }
  if (line && lines.length < maxLines) {
    lines.push(line);
  } else if (line && lines.length === maxLines) {
    const last = lines[maxLines - 1];
    lines[maxLines - 1] = last.length > 2 ? `${last.slice(0, -1)}…` : last;
  }
  return lines;
}

function drawCoverImage(ctx, img, x, y, w, h, radius) {
  ctx.save();
  drawRoundedRect(ctx, x, y, w, h, radius);
  ctx.clip();
  if (img) {
    const scale = Math.max(w / img.width, h / img.height);
    const dw = img.width * scale;
    const dh = img.height * scale;
    ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
  } else {
    const grad = ctx.createLinearGradient(x, y, x + w, y + h);
    grad.addColorStop(0, '#0EA5E9');
    grad.addColorStop(1, '#10B981');
    ctx.fillStyle = grad;
    ctx.fillRect(x, y, w, h);
  }
  ctx.restore();
}

/**
 * 生成单个遛娃地点的安利卡片（900 × 1260 高清 PNG）
 */
export async function generateSpotPoster(spot, cityName = '深圳', photoOverride = null) {
  const W = 900;
  const H = 1260;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  // 清爽冰蓝纯白渐变背景（严格无淡黄）
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#EAF6FF');
  bg.addColorStop(0.55, '#F5FAFE');
  bg.addColorStop(1, '#E6FBF3');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // 顶部装饰云弧
  ctx.fillStyle = 'rgba(14, 165, 233, 0.08)';
  ctx.beginPath();
  ctx.arc(820, 90, 180, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(16, 185, 129, 0.08)';
  ctx.beginPath();
  ctx.arc(90, 1180, 160, 0, Math.PI * 2);
  ctx.fill();

  // 主白卡片
  ctx.save();
  ctx.shadowColor = 'rgba(12, 54, 92, 0.10)';
  ctx.shadowBlur = 32;
  ctx.shadowOffsetY = 12;
  drawRoundedRect(ctx, 44, 44, W - 88, H - 88, 32);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.restore();

  // 顶栏品牌标识
  ctx.fillStyle = '#0284C7';
  drawRoundedRect(ctx, 84, 80, 196, 40, 20);
  ctx.fill();
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 20px "PingFang SC", "Noto Sans SC", system-ui, sans-serif';
  ctx.fillText('周末去哪里遛娃', 108, 107);

  ctx.fillStyle = '#059669';
  ctx.font = '600 21px "PingFang SC", "Noto Sans SC", system-ui, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText(`${cityName} · ${spot.district}`, W - 84, 107);
  ctx.textAlign = 'left';

  // 实景封面大图
  const coverImg = await loadImage(photoOverride || spot.cover);
  drawCoverImage(ctx, coverImg, 84, 144, W - 168, 410, 24);

  // 封面左下角年龄段亮色徽章
  drawRoundedRect(ctx, 104, 494, 240, 42, 21);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
  ctx.fill();
  ctx.fillStyle = '#0284C7';
  ctx.font = '700 20px "PingFang SC", "Noto Sans SC", system-ui, sans-serif';
  ctx.fillText(`👶 ${spot.ageLabel}`, 124, 522);

  // 地点主标题
  ctx.fillStyle = '#0F172A';
  ctx.font = '800 36px "PingFang SC", "Noto Sans SC", system-ui, sans-serif';
  const titleLines = wrapText(ctx, spot.name, W - 168, 2);
  let y = 608;
  for (const line of titleLines) {
    ctx.fillText(line, 84, y);
    y += 48;
  }

  // 一句话亮点
  ctx.fillStyle = '#475569';
  ctx.font = '500 23px "PingFang SC", "Noto Sans SC", system-ui, sans-serif';
  const sumLines = wrapText(ctx, spot.summary, W - 168, 2);
  y += 4;
  for (const line of sumLines) {
    ctx.fillText(line, 84, y);
    y += 34;
  }

  // 3 格核心信息胶囊（费用 / 时长 / 适合年龄）
  y += 18;
  const infoCards = [
    { label: '费用参考', value: spot.priceText.slice(0, 14), bg: '#E0F2FE', fg: '#0369A1' },
    { label: '建议游玩', value: spot.duration, bg: '#D1FAE5', fg: '#047857' },
    { label: '拥挤程度', value: (spot.crowdLevel || '适中').slice(0, 10), bg: '#FFE4E6', fg: '#BE123C' },
  ];
  const boxW = (W - 168 - 28) / 3;
  infoCards.forEach((item, idx) => {
    const bx = 84 + idx * (boxW + 14);
    drawRoundedRect(ctx, bx, y, boxW, 86, 18);
    ctx.fillStyle = item.bg;
    ctx.fill();
    ctx.fillStyle = item.fg;
    ctx.font = '600 18px "PingFang SC", "Noto Sans SC", system-ui, sans-serif';
    ctx.fillText(item.label, bx + 18, y + 32);
    ctx.fillStyle = '#0F172A';
    ctx.font = '700 21px "PingFang SC", "Noto Sans SC", system-ui, sans-serif';
    ctx.fillText(item.value, bx + 18, y + 66);
  });

  // 玩什么清单
  y += 126;
  ctx.fillStyle = '#0284C7';
  ctx.font = '700 24px "PingFang SC", "Noto Sans SC", system-ui, sans-serif';
  ctx.fillText('🎯 周末去玩什么', 84, y);
  y += 38;

  ctx.fillStyle = '#1E293B';
  ctx.font = '500 22px "PingFang SC", "Noto Sans SC", system-ui, sans-serif';
  (spot.highlights || []).slice(0, 3).forEach((hl) => {
    const lines = wrapText(ctx, `• ${hl}`, W - 180, 2);
    lines.forEach((l) => {
      ctx.fillText(l, 92, y);
      y += 32;
    });
    y += 6;
  });

  // 宝爸宝妈防踩坑贴士
  y += 10;
  drawRoundedRect(ctx, 84, y, W - 168, 120, 20);
  ctx.fillStyle = '#F0F9FF';
  ctx.fill();
  ctx.strokeStyle = '#BAE6FD';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = '#0369A1';
  ctx.font = '700 20px "PingFang SC", "Noto Sans SC", system-ui, sans-serif';
  ctx.fillText('💡 带娃避坑 & 装备提醒', 108, y + 36);
  ctx.fillStyle = '#334155';
  ctx.font = '500 20px "PingFang SC", "Noto Sans SC", system-ui, sans-serif';
  const tipLines = wrapText(ctx, spot.tips, W - 216, 2);
  tipLines.forEach((l, i) => {
    ctx.fillText(l, 108, y + 70 + i * 28);
  });

  // 底部签名条
  ctx.strokeStyle = '#E2ECF5';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(84, H - 116);
  ctx.lineTo(W - 84, H - 116);
  ctx.stroke();

  ctx.fillStyle = '#64748B';
  ctx.font = '500 20px "PingFang SC", "Noto Sans SC", system-ui, sans-serif';
  ctx.fillText('分享给同城宝爸宝妈 · 周末轻松带娃不纠结', 84, H - 76);

  ctx.fillStyle = '#0EA5E9';
  ctx.font = '700 20px "PingFang SC", "Noto Sans SC", system-ui, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText(`★ ${spot.rating || 4.8} 好评推荐`, W - 84, H - 76);
  ctx.textAlign = 'left';

  return canvas.toDataURL('image/png');
}

/**
 * 生成「我的周末遛娃清单」多地点汇总海报（900 × 1260 高清 PNG）
 */
export async function generateListPoster(spots, cityName = '深圳', title = '本周末遛娃精选清单') {
  const W = 900;
  const H = 1260;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#E0F2FE');
  bg.addColorStop(0.5, '#F4F9FD');
  bg.addColorStop(1, '#DCFCE7');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  ctx.save();
  ctx.shadowColor = 'rgba(14, 52, 90, 0.10)';
  ctx.shadowBlur = 32;
  ctx.shadowOffsetY = 12;
  drawRoundedRect(ctx, 44, 44, W - 88, H - 88, 32);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.restore();

  // 头部 banner
  const headerGrad = ctx.createLinearGradient(44, 44, W - 44, 230);
  headerGrad.addColorStop(0, '#0284C7');
  headerGrad.addColorStop(1, '#0EA5E9');
  ctx.save();
  drawRoundedRect(ctx, 44, 44, W - 88, 196, 32);
  ctx.fillStyle = headerGrad;
  ctx.fill();
  ctx.restore();

  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  ctx.font = '600 22px "PingFang SC", "Noto Sans SC", system-ui, sans-serif';
  ctx.fillText(`📍 ${cityName} · 周末去哪里遛娃`, 88, 108);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = '800 42px "PingFang SC", "Noto Sans SC", system-ui, sans-serif';
  ctx.fillText(title, 88, 168);

  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.font = '500 21px "PingFang SC", "Noto Sans SC", system-ui, sans-serif';
  ctx.fillText(`共精选 ${spots.length} 处宝藏带娃好去处 · 保存发给宝爸宝妈一起约`, 88, 210);

  let y = 278;
  const maxShow = Math.min(spots.length, 5);
  for (let i = 0; i < maxShow; i++) {
    const s = spots[i];
    drawRoundedRect(ctx, 84, y, W - 168, 148, 20);
    ctx.fillStyle = i % 2 === 0 ? '#F4F9FD' : '#F2FCF8';
    ctx.fill();

    // 序号圆徽
    ctx.fillStyle = i % 2 === 0 ? '#0284C7' : '#059669';
    ctx.beginPath();
    ctx.arc(124, y + 48, 22, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '800 22px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(String(i + 1), 124, y + 56);
    ctx.textAlign = 'left';

    ctx.fillStyle = '#0F172A';
    ctx.font = '700 26px "PingFang SC", "Noto Sans SC", system-ui, sans-serif';
    const nameLine = wrapText(ctx, s.name, W - 270, 1)[0];
    ctx.fillText(nameLine, 162, y + 52);

    ctx.fillStyle = '#0369A1';
    ctx.font = '600 19px "PingFang SC", "Noto Sans SC", system-ui, sans-serif';
    ctx.fillText(`${s.district}  ·  ${s.ageLabel}  ·  ${s.priceText.slice(0, 12)}`, 162, y + 86);

    ctx.fillStyle = '#475569';
    ctx.font = '500 19px "PingFang SC", "Noto Sans SC", system-ui, sans-serif';
    const hl = wrapText(ctx, `玩什么：${(s.highlights && s.highlights[0]) || s.summary}`, W - 270, 1)[0];
    ctx.fillText(hl, 162, y + 120);

    y += 168;
  }

  if (spots.length > maxShow) {
    ctx.fillStyle = '#64748B';
    ctx.font = '600 21px "PingFang SC", "Noto Sans SC", system-ui, sans-serif';
    ctx.fillText(`…… 还有其余 ${spots.length - maxShow} 处收藏地点，打开链接查看完整攻略`, 88, y + 12);
  }

  ctx.fillStyle = '#64748B';
  ctx.font = '500 20px "PingFang SC", "Noto Sans SC", system-ui, sans-serif';
  ctx.fillText('周末去哪里遛娃 · 城市亲子出游图鉴', 88, H - 76);

  return canvas.toDataURL('image/png');
}
