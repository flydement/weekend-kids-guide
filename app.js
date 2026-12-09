import {
  AGE_GROUPS,
  CATEGORIES,
  AMENITY_TAGS,
  QUICK_SCENARIOS,
  PACKING_TEMPLATES,
  BUILTIN_CITIES,
  BUILTIN_SPOTS,
  STARTER_PHOTOS,
} from './data.js';
import {
  loadState,
  saveState as persistStateToStorage,
  getAllUserPhotos,
  saveUserPhoto,
  deleteUserPhoto,
  restoreUserPhotos,
  compressImageFile,
  buildShareUrl,
  exportBackupJson,
  parseBackupJson,
} from './storage.js';
import {
  generateSpotPoster,
  generateListPoster,
  generatePhotoCardPoster,
  generateWeekendPlanPoster,
} from './poster.js';
import {
  escapeHtml,
  highlightKeywordHtml,
  calcDistanceKm,
  formatDistanceLabel,
  getShortName,
  getShortPrice,
  getPhotoRatingMeta,
  getSpotAlert,
  buildNavMapUrl,
  spotMatchesKeyword,
  calcDayRouteKm,
  optimizeRouteOrder,
  estimateWeekendBudget,
} from './utils.js';
import { buildWeekendPlanIcs, downloadIcsFile } from './ics.js';

const CATEGORY_COVER_FALLBACK = {
  park: 'assets/sz_botanical_park.jpg',
  beach: 'assets/sz_beach_sand.jpg',
  science: 'assets/sz_science_museum.jpg',
  indoor: 'assets/sz_indoor_play.jpg',
  playground: 'assets/sz_ferris_bay.jpg',
  animal: 'assets/sz_safari_farm.jpg',
};

let state = loadState();
let userPhotos = [];
let pendingUploadImages = [];
let pendingCustomSpotCover = '';
let selectedUploadRating = 5;
let activeView = 'explore';
let exploreDisplayMode = 'cards'; // 'cards' | 'map'
let savedScope = 'city'; // 'city' | 'all'
let selectedMapSpotId = null;
let mapZoom = 1;
let mapPanX = 0;
let mapPanY = 0;
let mapShowAllLabels = false;
let activeScenarioId = null;
let activePhotoSpotFilter = 'all';
let activePhotoRatingFilter = 'all'; // 'all' | 'good' | 'warn'
let activePhotoSort = 'latest'; // 'latest' | 'likes'
let spotsVisibleLimit = 12;
let lastPickedSpotId = null;
let userCoords = null; // { lat, lng } | null
let currentSharePayload = { text: '', url: '', title: '' };
let isGeneratingPoster = false;
let lastModalTriggerEl = null;
let lastQuotaWarnAt = 0;

function saveState(nextState) {
  const ok = persistStateToStorage(nextState);
  if (!ok) {
    const now = Date.now();
    if (now - lastQuotaWarnAt > 5000) {
      lastQuotaWarnAt = now;
      showToast('⚠️ 浏览器本地存储空间已满，建议先导出数据备份或清理部分自建封面图');
    }
  }
  return ok;
}

// 轻量内存索引，避免筛选/渲染/跨城搜索时重复 O(N*M) 扫描
let allSpotsCache = [];
let spotByIdMap = new Map();
let citySpotsMap = new Map();
let photosBySpotIdMap = new Map();
let photosByCityIdMap = new Map();
let photoByIdMap = new Map();

function rebuildIndexes() {
  allSpotsCache = [...(state.customSpots || []), ...BUILTIN_SPOTS];
  spotByIdMap = new Map();
  citySpotsMap = new Map();
  for (const s of allSpotsCache) {
    spotByIdMap.set(s.id, s);
    const list = citySpotsMap.get(s.cityId);
    if (list) list.push(s);
    else citySpotsMap.set(s.cityId, [s]);
  }

  photosBySpotIdMap = new Map();
  photosByCityIdMap = new Map();
  photoByIdMap = new Map();
  const allPhotos = [...userPhotos, ...STARTER_PHOTOS];
  for (const p of allPhotos) {
    photoByIdMap.set(p.id, p);
    const sList = photosBySpotIdMap.get(p.spotId);
    if (sList) sList.push(p);
    else photosBySpotIdMap.set(p.spotId, [p]);
    const cList = photosByCityIdMap.get(p.cityId);
    if (cList) cList.push(p);
    else photosByCityIdMap.set(p.cityId, [p]);
  }
}

// 语义检索同义词与纯工具函数已拆分至 utils.js，日历导出已拆分至 ics.js

function applyMapTransform() {
  const stage = document.getElementById('mapStage');
  const wrap = document.querySelector('#cityMapPanel .map-canvas-wrap');
  if (mapZoom <= 1) {
    mapPanX = 0;
    mapPanY = 0;
  }
  if (stage) {
    stage.style.transform = `translate(${mapPanX}px, ${mapPanY}px) scale(${mapZoom})`;
  }
  if (wrap) {
    wrap.classList.toggle('is-zoomed', mapZoom > 1);
  }
}

const lightboxState = {
  images: [],
  index: 0,
  touchStartX: 0,
};

const filters = {
  keyword: '',
  age: 'all',
  category: 'all',
  district: 'all',
  amenities: new Set(),
  unvisitedOnly: false,
  hideWarned: false,
  sort: 'rating',
};

/* ==========================================================================
   界面反馈、剪贴板、宝宝档案、搜索历史与最近浏览（v5.0）
   ========================================================================== */

function showToast(message) {
  const container = document.getElementById('toastContainer');
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transform = 'translateY(8px)';
    el.style.transition = '0.2s ease';
    setTimeout(() => el.remove(), 220);
  }, 2600);
}

async function copyText(text, successMsg = '已复制到剪贴板，快发给宝爸宝妈吧！') {
  try {
    await navigator.clipboard.writeText(text);
    showToast(successMsg);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    showToast(successMsg);
  }
}

function getSpotDistanceKm(spot) {
  if (!userCoords || !Array.isArray(spot.coords) || spot.coords.length !== 2) return null;
  const km = calcDistanceKm(userCoords.lat, userCoords.lng, spot.coords[0], spot.coords[1]);
  if (km > 250) return null; // 切换看其他城市时不显示跨城几千公里距离
  return km;
}

function hasConfiguredKidProfile() {
  const kp = state.kidProfile;
  if (!kp) return false;
  return Boolean(kp.nickname || (kp.ageGroup && kp.ageGroup !== 'all') || kp.needsStroller || kp.preferFree);
}

function updateKidProfileUI() {
  const btn = document.getElementById('kidProfileBtn');
  const applyBtn = document.getElementById('applyKidFilterBtn');
  const kp = state.kidProfile || {};
  const configured = hasConfiguredKidProfile();
  if (btn) {
    btn.classList.toggle('is-configured', configured);
    if (configured) {
      const ageMeta = AGE_GROUPS.find((a) => a.id === kp.ageGroup);
      const ageTxt = kp.ageGroup && kp.ageGroup !== 'all' ? (ageMeta ? ageMeta.short : kp.ageGroup) : '';
      const parts = [kp.nickname || '自家娃', ageTxt].filter(Boolean);
      btn.textContent = `👶 ${parts.join(' · ')}`;
    } else {
      btn.textContent = '👶 设置宝宝档案';
    }
  }
  if (applyBtn) {
    applyBtn.hidden = !configured;
  }
}

function openKidProfileModal() {
  const kp = state.kidProfile || { nickname: '', ageGroup: 'all', needsStroller: false, preferFree: false };
  document.getElementById('kidNicknameInput').value = kp.nickname || '';
  document.getElementById('kidAgeGroupSelect').value = kp.ageGroup || 'all';
  document.getElementById('kidStrollerCheck').checked = Boolean(kp.needsStroller);
  document.getElementById('kidFreeCheck').checked = Boolean(kp.preferFree);
  openModal('kidProfileModal');
}

function applyKidProfileToFilters() {
  const kp = state.kidProfile;
  if (!hasConfiguredKidProfile()) {
    openKidProfileModal();
    return;
  }
  activeScenarioId = null;
  spotsVisibleLimit = 12;
  filters.age = kp.ageGroup || 'all';
  filters.amenities = new Set();
  if (kp.needsStroller) filters.amenities.add('stroller');
  if (kp.preferFree) filters.amenities.add('free');
  renderScenarioCards();
  renderFilterControls();
  renderExploreResults();
  showToast(`✨ 已按「${kp.nickname || '自家宝宝'}」档案一键筛选合适去处`);
}

function recordSearchHistory(rawKw) {
  const kw = String(rawKw || '').trim();
  if (kw.length < 2) return;
  const prev = Array.isArray(state.searchHistory) ? state.searchHistory : [];
  state.searchHistory = [kw, ...prev.filter((item) => item !== kw)].slice(0, 6);
  saveState(state);
  renderSearchHistory();
}

function renderSearchHistory() {
  const row = document.getElementById('searchHistoryRow');
  if (!row) return;
  const list = Array.isArray(state.searchHistory) ? state.searchHistory : [];
  if (!list.length) {
    row.hidden = true;
    row.innerHTML = '';
    return;
  }
  row.hidden = false;
  row.innerHTML = `
    <span class="hot-label">最近搜：</span>
    ${list
      .map(
        (kw) =>
          `<button class="search-history-chip" data-history-keyword="${escapeHtml(kw)}" type="button">🕒 ${escapeHtml(kw)}</button>`
      )
      .join('')}
    <button class="search-history-clear" id="clearSearchHistoryBtn" type="button">清空</button>
  `;
}

function recordRecentSpot(spotId) {
  if (!spotId) return;
  const prev = Array.isArray(state.recentSpotIds) ? state.recentSpotIds : [];
  state.recentSpotIds = [spotId, ...prev.filter((id) => id !== spotId)].slice(0, 6);
  saveState(state);
  renderRecentSpotsBar();
}

function renderRecentSpotsBar() {
  const bar = document.getElementById('recentSpotsBar');
  if (!bar) return;
  const spots = (state.recentSpotIds || []).map(getSpotById).filter(Boolean);
  if (!spots.length) {
    bar.hidden = true;
    bar.innerHTML = '';
    return;
  }
  bar.hidden = false;
  bar.innerHTML = `
    <span class="recent-spots-label">🕒 最近看过：</span>
    ${spots
      .map(
        (s) =>
          `<button class="recent-spot-chip" data-action="open-detail" data-spot-id="${escapeHtml(s.id)}" type="button" title="${escapeHtml(s.name)}">${escapeHtml(getShortName(s.name))}</button>`
      )
      .join('')}
    <button class="search-history-clear" id="clearRecentSpotsBtn" type="button" style="margin-left:auto;">清空</button>
  `;
}

function getAllCities() {
  const activated = new Set(state.activatedCityIds || ['shenzhen']);
  const built = BUILTIN_CITIES.map((c) => ({
    ...c,
    status: activated.has(c.id) ? 'active' : c.status,
  }));
  return [...built, ...(state.customCities || [])];
}

function getCurrentCity() {
  const all = getAllCities();
  return all.find((c) => c.id === state.currentCityId) || all[0];
}

function getCityNameById(cityId) {
  return getAllCities().find((c) => c.id === cityId)?.name || '本城';
}

function getAllSpots() {
  if (!allSpotsCache.length) rebuildIndexes();
  return allSpotsCache;
}

function getCitySpots(cityId = state.currentCityId) {
  if (!allSpotsCache.length) rebuildIndexes();
  return citySpotsMap.get(cityId) || [];
}

function getSpotById(id) {
  if (!allSpotsCache.length) rebuildIndexes();
  return spotByIdMap.get(id) || null;
}

function getAllPhotosForCity(cityId = state.currentCityId) {
  if (!allSpotsCache.length) rebuildIndexes();
  return photosByCityIdMap.get(cityId) || [];
}

function getPhotosForSpot(spotId) {
  if (!allSpotsCache.length) rebuildIndexes();
  return photosBySpotIdMap.get(spotId) || [];
}

function getPhotoPostById(postId) {
  if (!allSpotsCache.length) rebuildIndexes();
  return photoByIdMap.get(postId) || null;
}

function getCategoryMeta(catId) {
  return CATEGORIES.find((c) => c.id === catId) || { id: catId, label: '亲子好去处', icon: '🪁' };
}

function getEnvLabel(env) {
  if (env === 'indoor') return { text: '室内空调', cls: 'is-indigo' };
  if (env === 'mixed') return { text: '室内+户外', cls: 'is-blue' };
  return { text: '户外自然', cls: 'is-mint' };
}



function getPackingItemsForSpot(spot) {
  const extras = PACKING_TEMPLATES[spot.category] || PACKING_TEMPLATES.park;
  const hkExtras = spot.cityId === 'hongkong' ? PACKING_TEMPLATES.hongkong || [] : [];
  const defaults = [...hkExtras, ...extras, ...PACKING_TEMPLATES.base];
  const customs = Array.isArray(state.customPackingItems?.[spot.id])
    ? state.customPackingItems[spot.id]
    : [];
  return { defaults, customs, all: [...defaults, ...customs] };
}

function getNearbySpotsForSpot(spot, limit = 3) {
  if (!Array.isArray(spot.coords) || spot.coords.length !== 2) return [];
  return getCitySpots(spot.cityId)
    .filter((s) => s.id !== spot.id && Array.isArray(s.coords) && s.coords.length === 2)
    .map((s) => ({
      spot: s,
      km: calcDistanceKm(spot.coords[0], spot.coords[1], s.coords[0], s.coords[1]),
    }))
    .filter((item) => item.km <= 35)
    .sort((a, b) => a.km - b.km)
    .slice(0, limit);
}

function openModal(modalId) {
  const modal = document.getElementById(modalId);
  if (!modal) return;
  if (!document.querySelector('.modal-backdrop.is-open') && document.activeElement instanceof HTMLElement) {
    lastModalTriggerEl = document.activeElement;
  }
  modal.classList.add('is-open');
  document.body.style.overflow = 'hidden';
  const closeBtn = modal.querySelector('.modal-close');
  if (closeBtn instanceof HTMLElement) {
    requestAnimationFrame(() => closeBtn.focus({ preventScroll: true }));
  }
}

function closeModal(modalId) {
  const modal = document.getElementById(modalId);
  if (modal) modal.classList.remove('is-open');
  const anyOpen = document.querySelector('.modal-backdrop.is-open');
  if (!anyOpen) {
    document.body.style.overflow = '';
    if (lastModalTriggerEl && document.contains(lastModalTriggerEl)) {
      lastModalTriggerEl.focus({ preventScroll: true });
    }
    lastModalTriggerEl = null;
  }
}

/* ==========================================================================
   多图灯箱控制（支持键盘 ←/→ 与移动端触控滑动）
   ========================================================================== */
function openLightbox(images, startIndex = 0) {
  const list = Array.isArray(images) ? images.filter(Boolean) : [images].filter(Boolean);
  if (!list.length) return;
  lightboxState.images = list;
  lightboxState.index = Math.max(0, Math.min(startIndex, list.length - 1));
  updateLightboxView();
  document.getElementById('lightbox').classList.add('is-open');
}

function updateLightboxView() {
  const { images, index } = lightboxState;
  document.getElementById('lightboxImg').src = images[index];
  const hasMulti = images.length > 1;
  document.getElementById('lightboxPrev').classList.toggle('is-visible', hasMulti);
  document.getElementById('lightboxNext').classList.toggle('is-visible', hasMulti);
  const counter = document.getElementById('lightboxCounter');
  counter.textContent = `${index + 1} / ${images.length}`;
  counter.style.display = hasMulti ? 'block' : 'none';
}

function stepLightbox(delta) {
  if (lightboxState.images.length <= 1) return;
  lightboxState.index =
    (lightboxState.index + delta + lightboxState.images.length) % lightboxState.images.length;
  updateLightboxView();
}

function closeLightbox() {
  document.getElementById('lightbox').classList.remove('is-open');
}

/* ==========================================================================
   定位服务（找离我最近的遛娃点）
   ========================================================================== */
function requestUserLocation(switchToDistanceSort = true) {
  if (!('geolocation' in navigator)) {
    showToast('当前浏览器不支持定位，可直接按上方片区筛选哦');
    return;
  }
  showToast('正在获取当前位置…');
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      userCoords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      if (switchToDistanceSort) {
        filters.sort = 'distance';
        document.getElementById('sortSelect').value = 'distance';
      }
      renderExploreResults();
      const near = getCitySpots(state.currentCityId).filter((s) => getSpotDistanceKm(s) != null);
      if (near.length > 0) {
        showToast('定位成功！已为你按实时距离从近到远排序 📍');
      } else {
        showToast('已获取定位（你当前不在所选城市附近，已保持精选排序）');
      }
    },
    () => {
      if (filters.sort === 'distance') {
        filters.sort = 'rating';
        document.getElementById('sortSelect').value = 'rating';
      }
      showToast('未能获取定位权限，已为你保留精选排序，可直接按片区筛选 📍');
    },
    { enableHighAccuracy: false, timeout: 6500, maximumAge: 300000 }
  );
}

/* ==========================================================================
   视图切换与顶部状态更新
   ========================================================================== */
function switchView(viewName) {
  activeView = viewName;
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.view === viewName);
  });
  document.querySelectorAll('.view-panel').forEach((panel) => {
    panel.classList.toggle('is-active', panel.id === `view-${viewName}`);
  });
  if (viewName === 'photos') renderPhotoWall();
  if (viewName === 'saved') renderSavedView();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function updateHeaderCounts() {
  const city = getCurrentCity();
  document.getElementById('currentCityLabel').textContent = city.name;
  document.getElementById('heroTitle').textContent = `${city.name}周末去哪里遛娃？`;
  document.getElementById('heroSubtitle').textContent = `${city.tagline} — 按娃的年龄、天气场景、片区地图与母婴设施 3 秒锁定去处。`;

  const cityPhotos = getAllPhotosForCity(city.id);
  document.getElementById('navPhotoCount').textContent = String(cityPhotos.length);
  document.getElementById('navSavedCount').textContent = String(state.savedSpotIds.length);
  updateHeroCollage(city);
}

