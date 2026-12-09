/**
 * 通用纯函数工具模块（v5.0）
 * - HTML 安全转义与搜索关键词高亮
 * - 地理距离计算、行程里程统计与顺路路线优化
 * - 语义关键词检索、门票预算估算、智能短价格、评分与闭馆提醒
 */

export function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function highlightKeywordHtml(text, keyword) {
  const raw = String(text ?? '');
  const kw = String(keyword || '').trim();
  if (!kw) return escapeHtml(raw);
  const escapedRe = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(${escapedRe})`, 'gi');
  const parts = raw.split(re);
  if (parts.length <= 1) return escapeHtml(raw);
  return parts
    .map((part, idx) =>
      idx % 2 === 1
        ? `<mark class="search-mark">${escapeHtml(part)}</mark>`
        : escapeHtml(part)
    )
    .join('');
}

export function calcDistanceKm(lat1, lng1, lat2, lng2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function formatDistanceLabel(km) {
  if (km == null) return '';
  if (km < 1) return `${Math.max(100, Math.round(km * 1000))}m`;
  return `${km.toFixed(1)}km`;
}

export function getShortName(name) {
  return String(name || '')
    .split('（')[0]
    .split(' ×')[0]
    .replace(/^深圳·/, '')
    .replace(/^深圳市/, '')
    .replace(/^广州市/, '')
    .trim();
}

export function getShortPrice(spot) {
  if (spot.priceShort) return spot.priceShort;
  const raw = String(spot.priceText || '免费');
  if (/^免费免预约/.test(raw)) return '免费免预约';
  if (/入园.*免费.*5元/.test(raw)) return '入园免费 · 项目5元';
  if (/^免费/.test(raw) && /预约|抢票/.test(raw)) return '免费 · 需提前预约';
  if (/^公园.*免费|^景区.*免费|^入园免费|^福堤.*免费|^场馆.*免费|^湖岸.*免费|^滨江.*免费/.test(raw)) {
    return raw.split('（')[0].replace(/与/g, '/').slice(0, 11);
  }
  if (/需.*预约/.test(raw) && !/元/.test(raw)) return '亲民价 · 需预约';
  const mainPart = raw
    .split('（')[0]
    .split('，')[0]
    .replace(/^门票\+项目套票/, '套票')
    .replace(/^海洋馆门票/, '门票')
    .trim();
  return mainPart.length > 13 ? `${mainPart.slice(0, 12)}…` : mainPart;
}

export function getPhotoRatingMeta(rating) {
  const n = Math.max(1, Math.min(5, Number(rating) || 5));
  const map = {
    1: {
      stars: '★',
      label: '避雷/不推荐',
      badgeText: '⚠️ ★ 避雷/不推荐',
      badgeCls: 'is-warn',
      hint: '⚠️ 避雷/不推荐：实测踩坑体验不佳，发布后将以醒目标签提醒同城宝爸宝妈！',
      hintCls: 'is-warn',
      isWarn: true,
    },
    2: {
      stars: '★★',
      label: '不太推荐',
      badgeText: '⚠️ ★★ 不太推荐',
      badgeCls: 'is-warn',
      hint: '⚠️ 不太推荐：存在明显痛点或体验一般，帮大家提前避坑。',
      hintCls: 'is-warn',
      isWarn: true,
    },
    3: {
      stars: '★★★',
      label: '中规中矩',
      badgeText: '★★★ 中规中矩',
      badgeCls: 'is-mid',
      hint: '🔵 中规中矩：顺路可以逛逛，无功无过。',
      hintCls: 'is-mid',
      isWarn: false,
    },
    4: {
      stars: '★★★★',
      label: '值得推荐',
      badgeText: '★★★★ 值得推荐',
      badgeCls: 'is-good',
      hint: '🌿 值得推荐：带娃玩得很开心，推荐给同城爸妈！',
      hintCls: '',
      isWarn: false,
    },
    5: {
      stars: '★★★★★',
      label: '强烈安利',
      badgeText: '★★★★★ 强烈安利',
      badgeCls: 'is-good',
      hint: '✨ 强烈安利：宝藏好去处，闭眼冲！',
      hintCls: '',
      isWarn: false,
    },
  };
  return map[n];
}

export function getSpotAlert(spot) {
  const open = String(spot.openTime || '');
  const price = String(spot.priceText || '');
  const tips = String(spot.tips || '');
  const needsBooking = /提前\d+天|抢票|需.*预约/.test(price + tips);

  if (/周一二闭馆/.test(open)) {
    return { short: '⚠️ 周一二闭馆', full: '周一、周二闭馆，周末出行请提前公众号预约', isClosed: true };
  }
  const closedDayMatch = open.match(/(周[一二三四五六日])(闭馆|闭园)/);
  if (closedDayMatch) {
    const day = closedDayMatch[1];
    const kind = closedDayMatch[2];
    return {
      short: needsBooking ? `⚠️ ${day}${kind} · 需预约` : `⚠️ ${day}${kind}`,
      full: needsBooking
        ? `${day}例行${kind}，且周末热门场次需提前通过官方渠道实名预约`
        : `${day}例行${kind}，请合理安排出行时间，避免跑空`,
      isClosed: true,
    };
  }
  if (/周一检修/.test(open)) {
    return {
      short: '⚠️ 设施周一检修',
      full: '入园全天开放，但机械游乐设施周一停运检修，周末正常开放',
      isClosed: true,
    };
  }
  if (/提前\d+天|抢票|需.*预约/.test(price)) {
    return {
      short: '⏰ 需提前预约',
      full: '周末及节假日需提前通过官方公众号/小程序预约入场或车位，避免现场跑空',
      isClosed: false,
    };
  }
  return null;
}

export function buildNavMapUrl(cityName, spotName) {
  const query = encodeURIComponent(`${cityName}${String(spotName || '').split('（')[0]}`);
  return `https://uri.amap.com/search?keyword=${query}`;
}

