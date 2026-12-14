import {
  escapeHtml,
  getShortName,
  getShortPrice,
  getPhotoRatingMeta,
  buildNavMapUrl,
  formatDistanceLabel,
  getSpotAlert,
} from './utils.js';

function buildSmartOutingBrief(spot, kidProfile) {
  const items = [];
  if (spot.environment === 'indoor') {
    items.push({ icon: '❄️', label: '天气适配', value: '室内恒温，雨天暴晒无忧', tone: 'is-blue' });
  } else if (spot.environment === 'mixed') {
    items.push({ icon: '🌤️', label: '天气适配', value: '室内+户外结合，晴雨皆宜', tone: 'is-blue' });
  } else {
    items.push({ icon: '🌿', label: '天气适配', value: '户外自然，建议晴朗微风天出发', tone: 'is-mint' });
  }

  const openStr = String(spot.openTime || '');
  if (openStr.includes('全天')) {
    items.push({ icon: '⏰', label: '错峰建议', value: '建议 9:00 前或 15:30 后入园避晒', tone: 'is-mint' });
  } else if (openStr.includes('10:00')) {
    items.push({ icon: '⏰', label: '错峰建议', value: '建议 10:00 开门直冲，停车更轻松', tone: 'is-blue' });
  } else {
    items.push({ icon: '⏰', label: '错峰建议', value: '建议 9:30 前抵达，避开周末午间高峰', tone: 'is-blue' });
  }

  if (spot.priceLevel === 'free' || (spot.amenities || []).includes('free')) {
    items.push({ icon: '🎟️', label: '预算速判', value: '0 元免费畅玩，高性价比首选', tone: 'is-mint' });
  } else if (spot.priceLevel === 'low') {
    items.push({ icon: '💰', label: '预算速判', value: '轻量花销，门票亲民无负担', tone: 'is-blue' });
  } else {
    items.push({ icon: '🎫', label: '预算速判', value: '建议提前核对官方预约或亲子套票', tone: 'is-indigo' });
  }

  if (kidProfile?.ageGroup && kidProfile.ageGroup !== 'all') {
    const matched = (spot.ageGroups || []).includes(kidProfile.ageGroup);
    items.push({
      icon: matched ? '✨' : '👶',
      label: '宝宝档案',
      value: matched
        ? `契合${kidProfile.nickname || '宝宝'}当前年龄段`
        : `主推 ${spot.ageLabel}，建议结合体力安排`,
      tone: matched ? 'is-mint' : 'is-indigo',
    });
  }
  return items;
}