function updateHeroCollage(city) {
  const stack = document.getElementById('heroVisualStack');
  if (!stack) return;
  const spots = getCitySpots(city.id);
  const picked = [];
  const usedCovers = new Set();
  for (const s of spots) {
    if (picked.length >= 3) break;
    if (!usedCovers.has(s.cover)) {
      picked.push(s);
      usedCovers.add(s.cover);
    }
  }
  for (const s of spots) {
    if (picked.length >= 3) break;
    if (!picked.includes(s)) picked.push(s);
  }
  if (picked.length === 0) {
    stack.innerHTML = `
      <div class="hero-photo-tile is-tall">
        <img src="assets/sz_bay_park.jpg" alt="${escapeHtml(city.name)}亲子出游" />
        <span class="hero-photo-cap">🏙️ ${escapeHtml(city.name)} · 等待你的第 1 处推荐</span>
      </div>
      <div class="hero-photo-tile">
        <img src="assets/sz_science_museum.jpg" alt="科普研学" />
        <span class="hero-photo-cap">🔭 科博研学</span>
      </div>
      <div class="hero-photo-tile">
        <img src="assets/sz_beach_sand.jpg" alt="户外玩水" />
        <span class="hero-photo-cap">🌿 自然撒欢</span>
      </div>
    `;
    return;
  }

  stack.innerHTML = picked
    .map((s, idx) => {
      const cat = getCategoryMeta(s.category);
      const shortName = getShortName(s.name).slice(0, idx === 0 ? 10 : 7);
      const cap = `${cat.icon} ${shortName} · ${s.district}`;
      return `
        <div
          class="hero-photo-tile ${idx === 0 ? 'is-tall' : ''}"
          style="cursor:pointer;"
          data-action="open-detail"
          data-spot-id="${escapeHtml(s.id)}"
          title="点击查看「${escapeHtml(s.name)}」攻略"
        >
          <img src="${escapeHtml(s.cover)}" alt="${escapeHtml(s.name)}" />
          <span class="hero-photo-cap">${escapeHtml(cap)}</span>
        </div>
      `;
    })
    .join('');
}

/* ==========================================================================
   周末场景速配 & 多维筛选器
   ========================================================================== */
function countSpotsForScenario(sc) {
  const spots = getCitySpots(state.currentCityId);
  return spots.filter((spot) => {
    if (sc.apply.age && sc.apply.age !== 'all' && !(spot.ageGroups || []).includes(sc.apply.age)) {
      return false;
    }
    if (sc.apply.category && sc.apply.category !== 'all') {
      if (sc.apply.category === 'indoor') {
        if (spot.environment !== 'indoor' && spot.category !== 'indoor') return false;
      } else if (spot.category !== sc.apply.category) {
        return false;
      }
    }
    for (const am of sc.apply.amenities || []) {
      if (am === 'free') {
        if (spot.priceLevel !== 'free' && !(spot.amenities || []).includes('free')) return false;
      } else if (am === 'indoor') {
        if (spot.environment !== 'indoor' && !(spot.amenities || []).includes('indoor')) return false;
      } else if (!(spot.amenities || []).includes(am)) {
        return false;
      }
    }
    return true;
  }).length;
}

function renderScenarioCards() {
  const el = document.getElementById('scenarioGrid');
  el.innerHTML = QUICK_SCENARIOS.map((sc) => {
    const count = countSpotsForScenario(sc);
    return `
    <button
      class="scenario-card ${activeScenarioId === sc.id ? 'is-active' : ''} ${count === 0 ? 'is-empty' : ''}"
      data-scenario-id="${sc.id}"
      type="button"
      aria-pressed="${activeScenarioId === sc.id ? 'true' : 'false'}"
    >
      <div class="scenario-top-row">
        <span class="scenario-icon is-tint-${sc.tint || 'blue'}">${sc.icon}</span>
        <span class="scenario-count">${count} 处</span>
      </div>
      <span class="scenario-title">${escapeHtml(sc.title)}</span>
      <span class="scenario-desc">${escapeHtml(sc.desc)}</span>
    </button>
  `;
  }).join('');
}

function applyQuickScenario(scenarioId) {
  if (activeScenarioId === scenarioId) {
    activeScenarioId = null;
    resetFilters();
    return;
  }
  const sc = QUICK_SCENARIOS.find((s) => s.id === scenarioId);
  if (!sc) return;
  activeScenarioId = scenarioId;
  spotsVisibleLimit = 12;
  filters.age = sc.apply.age || 'all';
  filters.category = sc.apply.category || 'all';
  filters.amenities = new Set(sc.apply.amenities || []);
  renderScenarioCards();
  renderFilterControls();
  renderExploreResults();
  showToast(`已切换至「${sc.title}」精选模式`);
}

function renderFilterControls() {
  const city = getCurrentCity();

  document.getElementById('ageFilterList').innerHTML = AGE_GROUPS.map(
    (g) => `
      <button
        class="filter-chip ${filters.age === g.id ? 'is-active' : ''}"
        data-filter-type="age"
        data-value="${g.id}"
        type="button"
        aria-pressed="${filters.age === g.id ? 'true' : 'false'}"
        title="${escapeHtml(g.desc)}"
      >${escapeHtml(g.short)}</button>
    `
  ).join('');

  document.getElementById('categoryFilterList').innerHTML = CATEGORIES.map(
    (c) => `
      <button
        class="filter-chip ${filters.category === c.id ? 'is-active' : ''}"
        data-filter-type="category"
        data-value="${c.id}"
        type="button"
        aria-pressed="${filters.category === c.id ? 'true' : 'false'}"
      >${c.icon} ${escapeHtml(c.label)}</button>
    `
  ).join('');

  const citySpots = getCitySpots(city.id);
  const districtCounts = new Map();
  citySpots.forEach((s) => {
    if (s.district) districtCounts.set(s.district, (districtCounts.get(s.district) || 0) + 1);
  });
  const dynamicDistricts = Array.from(
    new Set([...(city.districts || []), ...citySpots.map((s) => s.district).filter(Boolean)])
  );
  document.getElementById('districtFilterList').innerHTML = [
    `<button class="filter-chip ${filters.district === 'all' ? 'is-active' : ''}" data-filter-type="district" data-value="all" type="button" aria-pressed="${filters.district === 'all' ? 'true' : 'false'}">全部片区 (${citySpots.length})</button>`,
    ...dynamicDistricts.map((d) => {
      const cnt = districtCounts.get(d) || 0;
      return `
        <button
          class="filter-chip ${filters.district === d ? 'is-active' : ''}"
          data-filter-type="district"
          data-value="${escapeHtml(d)}"
          type="button"
          aria-pressed="${filters.district === d ? 'true' : 'false'}"
        >${escapeHtml(d)}${cnt > 0 ? ` (${cnt})` : ''}</button>
      `;
    }),
  ].join('');

  document.getElementById('amenityFilterList').innerHTML = AMENITY_TAGS.map(
    (t) => `
      <button
        class="filter-chip is-mint ${filters.amenities.has(t.id) ? 'is-active' : ''}"
        data-filter-type="amenity"
        data-value="${t.id}"
        type="button"
        aria-pressed="${filters.amenities.has(t.id) ? 'true' : 'false'}"
      >${t.icon} ${escapeHtml(t.label)}</button>
    `
  ).join('');

  renderActiveFiltersBar();
}

function renderActiveFiltersBar() {
  const bar = document.getElementById('activeFiltersBar');
  const tags = [];
  if (filters.keyword.trim()) {
    tags.push({ label: `关键词：${filters.keyword.trim()}`, clear: 'keyword' });
  }
  if (filters.age !== 'all') {
    const a = AGE_GROUPS.find((x) => x.id === filters.age);
    tags.push({ label: `年龄：${a ? a.label : filters.age}`, clear: 'age' });
  }
  if (filters.category !== 'all') {
    const c = getCategoryMeta(filters.category);
    tags.push({ label: `玩法：${c.label}`, clear: 'category' });
  }
  if (filters.district !== 'all') {
    tags.push({ label: `片区：${filters.district}`, clear: 'district' });
  }
  for (const am of filters.amenities) {
    const meta = AMENITY_TAGS.find((t) => t.id === am);
    tags.push({ label: `${meta ? meta.label : am}`, clear: `amenity:${am}` });
  }
  if (filters.unvisitedOnly) {
    tags.push({ label: '🆕 仅看未去过', clear: 'unvisited' });
  }
  if (filters.hideWarned) {
    tags.push({ label: '🛡️ 避开避雷点', clear: 'safeOnly' });
  }

  // 同步工具栏快捷开关视觉状态
  const unvisitedBtn = document.getElementById('toggleUnvisitedBtn');
  if (unvisitedBtn) {
    unvisitedBtn.classList.toggle('is-active', filters.unvisitedOnly);
    unvisitedBtn.setAttribute('aria-pressed', String(filters.unvisitedOnly));
  }
  const safeBtn = document.getElementById('toggleSafeOnlyBtn');
  if (safeBtn) {
    safeBtn.classList.toggle('is-safe-active', filters.hideWarned);
    safeBtn.setAttribute('aria-pressed', String(filters.hideWarned));
  }

  // 同步更新移动端筛选折起徽章数字
  const badge = document.getElementById('mobileFilterBadge');
  if (badge) {
    const filterCount = tags.filter((t) => t.clear !== 'keyword').length;
    badge.textContent = String(filterCount);
    badge.hidden = filterCount === 0;
  }

  if (tags.length === 0) {
    bar.classList.remove('is-visible');
    bar.innerHTML = '';
    return;
  }

  bar.classList.add('is-visible');
  bar.innerHTML = `
    <span style="font-size:0.78rem; color:var(--text-muted); font-weight:700;">已选条件：</span>
    ${tags
      .map(
        (t) =>
          `<button class="active-filter-tag" data-clear-filter="${escapeHtml(t.clear)}" type="button">${escapeHtml(t.label)} ✕</button>`
      )
      .join('')}
    <button class="btn btn-ghost btn-sm" data-clear-filter="all" type="button" style="margin-left:auto;">清空全部</button>
  `;
}

/**
 * 同分项视觉去重排布：避免默认推荐下相邻卡片使用完全相同的封面图
 */
function diversifyAdjacentCovers(sortedSpots) {
  const result = [];
  const pool = [...sortedSpots];
  while (pool.length > 0) {
    const prevCover = result.length > 0 ? result[result.length - 1].cover : null;
    const prevRating = result.length > 0 ? result[result.length - 1].rating : null;
    let pickIdx = 0;
    if (prevCover && pool.length > 1) {
      const sameTierIdx = pool.findIndex(
        (s) => s.cover !== prevCover && Math.abs((s.rating || 4.8) - (pool[0].rating || 4.8)) < 0.01
      );
      if (sameTierIdx >= 0) pickIdx = sameTierIdx;
      else if (prevRating != null && pool[0].cover === prevCover) {
        const diffIdx = pool.findIndex((s) => s.cover !== prevCover);
        if (diffIdx > 0 && diffIdx <= 2) pickIdx = diffIdx;
      }
    }
    result.push(pool.splice(pickIdx, 1)[0]);
  }
  return result;
}

function getFilteredSpots() {
  const kw = filters.keyword.trim().toLowerCase();
  const currentCityName = getCurrentCity().name;
  const visitedSet = filters.unvisitedOnly ? new Set(state.visitedSpotIds || []) : null;
  let list = getCitySpots(state.currentCityId).filter((spot) => {
    if (filters.age !== 'all' && !(spot.ageGroups || []).includes(filters.age)) return false;
    if (filters.category !== 'all') {
      if (filters.category === 'indoor') {
        if (spot.environment !== 'indoor' && spot.category !== 'indoor') return false;
      } else if (spot.category !== filters.category) {
        return false;
      }
    }
    if (filters.district !== 'all' && spot.district !== filters.district) return false;
    for (const reqAmenity of filters.amenities) {
      if (reqAmenity === 'free') {
        if (spot.priceLevel !== 'free' && !(spot.amenities || []).includes('free')) return false;
      } else if (reqAmenity === 'indoor') {
        if (spot.environment !== 'indoor' && !(spot.amenities || []).includes('indoor')) return false;
      } else if (!(spot.amenities || []).includes(reqAmenity)) {
        return false;
      }
    }
    if (visitedSet && visitedSet.has(spot.id)) {
      return false;
    }
    if (filters.hideWarned) {
      const hasWarn = getPhotosForSpot(spot.id).some((p) => (Number(p.rating) || 5) <= 2);
      if (hasWarn) return false;
    }
    if (kw && !spotMatchesKeyword(spot, kw, currentCityName)) {
      return false;
    }
    return true;
  });

  if (filters.sort === 'rating') {
    list.sort((a, b) => (b.rating || 4.5) - (a.rating || 4.5));
    list = diversifyAdjacentCovers(list);
  } else if (filters.sort === 'distance') {
    list.sort((a, b) => {
      const da = getSpotDistanceKm(a);
      const db = getSpotDistanceKm(b);
      if (da != null && db != null) return da - db;
      if (da != null) return -1;
      if (db != null) return 1;
      return (b.rating || 4.5) - (a.rating || 4.5);
    });
  } else if (filters.sort === 'free') {
    const score = (s) => (s.priceLevel === 'free' ? 2 : s.priceLevel === 'low' ? 1 : 0);
    list.sort((a, b) => score(b) - score(a) || (b.rating || 0) - (a.rating || 0));
  } else if (filters.sort === 'photos') {
    list.sort((a, b) => getPhotosForSpot(b.id).length - getPhotosForSpot(a.id).length);
  } else if (filters.sort === 'newest') {
    list.sort((a, b) => (b.isCustom ? 1 : 0) - (a.isCustom ? 1 : 0));
  }
  return list;
}

/* ==========================================================================
   交互式城市地图 v4（片区直跳条 + 真实经纬度比例 + 40 点高密度零重叠 + 侧栏切换）
   ========================================================================== */