// 语义检索同义词映射，支持宝爸宝妈按口语场景直搜
export const SEARCH_SYNONYM_MATCHERS = [
  { re: /下雨|雨天|室内|空调|避暑|防晒|不怕晒/, match: (s) => s.environment === 'indoor' || (s.amenities || []).includes('indoor') },
  { re: /免费|0元|不要钱|不花钱/, match: (s) => s.priceLevel === 'free' || (s.amenities || []).includes('free') },
  { re: /推车|婴儿车|遛娃车/, match: (s) => (s.amenities || []).includes('stroller') },
  { re: /母婴|哺乳|换尿布/, match: (s) => (s.amenities || []).includes('nursing') },
  { re: /地铁/, match: (s) => (s.amenities || []).includes('metro') },
  { re: /停车|自驾/, match: (s) => (s.amenities || []).includes('parking') },
];

export function spotMatchesKeyword(spot, kw, cityName = '') {
  const haystack = [
    cityName,
    spot.name,
    spot.district,
    spot.summary,
    spot.ageLabel,
    spot.priceText,
    spot.transport,
    spot.tips,
    ...(spot.highlights || []),
  ]
    .join(' ')
    .toLowerCase();
  if (haystack.includes(kw)) return true;
  return SEARCH_SYNONYM_MATCHERS.some((rule) => rule.re.test(kw) && rule.match(spot));
}

export function calcDayRouteKm(spots) {
  const valid = (spots || []).filter(
    (s) => Array.isArray(s.coords) && s.coords.length === 2 && Number.isFinite(s.coords[0]) && Number.isFinite(s.coords[1])
  );
  if (valid.length < 2) return null;
  let total = 0;
  for (let i = 1; i < valid.length; i++) {
    total += calcDistanceKm(valid[i - 1].coords[0], valid[i - 1].coords[1], valid[i].coords[0], valid[i].coords[1]);
  }
  return total;
}

/**
 * 基于多起点最近邻算法优化单日多点顺路顺序
 */
