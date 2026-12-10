/**
 * 2-3 处遛娃地点横向对比模块（v6.0）
 * - 悬浮对比托盘渲染
 * - 全维度 PK 对比表 + 智能优胜徽章（最省钱 / 最高分 / 距你最近 / 最贴合自家娃）
 */
import {
  escapeHtml,
  formatDistanceLabel,
  getShortName,
  getShortPrice,
  getSpotAlert,
} from './utils.js';

export function renderCompareTrayView({ state, getSpotById, saveState }) {
  const validIds = (state.compareSpotIds || []).filter((id) => Boolean(getSpotById(id)));
  if (validIds.length !== (state.compareSpotIds || []).length) {
    state.compareSpotIds = validIds;
    saveState(state);
  }

  const tray = document.getElementById('compareTray');
  if (!tray) return;
  const hasItems = validIds.length > 0;
  tray.hidden = !hasItems;
  document.body.classList.toggle('has-compare-tray', hasItems);
  if (!hasItems) return;

  document.getElementById('compareCountText').textContent = String(validIds.length);
  document.getElementById('compareTrayChips').innerHTML = validIds
    .map((id) => {
      const s = getSpotById(id);
      return `
        <button class="compare-chip" data-remove-compare="${escapeHtml(id)}" type="button" title="点击移出对比">
          <span>${escapeHtml(getShortName(s.name))}</span>
          <span>✕</span>
        </button>
      `;
    })
    .join('');

  const openBtn = document.getElementById('openCompareModalBtn');
  openBtn.disabled = validIds.length < 2;
  openBtn.textContent = validIds.length < 2 ? '再选 1 处对比' : `开始对比 (${validIds.length})`;
}

function computeWinnerBadges(spots, kidProfile, getSpotDistanceKm) {
  const badges = new Map(spots.map((s) => [s.id, []]));

  // 1. 最高评分
  const maxRating = Math.max(...spots.map((s) => s.rating || 4.5));
  const ratingWinners = spots.filter((s) => (s.rating || 4.5) === maxRating);
  if (ratingWinners.length < spots.length) {
    ratingWinners.forEach((s) => badges.get(s.id).push({ text: '⭐ 评分最高', cls: 'is-blue' }));
  }

  // 2. 最省钱（免费优先）
  const priceScore = (s) => (s.priceLevel === 'free' ? 3 : s.priceLevel === 'low' ? 2 : s.priceLevel === 'medium' ? 1 : 0);
  const maxPriceScore = Math.max(...spots.map(priceScore));
  const priceWinners = spots.filter((s) => priceScore(s) === maxPriceScore);
  if (priceWinners.length < spots.length && maxPriceScore >= 2) {
    priceWinners.forEach((s) =>
      badges.get(s.id).push({ text: maxPriceScore === 3 ? '🎟️ 免费最省' : '💰 性价比高', cls: 'is-mint' })
    );
  }

  // 3. 距你最近
  const distPairs = spots
    .map((s) => ({ s, km: getSpotDistanceKm(s) }))
    .filter((p) => p.km != null);
  if (distPairs.length >= 2) {
    const minKm = Math.min(...distPairs.map((p) => p.km));
    const nearest = distPairs.find((p) => p.km === minKm);
    if (nearest) badges.get(nearest.s.id).push({ text: '📍 距你最近', cls: 'is-blue' });
  }

  // 4. 最贴合自家宝宝档案
  const kp = kidProfile || {};
  const hasKid = Boolean((kp.ageGroup && kp.ageGroup !== 'all') || kp.needsStroller || kp.preferFree);
  if (hasKid) {
    const scoreKid = (s) => {
      let sc = 0;
      if (kp.ageGroup && kp.ageGroup !== 'all' && (s.ageGroups || []).includes(kp.ageGroup)) sc += 2;
      if (kp.needsStroller && (s.amenities || []).includes('stroller')) sc += 1;
      if (kp.preferFree && (s.priceLevel === 'free' || (s.amenities || []).includes('free'))) sc += 1;
      return sc;
    };
    const maxKidScore = Math.max(...spots.map(scoreKid));
    const kidWinners = spots.filter((s) => scoreKid(s) === maxKidScore);
    if (maxKidScore > 0 && kidWinners.length < spots.length) {
      kidWinners.forEach((s) =>
        badges.get(s.id).push({ text: `👶 最适合${kp.nickname || '自家娃'}`, cls: 'is-mint' })
      );
    }
  }

  return badges;
}

