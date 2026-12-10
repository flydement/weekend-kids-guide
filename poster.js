/**
 * 高清亮色「周末遛娃分享卡」Canvas 生成器（v3.0）
 * 配色严格采用纯净海洋蓝 + 清新薄荷绿 + 纯白 + 珊瑚粉（严格零淡黄/暖黄底色）
 * 支持 4 种高清海报：
 * 1. 单个地点安利卡 (generateSpotPoster)
 * 2. 拍立得实景打卡卡 (generatePhotoCardPoster)
 * 3. 多地点收藏/推荐清单卡 (generateListPoster)
 * 4. 周六+周日两天亲子行程与行前装备总卡 (generateWeekendPlanPoster)
 */

const FONT_STACK = '"PingFang SC", "Noto Sans SC", "Hiragino Sans GB", system-ui, sans-serif';

function loadImage(src, timeoutMs = 6000) {
  return new Promise((resolve) => {
    if (!src) {
      resolve(null);
      return;
    }
    const img = new Image();
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(val);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    if (!/^(data:|blob:)/i.test(String(src))) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => finish(img);
    img.onerror = () => finish(null);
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

function fitSingleLine(ctx, text, maxWidth) {
  return wrapText(ctx, text, maxWidth, 1)[0] || '';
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

function getShortPrice(spot) {
  if (spot.priceShort) return spot.priceShort;
  const raw = String(spot.priceText || '免费').split('（')[0].trim();
  return raw.length > 10 ? `${raw.slice(0, 9)}…` : raw;
}

/**
 * 1. 生成单个遛娃地点的安利卡片（900 × 1260 高清 PNG）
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
  bg.addColorStop(0, '#E6F5FF');
  bg.addColorStop(0.55, '#F5FAFE');
  bg.addColorStop(1, '#E4FBF1');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  ctx.fillStyle = 'rgba(14, 165, 233, 0.09)';
  ctx.beginPath();
  ctx.arc(820, 90, 180, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(16, 185, 129, 0.09)';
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
  drawRoundedRect(ctx, 84, 80, 212, 42, 21);
  ctx.fill();
  ctx.fillStyle = '#FFFFFF';
  ctx.font = `700 20px ${FONT_STACK}`;
  ctx.fillText('🪁 周末去哪里遛娃', 102, 108);

  ctx.fillStyle = '#059669';
  ctx.font = `700 21px ${FONT_STACK}`;
  ctx.textAlign = 'right';
  ctx.fillText(`📍 ${cityName} · ${spot.district}`, W - 84, 108);
  ctx.textAlign = 'left';

  // 实景封面大图
  const coverImg = await loadImage(photoOverride || spot.cover);
  drawCoverImage(ctx, coverImg, 84, 146, W - 168, 404, 24);

  // 封面左下角年龄段亮色徽章
  ctx.font = `700 20px ${FONT_STACK}`;
  const ageTxt = `👶 ${spot.ageLabel}`;
  const ageW = Math.min(ctx.measureText(ageTxt).width + 38, 360);
  drawRoundedRect(ctx, 104, 490, ageW, 42, 21);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
  ctx.fill();
  ctx.fillStyle = '#0284C7';
  ctx.fillText(fitSingleLine(ctx, ageTxt, ageW - 28), 122, 518);

  // 地点主标题
  ctx.fillStyle = '#0F172A';
  ctx.font = `800 34px ${FONT_STACK}`;
  const titleLines = wrapText(ctx, spot.name, W - 168, 2);
  let y = 602;
  for (const line of titleLines) {
    ctx.fillText(line, 84, y);
    y += 45;
  }

  // 一句话亮点
  ctx.fillStyle = '#475569';
  ctx.font = `500 22px ${FONT_STACK}`;
  const sumLines = wrapText(ctx, spot.summary, W - 168, 2);
  y += 2;
  for (const line of sumLines) {
    ctx.fillText(line, 84, y);
    y += 32;
  }

  // 3 格核心信息胶囊
  y += 14;
  const infoCards = [
    { label: '费用参考', value: getShortPrice(spot), bg: '#E0F2FE', fg: '#0369A1' },
    { label: '建议游玩', value: spot.duration || '2 - 4 小时', bg: '#D1FAE5', fg: '#047857' },
    {
      label: '现场人流',
      value: String(spot.crowdLevel || '适中').split('（')[0].split('，')[0],
      bg: '#FFE4E6',
      fg: '#BE123C',
    },
  ];
  const boxW = (W - 168 - 28) / 3;
  infoCards.forEach((item, idx) => {
    const bx = 84 + idx * (boxW + 14);
    drawRoundedRect(ctx, bx, y, boxW, 84, 18);
    ctx.fillStyle = item.bg;
    ctx.fill();
    ctx.fillStyle = item.fg;
    ctx.font = `600 17px ${FONT_STACK}`;
    ctx.fillText(item.label, bx + 16, y + 30);
    ctx.fillStyle = '#0F172A';
    ctx.font = `700 20px ${FONT_STACK}`;
    ctx.fillText(fitSingleLine(ctx, item.value, boxW - 32), bx + 16, y + 63);
  });

  // 玩什么清单
  y += 120;
  ctx.fillStyle = '#0284C7';
  ctx.font = `700 23px ${FONT_STACK}`;
  ctx.fillText('🎯 周末去玩什么', 84, y);
  y += 34;

  ctx.fillStyle = '#1E293B';
  ctx.font = `500 20px ${FONT_STACK}`;
  const maxListY = H - 270;
  (spot.highlights || []).slice(0, 3).forEach((hl) => {
    if (y > maxListY) return;
    const lines = wrapText(ctx, `• ${hl}`, W - 180, 2);
    lines.forEach((l) => {
      if (y <= maxListY) {
        ctx.fillText(l, 92, y);
        y += 30;
      }
    });
    y += 4;
  });

  // 宝爸宝妈防踩坑贴士
  const tipY = H - 252;
  drawRoundedRect(ctx, 84, tipY, W - 168, 118, 20);
  ctx.fillStyle = '#F0F9FF';
  ctx.fill();
  ctx.strokeStyle = '#BAE6FD';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = '#0369A1';
  ctx.font = `700 20px ${FONT_STACK}`;
  ctx.fillText('💡 带娃避坑 & 装备提醒', 108, tipY + 35);
  ctx.fillStyle = '#334155';
  ctx.font = `500 19px ${FONT_STACK}`;
  const tipLines = wrapText(ctx, spot.tips, W - 216, 2);
  tipLines.forEach((l, i) => {
    ctx.fillText(l, 108, tipY + 67 + i * 28);
  });

  // 底部签名条
  ctx.strokeStyle = '#E2ECF5';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(84, H - 114);
  ctx.lineTo(W - 84, H - 114);
  ctx.stroke();

  ctx.fillStyle = '#64748B';
  ctx.font = `500 19px ${FONT_STACK}`;
  ctx.fillText('保存图片转发给同城宝爸宝妈 · 周末轻松带娃不纠结', 84, H - 74);

  ctx.fillStyle = '#F43F5E';
  ctx.font = `700 20px ${FONT_STACK}`;
  ctx.textAlign = 'right';
  ctx.fillText(`★ ${(spot.rating || 4.8).toFixed(1)} 好评推荐`, W - 84, H - 74);
  ctx.textAlign = 'left';

  return canvas.toDataURL('image/png');
}

/**
 * 2. 生成「实景照片打卡分享卡」（900 × 1180 高清亮色拍立得风 PNG）
 */
export async function generatePhotoCardPoster(post, cityName = '深圳') {
  const W = 900;
  const H = 1180;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  // 冰蓝 × 薄荷渐变底
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#E0F2FE');
  bg.addColorStop(0.55, '#F4F9FD');
  bg.addColorStop(1, '#D1FAE5');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // 主卡片
  ctx.save();
  ctx.shadowColor = 'rgba(14, 52, 90, 0.12)';
  ctx.shadowBlur = 34;
  ctx.shadowOffsetY = 12;
  drawRoundedRect(ctx, 48, 48, W - 96, H - 96, 32);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.restore();

  // 顶栏（1-2星自动切换为避坑实拍提醒样式）
  const ratingNum = Math.max(1, Math.min(5, Number(post.rating) || 5));
  const isWarningPost = ratingNum <= 2;
  ctx.fillStyle = isWarningPost ? '#E11D48' : '#059669';
  drawRoundedRect(ctx, 84, 84, 224, 40, 20);
  ctx.fill();
  ctx.fillStyle = '#FFFFFF';
  ctx.font = `700 19px ${FONT_STACK}`;
  ctx.fillText(isWarningPost ? '⚠️ 宝爸宝妈实景避坑' : '📸 宝爸宝妈实景打卡', 102, 111);

  ctx.fillStyle = '#0284C7';
  ctx.font = `700 20px ${FONT_STACK}`;
  ctx.textAlign = 'right';
  ctx.fillText(`${cityName} · ${post.visitTime || '近期实拍'}`, W - 84, 111);
  ctx.textAlign = 'left';

  // 主实景照片（支持单图或多图拼图）
  const imgs = await Promise.all((post.images || []).slice(0, 2).map(loadImage));
  if (imgs.length >= 2 && imgs[1]) {
    const gap = 12;
    const halfW = (W - 168 - gap) / 2;
    drawCoverImage(ctx, imgs[0], 84, 148, halfW, 490, 22);
    drawCoverImage(ctx, imgs[1], 84 + halfW + gap, 148, halfW, 490, 22);
  } else {
    drawCoverImage(ctx, imgs[0], 84, 148, W - 168, 490, 24);
  }

  // 地点名胶囊
  drawRoundedRect(ctx, 84, 666, W - 168, 54, 16);
  ctx.fillStyle = isWarningPost ? '#FFF1F2' : '#F0F9FF';
  ctx.fill();
  ctx.fillStyle = isWarningPost ? '#BE123C' : '#0369A1';
  ctx.font = `800 24px ${FONT_STACK}`;
  const spotTitle = fitSingleLine(ctx, `📍 ${post.spotName}`, W - 208);
  ctx.fillText(spotTitle, 106, 701);

  // 元信息标签（支持自动换行，完整区分 1-5 星含义）
  const stars = '★'.repeat(ratingNum);
  const ratingTextMap = {
    1: `⚠️ ${stars} 避雷/不推荐`,
    2: `⚠️ ${stars} 不太推荐`,
    3: `${stars} 中规中矩`,
    4: `${stars} 值得推荐`,
    5: `${stars} 强烈安利`,
  };
  const ratingColors =
    ratingNum <= 2
      ? { bg: '#FFE4E6', fg: '#BE123C' }
      : ratingNum === 3
      ? { bg: '#E0F2FE', fg: '#0369A1' }
      : { bg: '#D1FAE5', fg: '#047857' };

  const tags = [
    { txt: `👶 娃：${post.kidAge || '亲子出游'}`, bg: '#E0F2FE', fg: '#0369A1' },
    { txt: `👥 ${post.crowd || '适中'}`, bg: '#EDF5FB', fg: '#334155' },
    { txt: ratingTextMap[ratingNum], bg: ratingColors.bg, fg: ratingColors.fg },
  ];
  let tx = 84;
  let ty = 740;
  const maxRight = W - 84;
  ctx.font = `700 18px ${FONT_STACK}`;
  for (const tag of tags) {
    const tw = Math.min(ctx.measureText(tag.txt).width + 30, W - 168);
    if (tx + tw > maxRight && tx > 84) {
      tx = 84;
      ty += 46;
    }
    drawRoundedRect(ctx, tx, ty, tw, 38, 19);
    ctx.fillStyle = tag.bg;
    ctx.fill();
    ctx.fillStyle = tag.fg;
    ctx.fillText(fitSingleLine(ctx, tag.txt, tw - 24), tx + 15, ty + 25);
    tx += tw + 10;
  }

  // 真实心得正文
  ctx.fillStyle = '#1E293B';
  ctx.font = `500 23px ${FONT_STACK}`;
  const captionStartY = ty + 78;
  const maxLines = ty > 740 ? 4 : 5;
  const lines = wrapText(ctx, `“${post.caption}”`, W - 168, maxLines);
  let y = captionStartY;
  for (const line of lines) {
    ctx.fillText(line, 84, y);
    y += 37;
  }

  // 底部发布者与品牌水印
  ctx.strokeStyle = '#E2ECF5';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(84, H - 120);
  ctx.lineTo(W - 84, H - 120);
  ctx.stroke();

  ctx.fillStyle = '#0F172A';
  ctx.font = `700 22px ${FONT_STACK}`;
  ctx.fillText(
    fitSingleLine(ctx, `来自 ${post.author || '热心宝妈'} 的真实遛娃实拍`, W - 360),
    84,
    H - 76
  );

  ctx.fillStyle = '#0284C7';
  ctx.font = `700 20px ${FONT_STACK}`;
  ctx.textAlign = 'right';
  ctx.fillText('🪁 周末去哪里遛娃', W - 84, H - 76);
  ctx.textAlign = 'left';

  return canvas.toDataURL('image/png');
}

/**
 * 3. 生成「我的周末遛娃清单」多地点汇总海报（900 × 1260 高清 PNG）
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

  const headerGrad = ctx.createLinearGradient(44, 44, W - 44, 230);
  headerGrad.addColorStop(0, '#0284C7');
  headerGrad.addColorStop(1, '#0EA5E9');
  ctx.save();
  drawRoundedRect(ctx, 44, 44, W - 88, 196, 32);
  ctx.fillStyle = headerGrad;
  ctx.fill();
  ctx.restore();

  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.font = `600 22px ${FONT_STACK}`;
  ctx.fillText(`📍 ${cityName} · 周末去哪里遛娃`, 88, 108);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = `800 38px ${FONT_STACK}`;
  ctx.fillText(fitSingleLine(ctx, title, W - 176), 88, 166);

  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.font = `500 21px ${FONT_STACK}`;
  ctx.fillText(`共精选 ${spots.length} 处宝藏带娃好去处 · 保存发给宝爸宝妈一起约`, 88, 210);

  let y = 278;
  const maxShow = Math.min(spots.length, 5);
  for (let i = 0; i < maxShow; i++) {
    const s = spots[i];
    drawRoundedRect(ctx, 84, y, W - 168, 148, 20);
    ctx.fillStyle = i % 2 === 0 ? '#F4F9FD' : '#F2FCF8';
    ctx.fill();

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
    ctx.font = `700 25px ${FONT_STACK}`;
    ctx.fillText(fitSingleLine(ctx, s.name, W - 266), 162, y + 52);

    ctx.fillStyle = '#0369A1';
    ctx.font = `600 19px ${FONT_STACK}`;
    const metaLine = `${s.district}  ·  ${s.ageLabel}  ·  ${getShortPrice(s)}`;
    ctx.fillText(fitSingleLine(ctx, metaLine, W - 266), 162, y + 86);

    ctx.fillStyle = '#475569';
    ctx.font = `500 19px ${FONT_STACK}`;
    const hl = fitSingleLine(
      ctx,
      `玩什么：${(s.highlights && s.highlights[0]) || s.summary}`,
      W - 266
    );
    ctx.fillText(hl, 162, y + 120);

    y += 168;
  }

  if (spots.length > maxShow) {
    ctx.fillStyle = '#64748B';
    ctx.font = `600 20px ${FONT_STACK}`;
    ctx.fillText(`…… 还有其余 ${spots.length - maxShow} 处收藏地点，打开链接查看完整攻略`, 88, y + 12);
  }

  ctx.fillStyle = '#64748B';
  ctx.font = `500 20px ${FONT_STACK}`;
  ctx.fillText('周末去哪里遛娃 · 城市亲子出游图鉴', 88, H - 76);

  return canvas.toDataURL('image/png');
}

/**
 * 4. 生成「周六 + 周日两天亲子行程单」高清海报（900 × 1280 PNG）
 */
export async function generateWeekendPlanPoster(
  satSpots = [],
  sunSpots = [],
  packingItems = [],
  planNotes = {},
  cityName = '深圳',
  meta = {}
) {
  const W = 900;
  const H = 1280;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#E0F2FE');
  bg.addColorStop(0.5, '#F4F9FD');
  bg.addColorStop(1, '#D1FAE5');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  ctx.save();
  ctx.shadowColor = 'rgba(14, 52, 90, 0.11)';
  ctx.shadowBlur = 32;
  ctx.shadowOffsetY = 12;
  drawRoundedRect(ctx, 44, 44, W - 88, H - 88, 32);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.restore();

  // 海洋蓝→薄荷绿渐变顶栏
  const headerGrad = ctx.createLinearGradient(44, 44, W - 44, 215);
  headerGrad.addColorStop(0, '#0284C7');
  headerGrad.addColorStop(1, '#059669');
  ctx.save();
  drawRoundedRect(ctx, 44, 44, W - 88, 178, 32);
  ctx.fillStyle = headerGrad;
  ctx.fill();
  ctx.restore();

  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.font = `600 20px ${FONT_STACK}`;
  ctx.fillText(`🪁 周末去哪里遛娃 · ${cityName}亲子行程卡`, 84, 98);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = `800 38px ${FONT_STACK}`;
  ctx.fillText('本周末两天带娃行程单', 84, 152);

  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.font = `500 20px ${FONT_STACK}`;
  const headerSub = meta.budgetText
    ? `周六 ${satSpots.length} 处  ·  周日 ${sunSpots.length} 处  ·  ${meta.budgetText}`
    : `周六 ${satSpots.length} 处  ·  周日 ${sunSpots.length} 处  ·  行前装备一键核对不漏带`;
  ctx.fillText(fitSingleLine(ctx, headerSub, W - 168), 84, 194);

  const drawDaySection = (startY, dayLabel, subLabel, pillBg, pillFg, cardBg, spots, routeKm = null) => {
    // 日期胶囊标题
    drawRoundedRect(ctx, 84, startY, 128, 38, 19);
    ctx.fillStyle = pillBg;
    ctx.fill();
    ctx.fillStyle = pillFg;
    ctx.font = `800 19px ${FONT_STACK}`;
    ctx.fillText(dayLabel, 108, startY + 25);

    ctx.fillStyle = '#0F172A';
    ctx.font = `800 22px ${FONT_STACK}`;
    ctx.fillText(subLabel, 226, startY + 26);

    if (routeKm != null) {
      const kmTxt = `🚗 跨点约 ${routeKm.toFixed(1)} km`;
      ctx.font = `700 16px ${FONT_STACK}`;
      const kmW = ctx.measureText(kmTxt).width + 26;
      drawRoundedRect(ctx, W - 84 - kmW, startY + 3, kmW, 32, 16);
      ctx.fillStyle = routeKm <= 8 ? '#D1FAE5' : '#E0F2FE';
      ctx.fill();
      ctx.fillStyle = routeKm <= 8 ? '#047857' : '#0369A1';
      ctx.fillText(kmTxt, W - 84 - kmW + 13, startY + 24);
    }

    let y = startY + 54;
    if (spots.length === 0) {
      drawRoundedRect(ctx, 84, y, W - 168, 76, 18);
      ctx.fillStyle = '#F8FAFC';
      ctx.fill();
      ctx.fillStyle = '#94A3B8';
      ctx.font = `500 19px ${FONT_STACK}`;
      ctx.fillText('这一天留白在家休息或自由发挥～', 112, y + 46);
      return y + 96;
    }

    const shown = spots.slice(0, 2);
    for (let i = 0; i < shown.length; i++) {
      const s = shown[i];
      const note = planNotes[s.id];
      const cardH = note ? 116 : 96;
      drawRoundedRect(ctx, 84, y, W - 168, cardH, 18);
      ctx.fillStyle = cardBg;
      ctx.fill();

      ctx.fillStyle = pillFg;
      ctx.beginPath();
      ctx.arc(118, y + 38, 16, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '800 17px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(String(i + 1), 118, y + 44);
      ctx.textAlign = 'left';

      const slotMap = { morning: '上午·', afternoon: '下午·', fullday: '全天·' };
      const slotPrefix = slotMap[meta.planSlots?.[s.id]] || '';
      ctx.fillStyle = '#0F172A';
      ctx.font = `700 23px ${FONT_STACK}`;
      ctx.fillText(fitSingleLine(ctx, `${slotPrefix}${s.name}`, W - 248), 148, y + 42);

      ctx.fillStyle = '#475569';
      ctx.font = `500 18px ${FONT_STACK}`;
      const metaLine = `${s.district} · ${s.ageLabel} · ${getShortPrice(s)} · 约${s.duration || '2-4小时'}`;
      ctx.fillText(fitSingleLine(ctx, metaLine, W - 248), 148, y + 74);

      if (note) {
        ctx.fillStyle = pillFg;
        ctx.font = `600 17px ${FONT_STACK}`;
        ctx.fillText(fitSingleLine(ctx, `📝 备注：${note}`, W - 248), 148, y + 102);
      }
      y += cardH + 14;
    }
    if (spots.length > shown.length) {
      ctx.fillStyle = '#64748B';
      ctx.font = `600 17px ${FONT_STACK}`;
      ctx.fillText(`+ 另有 ${spots.length - shown.length} 处安排`, 96, y + 12);
      y += 28;
    }
    return y + 14;
  };

  let curY = 252;
  curY = drawDaySection(
    curY,
    '周六安排',
    'Saturday 亲子出发',
    '#E0F2FE',
    '#0369A1',
    '#F4F9FD',
    satSpots,
    meta.satRouteKm ?? null
  );
  curY = drawDaySection(
    curY,
    '周日安排',
    'Sunday 轻松遛娃',
    '#D1FAE5',
    '#047857',
    '#F1FCF7',
    sunSpots,
    meta.sunRouteKm ?? null
  );

  // 底部自动合并行前必带装备清单区
  const gearY = Math.min(Math.max(curY + 8, H - 356), H - 320);
  const gearH = H - 128 - gearY;
  drawRoundedRect(ctx, 84, gearY, W - 168, gearH, 22);
  ctx.fillStyle = '#F0F9FF';
  ctx.fill();
  ctx.strokeStyle = '#BAE6FD';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = '#0369A1';
  ctx.font = `800 21px ${FONT_STACK}`;
  ctx.fillText('🎒 本周行程必带装备汇总（出发前核对）', 110, gearY + 38);

  const itemsToDraw = packingItems.slice(0, 6);
  const colW = (W - 224) / 2;
  ctx.fillStyle = '#334155';
  ctx.font = `500 18px ${FONT_STACK}`;
  itemsToDraw.forEach((item, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const ix = 110 + col * (colW + 16);
    const iy = gearY + 74 + row * 34;
    if (iy < gearY + gearH - 12) {
      ctx.fillText(fitSingleLine(ctx, `☐ ${item}`, colW), ix, iy);
    }
  });

  // 页脚
  ctx.fillStyle = '#64748B';
  ctx.font = `500 19px ${FONT_STACK}`;
  ctx.fillText('保存发给另一半或家庭群 · 周末按表出发不慌张', 84, H - 76);

  ctx.fillStyle = '#0284C7';
  ctx.font = `700 19px ${FONT_STACK}`;
  ctx.textAlign = 'right';
  ctx.fillText('🪁 周末去哪里遛娃', W - 84, H - 76);
  ctx.textAlign = 'left';

  return canvas.toDataURL('image/png');
}

/**
 * 5. 生成「家庭遛娃足迹与成就」高清分享海报（900 × 1260 PNG，海洋蓝 × 薄荷绿 × 纯白）
 */
export async function generateAchievementPoster(stats, kidName = '我们家', cityName = '深圳') {
  const W = 900;
  const H = 1260;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#E0F2FE');
  bg.addColorStop(0.5, '#F4F9FD');
  bg.addColorStop(1, '#D1FAE5');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  ctx.save();
  ctx.shadowColor = 'rgba(14, 52, 90, 0.11)';
  ctx.shadowBlur = 32;
  ctx.shadowOffsetY = 12;
  drawRoundedRect(ctx, 44, 44, W - 88, H - 88, 32);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.restore();

  // 渐变头图
  const headerGrad = ctx.createLinearGradient(44, 44, W - 44, 230);
  headerGrad.addColorStop(0, '#0284C7');
  headerGrad.addColorStop(1, '#059669');
  ctx.save();
  drawRoundedRect(ctx, 44, 44, W - 88, 196, 32);
  ctx.fillStyle = headerGrad;
  ctx.fill();
  ctx.restore();

  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.font = `600 21px ${FONT_STACK}`;
  ctx.fillText(`🏆 周末去哪里遛娃 · 亲子成长里程碑`, 84, 102);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = `800 38px ${FONT_STACK}`;
  ctx.fillText(fitSingleLine(ctx, `${kidName}的遛娃成就图鉴`, W - 168), 84, 158);

  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.font = `500 20px ${FONT_STACK}`;
  ctx.fillText(
    `当前主城：${cityName}  ·  已解锁 ${stats.unlockedCount}/${stats.badges.length} 枚家庭徽章`,
    84,
    202
  );

  // 4 格核心数据
  const kpis = [
    { num: String(stats.totalVisited), label: '累计去过', bg: '#E0F2FE', fg: '#0369A1' },
    { num: String(stats.visitedCitiesCount), label: '探索城市', bg: '#D1FAE5', fg: '#047857' },
    { num: String(stats.totalSaved), label: '收藏清单', bg: '#E0E7FF', fg: '#4338CA' },
    { num: String(stats.userPhotosCount), label: '实景分享', bg: '#FFE4E6', fg: '#BE123C' },
  ];
  const kw = (W - 168 - 36) / 4;
  kpis.forEach((k, i) => {
    const bx = 84 + i * (kw + 12);
    drawRoundedRect(ctx, bx, 272, kw, 112, 20);
    ctx.fillStyle = k.bg;
    ctx.fill();
    ctx.fillStyle = k.fg;
    ctx.font = `800 38px ${FONT_STACK}`;
    ctx.textAlign = 'center';
    ctx.fillText(k.num, bx + kw / 2, 330);
    ctx.fillStyle = '#334155';
    ctx.font = `700 18px ${FONT_STACK}`;
    ctx.fillText(k.label, bx + kw / 2, 366);
  });
  ctx.textAlign = 'left';

  // 徽章墙（2列 × 4行）
  ctx.fillStyle = '#0284C7';
  ctx.font = `800 24px ${FONT_STACK}`;
  ctx.fillText('🏅 家庭遛娃徽章墙', 84, 434);

  const colW = (W - 168 - 16) / 2;
  const badges = (stats.badges || []).slice(0, 8);
  badges.forEach((b, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const bx = 84 + col * (colW + 16);
    const by = 458 + row * 124;
    drawRoundedRect(ctx, bx, by, colW, 108, 18);
    ctx.fillStyle = b.unlocked ? '#F0F9FF' : '#F8FAFC';
    ctx.fill();
    ctx.strokeStyle = b.unlocked ? '#7DD3FC' : '#E2ECF5';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.font = `36px ${FONT_STACK}`;
    ctx.fillText(b.icon, bx + 18, by + 64);

    ctx.fillStyle = b.unlocked ? '#0F172A' : '#94A3B8';
    ctx.font = `800 21px ${FONT_STACK}`;
    ctx.fillText(fitSingleLine(ctx, b.title, colW - 140), bx + 74, by + 44);

    ctx.fillStyle = b.unlocked ? '#059669' : '#94A3B8';
    ctx.font = `700 16px ${FONT_STACK}`;
    ctx.textAlign = 'right';
    ctx.fillText(b.unlocked ? '✓ 已解锁' : b.progress, bx + colW - 16, by + 43);
    ctx.textAlign = 'left';

    ctx.fillStyle = b.unlocked ? '#475569' : '#94A3B8';
    ctx.font = `500 17px ${FONT_STACK}`;
    ctx.fillText(fitSingleLine(ctx, b.desc, colW - 92), bx + 74, by + 78);
  });

  // 玩法品类偏好条
  const barTop = 980;
  ctx.fillStyle = '#059669';
  ctx.font = `800 22px ${FONT_STACK}`;
  ctx.fillText('🎯 亲子玩法足迹分布', 84, barTop);

  const cats = (stats.categoryStats || []).slice(0, 6);
  const maxCnt = Math.max(1, ...cats.map((c) => c.count));
  cats.forEach((c, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const bx = 84 + col * (colW + 16);
    const by = barTop + 26 + row * 46;
    ctx.fillStyle = '#334155';
    ctx.font = `600 18px ${FONT_STACK}`;
    ctx.fillText(`${c.icon} ${c.label}`, bx, by + 20);
    drawRoundedRect(ctx, bx + 128, by + 6, colW - 186, 16, 8);
    ctx.fillStyle = '#E2ECF5';
    ctx.fill();
    if (c.count > 0) {
      const fillW = Math.max(18, ((colW - 186) * c.count) / maxCnt);
      drawRoundedRect(ctx, bx + 128, by + 6, fillW, 16, 8);
      ctx.fillStyle = col === 0 ? '#0EA5E9' : '#10B981';
      ctx.fill();
    }
    ctx.fillStyle = '#0F172A';
    ctx.font = `700 17px ${FONT_STACK}`;
    ctx.textAlign = 'right';
    ctx.fillText(`${c.count}处`, bx + colW, by + 20);
    ctx.textAlign = 'left';
  });

  // 页脚
  ctx.strokeStyle = '#E2ECF5';
  ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(84, H - 110); ctx.lineTo(W - 84, H - 110); ctx.stroke();
  ctx.fillStyle = '#64748B';
  ctx.font = `500 19px ${FONT_STACK}`;
  ctx.fillText('记录每一次周末带娃出发 · 一起解锁更多城市宝藏', 84, H - 72);
  ctx.fillStyle = '#0284C7';
  ctx.font = `700 19px ${FONT_STACK}`;
  ctx.textAlign = 'right';
  ctx.fillText('🪁 周末去哪里遛娃', W - 84, H - 72);
  ctx.textAlign = 'left';

  return canvas.toDataURL('image/png');
}