export function optimizeRouteOrder(spots) {
  const list = Array.isArray(spots) ? spots : [];
  const valid = list.filter(
    (s) => Array.isArray(s.coords) && s.coords.length === 2 && Number.isFinite(s.coords[0]) && Number.isFinite(s.coords[1])
  );
  const invalid = list.filter((s) => !valid.includes(s));
  const beforeKm = calcDayRouteKm(valid);

  if (valid.length < 3) {
    return {
      orderedIds: list.map((s) => s.id),
      beforeKm: beforeKm ?? 0,
      afterKm: beforeKm ?? 0,
      savedKm: 0,
    };
  }

  let bestOrder = valid;
  let bestKm = beforeKm ?? Infinity;

  for (let startIdx = 0; startIdx < valid.length; startIdx++) {
    const remaining = valid.filter((_, i) => i !== startIdx);
    const route = [valid[startIdx]];
    while (remaining.length > 0) {
      const curr = route[route.length - 1];
      let nearestIdx = 0;
      let nearestDist = Infinity;
      for (let i = 0; i < remaining.length; i++) {
        const d = calcDistanceKm(curr.coords[0], curr.coords[1], remaining[i].coords[0], remaining[i].coords[1]);
        if (d < nearestDist) {
          nearestDist = d;
          nearestIdx = i;
        }
      }
      route.push(remaining.splice(nearestIdx, 1)[0]);
    }
    const km = calcDayRouteKm(route) ?? Infinity;
    if (km + 0.05 < bestKm) {
      bestKm = km;
      bestOrder = route;
    }
  }

  const ordered = [...bestOrder, ...invalid];
  const savedKm = Math.max(0, (beforeKm ?? 0) - bestKm);
  return {
    orderedIds: ordered.map((s) => s.id),
    beforeKm: beforeKm ?? 0,
    afterKm: bestKm,
    savedKm,
  };
}

/**
 * 估算周末行程（按 2 大 1 小家庭参考）的门票预算区间
 */
export function estimateWeekendBudget(spots) {
  const list = Array.isArray(spots) ? spots : [];
  if (!list.length) return { min: 0, max: 0, text: '' };

  let totalMin = 0;
  let totalMax = 0;

  for (const s of list) {
    const raw = String(s.priceText || '');
    if (s.priceLevel === 'free' || /^免费|^入园免费|^公园免费|^场馆免费/.test(raw)) {
      continue;
    }
    const matches = Array.from(raw.matchAll(/(?:¥|￥)?\s*(\d{2,4})\s*(?:元|港币|HK\$|起|-|–|~)?/g))
      .map((m) => Number(m[1]))
      .filter((n) => Number.isFinite(n) && n >= 10 && n <= 2000);

    if (matches.length > 0) {
      const lo = Math.min(...matches);
      const hi = Math.max(...matches);
      // 若标注含亲子/一大一小套票，直接计 1-2 份；否则按 2 大 1 小（约 2~2.5 倍单票）估算
      const isFamilyTicket = /亲子|一大一小|套票|家庭/.test(raw);
      totalMin += Math.round(lo * (isFamilyTicket ? 1 : 2));
      totalMax += Math.round(hi * (isFamilyTicket ? 1.5 : 2.5));
    } else if (s.priceLevel === 'low') {
      totalMin += 30;
      totalMax += 90;
    } else if (s.priceLevel === 'high') {
      totalMin += 300;
      totalMax += 650;
    } else {
      totalMin += 100;
      totalMax += 240;
    }
  }

  if (totalMax === 0) {
    return { min: 0, max: 0, text: '门票预算：全程免费畅玩' };
  }
  const roundedMin = Math.round(totalMin / 10) * 10;
  const roundedMax = Math.max(roundedMin + 20, Math.round(totalMax / 10) * 10);
  return {
    min: roundedMin,
    max: roundedMax,
    text: `家庭门票参考约 ¥${roundedMin} - ¥${roundedMax}`,
  };
}