export function openSpotDetailView(spotId, preserveScroll = false, ctx) {
  const {
    state,
    getSpotById,
    getAllCities,
    getCurrentCity,
    getPhotosForSpot,
    getEnvLabel,
    getCategoryMeta,
    categoryCoverFallback,
    getSpotDistanceKm,
    getNearbySpotsForSpot,
    getPackingItemsForSpot,
    recordRecentSpot,
    saveState,
    rebuildIndexes,
    openModal,
    closeModal,
    openUploadPhotoModal,
    copyText,
    toggleSaveSpot,
    toggleVisitedSpot,
    toggleCompareSpot,
    toggleWeekendPlan,
    openShareSpotModal,
    updateHeaderCounts,
    renderScenarioCards,
    renderFilterControls,
    renderExploreResults,
    renderCompareTray,
    renderSavedView,
    getActiveView,
    showToast,
  } = ctx;

  const spot = getSpotById(spotId);
  if (!spot) return;
  if (!preserveScroll) recordRecentSpot(spot.id);

  const body = document.getElementById('spotDetailBody');
  const prevScrollTop = preserveScroll ? body.scrollTop : 0;

  const city = getAllCities().find((c) => c.id === spot.cityId) || getCurrentCity();
  const isSaved = state.savedSpotIds.includes(spot.id);
  const isVisited = (state.visitedSpotIds || []).includes(spot.id);
  const isComparing = (state.compareSpotIds || []).includes(spot.id);
  const inSat = state.weekendPlan.saturday.includes(spot.id);
  const inSun = state.weekendPlan.sunday.includes(spot.id);
  const spotPhotos = getPhotosForSpot(spot.id);
  const warnPhotos = spotPhotos.filter((p) => Number(p.rating) <= 2);
  const env = getEnvLabel(spot.environment);
  const cat = getCategoryMeta(spot.category);
  const coverSrc = spot.cover || categoryCoverFallback[spot.category] || 'assets/sz_bay_park.jpg';
  const navUrl = buildNavMapUrl(city.name, spot.name);
  const distKm = getSpotDistanceKm(spot);
  const alertInfo = getSpotAlert(spot);
  const nearbySpots = getNearbySpotsForSpot(spot, 3);
  const smartBrief = buildSmartOutingBrief(spot, state.kidProfile);

  const { defaults, all: packingItems } = getPackingItemsForSpot(spot);
  const checkedIndices = new Set(state.packingChecks[spot.id] || []);
  const checkedCount = packingItems.filter((_, idx) => checkedIndices.has(idx)).length;

  document.getElementById('detailModalTitle').textContent = spot.name;
  body.innerHTML = `
    <img class="detail-hero-img" src="${escapeHtml(coverSrc)}" alt="${escapeHtml(spot.name)}" />

    ${
      alertInfo
        ? `<div class="detail-alert-banner ${alertInfo.isClosed ? 'is-closed' : ''}">
            <span>${escapeHtml(alertInfo.full)}</span>
          </div>`
        : ''
    }

    <div class="detail-badges-row">
      <span class="pill-badge is-blue">📍 ${escapeHtml(city.name)} · ${escapeHtml(spot.district)}</span>
      <span class="pill-badge ${env.cls}">${cat.icon} ${env.text}</span>
      <span class="pill-badge is-blue">👶 ${escapeHtml(spot.ageLabel)}</span>
      ${distKm != null ? `<span class="pill-badge is-mint">🧭 距你约 ${formatDistanceLabel(distKm)}</span>` : ''}
      <span class="spot-rating">★ ${(spot.rating || 4.8).toFixed(1)} 好评</span>
      ${warnPhotos.length > 0 ? `<span class="spot-rating is-warn">⚠️ 含 ${warnPhotos.length} 条避雷提醒</span>` : ''}
      ${isVisited ? '<span class="pill-badge is-mint">✅ 带娃去过啦</span>' : ''}
    </div>

    <p style="margin:0 0 8px; font-size:0.98rem; color:var(--text-primary); font-weight:600;">
      ${escapeHtml(spot.summary)}
    </p>
    <p style="margin:0; font-size:0.86rem; color:var(--brand-blue-hover);">
      适合年龄说明：${escapeHtml(spot.ageNote || spot.ageLabel)}
    </p>

    <div class="detail-kpi-grid">
      <div class="detail-kpi">
        <div class="detail-kpi-label">费用参考</div>
        <div class="detail-kpi-val">${escapeHtml(spot.priceText)}</div>
      </div>
      <div class="detail-kpi">
        <div class="detail-kpi-label">建议游玩时长</div>
        <div class="detail-kpi-val">${escapeHtml(spot.duration || '2 - 4 小时')}</div>
      </div>
      <div class="detail-kpi">
        <div class="detail-kpi-label">开放时间 / 人流</div>
        <div class="detail-kpi-val">${escapeHtml(spot.openTime || '全天开放')}</div>
      </div>
    </div>

    <div class="detail-smart-brief">
      ${smartBrief
        .map(
          (b) => `
        <div class="smart-brief-item ${b.tone}">
          <span class="smart-brief-label">${b.icon} ${escapeHtml(b.label)}</span>
          <span class="smart-brief-val">${escapeHtml(b.value)}</span>
        </div>
      `
        )
        .join('')}
    </div>

    <div class="detail-block">
      <h3>🎯 周末去这里玩什么</h3>
      <ul class="highlight-list">
        ${(spot.highlights || [])
          .map((item) => `<li><span style="color:var(--brand-mint); font-weight:800;">✓</span><span>${escapeHtml(item)}</span></li>`)
          .join('')}
      </ul>
    </div>

    <div class="detail-block">
      <div style="display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap; margin-bottom:8px;">
        <h3 style="margin:0;">🚇 交通与停车攻略</h3>
        <div style="display:flex; gap:6px; flex-wrap:wrap;">
          <button id="detailCopyTransportBtn" class="btn btn-soft btn-sm" type="button">📋 复制地址</button>
          <a class="btn btn-mint btn-sm" href="${navUrl}" target="_blank" rel="noopener noreferrer">🧭 高德一键导航</a>
        </div>
      </div>
      <div class="facility-box" style="font-size:0.88rem; color:var(--text-secondary);">
        ${escapeHtml(spot.transport || '建议导航地点名称前往，周末提早出发更易停车。')}
      </div>
    </div>

    <div class="detail-block">
      <h3>🍼 带娃友好度实测</h3>
      <div class="facility-grid">
        <div class="facility-box">
          <strong>🍼 母婴室情况</strong>
          <span>${escapeHtml(spot.facilityDetail?.nursing || '周边配备基础母婴或休息区')}</span>
        </div>
        <div class="facility-box">
          <strong>👶 婴儿推车通行</strong>
          <span>${escapeHtml(spot.facilityDetail?.stroller || '主干道平坦，方便推车')}</span>
        </div>
        <div class="facility-box">
          <strong>🍽️ 周边亲子干饭</strong>
          <span>${escapeHtml(spot.facilityDetail?.dining || '附近商圈或园内有餐饮补给')}</span>
        </div>
      </div>
    </div>

    <div class="detail-block">
      <div class="packing-header-row">
        <h3 style="margin:0;">
          🎒 行前出门装备清单
          <span id="detailPackingProgress" class="packing-progress-pill">已备 ${checkedCount} / ${packingItems.length}</span>
        </h3>
        <button id="detailResetPackingBtn" class="btn btn-ghost btn-sm" type="button">↺ 重置勾选</button>
      </div>
      <div class="packing-list">
        ${packingItems
          .map((item, idx) => {
            const checked = checkedIndices.has(idx);
            const isCustomItem = idx >= defaults.length;
            const customIdx = idx - defaults.length;
            return `
            <label class="packing-item ${checked ? 'is-checked' : ''}">
              <input type="checkbox" data-pack-spot="${escapeHtml(spot.id)}" data-pack-idx="${idx}" ${checked ? 'checked' : ''} />
              <span>${escapeHtml(item)}</span>
              ${
                isCustomItem
                  ? `<button class="packing-item-del" data-del-custom-pack="${customIdx}" type="button" title="删除自定义物品">✕</button>`
                  : ''
              }
            </label>
          `;
          })
          .join('')}
      </div>
      <form id="detailAddPackingForm" class="packing-add-form">
        <input id="detailAddPackingInput" class="packing-add-input" type="text" placeholder="+ 补充自家必带物品（如：奶粉/奶瓶、平衡车、防晒帽）" maxlength="32" />
        <button class="btn btn-soft btn-sm" type="submit">添加</button>
      </form>
    </div>

    <div class="detail-block">
      <h3>💡 宝爸宝妈避坑 & 装备提醒</h3>
      <div class="tips-callout">${escapeHtml(spot.tips || '带齐防晒、驱蚊水、湿巾和一套换洗衣物。')}</div>
    </div>

    ${
      nearbySpots.length > 0
        ? `<div class="detail-block">
            <h3>🧭 附近顺路连玩推荐（同城半日/一日组合）</h3>
            <div class="nearby-spots-grid">
              ${nearbySpots
                .map(
                  ({ spot: ns, km }) => `
                <button class="nearby-spot-card" data-jump-spot="${escapeHtml(ns.id)}" type="button">
                  <span class="nearby-spot-dist">📍 距此约 ${formatDistanceLabel(km)}</span>
                  <span class="nearby-spot-name">${escapeHtml(getShortName(ns.name))}</span>
                  <span class="nearby-spot-meta">${escapeHtml(ns.district)} · ${escapeHtml(getShortPrice(ns))}</span>
                </button>
              `
                )
                .join('')}
            </div>
          </div>`
        : ''
    }

    <div class="detail-block">
      <div style="display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap; margin-bottom:10px;">
        <h3 style="margin:0;">
          📸 大家去玩的实景评价（${spotPhotos.length}）
          ${warnPhotos.length > 0 ? `<span class="spot-rating is-warn" style="margin-left:4px;">⚠️ ${warnPhotos.length} 条避雷</span>` : ''}
        </h3>
        <button class="btn btn-mint btn-sm" id="detailUploadPhotoBtn" type="button">📷 上传这里的实景/评价</button>
      </div>
      ${
        spotPhotos.length > 0
          ? `<div class="detail-photos-strip">
              ${spotPhotos
                .slice(0, 4)
                .map((p) => {
                  const rm = getPhotoRatingMeta(p.rating);
                  return `
                <div class="detail-mini-post ${rm.isWarn ? 'is-warning-post' : ''}">
                  <img src="${escapeHtml(p.images[0])}" alt="${escapeHtml(p.spotName)}" data-lightbox-post="${escapeHtml(p.id)}" data-lightbox-idx="0" />
                  <div class="detail-mini-post-body">
                    <div style="display:flex; align-items:center; justify-content:space-between; gap:6px; flex-wrap:wrap; margin-bottom:4px;">
                      <span style="font-weight:700; color:var(--text-primary);">${escapeHtml(p.author)} · 娃 ${escapeHtml(p.kidAge)}</span>
                      <span class="spot-rating ${rm.badgeCls}">${rm.badgeText}</span>
                    </div>
                    <div style="font-size:0.75rem; color:var(--text-muted); margin-bottom:4px;">🕒 ${escapeHtml(p.visitTime || '近期实拍')}${p.crowd ? ` · 👥 ${escapeHtml(p.crowd)}` : ''}</div>
                    <div style="color:var(--text-secondary);">${escapeHtml(p.caption)}</div>
                  </div>
                </div>
              `;
                })
                .join('')}
            </div>`
          : `<div class="facility-box" style="text-align:center; padding:18px; color:var(--text-muted);">
              还没有宝爸宝妈上传这里的现场照片，去玩过的话欢迎发出第 1 条实景评价（好坏都能打 1-5 星）！
            </div>`
      }
    </div>

    <div class="detail-action-bar">
      <button id="detailToggleSaveBtn" class="btn ${isSaved ? 'btn-coral' : 'btn-outline'}" type="button">
        ${isSaved ? '♥ 已收藏' : '♡ 收藏到清单'}
      </button>
      <button id="detailToggleVisitedBtn" class="btn ${isVisited ? 'btn-mint' : 'btn-outline'}" type="button">
        ${isVisited ? '✅ 已带娃去过' : '👣 标记带娃去过'}
      </button>
      <button id="detailToggleCompareBtn" class="btn ${isComparing ? 'btn-primary' : 'btn-outline'}" type="button">
        ${isComparing ? '✓ 已在对比栏' : '⚖️ 加入对比'}
      </button>
      <button id="detailToggleSatBtn" class="btn ${inSat ? 'btn-primary' : 'btn-soft'}" type="button">
        ${inSat ? '✓ 已安排周六' : '📅 加入周六'}
      </button>
      <button id="detailToggleSunBtn" class="btn ${inSun ? 'btn-mint' : 'btn-soft'}" type="button">
        ${inSun ? '✓ 已安排周日' : '📅 加入周日'}
      </button>
      <button id="detailShareBtn" class="btn btn-primary" type="button">
        📤 生成安利海报 / 分享
      </button>
      ${
        spot.isCustom
          ? `<button id="detailDeleteCustomBtn" class="btn btn-ghost btn-sm" style="color:var(--brand-coral); margin-left:auto;" type="button">🗑️ 删除自建地点</button>`
          : ''
      }
    </div>
  `;

  const reopen = () => openSpotDetailView(spot.id, true, ctx);

  document.getElementById('detailUploadPhotoBtn').addEventListener('click', () => {
    closeModal('spotDetailModal');
    openUploadPhotoModal(spot.id);
  });

  document.getElementById('detailCopyTransportBtn')?.addEventListener('click', () => {
    copyText(
      `${spot.name}（${city.name}·${spot.district}）\n交通停车：${spot.transport || '导航搜索地点名称直达'}`,
      '已复制地址与交通攻略 📋'
    );
  });

  document.getElementById('detailToggleSaveBtn').addEventListener('click', () => {
    toggleSaveSpot(spot.id);
    reopen();
  });

  document.getElementById('detailToggleVisitedBtn').addEventListener('click', () => {
    toggleVisitedSpot(spot.id);
    reopen();
  });

  document.getElementById('detailToggleCompareBtn').addEventListener('click', () => {
    toggleCompareSpot(spot.id);
    reopen();
  });

  document.getElementById('detailToggleSatBtn').addEventListener('click', () => {
    toggleWeekendPlan('saturday', spot.id);
    reopen();
  });

  document.getElementById('detailToggleSunBtn').addEventListener('click', () => {
    toggleWeekendPlan('sunday', spot.id);
    reopen();
  });

  document.getElementById('detailShareBtn').addEventListener('click', () => {
    openShareSpotModal(spot.id);
  });

  document.getElementById('detailDeleteCustomBtn')?.addEventListener('click', () => {
    state.customSpots = (state.customSpots || []).filter((s) => s.id !== spot.id);
    state.savedSpotIds = state.savedSpotIds.filter((id) => id !== spot.id);
    state.visitedSpotIds = state.visitedSpotIds.filter((id) => id !== spot.id);
    state.compareSpotIds = (state.compareSpotIds || []).filter((id) => id !== spot.id);
    state.weekendPlan.saturday = state.weekendPlan.saturday.filter((id) => id !== spot.id);
    state.weekendPlan.sunday = state.weekendPlan.sunday.filter((id) => id !== spot.id);
    saveState(state);
    rebuildIndexes();
    closeModal('spotDetailModal');
    updateHeaderCounts();
    renderScenarioCards();
    renderFilterControls();
    renderExploreResults();
    renderCompareTray();
    if (getActiveView() === 'saved') renderSavedView();
    showToast(`已删除自建地点「${spot.name}」`);
  });

  document.getElementById('detailResetPackingBtn').addEventListener('click', () => {
    state.packingChecks[spot.id] = [];
    saveState(state);
    reopen();
    showToast('已重置该地点的装备勾选状态');
  });

  document.getElementById('detailAddPackingForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = document.getElementById('detailAddPackingInput');
    const val = input.value.trim();
    if (!val) return;
    if (!state.customPackingItems) state.customPackingItems = {};
    if (!Array.isArray(state.customPackingItems[spot.id])) state.customPackingItems[spot.id] = [];
    state.customPackingItems[spot.id].push(val);
    saveState(state);
    reopen();
    showToast(`已添加必带物品「${val}」🎒`);
  });

  body.querySelectorAll('[data-del-custom-pack]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const ci = Number(btn.dataset.delCustomPack);
      const arr = state.customPackingItems?.[spot.id] || [];
      arr.splice(ci, 1);
      state.customPackingItems[spot.id] = arr;
      const removedGlobalIdx = defaults.length + ci;
      state.packingChecks[spot.id] = (state.packingChecks[spot.id] || [])
        .filter((idx) => idx !== removedGlobalIdx)
        .map((idx) => (idx > removedGlobalIdx ? idx - 1 : idx));
      saveState(state);
      reopen();
    });
  });

  body.querySelectorAll('[data-pack-spot]').forEach((cb) => {
    cb.addEventListener('change', () => {
      const sid = cb.dataset.packSpot;
      const idx = Number(cb.dataset.packIdx);
      const curr = new Set(state.packingChecks[sid] || []);
      if (cb.checked) curr.add(idx);
      else curr.delete(idx);
      state.packingChecks[sid] = Array.from(curr);
      saveState(state);
      cb.closest('.packing-item').classList.toggle('is-checked', cb.checked);
      const total = getPackingItemsForSpot(spot).all.length;
      const done = Array.from(curr).filter((i) => i < total).length;
      const pill = document.getElementById('detailPackingProgress');
      if (pill) pill.textContent = `已备 ${done} / ${total}`;
    });
  });

  body.querySelectorAll('[data-jump-spot]').forEach((btn) => {
    btn.addEventListener('click', () => {
      openSpotDetailView(btn.dataset.jumpSpot, false, ctx);
    });
  });

  openModal('spotDetailModal');
  if (preserveScroll) {
    requestAnimationFrame(() => {
      body.scrollTop = prevScrollTop;
    });
  } else {
    body.scrollTop = 0;
  }
}
