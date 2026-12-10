/**
 * 交互式城市遛娃地图引擎（v6.0）
 * - 片区直跳条 + 真实经纬度地理比例 + 40 点高密度零重叠防撞算法
 * - 像素级智能地名标签避让
 * - v6.0 新增：周六/周日周末行程路线 SVG 连线叠加层与站点序号标记
 */
import {
  escapeHtml,
  formatDistanceLabel,
  getShortName,
  getSpotAlert,
  buildNavMapUrl,
} from './utils.js';

export function renderCityMapView({
  spots,
  isMapMode,
  city,
  allCitySpots,
  filters,
  state,
  selectedMapSpotId,
  mapShowAllLabels,
  mapShowRoutes,
  userCoords,
  categoryCoverFallback,
  applyMapTransform,
  getCategoryMeta,
  getSpotDistanceKm,
}) {
  const panel = document.getElementById('cityMapPanel');
  if (!panel) return selectedMapSpotId;
  panel.classList.toggle('is-visible', isMapMode);
  if (!isMapMode) return selectedMapSpotId;

  const districtBar = document.getElementById('mapDistrictBar');
  if (districtBar) {
    const counts = new Map();
    allCitySpots.forEach((s) => {
      if (s.district) counts.set(s.district, (counts.get(s.district) || 0) + 1);
    });
    const districtEntries = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
    districtBar.innerHTML = [
      `<button class="map-district-pill ${filters.district === 'all' ? 'is-active' : ''}" data-map-district="all" type="button">🗺️ 全城 (${allCitySpots.length})</button>`,
      ...districtEntries.map(
        ([d, cnt]) =>
          `<button class="map-district-pill ${filters.district === d ? 'is-active' : ''}" data-map-district="${escapeHtml(d)}" type="button">${escapeHtml(d)} (${cnt})</button>`
      ),
    ].join('');
  }

  const canvasWrap = panel.querySelector('.map-canvas-wrap');
  const districtsLayer = document.getElementById('mapDistrictsLayer');
  const routeSvg = document.getElementById('mapRouteSvg');
  const pinsLayer = document.getElementById('mapPinsLayer');
  const sidebar = document.getElementById('mapSidebar');

  const isDense = spots.length > 24;
  canvasWrap?.classList.toggle('is-dense', isDense);
  pinsLayer.classList.toggle('is-dense', isDense);

  applyMapTransform();
  const labelBtn = document.getElementById('mapToggleLabelsBtn');
  if (labelBtn) labelBtn.classList.toggle('is-active', mapShowAllLabels);
  const routeBtn = document.getElementById('mapRouteToggleBtn');
  if (routeBtn) routeBtn.classList.toggle('is-active', mapShowRoutes);
  pinsLayer.classList.toggle('show-all-labels', mapShowAllLabels);

  if (!spots.length) {
    districtsLayer.innerHTML = '';
    if (routeSvg) routeSvg.innerHTML = '';
    pinsLayer.innerHTML = '';
    sidebar.innerHTML = `
      <div style="text-align:center; padding:40px 12px; color:var(--text-muted);">
        <div style="font-size:2rem; margin-bottom:8px;">🗺️</div>
        <div style="font-weight:700;">当前筛选条件下暂无地图点位</div>
      </div>
    `;
    return selectedMapSpotId;
  }

  let nextSelectedId = selectedMapSpotId;
  if (!nextSelectedId || !spots.some((s) => s.id === nextSelectedId)) {
    nextSelectedId = spots[0].id;
  }

  // 计算经纬度边界，保持真实东西/南北地理方位
  const withCoords = spots.map((s, idx) => {
    if (Array.isArray(s.coords) && s.coords.length === 2) {
      return { spot: s, lat: s.coords[0], lng: s.coords[1] };
    }
    return { spot: s, lat: 22.58 + (idx % 4) * 0.03, lng: 114.02 + Math.floor(idx / 4) * 0.05 };
  });

  const lats = withCoords.map((c) => c.lat);
  const lngs = withCoords.map((c) => c.lng);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs);
  const maxLng = Math.max(...lngs);
  const latSpan = Math.max(0.035, maxLat - minLat);
  const lngSpan = Math.max(0.035, maxLng - minLng);

  const rawPoints = withCoords.map(({ spot, lat, lng }) => ({
    spot,
    x: spots.length === 1 ? 50 : 9 + ((lng - minLng) / lngSpan) * 82,
    y: spots.length === 1 ? 50 : 88 - ((lat - minLat) / latSpan) * 76,
  }));

  // 依据实际容器像素尺寸与点位密度计算外接盒最小间距
  const stageRect = pinsLayer.getBoundingClientRect();
  const isNarrow = window.innerWidth <= 430;
  const isMobile = window.innerWidth <= 760;
  const canvasW = Math.max(stageRect.width || 0, isMobile ? 320 : 660);
  const canvasH = Math.max(stageRect.height || 0, isMobile ? (isDense ? 355 : 300) : 430);
  const pinBoxPx = isDense
    ? isNarrow
      ? 26
      : isMobile
      ? 27
      : 32
    : isNarrow
    ? 34
    : isMobile
    ? 36
    : 42;
  const minDx = (pinBoxPx / canvasW) * 100;
  const minDy = (pinBoxPx / canvasH) * 100;

  const positioned = rawPoints.map((p) => ({ ...p }));
  for (let iter = 0; iter < 165; iter++) {
    let moved = false;
    for (let i = 0; i < positioned.length; i++) {
      for (let j = i + 1; j < positioned.length; j++) {
        const a = positioned[i];
        const b = positioned[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        const ox = minDx - Math.abs(dx);
        const oy = minDy - Math.abs(dy);
        if (ox > 0 && oy > 0) {
          moved = true;
          if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01) {
            dx = (i % 2 === 0 ? 1 : -1) * 0.5;
            dy = (j % 2 === 0 ? 1 : -1) * 0.5;
          }
          if (ox / minDx < oy / minDy) {
            const shift = ox * 0.54 * (dx >= 0 ? 1 : -1);
            a.x = Math.max(5, Math.min(95, a.x - shift));
            b.x = Math.max(5, Math.min(95, b.x + shift));
          } else {
            const shift = oy * 0.54 * (dy >= 0 ? 1 : -1);
            a.y = Math.max(6, Math.min(94, a.y - shift));
            b.y = Math.max(6, Math.min(94, b.y + shift));
          }
        }
      }
    }
    if (!moved) break;
  }

  // 片区水印（按片区点位重心生成）
  const districtGroups = new Map();
  positioned.forEach(({ spot, x, y }) => {
    if (!spot.district) return;
    const g = districtGroups.get(spot.district) || { sx: 0, sy: 0, count: 0 };
    g.sx += x;
    g.sy += y;
    g.count += 1;
    districtGroups.set(spot.district, g);
  });
  districtsLayer.innerHTML = Array.from(districtGroups.entries())
    .map(([district, g]) => {
      const cx = Math.max(10, Math.min(90, g.sx / g.count));
      const cy = Math.max(12, Math.min(92, g.sy / g.count + 7));
      return `<span class="map-district-tag" style="left:${cx.toFixed(1)}%; top:${cy.toFixed(1)}%;">${escapeHtml(district)}</span>`;
    })
    .join('');

  // v6.0：绘制周六/周日行程连线 SVG 叠加层
  const posById = new Map(positioned.map((p) => [p.spot.id, p]));
  const satPlanIds = state.weekendPlan?.saturday || [];
  const sunPlanIds = state.weekendPlan?.sunday || [];
  const planBadgeById = new Map();
  satPlanIds.forEach((id, idx) => {
    if (posById.has(id)) planBadgeById.set(id, { text: `六${idx + 1}`, cls: 'is-sat' });
  });
  sunPlanIds.forEach((id, idx) => {
    if (posById.has(id) && !planBadgeById.has(id)) {
      planBadgeById.set(id, { text: `日${idx + 1}`, cls: 'is-sun' });
    }
  });

  if (routeSvg) {
    if (mapShowRoutes) {
      const buildPolyline = (ids, strokeColor) => {
        const pts = ids.map((id) => posById.get(id)).filter(Boolean);
        if (pts.length < 2) return '';
        const d = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(2)} ${p.y.toFixed(2)}`).join(' ');
        return `<path d="${d}" fill="none" stroke="${strokeColor}" stroke-width="0.95" stroke-dasharray="2.2 1.6" stroke-linecap="round" stroke-linejoin="round" opacity="0.88" />`;
      };
      routeSvg.innerHTML =
        buildPolyline(satPlanIds, '#0284c7') + buildPolyline(sunPlanIds, '#059669');
    } else {
      routeSvg.innerHTML = '';
    }
  }

  // 若用户已授权定位且在当前城市视野内，展示实时蓝色定位点
  let userDotHtml = '';
  if (userCoords) {
    const ux = 9 + ((userCoords.lng - minLng) / lngSpan) * 82;
    const uy = 88 - ((userCoords.lat - minLat) / latSpan) * 76;
    if (ux >= 2 && ux <= 98 && uy >= 2 && uy <= 98) {
      userDotHtml = `<div class="map-user-dot" style="left:${ux.toFixed(1)}%; top:${uy.toFixed(1)}%;" title="你的当前位置"></div>`;
    }
  }

  // 地图标签智能上下避让 & 「显示地名」像素级零重叠排布
  const actualPinPx = isDense
    ? isNarrow
      ? 21
      : isMobile
      ? 22
      : 26
    : isNarrow
    ? 28
    : isMobile
    ? 30
    : 34;

  const pinCenters = positioned.map((item) => ({
    id: item.spot.id,
    cx: (item.x / 100) * canvasW,
    cy: (item.y / 100) * canvasH,
    r: (actualPinPx * (item.spot.id === nextSelectedId ? 1.18 : 1)) / 2 + 3,
  }));

  const buildTooltipBox = (item, placeBottom, isSelected) => {
    const cx = (item.x / 100) * canvasW;
    const cy = (item.y / 100) * canvasH;
    const scale = isSelected ? 1.18 : 1;
    const pinHalf = (actualPinPx * scale) / 2;
    const shortName = getShortName(item.spot.name);
    const estW = Math.min(isSelected ? 152 : 98, Math.max(48, shortName.length * 13 + 22)) * scale;
    const tipH = (isSelected ? 26 : 23) * scale + 2;
    const gap = 7 * scale;
    let x1 = cx - estW / 2;
    if (item.x < 19) x1 = cx - pinHalf - estW * 0.1;
    else if (item.x > 81) x1 = cx + pinHalf + estW * 0.1 - estW;
    const x2 = x1 + estW;
    const y1 = placeBottom ? cy + pinHalf + gap : cy - pinHalf - gap - tipH;
    const y2 = y1 + tipH;
    return { x1, x2, y1, y2 };
  };

  const countPinHits = (spotId, box) =>
    pinCenters.reduce((hits, other) => {
      if (other.id === spotId) return hits;
      const hit =
        !(box.x2 < other.cx - other.r || box.x1 > other.cx + other.r || box.y2 < other.cy - other.r || box.y1 > other.cy + other.r);
      return hits + (hit ? 1 : 0);
    }, 0);

  const boxesOverlap = (a, b) => !(a.x2 + 3 < b.x1 || a.x1 > b.x2 + 3 || a.y2 + 3 < b.y1 || a.y1 > b.y2 + 3);

  const pinTipBottomIds = new Set();
  const visibleLabelIds = new Set();
  const placedBoxes = [];

  const selectedItem = positioned.find((item) => item.spot.id === nextSelectedId);
  if (selectedItem) {
    const aboveBox = buildTooltipBox(selectedItem, false, true);
    const belowBox = buildTooltipBox(selectedItem, true, true);
    const aboveHits = countPinHits(selectedItem.spot.id, aboveBox);
    const belowHits = countPinHits(selectedItem.spot.id, belowBox);
    const belowFits = belowBox.y2 <= canvasH + 4;
    const preferBottom = selectedItem.y < 22 || (belowFits && belowHits < aboveHits);
    if (preferBottom) pinTipBottomIds.add(selectedItem.spot.id);
    if (mapShowAllLabels) {
      visibleLabelIds.add(selectedItem.spot.id);
      placedBoxes.push(preferBottom ? belowBox : aboveBox);
    }
  }

  const ordered = [...positioned].sort((a, b) => (b.spot.rating || 4.8) - (a.spot.rating || 4.8));
  for (const item of ordered) {
    if (item.spot.id === nextSelectedId) continue;
    const aboveBox = buildTooltipBox(item, false, false);
    const belowBox = buildTooltipBox(item, true, false);
    const aboveHits = countPinHits(item.spot.id, aboveBox);
    const belowHits = countPinHits(item.spot.id, belowBox);
    const belowFits = belowBox.y2 <= canvasH + 4;
    const defaultBottom = item.y < 22 || (belowFits && belowHits < aboveHits);
    if (defaultBottom) pinTipBottomIds.add(item.spot.id);

    if (mapShowAllLabels) {
      const candidates = defaultBottom
        ? [
            { bottom: true, box: belowBox, hits: belowHits },
            { bottom: false, box: aboveBox, hits: aboveHits },
          ]
        : [
            { bottom: false, box: aboveBox, hits: aboveHits },
            { bottom: true, box: belowBox, hits: belowHits },
          ];
      const clearPick = candidates.find(
        (c) =>
          c.hits === 0 &&
          c.box.y1 >= -12 &&
          c.box.y2 <= canvasH + 30 &&
          !placedBoxes.some((b) => boxesOverlap(c.box, b))
      );
      if (clearPick) {
        if (clearPick.bottom) pinTipBottomIds.add(item.spot.id);
        else pinTipBottomIds.delete(item.spot.id);
        visibleLabelIds.add(item.spot.id);
        placedBoxes.push(clearPick.box);
      }
    }
  }

  pinsLayer.innerHTML =
    userDotHtml +
    positioned
      .map(({ spot, x, y }) => {
        const isSelected = spot.id === nextSelectedId;
        const cat = getCategoryMeta(spot.category);
        const pinClass =
          spot.environment === 'indoor'
            ? 'is-indoor'
            : spot.priceLevel === 'free'
            ? 'is-free'
            : '';
        const edgeClasses = [
          pinTipBottomIds.has(spot.id) ? 'is-tip-bottom' : '',
          x < 19 ? 'is-tip-left' : '',
          x > 81 ? 'is-tip-right' : '',
          visibleLabelIds.has(spot.id) ? 'has-visible-label' : '',
        ]
          .filter(Boolean)
          .join(' ');
        const shortName = getShortName(spot.name);
        const planBadge = mapShowRoutes ? planBadgeById.get(spot.id) : null;
        return `
          <button
            class="map-pin ${pinClass} ${edgeClasses} ${isSelected ? 'is-selected' : ''}"
            style="left:${x.toFixed(1)}%; top:${y.toFixed(1)}%;"
            data-map-spot="${escapeHtml(spot.id)}"
            type="button"
            aria-label="${escapeHtml(spot.name)}"
            title="${escapeHtml(spot.name)}"
          >
            <span aria-hidden="true">${cat.icon}</span>
            ${planBadge ? `<span class="map-pin-order ${planBadge.cls}">${planBadge.text}</span>` : ''}
            <span class="map-pin-tooltip">${escapeHtml(shortName)}</span>
          </button>
        `;
      })
      .join('');

  const activeIdx = Math.max(0, spots.findIndex((s) => s.id === nextSelectedId));
  const activeSpot = spots[activeIdx] || spots[0];
  const prevSpot = spots[(activeIdx - 1 + spots.length) % spots.length];
  const nextSpot = spots[(activeIdx + 1) % spots.length];
  const cover = activeSpot.cover || categoryCoverFallback[activeSpot.category] || 'assets/sz_bay_park.jpg';
  const navUrl = buildNavMapUrl(city.name, activeSpot.name);
  const isSaved = state.savedSpotIds.includes(activeSpot.id);
  const inSat = state.weekendPlan.saturday.includes(activeSpot.id);
  const distKm = getSpotDistanceKm(activeSpot);
  const alertInfo = getSpotAlert(activeSpot);

  sidebar.innerHTML = `
    <div>
      ${
        spots.length > 1
          ? `<div class="map-sidebar-nav">
              <button class="plan-mini-btn" data-map-spot="${escapeHtml(prevSpot.id)}" type="button">‹ 上一个</button>
              <span>第 ${activeIdx + 1} / ${spots.length} 处</span>
              <button class="plan-mini-btn" data-map-spot="${escapeHtml(nextSpot.id)}" type="button">下一个 ›</button>
            </div>`
          : ''
      }
      <img class="map-preview-cover" src="${escapeHtml(cover)}" alt="${escapeHtml(activeSpot.name)}" />
      <div class="detail-badges-row" style="margin-bottom:8px;">
        <span class="pill-badge is-blue">📍 ${escapeHtml(activeSpot.district)}</span>
        <span class="pill-badge is-mint">👶 ${escapeHtml(activeSpot.ageLabel)}</span>
        ${distKm != null ? `<span class="pill-badge is-blue">距你 ${formatDistanceLabel(distKm)}</span>` : ''}
      </div>
      <h3 style="margin:0 0 8px; font-size:1.06rem; font-weight:800; line-height:1.35;">
        ${escapeHtml(activeSpot.name)}
      </h3>
      <p style="margin:0 0 10px; font-size:0.85rem; color:var(--text-secondary);">
        ${escapeHtml(activeSpot.summary)}
      </p>
      ${
        alertInfo
          ? `<div class="meta-tag ${alertInfo.isClosed ? 'is-alert' : 'is-indoor'}" style="display:inline-block; margin-bottom:10px;">${escapeHtml(alertInfo.short)}</div>`
          : ''
      }
      <div class="spot-play-preview" style="margin-bottom:10px; min-height:auto;">
        <strong>玩什么：</strong>${escapeHtml((activeSpot.highlights || [])[0] || activeSpot.summary)}
      </div>
      <div style="font-size:0.79rem; color:var(--text-muted);">
        🚇 ${escapeHtml(activeSpot.transport || '导航搜索地点名称直达')}
      </div>
    </div>

    <div style="display:flex; flex-wrap:wrap; gap:7px; padding-top:4px;">
      <button class="btn btn-primary btn-sm" data-action="open-detail" data-spot-id="${escapeHtml(activeSpot.id)}" type="button">
        看攻略
      </button>
      <a class="btn btn-mint btn-sm" href="${navUrl}" target="_blank" rel="noopener noreferrer">
        🧭 导航
      </a>
      <button class="btn btn-soft btn-sm" data-action="toggle-save" data-spot-id="${escapeHtml(activeSpot.id)}" type="button">
        ${isSaved ? '♥ 已收藏' : '♡ 收藏'}
      </button>
      <button class="btn btn-outline btn-sm" data-quick-sat="${escapeHtml(activeSpot.id)}" type="button">
        ${inSat ? '✓ 周六已排' : '+ 周六'}
      </button>
    </div>
  `;

  return nextSelectedId;
}