export function openCompareModalView({
  state,
  getSpotById,
  getCityNameById,
  getSpotDistanceKm,
  getEnvLabel,
  categoryCoverFallback,
  toggleWeekendPlan,
  openModal,
  closeModal,
  openSpotDetail,
  copyText,
  showToast,
}) {
  const spots = (state.compareSpotIds || []).map(getSpotById).filter(Boolean);
  if (spots.length < 2) {
    showToast('请至少选择 2 处遛娃地点再开始横向对比哦 ⚖️');
    return;
  }

  const winnerBadges = computeWinnerBadges(spots, state.kidProfile, getSpotDistanceKm);

  const rows = [
    {
      label: '📍 片区 & 距离',
      render: (s) => {
        const d = getSpotDistanceKm(s);
        return `${escapeHtml(getCityNameById(s.cityId))} · ${escapeHtml(s.district)}${d != null ? `<br><span style="color:var(--brand-mint); font-weight:700;">距你约 ${formatDistanceLabel(d)}</span>` : ''}`;
      },
    },
    {
      label: '👶 适合年龄',
      render: (s) =>
        `<strong>${escapeHtml(s.ageLabel)}</strong><br><span style="color:var(--text-muted); font-size:0.79rem;">${escapeHtml(s.ageNote || '')}</span>`,
    },
    {
      label: '🌤️ 天气适应',
      render: (s) => {
        const env = getEnvLabel(s.environment);
        return `<span class="pill-badge ${env.cls}">${env.text}</span>`;
      },
    },
    {
      label: '💰 费用参考',
      render: (s) => `<strong style="color:var(--brand-mint);">${escapeHtml(s.priceText)}</strong>`,
    },
    {
      label: '⏰ 开放与预约',
      render: (s) => {
        const al = getSpotAlert(s);
        return `${escapeHtml(s.openTime || '全天开放')}${al ? `<br><span class="meta-tag ${al.isClosed ? 'is-alert' : 'is-indoor'}" style="display:inline-block; margin-top:4px;">${escapeHtml(al.short)}</span>` : ''}`;
      },
    },
    {
      label: '⏱️ 时长 & 人流',
      render: (s) =>
        `${escapeHtml(s.duration || '2-4小时')}<br><span style="color:var(--text-muted);">人流：${escapeHtml(s.crowdLevel || '适中')}</span>`,
    },
    {
      label: '🍼 母婴与推车',
      render: (s) =>
        `母婴：${escapeHtml(s.facilityDetail?.nursing || '基础配套')}<br>推车：${escapeHtml(s.facilityDetail?.stroller || '友好')}`,
    },
    { label: '🚇 交通停车', render: (s) => escapeHtml(s.transport || '导航直达') },
    { label: '💡 避坑提醒', render: (s) => escapeHtml(s.tips || '备齐水杯与防晒装备') },
    {
      label: '✅ 快速决定',
      render: (s) => {
        const inSat = state.weekendPlan.saturday.includes(s.id);
        const inSun = state.weekendPlan.sunday.includes(s.id);
        return `
          <div style="display:flex; flex-direction:column; gap:6px;">
            <button class="btn ${inSat ? 'btn-primary' : 'btn-soft'} btn-sm" data-compare-plan="saturday" data-spot-id="${escapeHtml(s.id)}" type="button">${inSat ? '✓ 已安排周六' : '📅 选它去周六'}</button>
            <button class="btn ${inSun ? 'btn-mint' : 'btn-outline'} btn-sm" data-compare-plan="sunday" data-spot-id="${escapeHtml(s.id)}" type="button">${inSun ? '✓ 已安排周日' : '📅 选它去周日'}</button>
          </div>
        `;
      },
    },
  ];

  const body = document.getElementById('compareModalBody');
  body.innerHTML = `
    <div class="compare-table-wrap">
      <table class="compare-table">
        <thead>
          <tr>
            <th class="compare-row-head">对比维度</th>
            ${spots
              .map((s) => {
                const winList = winnerBadges.get(s.id) || [];
                return `
              <th class="compare-col-head">
                <img class="compare-col-cover" src="${escapeHtml(s.cover || categoryCoverFallback[s.category])}" alt="${escapeHtml(s.name)}" />
                <div class="compare-col-title">${escapeHtml(s.name)}</div>
                ${
                  winList.length > 0
                    ? `<div class="compare-winner-row">${winList
                        .slice(0, 2)
                        .map((b) => `<span class="compare-winner-badge ${b.cls}">${escapeHtml(b.text)}</span>`)
                        .join('')}</div>`
                    : ''
                }
                <div style="display:flex; align-items:center; justify-content:space-between; gap:6px;">
                  <span class="spot-rating">★ ${(s.rating || 4.8).toFixed(1)}</span>
                  <button class="btn btn-ghost btn-sm" data-compare-open-detail="${escapeHtml(s.id)}" type="button">看详情</button>
                </div>
              </th>
            `;
              })
              .join('')}
          </tr>
        </thead>
        <tbody>
          ${rows
            .map(
              (r) => `
            <tr>
              <th class="compare-row-head">${r.label}</th>
              ${spots.map((s) => `<td>${r.render(s)}</td>`).join('')}
            </tr>
          `
            )
            .join('')}
        </tbody>
      </table>
    </div>
    <div class="compare-footer-bar">
      <span style="font-size:0.82rem; color:var(--text-muted);">纠结选哪个？一键复制对比结果发给另一半一起拍板！</span>
      <button id="copyCompareWechatBtn" class="btn btn-mint btn-sm" type="button">📋 复制对比发给另一半</button>
    </div>
  `;

  const reopen = () =>
    openCompareModalView({
      state,
      getSpotById,
      getCityNameById,
      getSpotDistanceKm,
      getEnvLabel,
      categoryCoverFallback,
      toggleWeekendPlan,
      openModal,
      closeModal,
      openSpotDetail,
      copyText,
      showToast,
    });

  body.querySelectorAll('[data-compare-plan]').forEach((btn) => {
    btn.addEventListener('click', () => {
      toggleWeekendPlan(btn.dataset.comparePlan, btn.dataset.spotId);
      reopen();
    });
  });

  body.querySelectorAll('[data-compare-open-detail]').forEach((btn) => {
    btn.addEventListener('click', () => {
      closeModal('compareModal');
      openSpotDetail(btn.dataset.compareOpenDetail);
    });
  });

  document.getElementById('copyCompareWechatBtn')?.addEventListener('click', () => {
    const lines = spots.map(
      (s, i) =>
        `选项${i + 1}：【${s.district}】${s.name}\n  • 年龄：${s.ageLabel} ｜ 费用：${getShortPrice(s)} ｜ ${getEnvLabel(s.environment).text}\n  • 玩什么：${(s.highlights || [])[0] || s.summary}\n  • 贴士：${s.tips}`
    );
    const msg = `⚖️ 【本周末遛娃候选对比】帮看看这 ${spots.length} 个地方周末去哪个更合适？\n\n${lines.join('\n\n')}`;
    copyText(msg, '已复制对比文案，快发给另一半投票吧 ⚖️');
  });

  openModal('compareModal');
}