function renderCityMap(spots) {
  const panel = document.getElementById('cityMapPanel');
  const isMapMode = exploreDisplayMode === 'map';
  panel.classList.toggle('is-visible', isMapMode);
  if (!isMapMode) return;

  const city = getCurrentCity();
  const allCitySpots = getCitySpots(city.id);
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
  const stage = document.getElementById('mapStage');
  const districtsLayer = document.getElementById('mapDistrictsLayer');
  const pinsLayer = document.getElementById('mapPinsLayer');
  const sidebar = document.getElementById('mapSidebar');

  const isDense = spots.length > 24;
  canvasWrap?.classList.toggle('is-dense', isDense);
  pinsLayer.classList.toggle('is-dense', isDense);

  applyMapTransform();
  const labelBtn = document.getElementById('mapToggleLabelsBtn');
  if (labelBtn) labelBtn.classList.toggle('is-active', mapShowAllLabels);
  pinsLayer.classList.toggle('show-all-labels', mapShowAllLabels);

  if (!spots.length) {
    districtsLayer.innerHTML = '';
    pinsLayer.innerHTML = '';
    sidebar.innerHTML = `
      <div style="text-align:center; padding:40px 12px; color:var(--text-muted);">
        <div style="font-size:2rem; margin-bottom:8px;">🗺️</div>
        <div style="font-weight:700;">当前筛选条件下暂无地图点位</div>
      </div>
    `;
    return;
  }

  if (!selectedMapSpotId || !spots.some((s) => s.id === selectedMapSpotId)) {
    selectedMapSpotId = spots[0].id;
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

  // 依据实际容器像素尺寸与点位密度计算外接盒最小间距（40 点密集城市在桌面与 390px 移动端均 0 重叠）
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

  // 若用户已授权定位且在当前城市视野内，展示实时蓝色定位点
  let userDotHtml = '';
  if (userCoords) {
    const ux = 9 + ((userCoords.lng - minLng) / lngSpan) * 82;
    const uy = 88 - ((userCoords.lat - minLat) / latSpan) * 76;
    if (ux >= 2 && ux <= 98 && uy >= 2 && uy <= 98) {
      userDotHtml = `<div class="map-user-dot" style="left:${ux.toFixed(1)}%; top:${uy.toFixed(1)}%;" title="你的当前位置"></div>`;
    }
  }

  // 地图标签智能上下避让 & 「显示地名」像素级零重叠排布（标签互不重叠且不遮挡任意相邻地标）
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
    r: (actualPinPx * (item.spot.id === selectedMapSpotId ? 1.18 : 1)) / 2 + 3,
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

  // 先为当前选中地标择优确定上下方向（底部贴边点位自动向上翻转，避免贴近画布底边）
  const selectedItem = positioned.find((item) => item.spot.id === selectedMapSpotId);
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

  // 为其余点位确定默认悬停方向，并在开启「🏷️ 地名」时严格筛选零重叠标签
  const ordered = [...positioned].sort((a, b) => (b.spot.rating || 4.8) - (a.spot.rating || 4.8));
  for (const item of ordered) {
    if (item.spot.id === selectedMapSpotId) continue;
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
        const isSelected = spot.id === selectedMapSpotId;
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
            <span class="map-pin-tooltip">${escapeHtml(shortName)}</span>
          </button>
        `;
      })
      .join('');

  const activeIdx = Math.max(0, spots.findIndex((s) => s.id === selectedMapSpotId));
  const activeSpot = spots[activeIdx] || spots[0];
  const prevSpot = spots[(activeIdx - 1 + spots.length) % spots.length];
  const nextSpot = spots[(activeIdx + 1) % spots.length];
  const cover = activeSpot.cover || CATEGORY_COVER_FALLBACK[activeSpot.category] || 'assets/sz_bay_park.jpg';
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
}

/* ==========================================================================
   地点卡片与探索结果统一渲染
   ========================================================================== */
function renderSpotCardHtml(spot, showCityTag = false) {
  const isSaved = state.savedSpotIds.includes(spot.id);
  const isVisited = (state.visitedSpotIds || []).includes(spot.id);
  const isComparing = (state.compareSpotIds || []).includes(spot.id);
  const env = getEnvLabel(spot.environment);
  const cat = getCategoryMeta(spot.category);
  const spotPhotos = getPhotosForSpot(spot.id);
  const warnPhotos = spotPhotos.filter((p) => Number(p.rating) <= 2);
  const previewHighlight = (spot.highlights && spot.highlights[0]) || spot.summary;
  const coverSrc = spot.cover || CATEGORY_COVER_FALLBACK[spot.category] || 'assets/sz_bay_park.jpg';
  const distKm = getSpotDistanceKm(spot);
  const alertInfo = getSpotAlert(spot);

  const amenityBadges = [];
  if (warnPhotos.length > 0) {
    amenityBadges.push(`<span class="meta-tag is-alert">⚠️ ${warnPhotos.length} 条避雷提醒</span>`);
  }
  if (spot.priceLevel === 'free' || (spot.amenities || []).includes('free')) {
    amenityBadges.push('<span class="meta-tag is-free">🎟️ 免费</span>');
  }
  if (spot.environment === 'indoor' || (spot.amenities || []).includes('indoor')) {
    amenityBadges.push('<span class="meta-tag is-indoor">❄️ 室内空调</span>');
  }
  if (alertInfo) {
    amenityBadges.push(
      `<span class="meta-tag ${alertInfo.isClosed ? 'is-alert' : 'is-indoor'}">${escapeHtml(alertInfo.short)}</span>`
    );
  }
  if ((spot.amenities || []).includes('stroller')) {
    amenityBadges.push('<span class="meta-tag">👶 推车友好</span>');
  }
  if ((spot.amenities || []).includes('nursing')) {
    amenityBadges.push('<span class="meta-tag">🍼 母婴室</span>');
  }
  if ((spot.amenities || []).includes('metro')) {
    amenityBadges.push('<span class="meta-tag">🚇 地铁直达</span>');
  }

  const districtBadgeText = showCityTag
    ? `${getCityNameById(spot.cityId)} · ${spot.district}`
    : spot.district;

  return `
    <article class="spot-card" data-spot-id="${escapeHtml(spot.id)}">
      <div class="spot-cover-wrap" data-action="open-detail" data-spot-id="${escapeHtml(spot.id)}">
        <img class="spot-cover-img" src="${escapeHtml(coverSrc)}" alt="${escapeHtml(spot.name)}" loading="lazy" decoding="async" />
        <div class="spot-top-badges">
          <span class="pill-badge">${escapeHtml(districtBadgeText)}</span>
          <span class="pill-badge ${env.cls}">${cat.icon} ${env.text}</span>
        </div>
        ${isVisited ? '<span class="spot-visited-badge">✓ 去过</span>' : ''}
        <button
          class="save-icon-btn ${isSaved ? 'is-saved' : ''}"
          data-action="toggle-save"
          data-spot-id="${escapeHtml(spot.id)}"
          type="button"
          title="${isSaved ? '取消收藏' : '收藏到遛娃清单'}"
          aria-label="${isSaved ? '取消收藏' : '收藏到遛娃清单'}"
        >${isSaved ? '♥' : '♡'}</button>
        ${distKm != null ? `<span class="spot-distance-badge">📍 距你 ${formatDistanceLabel(distKm)}</span>` : ''}
        <span class="spot-age-overlay">👶 ${escapeHtml(spot.ageLabel)}</span>
        ${
          spotPhotos.length > 0
            ? `<span class="spot-photo-count">📷 ${spotPhotos.length} 条实景</span>`
            : ''
        }
      </div>

      <div class="spot-body">
        <div class="spot-head">
          <h3 class="spot-name" data-action="open-detail" data-spot-id="${escapeHtml(spot.id)}" title="${escapeHtml(spot.name)}">
            ${highlightKeywordHtml(spot.name, filters.keyword)}
          </h3>
          <span class="spot-rating">★ ${(spot.rating || 4.8).toFixed(1)}</span>
        </div>
        <p class="spot-summary">${highlightKeywordHtml(spot.summary, filters.keyword)}</p>

        <div class="spot-play-preview">
          <strong>玩什么：</strong>${escapeHtml(previewHighlight)}
        </div>

        <div class="spot-meta-tags">
          ${amenityBadges.slice(0, 3).join('')}
        </div>

        <div class="spot-footer">
          <span class="spot-price-text" title="${escapeHtml(spot.priceText)}">
            ${escapeHtml(getShortPrice(spot))}
          </span>
          <div class="spot-card-btns">
            <button
              class="btn btn-compare btn-sm ${isComparing ? 'is-active' : ''}"
              data-action="toggle-compare"
              data-spot-id="${escapeHtml(spot.id)}"
              type="button"
              title="${isComparing ? '移出横向对比' : '加入横向对比（最多3处）'}"
            >${isComparing ? '✓ 对比' : '⚖️ 对比'}</button>
            <button
              class="btn btn-soft btn-sm"
              data-action="share-spot"
              data-spot-id="${escapeHtml(spot.id)}"
              type="button"
              title="生成安利海报与微信文案"
            >📤</button>
            <button
              class="btn btn-primary btn-sm"
              data-action="open-detail"
              data-spot-id="${escapeHtml(spot.id)}"
              type="button"
            >看攻略</button>
          </div>
        </div>
      </div>
    </article>
  `;
}

function getCrossCitySearchMatches(keyword, excludeCityId, limit = 8) {
  const kw = String(keyword || '').trim().toLowerCase();
  if (!kw) return [];
  const allCitiesMap = new Map(getAllCities().map((c) => [c.id, c.name]));
  return getAllSpots()
    .filter((spot) => {
      if (spot.cityId === excludeCityId) return false;
      const cityName = allCitiesMap.get(spot.cityId) || '';
      return spotMatchesKeyword(spot, kw, cityName);
    })
    .sort((a, b) => (b.rating || 4.8) - (a.rating || 4.8))
    .slice(0, limit);
}

function jumpToCrossCitySpot(cityId, spotId) {
  selectCity(cityId);
  if (filters.keyword.trim() && getFilteredSpots().length === 0) {
    filters.keyword = '';
    const input = document.getElementById('searchInput');
    if (input) input.value = '';
    document.getElementById('clearSearchBtn')?.classList.remove('is-visible');
    renderActiveFiltersBar();
    renderExploreResults();
  }
  if (spotId) {
    openSpotDetail(spotId, false);
  }
}

function renderExploreResults() {
  const city = getCurrentCity();
  const list = getFilteredSpots();
  const totalInCity = getCitySpots(city.id).length;
  const kw = filters.keyword.trim();
  const crossMatches = kw ? getCrossCitySearchMatches(kw, city.id, 8) : [];

  document.getElementById('resultsSummary').innerHTML =
    `在 <strong>${escapeHtml(city.name)}</strong> 找到 <strong>${list.length}</strong> 处适合遛娃的地方（本城共收录 ${totalInCity} 处）`;

  renderCityMap(list);

  const grid = document.getElementById('spotsGrid');
  const pager = document.getElementById('spotsPaginationBar');
  const crossBanner = document.getElementById('crossCitySearchBanner');
  if (crossBanner) {
    crossBanner.hidden = true;
    crossBanner.innerHTML = '';
  }

  if (list.length === 0) {
    if (pager) {
      pager.hidden = true;
      pager.innerHTML = '';
    }
    if (totalInCity === 0) {
      grid.innerHTML = `
        <div class="empty-state" style="grid-column: 1 / -1;">
          <div class="empty-icon">🏙️</div>
          <h3 class="empty-title">「${escapeHtml(city.name)}」遛娃地图已就绪！</h3>
          <p class="empty-desc">成为第一位共创宝爸宝妈，添加你私藏的 ${escapeHtml(city.name)} 亲子好去处，或切换回深圳浏览 40 处实测精选。</p>
          <div style="display:flex; gap:10px; justify-content:center; flex-wrap:wrap;">
            <button id="emptyAddSpotBtn" class="btn btn-primary" type="button">➕ 添加 ${escapeHtml(city.name)} 第 1 个遛娃点</button>
            <button id="emptyBackSzBtn" class="btn btn-outline" type="button">📍 回到深圳精选地图</button>
          </div>
        </div>
      `;
      document.getElementById('emptyAddSpotBtn')?.addEventListener('click', openAddSpotModal);
      document.getElementById('emptyBackSzBtn')?.addEventListener('click', () => selectCity('shenzhen'));
    } else if (crossMatches.length > 0) {
      grid.innerHTML = `
        <div class="empty-state" style="grid-column: 1 / -1;">
          <div class="empty-icon">🌍</div>
          <h3 class="empty-title">${escapeHtml(city.name)}暂未找到「${escapeHtml(kw)}」，但其他城市有 ${crossMatches.length} 处匹配！</h3>
          <p class="empty-desc">点击下方卡片即可一键切换城市并打开详细攻略：</p>
          <div class="cross-city-empty-grid">
            ${crossMatches
              .map((s) => {
                const cName = getCityNameById(s.cityId);
                return `
                  <button class="cross-city-empty-card" data-cross-city-jump="${escapeHtml(s.cityId)}" data-cross-spot-id="${escapeHtml(s.id)}" type="button">
                    <div class="cross-city-empty-top">
                      <span class="cross-city-pill-city">📍 ${escapeHtml(cName)} · ${escapeHtml(s.district)}</span>
                      <span style="font-weight:800; color:var(--brand-mint);">★ ${(s.rating || 4.8).toFixed(1)}</span>
                    </div>
                    <div class="cross-city-empty-name">${escapeHtml(s.name)}</div>
                    <div class="cross-city-empty-meta">
                      <span>${escapeHtml(getShortPrice(s))}</span>
                      <span style="color:var(--brand-blue-hover); font-weight:700;">切城查看 →</span>
                    </div>
                  </button>
                `;
              })
              .join('')}
          </div>
          <div style="display:flex; gap:10px; justify-content:center; flex-wrap:wrap;">
            <button id="emptyResetBtn" class="btn btn-outline" type="button">↺ 清空搜索查看${escapeHtml(city.name)}全部</button>
            <button id="emptyAddCustomBtn" class="btn btn-soft" type="button">➕ 在${escapeHtml(city.name)}补充新地点</button>
          </div>
        </div>
      `;
      document.getElementById('emptyResetBtn')?.addEventListener('click', resetFilters);
      document.getElementById('emptyAddCustomBtn')?.addEventListener('click', openAddSpotModal);
    } else {
      grid.innerHTML = `
        <div class="empty-state" style="grid-column: 1 / -1;">
          <div class="empty-icon">🔎</div>
          <h3 class="empty-title">暂时没有完全符合当前条件的遛娃地点</h3>
          <p class="empty-desc">可以放宽一两个筛选标签，或者直接补充你发现的新宝藏地点！</p>
          <div style="display:flex; gap:10px; justify-content:center; flex-wrap:wrap;">
            <button id="emptyResetBtn" class="btn btn-primary" type="button">↺ 查看本城全部地点</button>
            <button id="emptyAddCustomBtn" class="btn btn-soft" type="button">➕ 补充新地点</button>
          </div>
        </div>
      `;
      document.getElementById('emptyResetBtn')?.addEventListener('click', resetFilters);
      document.getElementById('emptyAddCustomBtn')?.addEventListener('click', openAddSpotModal);
    }
    return;
  }

  const visibleList = list.slice(0, spotsVisibleLimit);
  grid.innerHTML = visibleList.map((s) => renderSpotCardHtml(s, false)).join('');

  if (pager) {
    const remaining = list.length - visibleList.length;
    if (remaining > 0) {
      pager.hidden = false;
      pager.innerHTML = `
        <button id="loadMoreSpotsBtn" class="btn btn-primary" type="button">
          展开更多好去处（还有 ${remaining} 处）
        </button>
        <button id="showAllSpotsBtn" class="btn btn-outline" type="button">
          一次显示全部 ${list.length} 处
        </button>
      `;
      document.getElementById('loadMoreSpotsBtn')?.addEventListener('click', () => {
        spotsVisibleLimit += 12;
        renderExploreResults();
      });
      document.getElementById('showAllSpotsBtn')?.addEventListener('click', () => {
        spotsVisibleLimit = list.length;
        renderExploreResults();
      });
    } else {
      pager.hidden = true;
      pager.innerHTML = '';
    }
  }

  if (crossBanner && crossMatches.length > 0) {
    crossBanner.hidden = false;
    crossBanner.innerHTML = `
      <div class="cross-city-banner-head">
        <span>🌍 其他城市也有 ${crossMatches.length} 处包含「${escapeHtml(kw)}」的遛娃好去处</span>
        <span style="font-size:0.76rem; color:var(--text-muted); font-weight:600;">点击一键切城查看</span>
      </div>
      <div class="cross-city-pills">
        ${crossMatches
          .map((s) => {
            const cName = getCityNameById(s.cityId);
            return `
              <button class="cross-city-pill" data-cross-city-jump="${escapeHtml(s.cityId)}" data-cross-spot-id="${escapeHtml(s.id)}" type="button">
                <span class="cross-city-pill-city">${escapeHtml(cName)}</span>
                <span>${escapeHtml(getShortName(s.name))}</span>
                <span style="color:var(--brand-blue-hover);">→</span>
              </button>
            `;
          })
          .join('')}
      </div>
    `;
  }
}

function resetFilters() {
  activeScenarioId = null;
  spotsVisibleLimit = 12;
  filters.keyword = '';
  filters.age = 'all';
  filters.category = 'all';
  filters.district = 'all';
  filters.amenities.clear();
  filters.unvisitedOnly = false;
  filters.hideWarned = false;
  filters.sort = 'rating';
  document.getElementById('searchInput').value = '';
  document.getElementById('clearSearchBtn').classList.remove('is-visible');
  document.getElementById('sortSelect').value = 'rating';
  renderScenarioCards();
  renderFilterControls();
  renderExploreResults();
}

/* ==========================================================================
   2-3 处地点横向对比（悬浮托盘 + 对比表格弹窗 + 一键复制给另一半）
   ========================================================================== */
function toggleCompareSpot(spotId) {
  if (!Array.isArray(state.compareSpotIds)) state.compareSpotIds = [];
  const idx = state.compareSpotIds.indexOf(spotId);
  if (idx >= 0) {
    state.compareSpotIds.splice(idx, 1);
    showToast('已移出对比栏');
  } else {
    if (state.compareSpotIds.length >= 3) {
      showToast('最多同时对比 3 处遛娃地点哦，先移除 1 处再添加');
      return;
    }
    state.compareSpotIds.push(spotId);
    const left = 2 - state.compareSpotIds.length;
    showToast(
      left > 0
        ? `已加入对比（再选 ${left} 处即可横向对比）`
        : '已加入对比！点击底部「开始对比」查看全维度 PK ⚖️'
    );
  }
  saveState(state);
  renderCompareTray();
  renderExploreResults();
  if (activeView === 'saved') renderSavedView();
}

function renderCompareTray() {
  const validIds = (state.compareSpotIds || []).filter((id) => Boolean(getSpotById(id)));
  if (validIds.length !== (state.compareSpotIds || []).length) {
    state.compareSpotIds = validIds;
    saveState(state);
  }

  const tray = document.getElementById('compareTray');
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

function openCompareModal() {
  const spots = (state.compareSpotIds || []).map(getSpotById).filter(Boolean);
  if (spots.length < 2) {
    showToast('请至少选择 2 处遛娃地点再开始横向对比哦 ⚖️');
    return;
  }

  const rows = [
    {
      label: '📍 片区 & 距离',
      render: (s) => {
        const d = getSpotDistanceKm(s);
        return `${escapeHtml(getCityNameById(s.cityId))} · ${escapeHtml(s.district)}${d != null ? `<br><span style="color:var(--brand-mint); font-weight:700;">距你约 ${formatDistanceLabel(d)}</span>` : ''}`;
      },
    },
    { label: '👶 适合年龄', render: (s) => `<strong>${escapeHtml(s.ageLabel)}</strong><br><span style="color:var(--text-muted); font-size:0.79rem;">${escapeHtml(s.ageNote || '')}</span>` },
    {
      label: '🌤️ 天气适应',
      render: (s) => {
        const env = getEnvLabel(s.environment);
        return `<span class="pill-badge ${env.cls}">${env.text}</span>`;
      },
    },
    { label: '💰 费用参考', render: (s) => `<strong style="color:var(--brand-mint);">${escapeHtml(s.priceText)}</strong>` },
    {
      label: '⏰ 开放与预约',
      render: (s) => {
        const al = getSpotAlert(s);
        return `${escapeHtml(s.openTime || '全天开放')}${al ? `<br><span class="meta-tag ${al.isClosed ? 'is-alert' : 'is-indoor'}" style="display:inline-block; margin-top:4px;">${escapeHtml(al.short)}</span>` : ''}`;
      },
    },
    { label: '⏱️ 时长 & 人流', render: (s) => `${escapeHtml(s.duration || '2-4小时')}<br><span style="color:var(--text-muted);">人流：${escapeHtml(s.crowdLevel || '适中')}</span>` },
    { label: '🍼 母婴与推车', render: (s) => `母婴：${escapeHtml(s.facilityDetail?.nursing || '基础配套')}<br>推车：${escapeHtml(s.facilityDetail?.stroller || '友好')}` },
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
              .map(
                (s) => `
              <th class="compare-col-head">
                <img class="compare-col-cover" src="${escapeHtml(s.cover || CATEGORY_COVER_FALLBACK[s.category])}" alt="${escapeHtml(s.name)}" />
                <div class="compare-col-title">${escapeHtml(s.name)}</div>
                <div style="display:flex; align-items:center; justify-content:space-between; gap:6px;">
                  <span class="spot-rating">★ ${(s.rating || 4.8).toFixed(1)}</span>
                  <button class="btn btn-ghost btn-sm" data-compare-open-detail="${escapeHtml(s.id)}" type="button">看详情</button>
                </div>
              </th>
            `
              )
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

  body.querySelectorAll('[data-compare-plan]').forEach((btn) => {
    btn.addEventListener('click', () => {
      toggleWeekendPlan(btn.dataset.comparePlan, btn.dataset.spotId);
      openCompareModal();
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

/* ==========================================================================
   地点详情弹窗 v3（保留滚动位置 + 闭馆提醒 + 自定义装备 + 周边顺路连玩）
   ========================================================================== */
function openSpotDetail(spotId, preserveScroll = false) {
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
  const coverSrc = spot.cover || CATEGORY_COVER_FALLBACK[spot.category] || 'assets/sz_bay_park.jpg';
  const navUrl = buildNavMapUrl(city.name, spot.name);
  const distKm = getSpotDistanceKm(spot);
  const alertInfo = getSpotAlert(spot);
  const nearbySpots = getNearbySpotsForSpot(spot, 3);

  const { defaults, customs, all: packingItems } = getPackingItemsForSpot(spot);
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

    <div class="detail-block">
      <h3>🎯 周末去这里玩什么</h3>
      <ul class="highlight-list">
        ${(spot.highlights || [])
          .map((item) => `<li><span style="color:var(--brand-mint); font-weight:800;">✓</span><span>${escapeHtml(item)}</span></li>`)
          .join('')}
      </ul>
    </div>

    <div class="detail-block">
      <div style="display:flex; align-items:center; justify-content:space-between; gap:10px; margin-bottom:8px;">
        <h3 style="margin:0;">🚇 交通与停车攻略</h3>
        <a class="btn btn-mint btn-sm" href="${navUrl}" target="_blank" rel="noopener noreferrer">🧭 高德一键导航</a>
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

  document.getElementById('detailUploadPhotoBtn').addEventListener('click', () => {
    closeModal('spotDetailModal');
    openUploadPhotoModal(spot.id);
  });

  document.getElementById('detailToggleSaveBtn').addEventListener('click', () => {
    toggleSaveSpot(spot.id);
    openSpotDetail(spot.id, true);
  });

  document.getElementById('detailToggleVisitedBtn').addEventListener('click', () => {
    toggleVisitedSpot(spot.id);
    openSpotDetail(spot.id, true);
  });

  document.getElementById('detailToggleCompareBtn').addEventListener('click', () => {
    toggleCompareSpot(spot.id);
    openSpotDetail(spot.id, true);
  });

  document.getElementById('detailToggleSatBtn').addEventListener('click', () => {
    toggleWeekendPlan('saturday', spot.id);
    openSpotDetail(spot.id, true);
  });

  document.getElementById('detailToggleSunBtn').addEventListener('click', () => {
    toggleWeekendPlan('sunday', spot.id);
    openSpotDetail(spot.id, true);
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
    if (activeView === 'saved') renderSavedView();
    showToast(`已删除自建地点「${spot.name}」`);
  });

  document.getElementById('detailResetPackingBtn').addEventListener('click', () => {
    state.packingChecks[spot.id] = [];
    saveState(state);
    openSpotDetail(spot.id, true);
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
    openSpotDetail(spot.id, true);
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
      // 精确重映射已勾选索引，避免删除单条自定义物品时清空其他勾选项
      const removedGlobalIdx = defaults.length + ci;
      state.packingChecks[spot.id] = (state.packingChecks[spot.id] || [])
        .filter((idx) => idx !== removedGlobalIdx)
        .map((idx) => (idx > removedGlobalIdx ? idx - 1 : idx));
      saveState(state);
      openSpotDetail(spot.id, true);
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
      openSpotDetail(btn.dataset.jumpSpot, false);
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

/* ==========================================================================
   收藏、去过足迹、周末排班表 v3 与自动合并行前装备总清单
   ========================================================================== */
function toggleSaveSpot(spotId) {
  const idx = state.savedSpotIds.indexOf(spotId);
  if (idx >= 0) {
    state.savedSpotIds.splice(idx, 1);
    showToast('已从遛娃清单移除');
  } else {
    state.savedSpotIds.unshift(spotId);
    showToast('已收藏到我的遛娃清单 ❤️');
  }
  saveState(state);
  updateHeaderCounts();
  renderExploreResults();
  if (activeView === 'saved') renderSavedView();
}

function toggleVisitedSpot(spotId) {
  if (!Array.isArray(state.visitedSpotIds)) state.visitedSpotIds = [];
  const idx = state.visitedSpotIds.indexOf(spotId);
  if (idx >= 0) {
    state.visitedSpotIds.splice(idx, 1);
    showToast('已取消去过标记');
  } else {
    state.visitedSpotIds.unshift(spotId);
    showToast('太棒了！已点亮带娃去过足迹 ✅');
  }
  saveState(state);
  renderExploreResults();
  if (activeView === 'saved') renderSavedView();
}

function toggleWeekendPlan(day, spotId) {
  const list = state.weekendPlan[day];
  const idx = list.indexOf(spotId);
  if (idx >= 0) {
    list.splice(idx, 1);
    showToast(`已从${day === 'saturday' ? '周六' : '周日'}行程移除`);
  } else {
    list.push(spotId);
    if (!state.savedSpotIds.includes(spotId)) {
      state.savedSpotIds.unshift(spotId);
    }
    showToast(`已加入${day === 'saturday' ? '周六' : '周日'}遛娃行程 📅`);
  }
  saveState(state);
  updateHeaderCounts();
  renderExploreResults();
  if (activeView === 'saved') renderSavedView();
}

function moveWeekendPlanItem(day, spotId, delta) {
  const list = state.weekendPlan[day] || [];
  const idx = list.indexOf(spotId);
  const next = idx + delta;
  if (idx < 0 || next < 0 || next >= list.length) return;
  [list[idx], list[next]] = [list[next], list[idx]];
  saveState(state);
  renderSavedView();
}

function swapWeekendPlanDay(fromDay, spotId) {
  const toDay = fromDay === 'saturday' ? 'sunday' : 'saturday';
  state.weekendPlan[fromDay] = (state.weekendPlan[fromDay] || []).filter((id) => id !== spotId);
  if (!state.weekendPlan[toDay].includes(spotId)) {
    state.weekendPlan[toDay].push(spotId);
  }
  saveState(state);
  renderSavedView();
  showToast(`已调至${toDay === 'saturday' ? '周六' : '周日'}行程 📅`);
}

function optimizeDayRoute(day) {
  const ids = state.weekendPlan?.[day] || [];
  const spots = ids.map(getSpotById).filter(Boolean);
  if (spots.length < 3) {
    showToast('安排 3 处及以上地点时支持顺路路线优化 🧭');
    return;
  }
  const res = optimizeRouteOrder(spots);
  state.weekendPlan[day] = res.orderedIds;
  saveState(state);
  renderSavedView();
  const dayLabel = day === 'saturday' ? '周六' : '周日';
  if (res.savedKm >= 0.2) {
    showToast(`🧭 已优化${dayLabel}行程顺序，预计少绕路约 ${res.savedKm.toFixed(1)} km（总里程约 ${res.afterKm.toFixed(1)} km）`);
  } else {
    showToast(`✅ 当前${dayLabel}行程顺序已经是最顺路方案啦（约 ${res.afterKm.toFixed(1)} km）`);
  }
}

function autoPlanWeekendForCurrentCity() {
  const city = getCurrentCity();
  const citySpots = getCitySpots(city.id);
  if (citySpots.length < 2) {
    showToast(`${city.name}目前收录地点不足 2 处，先补充几个宝藏地点吧！`);
    return;
  }

  const visitedSet = new Set(state.visitedSpotIds || []);
  const kp = state.kidProfile || {};
  const matchesKid = (spot) => {
    if (kp.ageGroup && kp.ageGroup !== 'all' && !(spot.ageGroups || []).includes(kp.ageGroup)) return false;
    if (kp.needsStroller && !(spot.amenities || []).includes('stroller')) return false;
    if (kp.preferFree && spot.priceLevel !== 'free' && !(spot.amenities || []).includes('free')) return false;
    return true;
  };
  const isWarnedSpot = (spot) =>
    getPhotosForSpot(spot.id).some((p) => (Number(p.rating) || 5) <= 2);

  // 优先匹配宝宝档案 + 未去过 + 无 1-2★ 避雷提醒，逐级兜底保证总能排班
  const pickBestFrom = (candidates) => {
    if (!candidates.length) return null;
    const kidSafeUnvisited = candidates.filter((s) => matchesKid(s) && !isWarnedSpot(s) && !visitedSet.has(s.id));
    const safeUnvisited = candidates.filter((s) => !isWarnedSpot(s) && !visitedSet.has(s.id));
    const safeAll = candidates.filter((s) => !isWarnedSpot(s));
    const pool = kidSafeUnvisited.length
      ? kidSafeUnvisited
      : safeUnvisited.length
      ? safeUnvisited
      : safeAll.length
      ? safeAll
      : candidates;
    const sorted = [...pool].sort((a, b) => (b.rating || 4.8) - (a.rating || 4.8));
    return sorted[Math.floor(Math.random() * Math.min(4, sorted.length))];
  };

  // 周六优先：户外公园 / 海边 / 游乐场 / 动物园高分未去过无避雷点位
  const outdoorCandidates = citySpots.filter((s) => s.environment !== 'indoor');
  const satPick = pickBestFrom(outdoorCandidates) || pickBestFrom(citySpots) || citySpots[0];

  // 周日优先：全室内空调 / 科博馆 / 海洋馆作为晴雨兜底，且不与周六重复
  const indoorCandidates = citySpots.filter(
    (s) => s.id !== satPick.id && (s.environment === 'indoor' || s.category === 'science')
  );
  const fallbackCandidates = citySpots.filter((s) => s.id !== satPick.id);
  const sunPick = pickBestFrom(indoorCandidates) || pickBestFrom(fallbackCandidates);

  state.weekendPlan.saturday = [satPick.id];
  state.weekendPlan.sunday = sunPick ? [sunPick.id] : [];
  [satPick.id, sunPick?.id].filter(Boolean).forEach((id) => {
    if (!state.savedSpotIds.includes(id)) state.savedSpotIds.unshift(id);
  });
  saveState(state);
  updateHeaderCounts();
  renderSavedView();
  showToast(`✨ 已为${city.name}智能排班（优先未去过 & 避开避雷：周六户外 + 周日室内/科普）！`);
}

function getMergedWeekendPackingItems() {
  const plannedIds = Array.from(
    new Set([...(state.weekendPlan.saturday || []), ...(state.weekendPlan.sunday || [])])
  );
  const spots = plannedIds.map(getSpotById).filter(Boolean);
  const seen = new Set();
  const items = [];
  for (const spot of spots) {
    const { all } = getPackingItemsForSpot(spot);
    for (const item of all) {
      if (!seen.has(item)) {
        seen.add(item);
        items.push(item);
      }
    }
  }
  return items;
}

function exportWeekendPlanIcs() {
  const satSpots = (state.weekendPlan.saturday || []).map(getSpotById).filter(Boolean);
  const sunSpots = (state.weekendPlan.sunday || []).map(getSpotById).filter(Boolean);
  if (satSpots.length === 0 && sunSpots.length === 0) {
    showToast('请先安排至少 1 处周六或周日行程再导出日历哦 📅');
    return;
  }
  const { icsContent, eventCount, filename } = buildWeekendPlanIcs({
    satSpots,
    sunSpots,
    packingItems: getMergedWeekendPackingItems(),
    planNotes: state.planNotes || {},
    getCityNameById,
  });
  downloadIcsFile(icsContent, filename);
  showToast(`已导出本周末 ${eventCount} 条分时段日历行程（.ics），打开即可导入手机/电脑日历 📅`);
}

function renderSavedView() {
  const city = getCurrentCity();
  const citySpots = getCitySpots(city.id);
  const visitedInCity = citySpots.filter((s) => (state.visitedSpotIds || []).includes(s.id)).length;
  const pct = citySpots.length > 0 ? Math.round((visitedInCity / citySpots.length) * 100) : 0;
  document.getElementById('progressCityName').textContent = city.name;
  document.getElementById('visitedCountText').textContent = `${visitedInCity} / ${citySpots.length}（${pct}%）`;
  document.getElementById('progressBarFill').style.width = `${pct}%`;

  const satSpots = (state.weekendPlan.saturday || []).map(getSpotById).filter(Boolean);
  const sunSpots = (state.weekendPlan.sunday || []).map(getSpotById).filter(Boolean);

  const summaryEl = document.getElementById('weekendPlanSummary');
  const allPlanned = [...satSpots, ...sunSpots];
  if (allPlanned.length > 0) {
    const freeCount = allPlanned.filter((s) => s.priceLevel === 'free').length;
    const budget = estimateWeekendBudget(allPlanned);
    summaryEl.textContent = `已安排周六 ${satSpots.length} 处、周日 ${sunSpots.length} 处（免费 ${freeCount} 处）· ${budget.text}`;
  } else {
    summaryEl.textContent = '还没排班？点击右侧「✨ 一键智能排周末」秒生成两天松弛方案';
  }

  const renderDayList = (day, spots, containerId, countId, routeBadgeId, optimizeBtnId) => {
    document.getElementById(countId).textContent = `${spots.length} 处`;
    const optBtn = document.getElementById(optimizeBtnId);
    if (optBtn) {
      optBtn.hidden = spots.length < 3;
    }
    const routeBadge = document.getElementById(routeBadgeId);
    if (routeBadge) {
      const routeKm = calcDayRouteKm(spots);
      if (routeKm != null) {
        const isSmooth = routeKm <= 8;
        routeBadge.hidden = false;
        routeBadge.className = `plan-route-badge ${isSmooth ? 'is-smooth' : 'is-far'}`;
        routeBadge.textContent = isSmooth
          ? `🚗 约 ${routeKm.toFixed(1)} km · 顺路`
          : `🚗 跨区约 ${routeKm.toFixed(1)} km`;
      } else {
        routeBadge.hidden = true;
        routeBadge.textContent = '';
      }
    }
    const el = document.getElementById(containerId);
    if (spots.length === 0) {
      el.innerHTML = `<div style="color:var(--text-muted); font-size:0.86rem; padding:12px 0;">暂未安排，点开任意地点攻略或点击上方「✨ 一键智能排周末」即可快速排班。</div>`;
      return;
    }
    el.innerHTML = spots
      .map((s, idx) => {
        const spotCityName = getCityNameById(s.cityId);
        const navUrl = buildNavMapUrl(spotCityName, s.name);
        const noteVal = state.planNotes?.[s.id] || '';
        return `
        <div class="plan-item">
          <div class="plan-item-top">
            <div class="plan-item-info">
              <div class="plan-item-name" data-action="open-detail" data-spot-id="${escapeHtml(s.id)}">
                ${idx + 1}. ${escapeHtml(s.name)}
              </div>
              <div class="plan-item-meta">
                ${escapeHtml(spotCityName)}·${escapeHtml(s.district)} · ${escapeHtml(s.ageLabel)} · ${escapeHtml(getShortPrice(s))}
              </div>
            </div>
            <div class="plan-item-controls">
              ${idx > 0 ? `<button class="plan-mini-btn" data-move-day="${day}" data-spot-id="${escapeHtml(s.id)}" data-delta="-1" type="button" title="上移">↑</button>` : ''}
              ${idx < spots.length - 1 ? `<button class="plan-mini-btn" data-move-day="${day}" data-spot-id="${escapeHtml(s.id)}" data-delta="1" type="button" title="下移">↓</button>` : ''}
              <button class="plan-mini-btn" data-swap-day="${day}" data-spot-id="${escapeHtml(s.id)}" type="button" title="换到另一天">⇄ ${day === 'saturday' ? '周日' : '周六'}</button>
              <a class="plan-mini-btn" href="${navUrl}" target="_blank" rel="noopener noreferrer" title="高德地图导航">🧭</a>
              <button class="plan-mini-btn is-danger" data-remove-day="${day}" data-spot-id="${escapeHtml(s.id)}" type="button" title="移出行程">✕</button>
            </div>
          </div>
          <input
            class="plan-note-input"
            type="text"
            data-plan-note-spot="${escapeHtml(s.id)}"
            value="${escapeHtml(noteVal)}"
            placeholder="📝 添加出发备注（如：9:30出发 / 提前约停车 / 带平衡车）"
            maxlength="48"
          />
        </div>
      `;
      })
      .join('');
  };

  renderDayList('saturday', satSpots, 'saturdayPlanList', 'satCount', 'satRouteBadge', 'optimizeSatBtn');
  renderDayList('sunday', sunSpots, 'sundayPlanList', 'sunCount', 'sunRouteBadge', 'optimizeSunBtn');

  // 渲染本周行程自动合并行前装备总清单
  const mergedItems = getMergedWeekendPackingItems();
  const packingCard = document.getElementById('weekendPackingCard');
  packingCard.hidden = mergedItems.length === 0;
  if (mergedItems.length > 0) {
    const checks = state.weekendPackingChecks || {};
    const doneCount = mergedItems.filter((item) => Boolean(checks[item])).length;
    document.getElementById('weekendPackingProgress').textContent = `已备 ${doneCount} / ${mergedItems.length}`;
    document.getElementById('weekendPackingList').innerHTML = mergedItems
      .map((item) => {
        const isChecked = Boolean(checks[item]);
        return `
        <label class="packing-item ${isChecked ? 'is-checked' : ''}">
          <input type="checkbox" data-weekend-pack="${escapeHtml(item)}" ${isChecked ? 'checked' : ''} />
          <span>${escapeHtml(item)}</span>
        </label>
      `;
      })
      .join('');
  }

  // 渲染收藏列表（支持「当前城市 / 全部城市」切换）
  document.getElementById('savedScopeCityBtn').classList.toggle('is-active', savedScope === 'city');
  document.getElementById('savedScopeAllBtn').classList.toggle('is-active', savedScope === 'all');

  const allSavedSpots = state.savedSpotIds.map(getSpotById).filter(Boolean);
  const visibleSaved =
    savedScope === 'city'
      ? allSavedSpots.filter((s) => s.cityId === city.id)
      : allSavedSpots;

  document.getElementById('savedCardsCount').textContent = String(visibleSaved.length);
  const grid = document.getElementById('savedSpotsGrid');
  if (visibleSaved.length === 0) {
    const hasOtherCity = savedScope === 'city' && allSavedSpots.length > 0;
    grid.innerHTML = `
      <div class="empty-state" style="grid-column:1 / -1;">
        <div class="empty-icon">❤️</div>
        <h3 class="empty-title">${hasOtherCity ? `你在「${escapeHtml(city.name)}」还没有收藏地点` : '你的遛娃清单还是空的'}</h3>
        <p class="empty-desc">
          ${
            hasOtherCity
              ? `你在其他城市已收藏了 ${allSavedSpots.length} 处宝藏去处，可切换「全部城市」查看，或去「去哪玩」挑选 ${escapeHtml(city.name)} 好去处！`
              : '去「去哪玩」挑选几个适合自家娃的好去处收藏起来，就能一键生成海报发给宝爸宝妈一起约！'
          }
        </p>
        <div style="display:flex; gap:10px; justify-content:center; flex-wrap:wrap;">
          <button id="goExploreBtn" class="btn btn-primary" type="button">🗺️ 去挑选 ${escapeHtml(city.name)} 遛娃地</button>
          ${hasOtherCity ? '<button id="switchAllSavedBtn" class="btn btn-soft" type="button">🌍 查看全部城市收藏</button>' : ''}
        </div>
      </div>
    `;
    document.getElementById('goExploreBtn')?.addEventListener('click', () => switchView('explore'));
    document.getElementById('switchAllSavedBtn')?.addEventListener('click', () => {
      savedScope = 'all';
      renderSavedView();
    });
  } else {
    grid.innerHTML = visibleSaved
      .map((s) => renderSpotCardHtml(s, savedScope === 'all'))
      .join('');
  }
}

/* ==========================================================================
   实景照片墙 v4（1-5 星口碑/避雷筛选 + 排序 + 昵称记忆 + 留言删除 + 打卡/避坑海报）
   ========================================================================== */
function renderPhotoWall() {
  const city = getCurrentCity();
  const allPhotos = getAllPhotosForCity(city.id);
  const goodCount = allPhotos.filter((p) => (Number(p.rating) || 5) >= 4).length;
  const warnCount = allPhotos.filter((p) => (Number(p.rating) || 5) <= 2).length;

  const ratingFilterEl = document.getElementById('photoRatingFilter');
  if (ratingFilterEl) {
    ratingFilterEl.innerHTML = `
      <button class="filter-chip ${activePhotoRatingFilter === 'all' ? 'is-active' : ''}" data-photo-rating="all" type="button">全部实景评价 (${allPhotos.length})</button>
      <button class="filter-chip is-mint ${activePhotoRatingFilter === 'good' ? 'is-active' : ''}" data-photo-rating="good" type="button">🔥 高分推荐 4-5★ (${goodCount})</button>
      <button class="filter-chip is-warn-chip ${activePhotoRatingFilter === 'warn' ? 'is-active' : ''}" data-photo-rating="warn" type="button">⚠️ 避雷 / 不推荐 1-2★ (${warnCount})</button>
    `;
  }

  const uniqueSpots = [];
  const seen = new Set();
  allPhotos.forEach((p) => {
    if (!seen.has(p.spotId)) {
      seen.add(p.spotId);
      uniqueSpots.push({ id: p.spotId, name: p.spotName });
    }
  });

  document.getElementById('photoSpotFilterChips').innerHTML = [
    `<button class="filter-chip ${activePhotoSpotFilter === 'all' ? 'is-active' : ''}" data-photo-spot="all" type="button">全部地点 (${allPhotos.length})</button>`,
    ...uniqueSpots.map(
      (s) => `
      <button
        class="filter-chip ${activePhotoSpotFilter === s.id ? 'is-active' : ''}"
        data-photo-spot="${escapeHtml(s.id)}"
        type="button"
      >${escapeHtml(getShortName(s.name))}</button>
    `
    ),
  ].join('');

  let visiblePhotos =
    activePhotoSpotFilter === 'all'
      ? [...allPhotos]
      : allPhotos.filter((p) => p.spotId === activePhotoSpotFilter);

  if (activePhotoRatingFilter === 'good') {
    visiblePhotos = visiblePhotos.filter((p) => (Number(p.rating) || 5) >= 4);
  } else if (activePhotoRatingFilter === 'warn') {
    visiblePhotos = visiblePhotos.filter((p) => (Number(p.rating) || 5) <= 2);
  }

  if (activePhotoSort === 'likes') {
    visiblePhotos.sort((a, b) => {
      const la = (a.likes || 0) + (state.likedPhotoIds.includes(a.id) ? 1 : 0);
      const lb = (b.likes || 0) + (state.likedPhotoIds.includes(b.id) ? 1 : 0);
      return lb - la;
    });
  }

  document.getElementById('photoCountText').innerHTML = `共展示 <strong>${visiblePhotos.length}</strong> 条现场实拍`;

  const grid = document.getElementById('photoWallGrid');
  if (visiblePhotos.length === 0) {
    if (allPhotos.length > 0) {
      const isWarnEmpty = activePhotoRatingFilter === 'warn';
      grid.innerHTML = `
        <div class="empty-state" style="grid-column:1 / -1;">
          <div class="empty-icon">${isWarnEmpty ? '🛡️' : '🔎'}</div>
          <h3 class="empty-title">${isWarnEmpty ? `${escapeHtml(city.name)}目前暂无 1-2★ 避雷吐槽` : '当前筛选条件下暂无实景照片'}</h3>
          <p class="empty-desc">${
            isWarnEmpty
              ? '如果带娃去过某地觉得踩坑、排队过久或设施不佳，欢迎直接打 1-2 星发布避雷提醒，帮同城宝爸宝妈绕坑！'
              : '切换其他星级或地点标签查看全部实景分享，或者上传你的最新实拍。'
          }</p>
          <div style="display:flex; gap:10px; justify-content:center; flex-wrap:wrap;">
            <button id="resetPhotoFilterBtn" class="btn btn-outline" type="button">↺ 查看全部实景 (${allPhotos.length})</button>
            <button id="emptyPhotoUploadBtn" class="btn btn-mint" type="button">📷 发布实景 / 避雷评价</button>
          </div>
        </div>
      `;
      document.getElementById('resetPhotoFilterBtn')?.addEventListener('click', () => {
        activePhotoSpotFilter = 'all';
        activePhotoRatingFilter = 'all';
        renderPhotoWall();
      });
      document.getElementById('emptyPhotoUploadBtn')?.addEventListener('click', () => openUploadPhotoModal());
      return;
    }

    grid.innerHTML = `
      <div class="empty-state" style="grid-column:1 / -1;">
        <div class="empty-icon">📸</div>
        <h3 class="empty-title">${escapeHtml(city.name)}还没有实景照片分享</h3>
        <p class="empty-desc">周末带娃玩完，随手发几张现场照片并如实打 1-5 星（1-2 星为避雷提醒），帮同城宝爸宝妈少走弯路！</p>
        <button id="emptyPhotoUploadBtn" class="btn btn-mint" type="button">📷 发布第 1 条实景照片</button>
      </div>
    `;
    document.getElementById('emptyPhotoUploadBtn')?.addEventListener('click', () => openUploadPhotoModal());
    return;
  }

  grid.innerHTML = visiblePhotos
    .map((post) => {
      const imgs = post.images || [];
      const countClass = `count-${Math.min(imgs.length, 4)}`;
      const isLiked = state.likedPhotoIds.includes(post.id);
      const likeCount = (post.likes || 0) + (isLiked ? 1 : 0);
      const avatarChar = Array.from(post.author || '宝')[0] || '宝';
      const ratingMeta = getPhotoRatingMeta(post.rating);
      const comments = (state.photoComments && state.photoComments[post.id]) || [];

      return `
        <article class="photo-card ${ratingMeta.isWarn ? 'is-warning-post' : ''}">
          <div class="photo-media-grid ${countClass}">
            ${imgs
              .slice(0, 4)
              .map(
                (src, idx) => `
              <div class="photo-media-item" data-lightbox-post="${escapeHtml(post.id)}" data-lightbox-idx="${idx}">
                <img src="${escapeHtml(src)}" alt="${escapeHtml(post.spotName)}实景照片" loading="lazy" decoding="async" />
              </div>
            `
              )
              .join('')}
          </div>

          <div class="photo-card-body">
            <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; margin-bottom:8px;">
              <button class="photo-spot-link" style="margin-bottom:0;" data-action="open-detail" data-spot-id="${escapeHtml(post.spotId)}" type="button" title="${escapeHtml(post.spotName)}">
                📍 ${escapeHtml(getShortName(post.spotName))}
              </button>
              <span class="spot-rating ${ratingMeta.badgeCls}">${ratingMeta.badgeText}</span>
            </div>

            <p class="photo-caption">${escapeHtml(post.caption)}</p>
            <div class="photo-tags-row">
              <span class="meta-tag">👶 娃：${escapeHtml(post.kidAge || '亲子出游')}</span>
              ${post.visitTime ? `<span class="meta-tag">🕒 ${escapeHtml(post.visitTime)}</span>` : ''}
              ${post.crowd ? `<span class="meta-tag ${post.crowd === '较热闹' ? 'is-alert' : 'is-free'}">👥 ${escapeHtml(post.crowd)}</span>` : ''}
            </div>

            <div class="photo-meta-foot">
              <span class="author-pill">
                <span class="author-avatar">${escapeHtml(avatarChar)}</span>
                <span>${escapeHtml(post.author)}</span>
              </span>
              <div class="photo-actions">
                <button
                  class="like-btn ${isLiked ? 'is-liked' : ''}"
                  data-like-photo="${escapeHtml(post.id)}"
                  type="button"
                >👍 ${likeCount}</button>
                <button
                  class="btn btn-soft btn-sm"
                  data-share-photo="${escapeHtml(post.id)}"
                  type="button"
                  title="${ratingMeta.isWarn ? '生成避坑提醒海报分享给宝爸宝妈' : '生成拍立得打卡海报分享给宝爸宝妈'}"
                >🖼️ ${ratingMeta.isWarn ? '避坑图' : '分享图'}</button>
                ${
                  !post.isStarter
                    ? `<button class="btn btn-ghost btn-sm" data-delete-photo="${escapeHtml(post.id)}" type="button">删</button>`
                    : ''
                }
              </div>
            </div>

            <div class="photo-comments-box">
              ${comments
                .map(
                  (c, cIdx) => `
                  <div class="comment-item">
                    <span><strong>${escapeHtml(c.author)}：</strong>${escapeHtml(c.text)}</span>
                    <button class="comment-del-btn" data-del-comment-post="${escapeHtml(post.id)}" data-del-comment-idx="${cIdx}" type="button" title="删除留言">✕</button>
                  </div>`
                )
                .join('')}
              <form class="comment-form" data-comment-post="${escapeHtml(post.id)}">
                <input class="comment-input" type="text" placeholder="💬 问问宝妈：好停车吗 / 晒不晒？" maxlength="80" required />
                <button class="btn btn-soft btn-sm" type="submit">留言</button>
              </form>
            </div>
          </div>
        </article>
      `;
    })
    .join('');
}

function updateUploadStarPickerUI(starVal) {
  const n = Math.max(1, Math.min(5, Number(starVal) || 5));
  selectedUploadRating = n;
  const meta = getPhotoRatingMeta(n);
  document.querySelectorAll('#photoStarPicker .star-pick-btn').forEach((b) => {
    b.classList.toggle('is-active', Number(b.dataset.star) === n);
  });
  const hintEl = document.getElementById('photoStarHint');
  if (hintEl) {
    hintEl.textContent = meta.hint;
    hintEl.className = `star-picker-hint ${meta.hintCls}`.trim();
  }
  const submitBtn = document.getElementById('submitPhotoBtn');
  if (submitBtn) {
    submitBtn.textContent = meta.isWarn ? '⚠️ 发布避雷提醒到实景墙' : '✨ 立即发布到实景墙';
    submitBtn.classList.toggle('btn-coral', meta.isWarn);
    submitBtn.classList.toggle('btn-mint', !meta.isWarn);
  }
}

function openUploadPhotoModal(preselectSpotId = null) {
  const spots = getCitySpots(state.currentCityId);
  const select = document.getElementById('photoSpotSelect');

  if (spots.length === 0) {
    showToast('当前城市还没有地点，先补充一个遛娃地点吧！');
    openAddSpotModal();
    return;
  }

  select.innerHTML = spots
    .map(
      (s) =>
        `<option value="${escapeHtml(s.id)}" ${s.id === preselectSpotId ? 'selected' : ''}>${escapeHtml(s.district)} · ${escapeHtml(s.name)}</option>`
    )
    .join('');

  pendingUploadImages = [];
  renderUploadPreviews();
  document.getElementById('uploadPhotoForm').reset();
  if (preselectSpotId) select.value = preselectSpotId;
  if (state.userNickname) {
    document.getElementById('photoAuthorInput').value = state.userNickname;
  }
  if (state.kidProfile?.ageGroup && state.kidProfile.ageGroup !== 'all') {
    const ageMeta = AGE_GROUPS.find((a) => a.id === state.kidProfile.ageGroup);
    document.getElementById('photoKidAgeInput').value = ageMeta ? ageMeta.short : state.kidProfile.ageGroup;
  }
  document.getElementById('photoVisitTimeInput').value = '本周末刚去';
  updateUploadStarPickerUI(5);
  openModal('uploadPhotoModal');
}

function renderUploadPreviews() {
  const grid = document.getElementById('uploadPreviewGrid');
  grid.innerHTML = pendingUploadImages
    .map(
      (src, idx) => `
      <div class="upload-thumb">
        <img src="${src}" alt="待上传实景图 ${idx + 1}" />
        <button class="upload-thumb-remove" data-remove-upload="${idx}" type="button" aria-label="移除图片">✕</button>
      </div>
    `
    )
    .join('');
}

async function handleSelectedPhotoFiles(fileList) {
  const files = Array.from(fileList || []).filter((f) => f.type.startsWith('image/'));
  if (!files.length) return;

  const remaining = 4 - pendingUploadImages.length;
  if (remaining <= 0) {
    showToast('单条实景分享最多上传 4 张照片哦');
    return;
  }

  for (const file of files.slice(0, remaining)) {
    try {
      const dataUrl = await compressImageFile(file, 1200, 0.82);
      pendingUploadImages.push(dataUrl);
    } catch {
      showToast(`图片 ${file.name} 处理失败，请换一张试试`);
    }
  }
  renderUploadPreviews();
}

/* ==========================================================================
   城市切换 & 新增城市 / 新增地点（大湾区 + 全国热门分组 + 支持上传封面图与设施多选）
   ========================================================================== */
function openCityModal() {
  const cities = getAllCities();
  const grid = document.getElementById('cityGrid');
  const statsEl = document.getElementById('cityOverviewStats');
  if (statsEl) {
    const totalSpots = getAllSpots().length;
    const visitedCount = (state.visitedSpotIds || []).length;
    const savedCount = (state.savedSpotIds || []).length;
    statsEl.innerHTML = `
      <div class="city-stat-box"><div class="city-stat-num">${cities.length}</div><div class="city-stat-label">已覆盖城市</div></div>
      <div class="city-stat-box"><div class="city-stat-num">${totalSpots}</div><div class="city-stat-label">精选遛娃点</div></div>
      <div class="city-stat-box"><div class="city-stat-num">${visitedCount}</div><div class="city-stat-label">已打卡足迹</div></div>
      <div class="city-stat-box"><div class="city-stat-num">${savedCount}</div><div class="city-stat-label">我的收藏数</div></div>
    `;
  }

  const gbaCities = cities.filter((c) => c.region === 'gba');
  const nationalCities = cities.filter((c) => !c.isCustom && c.region !== 'gba');
  const customCities = cities.filter((c) => c.isCustom);

  const gbaTotal = gbaCities.reduce((sum, c) => sum + getCitySpots(c.id).length, 0);
  const nationalTotal = nationalCities.reduce((sum, c) => sum + getCitySpots(c.id).length, 0);

  const renderCityCard = (c) => {
    const count = getCitySpots(c.id).length;
    const isCurrent = c.id === state.currentCityId;
    const cardHtml = `
      <button class="city-card ${isCurrent ? 'is-current' : ''}" data-select-city="${escapeHtml(c.id)}" type="button">
        <div class="city-card-head">
          <span>📍 ${escapeHtml(c.name)}</span>
          <span class="city-status-tag ${count > 0 ? 'is-active' : 'is-expandable'}">
            ${count > 0 ? `${count} 处精选` : '自建城市'}
          </span>
        </div>
        <div class="city-card-desc">${escapeHtml(c.tagline || '支持自由补充本城遛娃好去处')}</div>
      </button>
    `;
    if (c.isCustom) {
      return `
        <div class="city-card-wrap">
          ${cardHtml}
          <button class="city-del-btn" data-delete-city="${escapeHtml(c.id)}" type="button" title="删除自建城市" aria-label="删除自建城市">✕</button>
        </div>
      `;
    }
    return cardHtml;
  };

  const sections = [
    `
      <div>
        <div class="city-region-title">
          <span>🌴 粤港澳大湾区（${gbaCities.length} 城 · ${gbaTotal} 处深度收录）</span>
          <span class="city-status-tag is-active">大湾区主推</span>
        </div>
        <div class="city-grid">${gbaCities.map(renderCityCard).join('')}</div>
      </div>
    `,
    `
      <div>
        <div class="city-region-title">
          <span>🗺️ 全国热门亲子城市（${nationalCities.length} 城 · ${nationalTotal} 处精选）</span>
        </div>
        <div class="city-grid">${nationalCities.map(renderCityCard).join('')}</div>
      </div>
    `,
  ];

  if (customCities.length > 0) {
    sections.push(`
      <div>
        <div class="city-region-title">
          <span>✨ 我的自建城市（${customCities.length} 城）</span>
        </div>
        <div class="city-grid">${customCities.map(renderCityCard).join('')}</div>
      </div>
    `);
  }

  grid.innerHTML = sections.join('');
  openModal('cityModal');
}

function deleteCustomCity(cityId) {
  const target = (state.customCities || []).find((c) => c.id === cityId);
  if (!target) return;
  state.customCities = (state.customCities || []).filter((c) => c.id !== cityId);
  state.activatedCityIds = (state.activatedCityIds || []).filter((id) => id !== cityId);
  const wasCurrent = state.currentCityId === cityId;
  if (wasCurrent) {
    state.currentCityId = 'shenzhen';
    filters.district = 'all';
    spotsVisibleLimit = 12;
    activePhotoSpotFilter = 'all';
    activePhotoRatingFilter = 'all';
    selectedMapSpotId = null;
  }
  saveState(state);
  if (wasCurrent) {
    updateHeaderCounts();
    renderScenarioCards();
    renderFilterControls();
    renderExploreResults();
    if (activeView === 'saved') renderSavedView();
    if (activeView === 'photos') renderPhotoWall();
  }
  openCityModal();
  showToast(`已删除自建城市「${target.name}」`);
}

function selectCity(cityId) {
  state.currentCityId = cityId;
  if (!state.activatedCityIds.includes(cityId)) {
    state.activatedCityIds.push(cityId);
  }
  saveState(state);
  activePhotoSpotFilter = 'all';
  activePhotoRatingFilter = 'all';
  spotsVisibleLimit = 12;
  selectedMapSpotId = null;
  mapZoom = 1;
  mapPanX = 0;
  mapPanY = 0;
  filters.district = 'all';
  updateHeaderCounts();
  renderScenarioCards();
  renderFilterControls();
  renderExploreResults();
  if (activeView === 'saved') renderSavedView();
  if (activeView === 'photos') renderPhotoWall();
  if (activeView !== 'explore') {
    switchView('explore');
  }
  closeModal('cityModal');
  const city = getCurrentCity();
  showToast(`已切换到「${city.name}」遛娃地图（${getCitySpots(city.id).length} 处精选）`);
}

function openAddSpotModal() {
  const city = getCurrentCity();
  pendingCustomSpotCover = '';
  document.getElementById('addSpotModalTitle').textContent = `➕ 为「${city.name}」补充遛娃地点`;
  document.getElementById('addSpotForm').reset();
  document.getElementById('spotCoverPreviewWrap').hidden = true;
  document.getElementById('spotCoverLabel').textContent = '📷 点击上传一张现场封面图（可选）';
  if (city.districts && city.districts[0]) {
    document.getElementById('spotDistrictInput').placeholder = `例如：${city.districts[0]}`;
  }
  openModal('addSpotModal');
}

/* ==========================================================================
   分享功能：地点海报 / 清单海报 / 两天行程海报 / 拍立得打卡海报 + 微信文案
   ========================================================================== */
function buildSpotWechatText(spot, cityName, shareUrl) {
  const plays = (spot.highlights || []).slice(0, 3).map((h, i) => `${i + 1}. ${h}`).join('\n');
  return [
    `🪁 【周末遛娃安利 · ${cityName}${spot.district}】${spot.name}`,
    `👶 适合年龄：${spot.ageLabel}`,
    `💰 费用参考：${spot.priceText}`,
    `⏱️ 建议时长：${spot.duration || '2-4小时'}`,
    `🎯 去玩什么：\n${plays}`,
    `🚇 怎么去：${spot.transport}`,
    `💡 带娃贴士：${spot.tips}`,
    `🔗 完整攻略 & 实景图：${shareUrl}`,
  ].join('\n');
}

function buildListWechatText(spots, cityName, shareUrl) {
  const lines = spots.map(
    (s, i) => `${i + 1}. 【${s.district}】${s.name}（${s.ageLabel} · ${getShortPrice(s)}）\n   玩什么：${(s.highlights && s.highlights[0]) || s.summary}`
  );
  return [
    `🪁 【${cityName}周末遛娃清单分享】整理了 ${spots.length} 处超适合带娃的好去处，宝爸宝妈直接抄作业！`,
    '',
    ...lines,
    '',
    `🔗 打开清单看详情与实景照：${shareUrl}`,
  ].join('\n');
}

function buildWeekendPlanWechatText(satSpots, sunSpots, packingItems, cityName, shareUrl) {
  const fmt = (list) =>
    list.length
      ? list
          .map((s, i) => {
            const note = state.planNotes?.[s.id] ? `（📝 ${state.planNotes[s.id]}）` : '';
            return `  ${i + 1}. ${s.name}【${s.district} · ${getShortPrice(s)}】${note}`;
          })
          .join('\n')
      : '  （留白自由安排）';
  return [
    `📅 【${cityName}本周末两天亲子遛娃行程单】`,
    `🌤️ 周六安排：\n${fmt(satSpots)}`,
    `🌿 周日安排：\n${fmt(sunSpots)}`,
    packingItems.length ? `🎒 必带装备提醒：${packingItems.slice(0, 6).join('、')}` : '',
    `🔗 点击直达一键导入这两天行程：${shareUrl}`,
  ]
    .filter(Boolean)
    .join('\n\n');
}

async function runWithPosterGuard(loadingMsg, taskFn) {
  if (isGeneratingPoster) return;
  isGeneratingPoster = true;
  showToast(loadingMsg);
  try {
    await taskFn();
  } catch (err) {
    console.warn('海报生成失败:', err);
    showToast('海报生成失败，请稍后重试或直接复制微信文案');
  } finally {
    isGeneratingPoster = false;
  }
}

async function openShareSpotModal(spotId) {
  const spot = getSpotById(spotId);
  if (!spot) return;
  const city = getAllCities().find((c) => c.id === spot.cityId) || getCurrentCity();
  const shareUrl = buildShareUrl({ cityId: city.id, spotId: spot.id });
  const text = buildSpotWechatText(spot, city.name, shareUrl);
  const spotPhotos = getPhotosForSpot(spot.id);
  const preferredPhoto = spotPhotos[0]?.images?.[0] || spot.cover;

  await runWithPosterGuard('正在生成高清分享海报…', async () => {
    const dataUrl = await generateSpotPoster(spot, city.name, preferredPhoto);
    presentShareModal({
      title: `📤 分享「${spot.name}」给宝爸宝妈`,
      posterDataUrl: dataUrl,
      filename: `遛娃推荐-${getShortName(spot.name).slice(0, 12)}.png`,
      text,
      url: shareUrl,
    });
  });
}

async function openSharePhotoModal(postId) {
  const post = getPhotoPostById(postId);
  if (!post) return;
  const city = getAllCities().find((c) => c.id === post.cityId) || getCurrentCity();
  const shareUrl = buildShareUrl({ cityId: city.id, spotId: post.spotId });
  const ratingMeta = getPhotoRatingMeta(post.rating);
  const text = [
    `${ratingMeta.isWarn ? '⚠️' : '📸'} 【${city.name}${ratingMeta.isWarn ? '遛娃实景避雷提醒' : '遛娃实景打卡'}】${post.spotName}`,
    `⭐ 实测推荐：${ratingMeta.badgeText}`,
    `👶 娃的年龄：${post.kidAge} ｜ 👥 现场人流：${post.crowd || '适中'}`,
    `💬 真实体验：${post.caption}`,
    `🔗 看完整攻略与更多实拍：${shareUrl}`,
  ].join('\n');

  await runWithPosterGuard(
    ratingMeta.isWarn ? '正在生成实景避坑提醒海报…' : '正在生成实景打卡海报…',
    async () => {
      const dataUrl = await generatePhotoCardPoster(post, city.name);
      presentShareModal({
        title: `${ratingMeta.isWarn ? '⚠️ 分享实景避坑' : '📸 分享实景打卡'}「${getShortName(post.spotName)}」`,
        posterDataUrl: dataUrl,
        filename: `${ratingMeta.isWarn ? '实景避坑' : '实景打卡'}-${getShortName(post.spotName).slice(0, 10)}.png`,
        text,
        url: shareUrl,
      });
    }
  );
}

async function openShareListModal(spots, title = '本周末遛娃精选清单') {
  if (!spots || spots.length === 0) {
    showToast('先收藏至少 1 个地点再生成分享清单哦');
    return;
  }
  const city = getCurrentCity();
  const shareUrl = buildShareUrl({
    cityId: city.id,
    spotIds: spots.map((s) => s.id),
  });
  const text = buildListWechatText(spots, city.name, shareUrl);

  await runWithPosterGuard('正在生成高清清单海报…', async () => {
    const dataUrl = await generateListPoster(spots, city.name, title);
    presentShareModal({
      title: `📤 分享「${title}」给宝爸宝妈`,
      posterDataUrl: dataUrl,
      filename: `${city.name}-周末遛娃清单.png`,
      text,
      url: shareUrl,
    });
  });
}

async function openShareWeekendPlanModal() {
  const satSpots = (state.weekendPlan.saturday || []).map(getSpotById).filter(Boolean);
  const sunSpots = (state.weekendPlan.sunday || []).map(getSpotById).filter(Boolean);
  if (satSpots.length === 0 && sunSpots.length === 0) {
    showToast('先安排至少 1 处周六或周日行程，或点「一键智能排周末」哦 📅');
    return;
  }
  const city = getCurrentCity();
  const packing = getMergedWeekendPackingItems();
  const shareUrl = buildShareUrl({
    cityId: city.id,
    satIds: satSpots.map((s) => s.id),
    sunIds: sunSpots.map((s) => s.id),
  });
  const text = buildWeekendPlanWechatText(satSpots, sunSpots, packing, city.name, shareUrl);

  const budget = estimateWeekendBudget([...satSpots, ...sunSpots]);
  await runWithPosterGuard('正在生成两天行程高清海报…', async () => {
    const dataUrl = await generateWeekendPlanPoster(
      satSpots,
      sunSpots,
      packing,
      state.planNotes || {},
      city.name,
      {
        satRouteKm: calcDayRouteKm(satSpots),
        sunRouteKm: calcDayRouteKm(sunSpots),
        budgetText: budget.text,
      }
    );
    presentShareModal({
      title: `📅 分享「${city.name}本周末两天遛娃行程单」`,
      posterDataUrl: dataUrl,
      filename: `${city.name}-周末两天遛娃行程单.png`,
      text,
      url: shareUrl,
    });
  });
}

function presentShareModal({ title, posterDataUrl, filename, text, url }) {
  currentSharePayload = { text, url, title };
  document.getElementById('shareModalTitle').textContent = title;
  document.getElementById('posterPreviewImg').src = posterDataUrl;
  const dl = document.getElementById('downloadPosterLink');
  dl.href = posterDataUrl;
  dl.download = filename;
  document.getElementById('shareCopyPreview').textContent = text;
  const nativeBtn = document.getElementById('nativeShareBtn');
  nativeBtn.style.display = typeof navigator.share === 'function' ? 'inline-flex' : 'none';
  openModal('shareModal');
}

/* ==========================================================================
   周末帮我选（智能盲盒）
   ========================================================================== */
function runWeekendPicker() {
  const age = document.getElementById('pickerAgeSelect').value;
  const weather = document.getElementById('pickerWeatherSelect').value;
  const citySpots = getCitySpots(state.currentCityId);

  if (citySpots.length === 0) {
    showToast('当前城市还没有收录地点，先添加或切换到深圳吧！');
    return;
  }

  let pool = citySpots.filter((s) => {
    if (age !== 'all' && !(s.ageGroups || []).includes(age)) return false;
    if (weather === 'indoor' && s.environment !== 'indoor' && !(s.amenities || []).includes('indoor')) return false;
    if (weather === 'free' && s.priceLevel !== 'free') return false;
    if (weather === 'beach' && s.category !== 'beach') return false;
    return true;
  });

  if (pool.length === 0) {
    pool = citySpots;
    showToast('完全匹配的较少，已为你从本城精选池中推荐！');
  }

  if (pool.length > 1 && lastPickedSpotId) {
    pool = pool.filter((s) => s.id !== lastPickedSpotId);
  }
  const picked = pool[Math.floor(Math.random() * pool.length)];
  lastPickedSpotId = picked.id;

  const resultArea = document.getElementById('pickerResultArea');
  resultArea.innerHTML = `
    <div class="picker-result-card">
      <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; margin-bottom:8px;">
        <span class="pill-badge is-blue">🎯 本周末推荐去处</span>
        <span class="pill-badge is-mint">👶 ${escapeHtml(picked.ageLabel)}</span>
      </div>
      <h3 style="margin:0 0 6px; font-size:1.15rem; font-weight:800;">${escapeHtml(picked.name)}</h3>
      <p style="margin:0 0 10px; font-size:0.88rem; color:var(--text-secondary);">${escapeHtml(picked.summary)}</p>
      <div style="font-size:0.84rem; color:var(--text-primary); background:#ffffff; border-radius:12px; padding:10px 12px; margin-bottom:12px;">
        <div><strong>📍 片区：</strong>${escapeHtml(picked.district)} · ${escapeHtml(picked.priceText)}</div>
        <div style="margin-top:4px;"><strong>🎈 必玩：</strong>${escapeHtml((picked.highlights || [])[0] || picked.summary)}</div>
        <div style="margin-top:4px;"><strong>💡 贴士：</strong>${escapeHtml(picked.tips)}</div>
      </div>
      <div style="display:flex; gap:8px; flex-wrap:wrap;">
        <button id="pickerViewDetailBtn" class="btn btn-primary btn-sm" type="button">看完整攻略</button>
        <button id="pickerAddSatBtn" class="btn btn-soft btn-sm" type="button">📅 加入周六</button>
        <button id="pickerShareBtn" class="btn btn-mint btn-sm" type="button">📤 分享给另一半</button>
        <button id="pickerRetryBtn" class="btn btn-outline btn-sm" type="button">🎲 换一个</button>
      </div>
    </div>
  `;

  document.getElementById('pickerViewDetailBtn').addEventListener('click', () => {
    closeModal('pickerModal');
    openSpotDetail(picked.id);
  });
  document.getElementById('pickerAddSatBtn').addEventListener('click', () => {
    if (!state.weekendPlan.saturday.includes(picked.id)) {
      toggleWeekendPlan('saturday', picked.id);
    } else {
      showToast('这个地点已经在你的周六行程里啦 📅');
    }
  });
  document.getElementById('pickerShareBtn').addEventListener('click', () => {
    closeModal('pickerModal');
    openShareSpotModal(picked.id);
  });
  document.getElementById('pickerRetryBtn').addEventListener('click', runWeekendPicker);
}

/* ==========================================================================
   URL 分享参数解析（支持单点、收藏清单、周六+周日完整两天行程导入）
   ========================================================================== */
function handleIncomingShareParams() {
  const params = new URLSearchParams(window.location.search);
  const cityParam = params.get('city');
  const spotParam = params.get('spot');
  const listParam = params.get('list');
  const satParam = params.get('sat');
  const sunParam = params.get('sun');

  if (cityParam && getAllCities().some((c) => c.id === cityParam)) {
    state.currentCityId = cityParam;
    if (!state.activatedCityIds.includes(cityParam)) {
      state.activatedCityIds.push(cityParam);
    }
    saveState(state);
  }

  if (spotParam && getSpotById(spotParam)) {
    setTimeout(() => openSpotDetail(spotParam), 180);
  } else if (satParam || sunParam) {
    const parseIds = (raw) =>
      String(raw || '')
        .split(',')
        .map((s) => s.trim())
        .filter((id) => Boolean(getSpotById(id)));
    const satIds = parseIds(satParam);
    const sunIds = parseIds(sunParam);
    if (satIds.length > 0 || sunIds.length > 0) {
      state.weekendPlan.saturday = satIds;
      state.weekendPlan.sunday = sunIds;
      [...satIds, ...sunIds].forEach((id) => {
        if (!state.savedSpotIds.includes(id)) state.savedSpotIds.unshift(id);
      });
      saveState(state);
      updateHeaderCounts();
      switchView('saved');
      showToast(`已导入宝爸宝妈分享的周末两天行程（共 ${satIds.length + sunIds.length} 处）📅`);
    }
  } else if (listParam) {
    const ids = listParam
      .split(',')
      .map((s) => s.trim())
      .filter((id) => Boolean(getSpotById(id)));
    if (ids.length > 0) {
      ids.forEach((id) => {
        if (!state.savedSpotIds.includes(id)) state.savedSpotIds.unshift(id);
      });
      saveState(state);
      updateHeaderCounts();
      switchView('saved');
      showToast(`已为你导入宝爸宝妈分享的 ${ids.length} 处遛娃清单 ❤️`);
    }
  }
}

/* ==========================================================================
   事件绑定与启动初始化
   ========================================================================== */
function bindEvents() {
  // 顶部导航切换
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });
  document.getElementById('brandHomeBtn').addEventListener('click', () => switchView('explore'));

  // 移动端筛选面板折叠展开
  const mobileToggle = document.getElementById('mobileFilterToggleBtn');
  const filterPanel = document.getElementById('filterPanel');
  mobileToggle?.addEventListener('click', () => {
    const isOpen = filterPanel.classList.toggle('is-open');
    mobileToggle.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    document.getElementById('mobileFilterArrow').textContent = isOpen ? '收起 ▴' : '展开 ▾';
  });

  // 定位找离我最近
  document.getElementById('locateNearMeBtn')?.addEventListener('click', () => {
    requestUserLocation(true);
  });

  // 搜索框（120ms 防抖保证大城输入流畅）+ 历史记录 + 快捷键 / 或 Cmd/Ctrl+K
  const searchInput = document.getElementById('searchInput');
  const clearBtn = document.getElementById('clearSearchBtn');
  let searchDebounceTimer = null;
  let historyRecordTimer = null;
  const applySearchKeyword = (kw, shouldScroll = false) => {
    spotsVisibleLimit = 12;
    searchInput.value = kw;
    filters.keyword = kw;
    clearBtn.classList.toggle('is-visible', kw.length > 0);
    renderActiveFiltersBar();
    renderExploreResults();
    if (kw.trim().length >= 2) recordSearchHistory(kw);
    if (shouldScroll) {
      document.getElementById('resultsSummary').scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };
  searchInput.addEventListener('input', () => {
    clearBtn.classList.toggle('is-visible', searchInput.value.length > 0);
    clearTimeout(searchDebounceTimer);
    clearTimeout(historyRecordTimer);
    searchDebounceTimer = setTimeout(() => {
      spotsVisibleLimit = 12;
      filters.keyword = searchInput.value;
      renderActiveFiltersBar();
      renderExploreResults();
    }, 120);
    if (searchInput.value.trim().length >= 2) {
      historyRecordTimer = setTimeout(() => recordSearchHistory(searchInput.value), 900);
    }
  });
  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && searchInput.value.trim().length >= 2) {
      clearTimeout(historyRecordTimer);
      recordSearchHistory(searchInput.value);
    }
  });
  clearBtn.addEventListener('click', () => {
    clearTimeout(searchDebounceTimer);
    clearTimeout(historyRecordTimer);
    spotsVisibleLimit = 12;
    searchInput.value = '';
    filters.keyword = '';
    clearBtn.classList.remove('is-visible');
    renderActiveFiltersBar();
    renderExploreResults();
  });

  // 热搜快捷词 & 搜索历史 & 最近浏览
  document.querySelectorAll('.hot-chip').forEach((chip) => {
    chip.addEventListener('click', () => applySearchKeyword(chip.dataset.keyword, true));
  });
  document.getElementById('searchHistoryRow')?.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-history-keyword]');
    if (chip) {
      applySearchKeyword(chip.dataset.historyKeyword, true);
      return;
    }
    if (e.target.closest('#clearSearchHistoryBtn')) {
      state.searchHistory = [];
      saveState(state);
      renderSearchHistory();
    }
  });
  document.getElementById('recentSpotsBar')?.addEventListener('click', (e) => {
    if (e.target.closest('#clearRecentSpotsBtn')) {
      state.recentSpotIds = [];
      saveState(state);
      renderRecentSpotsBar();
    }
  });

  // 宝宝档案设置与一键适配
  document.getElementById('kidProfileBtn')?.addEventListener('click', openKidProfileModal);
  document.getElementById('applyKidFilterBtn')?.addEventListener('click', applyKidProfileToFilters);
  document.getElementById('kidProfileForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    state.kidProfile = {
      nickname: document.getElementById('kidNicknameInput').value.trim().slice(0, 16),
      ageGroup: document.getElementById('kidAgeGroupSelect').value || 'all',
      needsStroller: document.getElementById('kidStrollerCheck').checked,
      preferFree: document.getElementById('kidFreeCheck').checked,
    };
    saveState(state);
    updateKidProfileUI();
    closeModal('kidProfileModal');
    applyKidProfileToFilters();
  });
  document.getElementById('clearKidProfileBtn')?.addEventListener('click', () => {
    state.kidProfile = { nickname: '', ageGroup: 'all', needsStroller: false, preferFree: false };
    saveState(state);
    updateKidProfileUI();
    closeModal('kidProfileModal');
    showToast('已清除宝宝档案设置');
  });

  // 场景速配卡片
  document.getElementById('scenarioGrid').addEventListener('click', (e) => {
    const card = e.target.closest('[data-scenario-id]');
    if (card) applyQuickScenario(card.dataset.scenarioId);
  });

  // 列表 / 地图 视图切换 + 地图缩放与地名标签控制
  document.getElementById('modeCardsBtn').addEventListener('click', () => {
    exploreDisplayMode = 'cards';
    document.getElementById('modeCardsBtn').classList.add('is-active');
    document.getElementById('modeMapBtn').classList.remove('is-active');
    renderExploreResults();
  });
  document.getElementById('modeMapBtn').addEventListener('click', () => {
    exploreDisplayMode = 'map';
    document.getElementById('modeMapBtn').classList.add('is-active');
    document.getElementById('modeCardsBtn').classList.remove('is-active');
    renderExploreResults();
  });
  document.getElementById('mapToggleLabelsBtn')?.addEventListener('click', () => {
    mapShowAllLabels = !mapShowAllLabels;
    renderCityMap(getFilteredSpots());
  });
  document.getElementById('mapZoomInBtn')?.addEventListener('click', () => {
    mapZoom = Math.min(1.85, Number((mapZoom + 0.25).toFixed(2)));
    applyMapTransform();
  });
  document.getElementById('mapZoomOutBtn')?.addEventListener('click', () => {
    mapZoom = Math.max(0.85, Number((mapZoom - 0.25).toFixed(2)));
    applyMapTransform();
  });
  document.getElementById('mapZoomResetBtn')?.addEventListener('click', () => {
    mapZoom = 1;
    mapPanX = 0;
    mapPanY = 0;
    applyMapTransform();
  });

  // 地图放大后支持鼠标/触屏顺滑拖拽平移，解决边缘点位放大被裁剪的问题
  const mapCanvasWrap = document.querySelector('#cityMapPanel .map-canvas-wrap');
  const mapStageEl = document.getElementById('mapStage');
  let mapDragState = null;
  let suppressMapPinClick = false;
  mapCanvasWrap?.addEventListener('pointerdown', (e) => {
    if (mapZoom <= 1) return;
    if (e.target.closest('.map-controls') || e.target.closest('.map-legend')) return;
    mapDragState = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      origPanX: mapPanX,
      origPanY: mapPanY,
      moved: false,
    };
  });
  mapCanvasWrap?.addEventListener('pointermove', (e) => {
    if (!mapDragState || e.pointerId !== mapDragState.pointerId) return;
    const dx = e.clientX - mapDragState.startX;
    const dy = e.clientY - mapDragState.startY;
    if (!mapDragState.moved && Math.hypot(dx, dy) < 5) return;
    if (!mapDragState.moved) {
      mapDragState.moved = true;
      mapCanvasWrap.classList.add('is-dragging');
      mapStageEl?.classList.add('is-dragging');
      try {
        mapCanvasWrap.setPointerCapture(e.pointerId);
      } catch {
        // 忽略不支持捕获的设备
      }
    }
    const maxX = (mapCanvasWrap.clientWidth * (mapZoom - 1)) / 2 + 40;
    const maxY = (mapCanvasWrap.clientHeight * (mapZoom - 1)) / 2 + 40;
    mapPanX = Math.max(-maxX, Math.min(maxX, mapDragState.origPanX + dx));
    mapPanY = Math.max(-maxY, Math.min(maxY, mapDragState.origPanY + dy));
    applyMapTransform();
  });
  const endMapDrag = (e) => {
    if (!mapDragState || (e && e.pointerId !== mapDragState.pointerId)) return;
    if (mapDragState.moved) {
      suppressMapPinClick = true;
      setTimeout(() => {
        suppressMapPinClick = false;
      }, 60);
    }
    mapDragState = null;
    mapCanvasWrap?.classList.remove('is-dragging');
    mapStageEl?.classList.remove('is-dragging');
  };
  mapCanvasWrap?.addEventListener('pointerup', endMapDrag);
  mapCanvasWrap?.addEventListener('pointercancel', endMapDrag);
  mapCanvasWrap?.addEventListener('dblclick', (e) => {
    if (e.target.closest('.map-pin') || e.target.closest('.map-controls')) return;
    if (mapZoom > 1.05) {
      mapZoom = 1;
      mapPanX = 0;
      mapPanY = 0;
    } else {
      mapZoom = 1.45;
    }
    applyMapTransform();
  });
  mapCanvasWrap?.addEventListener(
    'wheel',
    (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.15 : -0.15;
      mapZoom = Math.max(0.85, Math.min(1.85, Number((mapZoom + delta).toFixed(2))));
      applyMapTransform();
    },
    { passive: false }
  );

  // 窗口尺寸变化时重算地图防撞分布
  let resizeTimer = null;
  window.addEventListener('resize', () => {
    if (exploreDisplayMode !== 'map') return;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => renderCityMap(getFilteredSpots()), 160);
  });

  // 多维筛选委托
  document.querySelector('.filter-panel').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-filter-type]');
    if (!btn) return;
    activeScenarioId = null;
    spotsVisibleLimit = 12;
    renderScenarioCards();
    const type = btn.dataset.filterType;
    const val = btn.dataset.value;
    if (type === 'age') filters.age = val;
    else if (type === 'category') filters.category = val;
    else if (type === 'district') filters.district = val;
    else if (type === 'amenity') {
      if (filters.amenities.has(val)) filters.amenities.delete(val);
      else filters.amenities.add(val);
    }
    renderFilterControls();
    renderExploreResults();
  });

  // 已选筛选快捷移除
  document.getElementById('activeFiltersBar').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-clear-filter]');
    if (!btn) return;
    const target = btn.dataset.clearFilter;
    activeScenarioId = null;
    spotsVisibleLimit = 12;
    if (target === 'all') {
      resetFilters();
      return;
    }
    if (target === 'keyword') {
      filters.keyword = '';
      searchInput.value = '';
      clearBtn.classList.remove('is-visible');
    } else if (target === 'age') filters.age = 'all';
    else if (target === 'category') filters.category = 'all';
    else if (target === 'district') filters.district = 'all';
    else if (target === 'unvisited') filters.unvisitedOnly = false;
    else if (target === 'safeOnly') filters.hideWarned = false;
    else if (target.startsWith('amenity:')) {
      filters.amenities.delete(target.replace('amenity:', ''));
    }
    renderScenarioCards();
    renderFilterControls();
    renderExploreResults();
  });

  // 工具栏快捷开关：仅看未去过 / 避开避雷点
  document.getElementById('toggleUnvisitedBtn')?.addEventListener('click', () => {
    spotsVisibleLimit = 12;
    filters.unvisitedOnly = !filters.unvisitedOnly;
    renderActiveFiltersBar();
    renderExploreResults();
    showToast(filters.unvisitedOnly ? '已开启：仅显示未去过的地点 🆕' : '已显示全部地点（含已去过）');
  });

  document.getElementById('toggleSafeOnlyBtn')?.addEventListener('click', () => {
    spotsVisibleLimit = 12;
    filters.hideWarned = !filters.hideWarned;
    renderActiveFiltersBar();
    renderExploreResults();
    showToast(filters.hideWarned ? '已开启：自动过滤含 1-2★ 避雷提醒的地点 🛡️' : '已恢复显示全部口碑地点');
  });

  // 跨城搜索结果一键切城查看
  const handleCrossCityJump = (e) => {
    const btn = e.target.closest('[data-cross-city-jump]');
    if (!btn) return;
    jumpToCrossCitySpot(btn.dataset.crossCityJump, btn.dataset.crossSpotId);
  };
  document.getElementById('spotsGrid')?.addEventListener('click', handleCrossCityJump);
  document.getElementById('crossCitySearchBanner')?.addEventListener('click', handleCrossCityJump);

  document.getElementById('resetFiltersBtn').addEventListener('click', resetFilters);
  document.getElementById('sortSelect').addEventListener('change', (e) => {
    spotsVisibleLimit = 12;
    filters.sort = e.target.value;
    if (filters.sort === 'distance' && !userCoords) {
      requestUserLocation(true);
      return;
    }
    renderExploreResults();
  });

  // 实景墙排序
  document.getElementById('photoSortSelect')?.addEventListener('change', (e) => {
    activePhotoSort = e.target.value;
    renderPhotoWall();
  });

  // 对比托盘按钮
  document.getElementById('openCompareModalBtn')?.addEventListener('click', openCompareModal);
  document.getElementById('clearCompareBtn')?.addEventListener('click', () => {
    state.compareSpotIds = [];
    saveState(state);
    renderCompareTray();
    renderExploreResults();
    if (activeView === 'saved') renderSavedView();
    showToast('已清空对比栏');
  });

  // 遛娃清单：范围切换、智能排周末、导出日历、清空排班、装备总清单复制与重置
  document.getElementById('savedScopeCityBtn')?.addEventListener('click', () => {
    savedScope = 'city';
    renderSavedView();
  });
  document.getElementById('savedScopeAllBtn')?.addEventListener('click', () => {
    savedScope = 'all';
    renderSavedView();
  });
  document.getElementById('autoPlanWeekendBtn')?.addEventListener('click', autoPlanWeekendForCurrentCity);
  document.getElementById('exportWeekendIcsBtn')?.addEventListener('click', exportWeekendPlanIcs);
  document.getElementById('printPlanBtn')?.addEventListener('click', () => {
    const satCount = (state.weekendPlan?.saturday || []).length;
    const sunCount = (state.weekendPlan?.sunday || []).length;
    if (satCount + sunCount === 0) {
      showToast('请先安排至少 1 处行程再打印哦 🖨️');
      return;
    }
    window.print();
  });
  document.getElementById('optimizeSatBtn')?.addEventListener('click', () => optimizeDayRoute('saturday'));
  document.getElementById('optimizeSunBtn')?.addEventListener('click', () => optimizeDayRoute('sunday'));
  document.getElementById('clearWeekendPlanBtn')?.addEventListener('click', () => {
    state.weekendPlan = { saturday: [], sunday: [] };
    saveState(state);
    renderSavedView();
    showToast('已清空周六与周日排班');
  });
  document.getElementById('copyWeekendPackingBtn')?.addEventListener('click', () => {
    const items = getMergedWeekendPackingItems();
    if (!items.length) return;
    const text = `🎒 【本周末遛娃必带装备总清单】\n${items.map((x, i) => `${i + 1}. ☐ ${x}`).join('\n')}`;
    copyText(text, '已复制本周末装备总清单 🎒');
  });
  document.getElementById('resetWeekendPackingBtn')?.addEventListener('click', () => {
    state.weekendPackingChecks = {};
    saveState(state);
    renderSavedView();
    showToast('已重置本周装备总清单勾选状态');
  });

  // 全局点击委托
  document.addEventListener('click', (e) => {
    const closeBtn = e.target.closest('[data-close-modal]');
    if (closeBtn) {
      closeModal(closeBtn.dataset.closeModal);
      return;
    }

    const mapDistrictBtn = e.target.closest('[data-map-district]');
    if (mapDistrictBtn) {
      filters.district = mapDistrictBtn.dataset.mapDistrict;
      activeScenarioId = null;
      spotsVisibleLimit = 12;
      selectedMapSpotId = null;
      mapPanX = 0;
      mapPanY = 0;
      renderScenarioCards();
      renderFilterControls();
      renderExploreResults();
      return;
    }

    const mapPin = e.target.closest('[data-map-spot]');
    if (mapPin) {
      if (suppressMapPinClick) return;
      selectedMapSpotId = mapPin.dataset.mapSpot;
      renderCityMap(getFilteredSpots());
      return;
    }

    const quickSatBtn = e.target.closest('[data-quick-sat]');
    if (quickSatBtn) {
      toggleWeekendPlan('saturday', quickSatBtn.dataset.quickSat);
      renderCityMap(getFilteredSpots());
      return;
    }

    const removeCompareChip = e.target.closest('[data-remove-compare]');
    if (removeCompareChip) {
      toggleCompareSpot(removeCompareChip.dataset.removeCompare);
      return;
    }

    const actionEl = e.target.closest('[data-action]');
    if (actionEl) {
      const action = actionEl.dataset.action;
      const spotId = actionEl.dataset.spotId;
      if (action === 'toggle-save') {
        e.stopPropagation();
        toggleSaveSpot(spotId);
        return;
      }
      if (action === 'toggle-compare') {
        e.stopPropagation();
        toggleCompareSpot(spotId);
        return;
      }
      if (action === 'open-detail') {
        openSpotDetail(spotId);
        return;
      }
      if (action === 'share-spot') {
        e.stopPropagation();
        openShareSpotModal(spotId);
        return;
      }
    }

    const moveDayBtn = e.target.closest('[data-move-day]');
    if (moveDayBtn) {
      moveWeekendPlanItem(
        moveDayBtn.dataset.moveDay,
        moveDayBtn.dataset.spotId,
        Number(moveDayBtn.dataset.delta)
      );
      return;
    }

    const swapDayBtn = e.target.closest('[data-swap-day]');
    if (swapDayBtn) {
      swapWeekendPlanDay(swapDayBtn.dataset.swapDay, swapDayBtn.dataset.spotId);
      return;
    }

    const removeDayBtn = e.target.closest('[data-remove-day]');
    if (removeDayBtn) {
      toggleWeekendPlan(removeDayBtn.dataset.removeDay, removeDayBtn.dataset.spotId);
      return;
    }

    const photoRatingBtn = e.target.closest('[data-photo-rating]');
    if (photoRatingBtn) {
      activePhotoRatingFilter = photoRatingBtn.dataset.photoRating;
      renderPhotoWall();
      return;
    }

    const photoSpotBtn = e.target.closest('[data-photo-spot]');
    if (photoSpotBtn) {
      activePhotoSpotFilter = photoSpotBtn.dataset.photoSpot;
      renderPhotoWall();
      return;
    }

    const likeBtn = e.target.closest('[data-like-photo]');
    if (likeBtn) {
      const id = likeBtn.dataset.likePhoto;
      const idx = state.likedPhotoIds.indexOf(id);
      if (idx >= 0) state.likedPhotoIds.splice(idx, 1);
      else state.likedPhotoIds.push(id);
      saveState(state);
      renderPhotoWall();
      return;
    }

    const sharePhotoBtn = e.target.closest('[data-share-photo]');
    if (sharePhotoBtn) {
      openSharePhotoModal(sharePhotoBtn.dataset.sharePhoto);
      return;
    }

    const delPhotoBtn = e.target.closest('[data-delete-photo]');
    if (delPhotoBtn) {
      const id = delPhotoBtn.dataset.deletePhoto;
      deleteUserPhoto(id).then(() => {
        userPhotos = userPhotos.filter((p) => p.id !== id);
        rebuildIndexes();
        updateHeaderCounts();
        renderPhotoWall();
        renderExploreResults();
        showToast('已删除该条实景照片');
      });
      return;
    }

    const delCommentBtn = e.target.closest('[data-del-comment-post]');
    if (delCommentBtn) {
      const pid = delCommentBtn.dataset.delCommentPost;
      const cIdx = Number(delCommentBtn.dataset.delCommentIdx);
      if (Array.isArray(state.photoComments?.[pid])) {
        state.photoComments[pid].splice(cIdx, 1);
        saveState(state);
        renderPhotoWall();
        showToast('已删除该条留言');
      }
      return;
    }

    const lbPostTrigger = e.target.closest('[data-lightbox-post]');
    if (lbPostTrigger) {
      const post = getPhotoPostById(lbPostTrigger.dataset.lightboxPost);
      if (post && post.images?.length) {
        openLightbox(post.images, Number(lbPostTrigger.dataset.lightboxIdx) || 0);
      }
      return;
    }

    const delCityBtn = e.target.closest('[data-delete-city]');
    if (delCityBtn) {
      e.stopPropagation();
      deleteCustomCity(delCityBtn.dataset.deleteCity);
      return;
    }

    const cityBtn = e.target.closest('[data-select-city]');
    if (cityBtn) {
      selectCity(cityBtn.dataset.selectCity);
      return;
    }

    const removeUploadBtn = e.target.closest('[data-remove-upload]');
    if (removeUploadBtn) {
      pendingUploadImages.splice(Number(removeUploadBtn.dataset.removeUpload), 1);
      renderUploadPreviews();
      return;
    }

    const starBtn = e.target.closest('#photoStarPicker .star-pick-btn');
    if (starBtn) {
      updateUploadStarPickerUI(Number(starBtn.dataset.star) || 5);
    }
  });

  // 行程备注输入持久化 & 周末总装备勾选持久化
  document.addEventListener('change', (e) => {
    const noteInput = e.target.closest('[data-plan-note-spot]');
    if (noteInput) {
      if (!state.planNotes) state.planNotes = {};
      state.planNotes[noteInput.dataset.planNoteSpot] = noteInput.value.trim();
      saveState(state);
      return;
    }

    const wkCb = e.target.closest('[data-weekend-pack]');
    if (wkCb) {
      if (!state.weekendPackingChecks) state.weekendPackingChecks = {};
      state.weekendPackingChecks[wkCb.dataset.weekendPack] = wkCb.checked;
      saveState(state);
      wkCb.closest('.packing-item').classList.toggle('is-checked', wkCb.checked);
      const merged = getMergedWeekendPackingItems();
      const done = merged.filter((item) => Boolean(state.weekendPackingChecks[item])).length;
      const pill = document.getElementById('weekendPackingProgress');
      if (pill) pill.textContent = `已备 ${done} / ${merged.length}`;
    }
  });

  // 实景照片墙互助留言提交
  document.addEventListener('submit', (e) => {
    const form = e.target.closest('[data-comment-post]');
    if (!form) return;
    e.preventDefault();
    const postId = form.dataset.commentPost;
    const input = form.querySelector('.comment-input');
    const text = input.value.trim();
    if (!text) return;
    if (!state.photoComments) state.photoComments = {};
    if (!Array.isArray(state.photoComments[postId])) state.photoComments[postId] = [];
    state.photoComments[postId].push({
      author: state.userNickname || '同城宝爸宝妈',
      text,
      createdAt: new Date().toISOString(),
    });
    saveState(state);
    renderPhotoWall();
    showToast('留言已发布 💬');
  });

  // 遮罩关闭
  document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closeModal(backdrop.id);
    });
  });

  // 灯箱事件、触控左右滑动与键盘快捷键
  const lbEl = document.getElementById('lightbox');
  document.getElementById('lightboxClose').addEventListener('click', closeLightbox);
  document.getElementById('lightboxPrev').addEventListener('click', () => stepLightbox(-1));
  document.getElementById('lightboxNext').addEventListener('click', () => stepLightbox(1));
  lbEl.addEventListener('click', (e) => {
    if (e.target.id === 'lightbox') closeLightbox();
  });
  lbEl.addEventListener(
    'touchstart',
    (e) => {
      lightboxState.touchStartX = e.touches?.[0]?.clientX || 0;
    },
    { passive: true }
  );
  lbEl.addEventListener(
    'touchend',
    (e) => {
      const endX = e.changedTouches?.[0]?.clientX || 0;
      const diff = endX - lightboxState.touchStartX;
      if (Math.abs(diff) > 45) {
        stepLightbox(diff > 0 ? -1 : 1);
      }
    },
    { passive: true }
  );

  document.addEventListener('keydown', (e) => {
    const lbOpen = lbEl.classList.contains('is-open');
    if (e.key === 'Escape') {
      closeLightbox();
      document.querySelectorAll('.modal-backdrop.is-open').forEach((m) => closeModal(m.id));
      return;
    }
    if (lbOpen && e.key === 'ArrowLeft') {
      stepLightbox(-1);
      return;
    }
    if (lbOpen && e.key === 'ArrowRight') {
      stepLightbox(1);
      return;
    }
    // 弹窗打开时约束 Tab 焦点循环，提升键盘无障碍体验
    if (e.key === 'Tab') {
      const openModals = document.querySelectorAll('.modal-backdrop.is-open');
      const topModal = openModals[openModals.length - 1];
      if (topModal) {
        const focusables = Array.from(
          topModal.querySelectorAll(
            'button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        ).filter((el) => el.offsetParent !== null);
        if (focusables.length > 0) {
          const first = focusables[0];
          const last = focusables[focusables.length - 1];
          if (e.shiftKey && (document.activeElement === first || !topModal.contains(document.activeElement))) {
            e.preventDefault();
            last.focus();
          } else if (!e.shiftKey && (document.activeElement === last || !topModal.contains(document.activeElement))) {
            e.preventDefault();
            first.focus();
          }
        }
        return;
      }
    }
    const tag = document.activeElement?.tagName;
    if (
      (e.key === '/' && tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') ||
      ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k')
    ) {
      e.preventDefault();
      switchView('explore');
      searchInput.focus();
    }
  });

  // 弱网 / 离线状态友好提示（适配地下车库、郊野公园带娃查攻略）
  window.addEventListener('offline', () => {
    showToast('📡 当前已离线，已自动切换至本地缓存浏览模式');
  });
  window.addEventListener('online', () => {
    showToast('🌐 网络已恢复连接');
  });

  // 悬浮回顶
  const topBtn = document.getElementById('backToTopBtn');
  window.addEventListener('scroll', () => {
    topBtn.classList.toggle('is-visible', window.scrollY > 420);
  });
  topBtn.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));

  // 城市切换与自定义城市
  document.getElementById('citySwitcherBtn').addEventListener('click', openCityModal);
  document.getElementById('heroSwitchCityBtn').addEventListener('click', openCityModal);

  document.getElementById('addCityForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = document.getElementById('newCityNameInput').value.trim();
    if (!name) return;
    const rawDistricts = document.getElementById('newCityDistrictsInput').value.trim();
    const districts = rawDistricts
      ? rawDistricts.split(/[,，、\s]+/).filter(Boolean)
      : ['市中心', '郊野周边'];
    const tagline =
      document.getElementById('newCityTaglineInput').value.trim() ||
      `${name}周末亲子出游自建图鉴，欢迎随时补充好去处`;

    const existing = getAllCities().find((c) => c.name === name);
    if (existing) {
      selectCity(existing.id);
      return;
    }
    const newCity = {
      id: `city-${Date.now()}`,
      name,
      en: name,
      status: 'active',
      tagline,
      districts,
      isCustom: true,
    };
    state.customCities.push(newCity);
    state.activatedCityIds.push(newCity.id);
    saveState(state);
    e.target.reset();
    selectCity(newCity.id);
  });

  // 补充新地点（含可选封面图上传与配套多选）
  document.getElementById('openAddSpotBtn').addEventListener('click', openAddSpotModal);
  const spotCoverDrop = document.getElementById('spotCoverDropzone');
  const spotCoverInput = document.getElementById('spotCoverInput');
  spotCoverDrop?.addEventListener('click', () => spotCoverInput.click());
  spotCoverDrop?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      spotCoverInput.click();
    }
  });
  spotCoverInput?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      pendingCustomSpotCover = await compressImageFile(file, 960, 0.8);
      document.getElementById('spotCoverPreviewImg').src = pendingCustomSpotCover;
      document.getElementById('spotCoverPreviewWrap').hidden = false;
      document.getElementById('spotCoverLabel').textContent = '✓ 已选择实景封面图（点击可更换）';
    } catch {
      showToast('封面图处理失败，请换一张照片试试');
    } finally {
      spotCoverInput.value = '';
    }
  });
  document.getElementById('clearSpotCoverBtn')?.addEventListener('click', () => {
    pendingCustomSpotCover = '';
    document.getElementById('spotCoverPreviewWrap').hidden = true;
    document.getElementById('spotCoverLabel').textContent = '📷 点击上传一张现场封面图（可选）';
  });

  document.getElementById('addSpotForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const city = getCurrentCity();
    const name = document.getElementById('spotNameInput').value.trim();
    const district = document.getElementById('spotDistrictInput').value.trim() || '城区';
    const category = document.getElementById('spotCategorySelect').value;
    const priceText = document.getElementById('spotPriceInput').value.trim() || '免费';
    const highlights = document
      .getElementById('spotHighlightsInput')
      .value.split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    const transportInput = document.getElementById('spotTransportInput')?.value.trim();
    const tips =
      document.getElementById('spotTipsInput').value.trim() ||
      '建议周末早点出发，备齐水和换洗衣物。';
    const checkedAges = Array.from(
      document.querySelectorAll('#addSpotAgeChecks input[type="checkbox"]:checked')
    ).map((el) => el.value);
    const ageGroups = checkedAges.length ? checkedAges : ['1-3', '3-6'];

    const checkedAmenities = Array.from(
      document.querySelectorAll('#addSpotAmenityChecks input[type="checkbox"]:checked')
    ).map((el) => el.value);

    const isFree = /免费|0元/.test(priceText);
    const isIndoor =
      checkedAmenities.includes('indoor') || category === 'indoor' || category === 'science';
    const amenities = Array.from(
      new Set([...checkedAmenities, ...(isFree ? ['free'] : []), ...(isIndoor ? ['indoor'] : [])])
    );

    // 尽量靠近当前城市已收录点位重心生成默认地图坐标，方便在地图上合理呈现
    const existingWithCoords = getCitySpots(city.id).filter(
      (s) => Array.isArray(s.coords) && s.coords.length === 2
    );
    let coords = [22.56, 114.05];
    if (existingWithCoords.length > 0) {
      const avgLat =
        existingWithCoords.reduce((sum, s) => sum + s.coords[0], 0) / existingWithCoords.length;
      const avgLng =
        existingWithCoords.reduce((sum, s) => sum + s.coords[1], 0) / existingWithCoords.length;
      coords = [
        Number((avgLat + (Math.random() - 0.5) * 0.04).toFixed(3)),
        Number((avgLng + (Math.random() - 0.5) * 0.04).toFixed(3)),
      ];
    }

    const newSpot = {
      id: `custom-spot-${Date.now()}`,
      cityId: city.id,
      name,
      district,
      coords,
      category,
      environment: isIndoor ? 'indoor' : 'outdoor',
      summary: highlights[0] || `${city.name}${district}宝爸宝妈推荐的周末亲子好去处。`,
      cover: pendingCustomSpotCover || CATEGORY_COVER_FALLBACK[category] || 'assets/sz_bay_park.jpg',
      ageGroups,
      ageLabel: `${ageGroups[0]} ~ ${ageGroups[ageGroups.length - 1]} 推荐`,
      ageNote: '由宝爸宝妈实测共创补充',
      priceLevel: isFree ? 'free' : 'medium',
      priceText,
      duration: '2 - 4 小时',
      openTime: '以现场开放时间为准',
      highlights: highlights.length ? highlights : ['周末亲子放风好去处'],
      transport: transportInput || `导航搜索「${city.name}${name}」前往`,
      amenities,
      facilityDetail: {
        nursing: amenities.includes('nursing')
          ? '★★★★☆ 配套母婴室或亲子休息间'
          : '建议出发前查看周边商场或园区指引',
        stroller: amenities.includes('stroller')
          ? '★★★★★ 推车平顺无障碍'
          : '★★★★☆ 亲子友好',
        dining: '周边有餐饮配套或可自带野餐零食',
      },
      tips,
      rating: 4.9,
      crowdLevel: '宝藏推荐',
      isCustom: true,
    };

    state.customSpots.unshift(newSpot);
    saveState(state);
    rebuildIndexes();
    pendingCustomSpotCover = '';
    closeModal('addSpotModal');
    renderScenarioCards();
    renderFilterControls();
    renderExploreResults();
    showToast(`已成功补充「${name}」到${city.name}遛娃地图 🎉`);
  });

  // 发布实景照片
  document.getElementById('openUploadPhotoBtn').addEventListener('click', () => openUploadPhotoModal());
  document.getElementById('bannerUploadPhotoBtn').addEventListener('click', () => openUploadPhotoModal());

  const dropzone = document.getElementById('photoDropzone');
  const fileInput = document.getElementById('photoFileInput');
  dropzone.addEventListener('click', () => fileInput.click());
  dropzone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      fileInput.click();
    }
  });
  fileInput.addEventListener('change', (e) => {
    handleSelectedPhotoFiles(e.target.files);
    fileInput.value = '';
  });
  dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.style.borderColor = 'var(--brand-blue)';
  });
  dropzone.addEventListener('dragleave', () => {
    dropzone.style.borderColor = '';
  });
  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.style.borderColor = '';
    handleSelectedPhotoFiles(e.dataTransfer.files);
  });

  document.getElementById('uploadPhotoForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (pendingUploadImages.length === 0) {
      showToast('请至少选择 1 张实景照片哦 📷');
      return;
    }
    const spotId = document.getElementById('photoSpotSelect').value;
    const spot = getSpotById(spotId);
    if (!spot) return;

    const author = document.getElementById('photoAuthorInput').value.trim() || '热心宝妈';
    state.userNickname = author;
    saveState(state);

    const post = {
      id: `user-photo-${Date.now()}`,
      cityId: spot.cityId,
      spotId: spot.id,
      spotName: spot.name,
      author,
      kidAge: document.getElementById('photoKidAgeInput').value.trim() || '3岁',
      visitTime: document.getElementById('photoVisitTimeInput').value.trim() || '近期实拍',
      crowd: document.getElementById('photoCrowdSelect').value,
      rating: selectedUploadRating,
      caption: document.getElementById('photoCaptionInput').value.trim(),
      images: [...pendingUploadImages],
      likes: 1,
      createdAt: new Date().toISOString(),
      isStarter: false,
    };

    await saveUserPhoto(post);
    userPhotos.unshift(post);
    rebuildIndexes();
    pendingUploadImages = [];
    activePhotoSpotFilter = 'all';
    activePhotoRatingFilter = 'all';
    closeModal('uploadPhotoModal');
    updateHeaderCounts();
    renderExploreResults();
    switchView('photos');
    showToast(
      post.rating <= 2
        ? '避雷提醒发布成功！已用醒目标签置顶展示在实景墙 ⚠️'
        : '实景照片发布成功！已置顶展示在实景墙 📸'
    );
  });

  // 分享相关按钮
  document.getElementById('heroShareListBtn').addEventListener('click', () => {
    const filtered = getFilteredSpots().slice(0, 6);
    const city = getCurrentCity();
    openShareListModal(filtered, `${city.name}周末遛娃精选推荐`);
  });

  document.getElementById('generateWeekendPosterBtn')?.addEventListener('click', openShareWeekendPlanModal);

  document.getElementById('shareWeekendLinkBtn')?.addEventListener('click', () => {
    const satSpots = (state.weekendPlan.saturday || []).map(getSpotById).filter(Boolean);
    const sunSpots = (state.weekendPlan.sunday || []).map(getSpotById).filter(Boolean);
    if (!satSpots.length && !sunSpots.length) {
      showToast('先安排至少 1 处周六或周日行程再分享哦 📅');
      return;
    }
    const city = getCurrentCity();
    const packing = getMergedWeekendPackingItems();
    const url = buildShareUrl({
      cityId: city.id,
      satIds: satSpots.map((s) => s.id),
      sunIds: sunSpots.map((s) => s.id),
    });
    copyText(
      buildWeekendPlanWechatText(satSpots, sunSpots, packing, city.name, url),
      '已复制两天行程与直达导入链接，发到家庭群吧 📅'
    );
  });

  document.getElementById('generateSavedPosterBtn').addEventListener('click', () => {
    const city = getCurrentCity();
    const allSaved = state.savedSpotIds.map(getSpotById).filter(Boolean);
    const target =
      savedScope === 'city' ? allSaved.filter((s) => s.cityId === city.id) : allSaved;
    const title = savedScope === 'city' ? `我的${city.name}周末遛娃清单` : '我的多城周末遛娃精选清单';
    openShareListModal(target.length ? target : allSaved, title);
  });

  document.getElementById('copySavedWechatBtn').addEventListener('click', () => {
    const city = getCurrentCity();
    const allSaved = state.savedSpotIds.map(getSpotById).filter(Boolean);
    const target =
      savedScope === 'city' ? allSaved.filter((s) => s.cityId === city.id) : allSaved;
    const list = target.length ? target : allSaved;
    if (!list.length) {
      showToast('先收藏至少 1 个地点再复制分享哦');
      return;
    }
    const url = buildShareUrl({ cityId: city.id, spotIds: list.map((s) => s.id) });
    copyText(buildListWechatText(list, city.name, url));
  });

  document.getElementById('copyShareTextBtn').addEventListener('click', () => {
    copyText(currentSharePayload.text, '已复制微信安利文案，直接粘贴发给宝爸宝妈！');
  });

  document.getElementById('copyShareUrlBtn').addEventListener('click', () => {
    copyText(currentSharePayload.url, '已复制专属直达链接 🔗');
  });

  document.getElementById('nativeShareBtn').addEventListener('click', async () => {
    if (typeof navigator.share !== 'function') return;
    try {
      await navigator.share({
        title: currentSharePayload.title || '周末去哪里遛娃',
        text: currentSharePayload.text,
        url: currentSharePayload.url,
      });
    } catch {
      // 用户取消系统分享
    }
  });

  // 本地 JSON 备份导出与导入（v5 支持含用户实景照片全量备份）
  document.getElementById('exportBackupBtn').addEventListener('click', () => {
    const json = exportBackupJson(state, userPhotos);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `周末去哪里遛娃-全量备份-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(`已导出全量备份（含 ${userPhotos.length} 条自拍实景与全部收藏/行程/宝宝档案）💾`);
  });

  const importFile = document.getElementById('importBackupFile');
  document.getElementById('importBackupBtn').addEventListener('click', () => importFile.click());
  importFile.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const { state: importedState, photos } = parseBackupJson(text);
      state = importedState;
      saveState(state);
      const restoredPhotoCount = await restoreUserPhotos(photos);
      userPhotos = await getAllUserPhotos();
      rebuildIndexes();
      updateHeaderCounts();
      updateKidProfileUI();
      renderSearchHistory();
      renderRecentSpotsBar();
      renderScenarioCards();
      renderFilterControls();
      renderExploreResults();
      renderCompareTray();
      renderSavedView();
      if (activeView === 'photos') renderPhotoWall();
      showToast(
        restoredPhotoCount > 0
          ? `全量备份恢复成功！已同步恢复 ${restoredPhotoCount} 条实景照片与全部收藏行程 🎉`
          : '备份导入成功！你的收藏、行程、宝宝档案与足迹已恢复 🎉'
      );
    } catch {
      showToast('备份文件无法解析，请确认是本应用导出的 JSON 文件');
    } finally {
      importFile.value = '';
    }
  });

  // 周末帮我选（自动预选宝宝档案年龄段）
  document.getElementById('openPickerBtn').addEventListener('click', () => {
    document.getElementById('pickerResultArea').innerHTML = '';
    if (state.kidProfile?.ageGroup && state.kidProfile.ageGroup !== 'all') {
      document.getElementById('pickerAgeSelect').value = state.kidProfile.ageGroup;
    }
    openModal('pickerModal');
  });
  document.getElementById('runPickerBtn').addEventListener('click', runWeekendPicker);
}

async function init() {
  userPhotos = await getAllUserPhotos();
  rebuildIndexes();
  bindEvents();
  handleIncomingShareParams();
  updateHeaderCounts();
  updateKidProfileUI();
  renderSearchHistory();
  renderRecentSpotsBar();
  renderScenarioCards();
  renderFilterControls();
  renderExploreResults();
  renderCompareTray();

  if ('serviceWorker' in navigator && /^https?:$/.test(window.location.protocol)) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

init();
