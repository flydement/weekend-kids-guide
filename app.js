import {
  AGE_GROUPS,
  CATEGORIES,
  AMENITY_TAGS,
  BUILTIN_CITIES,
  BUILTIN_SPOTS,
  STARTER_PHOTOS,
} from './data.js';
import {
  loadState,
  saveState,
  getAllUserPhotos,
  saveUserPhoto,
  deleteUserPhoto,
  compressImageFile,
  buildShareUrl,
} from './storage.js';
import { generateSpotPoster, generateListPoster } from './poster.js';

const CATEGORY_COVER_FALLBACK = {
  park: 'assets/sz_botanical_park.jpg',
  beach: 'assets/sz_beach_sand.jpg',
  science: 'assets/sz_science_museum.jpg',
  indoor: 'assets/sz_indoor_play.jpg',
  playground: 'assets/sz_ferris_bay.jpg',
  animal: 'assets/sz_safari_farm.jpg',
};

const state = loadState();
let userPhotos = [];
let pendingUploadImages = [];
let activeView = 'explore';
let activePhotoSpotFilter = 'all';
let lastPickedSpotId = null;
let currentSharePayload = { text: '', url: '' };

const filters = {
  keyword: '',
  age: 'all',
  category: 'all',
  district: 'all',
  amenities: new Set(),
  sort: 'rating',
};

/* ==========================================================================
   工具函数
   ========================================================================== */
function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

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

function getAllSpots() {
  return [...(state.customSpots || []), ...BUILTIN_SPOTS];
}

function getCitySpots(cityId = state.currentCityId) {
  return getAllSpots().filter((s) => s.cityId === cityId);
}

function getSpotById(id) {
  return getAllSpots().find((s) => s.id === id) || null;
}

function getAllPhotosForCity(cityId = state.currentCityId) {
  const merged = [
    ...userPhotos.filter((p) => p.cityId === cityId),
    ...STARTER_PHOTOS.filter((p) => p.cityId === cityId),
  ];
  return merged;
}

function getPhotosForSpot(spotId) {
  return [...userPhotos, ...STARTER_PHOTOS].filter((p) => p.spotId === spotId);
}

function getCategoryMeta(catId) {
  return CATEGORIES.find((c) => c.id === catId) || { id: catId, label: '亲子好去处', icon: '🪁' };
}

function getEnvLabel(env) {
  if (env === 'indoor') return { text: '室内空调', cls: 'is-indigo' };
  if (env === 'mixed') return { text: '室内+户外', cls: 'is-blue' };
  return { text: '户外自然', cls: 'is-mint' };
}

function openModal(modalId) {
  const modal = document.getElementById(modalId);
  if (modal) {
    modal.classList.add('is-open');
    document.body.style.overflow = 'hidden';
  }
}

function closeModal(modalId) {
  const modal = document.getElementById(modalId);
  if (modal) {
    modal.classList.remove('is-open');
  }
  const anyOpen = document.querySelector('.modal-backdrop.is-open');
  if (!anyOpen) {
    document.body.style.overflow = '';
  }
}

function openLightbox(src) {
  const lb = document.getElementById('lightbox');
  const img = document.getElementById('lightboxImg');
  img.src = src;
  lb.classList.add('is-open');
}

function closeLightbox() {
  document.getElementById('lightbox').classList.remove('is-open');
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
  document.getElementById('heroSubtitle').textContent = `${city.tagline} — 按娃的年龄、天气冷暖、片区和母婴设施 3 秒锁定去处，还能保存分享或发布现场实景照。`;

  const cityPhotos = getAllPhotosForCity(city.id);
  document.getElementById('navPhotoCount').textContent = String(cityPhotos.length);
  document.getElementById('navSavedCount').textContent = String(state.savedSpotIds.length);
}

/* ==========================================================================
   筛选器渲染与过滤引擎
   ========================================================================== */
function renderFilterControls() {
  const city = getCurrentCity();

  // 年龄段
  const ageList = document.getElementById('ageFilterList');
  ageList.innerHTML = AGE_GROUPS.map(
    (g) => `
      <button
        class="filter-chip ${filters.age === g.id ? 'is-active' : ''}"
        data-filter-type="age"
        data-value="${g.id}"
        type="button"
        title="${escapeHtml(g.desc)}"
      >${escapeHtml(g.short)}</button>
    `
  ).join('');

  // 玩法分类
  const catList = document.getElementById('categoryFilterList');
  catList.innerHTML = CATEGORIES.map(
    (c) => `
      <button
        class="filter-chip ${filters.category === c.id ? 'is-active' : ''}"
        data-filter-type="category"
        data-value="${c.id}"
        type="button"
      >${c.icon} ${escapeHtml(c.label)}</button>
    `
  ).join('');

  // 行政区（随当前城市动态更新）
  const citySpots = getCitySpots(city.id);
  const dynamicDistricts = Array.from(
    new Set([...(city.districts || []), ...citySpots.map((s) => s.district).filter(Boolean)])
  );
  const distList = document.getElementById('districtFilterList');
  distList.innerHTML = [
    `<button class="filter-chip ${filters.district === 'all' ? 'is-active' : ''}" data-filter-type="district" data-value="all" type="button">全部片区</button>`,
    ...dynamicDistricts.map(
      (d) => `
        <button
          class="filter-chip ${filters.district === d ? 'is-active' : ''}"
          data-filter-type="district"
          data-value="${escapeHtml(d)}"
          type="button"
        >${escapeHtml(d)}</button>
      `
    ),
  ].join('');

  // 宝妈刚需标签（多选）
  const amenityList = document.getElementById('amenityFilterList');
  amenityList.innerHTML = AMENITY_TAGS.map(
    (t) => `
      <button
        class="filter-chip is-mint ${filters.amenities.has(t.id) ? 'is-active' : ''}"
        data-filter-type="amenity"
        data-value="${t.id}"
        type="button"
      >${t.icon} ${escapeHtml(t.label)}</button>
    `
  ).join('');
}

function getFilteredSpots() {
  const kw = filters.keyword.trim().toLowerCase();
  let list = getCitySpots(state.currentCityId).filter((spot) => {
    if (filters.age !== 'all' && !(spot.ageGroups || []).includes(filters.age)) {
      return false;
    }
    if (filters.category !== 'all') {
      if (filters.category === 'indoor') {
        if (spot.environment !== 'indoor' && spot.category !== 'indoor') return false;
      } else if (spot.category !== filters.category) {
        return false;
      }
    }
    if (filters.district !== 'all' && spot.district !== filters.district) {
      return false;
    }
    for (const reqAmenity of filters.amenities) {
      if (reqAmenity === 'free') {
        if (spot.priceLevel !== 'free' && !(spot.amenities || []).includes('free')) return false;
      } else if (reqAmenity === 'indoor') {
        if (spot.environment !== 'indoor' && !(spot.amenities || []).includes('indoor')) return false;
      } else if (!(spot.amenities || []).includes(reqAmenity)) {
        return false;
      }
    }
    if (kw) {
      const haystack = [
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
      if (!haystack.includes(kw)) return false;
    }
    return true;
  });

  if (filters.sort === 'rating') {
    list.sort((a, b) => (b.rating || 4.5) - (a.rating || 4.5));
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
   卡片与主列表渲染
   ========================================================================== */
function renderSpotCardHtml(spot) {
  const isSaved = state.savedSpotIds.includes(spot.id);
  const env = getEnvLabel(spot.environment);
  const cat = getCategoryMeta(spot.category);
  const spotPhotos = getPhotosForSpot(spot.id);
  const previewHighlight = (spot.highlights && spot.highlights[0]) || spot.summary;
  const coverSrc = spot.cover || CATEGORY_COVER_FALLBACK[spot.category] || 'assets/sz_bay_park.jpg';

  const amenityBadges = [];
  if (spot.priceLevel === 'free' || (spot.amenities || []).includes('free')) {
    amenityBadges.push('<span class="meta-tag is-free">🎟️ 免费</span>');
  }
  if (spot.environment === 'indoor' || (spot.amenities || []).includes('indoor')) {
    amenityBadges.push('<span class="meta-tag is-indoor">❄️ 室内/雨天可玩</span>');
  }
  if ((spot.amenities || []).includes('stroller')) {
    amenityBadges.push('<span class="meta-tag">👶 推车友好</span>');
  }
  if ((spot.amenities || []).includes('nursing')) {
    amenityBadges.push('<span class="meta-tag">🍼 有母婴室</span>');
  }
  if ((spot.amenities || []).includes('metro')) {
    amenityBadges.push('<span class="meta-tag">🚇 地铁直达</span>');
  }

  return `
    <article class="spot-card" data-spot-id="${escapeHtml(spot.id)}">
      <div class="spot-cover-wrap" data-action="open-detail" data-spot-id="${escapeHtml(spot.id)}">
        <img class="spot-cover-img" src="${escapeHtml(coverSrc)}" alt="${escapeHtml(spot.name)}" loading="lazy" />
        <div class="spot-top-badges">
          <span class="pill-badge">${escapeHtml(spot.district)}</span>
          <span class="pill-badge ${env.cls}">${cat.icon} ${env.text}</span>
        </div>
        <button
          class="save-icon-btn ${isSaved ? 'is-saved' : ''}"
          data-action="toggle-save"
          data-spot-id="${escapeHtml(spot.id)}"
          type="button"
          title="${isSaved ? '取消收藏' : '收藏到遛娃清单'}"
          aria-label="${isSaved ? '取消收藏' : '收藏到遛娃清单'}"
        >${isSaved ? '♥' : '♡'}</button>
        <span class="spot-age-overlay">👶 ${escapeHtml(spot.ageLabel)}</span>
        ${
          spotPhotos.length > 0
            ? `<span class="spot-photo-count">📷 ${spotPhotos.length} 条实景</span>`
            : ''
        }
      </div>

      <div class="spot-body">
        <div class="spot-head">
          <h3 class="spot-name" data-action="open-detail" data-spot-id="${escapeHtml(spot.id)}">
            ${escapeHtml(spot.name)}
          </h3>
          <span class="spot-rating">★ ${(spot.rating || 4.8).toFixed(1)}</span>
        </div>
        <p class="spot-summary">${escapeHtml(spot.summary)}</p>

        <div class="spot-play-preview">
          <strong>玩什么：</strong>${escapeHtml(previewHighlight)}
        </div>

        <div class="spot-meta-tags">
          ${amenityBadges.slice(0, 4).join('')}
        </div>

        <div class="spot-footer">
          <span class="spot-price-text" title="${escapeHtml(spot.priceText)}">
            ${escapeHtml(spot.priceText)}
          </span>
          <div class="spot-card-btns">
            <button
              class="btn btn-soft btn-sm"
              data-action="share-spot"
              data-spot-id="${escapeHtml(spot.id)}"
              type="button"
            >📤 分享</button>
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

function renderSpotsGrid() {
  const city = getCurrentCity();
  const list = getFilteredSpots();
  const totalInCity = getCitySpots(city.id).length;

  const summaryEl = document.getElementById('resultsSummary');
  summaryEl.innerHTML = `在 <strong>${escapeHtml(city.name)}</strong> 找到 <strong>${list.length}</strong> 处适合遛娃的地方（本城共收录 ${totalInCity} 处）`;

  const grid = document.getElementById('spotsGrid');
  if (list.length === 0) {
    if (totalInCity === 0) {
      grid.innerHTML = `
        <div class="empty-state" style="grid-column: 1 / -1;">
          <div class="empty-icon">🏙️</div>
          <h3 class="empty-title">「${escapeHtml(city.name)}」遛娃地图已就绪！</h3>
          <p class="empty-desc">成为第一位共创宝爸宝妈，添加你私藏的 ${escapeHtml(city.name)} 亲子好去处，或切换回深圳浏览 24 处实测精选。</p>
          <div style="display:flex; gap:10px; justify-content:center; flex-wrap:wrap;">
            <button id="emptyAddSpotBtn" class="btn btn-primary" type="button">➕ 添加 ${escapeHtml(city.name)} 第 1 个遛娃点</button>
            <button id="emptyBackSzBtn" class="btn btn-outline" type="button">📍 回到深圳精选地图</button>
          </div>
        </div>
      `;
      document.getElementById('emptyAddSpotBtn')?.addEventListener('click', openAddSpotModal);
      document.getElementById('emptyBackSzBtn')?.addEventListener('click', () => selectCity('shenzhen'));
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

  grid.innerHTML = list.map(renderSpotCardHtml).join('');
}

function resetFilters() {
  filters.keyword = '';
  filters.age = 'all';
  filters.category = 'all';
  filters.district = 'all';
  filters.amenities.clear();
  filters.sort = 'rating';
  document.getElementById('searchInput').value = '';
  document.getElementById('clearSearchBtn').classList.remove('is-visible');
  document.getElementById('sortSelect').value = 'rating';
  renderFilterControls();
  renderSpotsGrid();
}

/* ==========================================================================
   地点详情弹窗
   ========================================================================== */
function openSpotDetail(spotId) {
  const spot = getSpotById(spotId);
  if (!spot) return;
  const city = getAllCities().find((c) => c.id === spot.cityId) || getCurrentCity();
  const isSaved = state.savedSpotIds.includes(spot.id);
  const inSat = state.weekendPlan.saturday.includes(spot.id);
  const inSun = state.weekendPlan.sunday.includes(spot.id);
  const spotPhotos = getPhotosForSpot(spot.id);
  const env = getEnvLabel(spot.environment);
  const cat = getCategoryMeta(spot.category);
  const coverSrc = spot.cover || CATEGORY_COVER_FALLBACK[spot.category] || 'assets/sz_bay_park.jpg';

  document.getElementById('detailModalTitle').textContent = spot.name;
  const body = document.getElementById('spotDetailBody');
  body.innerHTML = `
    <img class="detail-hero-img" src="${escapeHtml(coverSrc)}" alt="${escapeHtml(spot.name)}" />

    <div class="detail-badges-row">
      <span class="pill-badge is-blue">📍 ${escapeHtml(city.name)} · ${escapeHtml(spot.district)}</span>
      <span class="pill-badge ${env.cls}">${cat.icon} ${env.text}</span>
      <span class="pill-badge is-blue">👶 ${escapeHtml(spot.ageLabel)}</span>
      <span class="spot-rating">★ ${(spot.rating || 4.8).toFixed(1)} 好评</span>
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
      <h3>🚇 交通与停车攻略</h3>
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
      <h3>💡 宝爸宝妈避坑 & 装备提醒</h3>
      <div class="tips-callout">${escapeHtml(spot.tips || '带齐防晒、驱蚊水、湿巾和一套换洗衣物。')}</div>
    </div>

    <div class="detail-block">
      <div style="display:flex; align-items:center; justify-content:space-between; gap:10px; margin-bottom:10px;">
        <h3 style="margin:0;">📸 大家去玩的实景照片（${spotPhotos.length}）</h3>
        <button class="btn btn-mint btn-sm" id="detailUploadPhotoBtn" type="button">📷 上传这里的实景照</button>
      </div>
      ${
        spotPhotos.length > 0
          ? `<div class="detail-photos-strip">
              ${spotPhotos
                .slice(0, 4)
                .map(
                  (p) => `
                <div class="detail-mini-post">
                  <img src="${escapeHtml(p.images[0])}" alt="${escapeHtml(p.spotName)}" data-lightbox-src="${escapeHtml(p.images[0])}" />
                  <div class="detail-mini-post-body">
                    <div style="font-weight:700; color:var(--text-primary); margin-bottom:4px;">
                      ${escapeHtml(p.author)} · 娃 ${escapeHtml(p.kidAge)} · ${escapeHtml(p.visitTime || '近期实拍')}
                    </div>
                    <div style="color:var(--text-secondary);">${escapeHtml(p.caption)}</div>
                  </div>
                </div>
              `
                )
                .join('')}
            </div>`
          : `<div class="facility-box" style="text-align:center; padding:18px; color:var(--text-muted);">
              还没有宝爸宝妈上传这里的现场照片，去玩过的话欢迎发出第 1 张实景图！
            </div>`
      }
    </div>

    <div class="detail-action-bar">
      <button id="detailToggleSaveBtn" class="btn ${isSaved ? 'btn-coral' : 'btn-outline'}" type="button">
        ${isSaved ? '♥ 已在遛娃清单' : '♡ 收藏到清单'}
      </button>
      <button id="detailToggleSatBtn" class="btn ${inSat ? 'btn-primary' : 'btn-soft'}" type="button">
        ${inSat ? '✓ 已安排在周六' : '📅 加入周六行程'}
      </button>
      <button id="detailToggleSunBtn" class="btn ${inSun ? 'btn-mint' : 'btn-soft'}" type="button">
        ${inSun ? '✓ 已安排在周日' : '📅 加入周日行程'}
      </button>
      <button id="detailShareBtn" class="btn btn-primary" type="button">
        📤 生成安利海报 / 分享
      </button>
    </div>
  `;

  document.getElementById('detailUploadPhotoBtn').addEventListener('click', () => {
    closeModal('spotDetailModal');
    openUploadPhotoModal(spot.id);
  });

  document.getElementById('detailToggleSaveBtn').addEventListener('click', () => {
    toggleSaveSpot(spot.id);
    openSpotDetail(spot.id);
  });

  document.getElementById('detailToggleSatBtn').addEventListener('click', () => {
    toggleWeekendPlan('saturday', spot.id);
    openSpotDetail(spot.id);
  });

  document.getElementById('detailToggleSunBtn').addEventListener('click', () => {
    toggleWeekendPlan('sunday', spot.id);
    openSpotDetail(spot.id);
  });

  document.getElementById('detailShareBtn').addEventListener('click', () => {
    openShareSpotModal(spot.id);
  });

  body.querySelectorAll('[data-lightbox-src]').forEach((img) => {
    img.addEventListener('click', () => openLightbox(img.dataset.lightboxSrc));
  });

  openModal('spotDetailModal');
}

/* ==========================================================================
   收藏 & 周末行程规划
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
  renderSpotsGrid();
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
  if (activeView === 'saved') renderSavedView();
}

function renderSavedView() {
  const renderDayList = (day, containerId, countId) => {
    const ids = state.weekendPlan[day] || [];
    const spots = ids.map(getSpotById).filter(Boolean);
    document.getElementById(countId).textContent = `${spots.length} 处`;
    const el = document.getElementById(containerId);
    if (spots.length === 0) {
      el.innerHTML = `<div style="color:var(--text-muted); font-size:0.86rem; padding:12px 0;">暂未安排，点开任意地点攻略即可一键加入${day === 'saturday' ? '周六' : '周日'}行程。</div>`;
      return;
    }
    el.innerHTML = spots
      .map(
        (s) => `
      <div class="plan-item">
        <div class="plan-item-info">
          <div class="plan-item-name" data-action="open-detail" data-spot-id="${escapeHtml(s.id)}">${escapeHtml(s.name)}</div>
          <div class="plan-item-meta">${escapeHtml(s.district)} · ${escapeHtml(s.ageLabel)} · ${escapeHtml(s.duration || '2-4小时')}</div>
        </div>
        <button class="btn btn-ghost btn-sm" data-remove-day="${day}" data-spot-id="${escapeHtml(s.id)}" type="button">移除</button>
      </div>
    `
      )
      .join('');
  };

  renderDayList('saturday', 'saturdayPlanList', 'satCount');
  renderDayList('sunday', 'sundayPlanList', 'sunCount');

  const savedSpots = state.savedSpotIds.map(getSpotById).filter(Boolean);
  document.getElementById('savedCardsCount').textContent = String(savedSpots.length);
  const grid = document.getElementById('savedSpotsGrid');
  if (savedSpots.length === 0) {
    grid.innerHTML = `
      <div class="empty-state" style="grid-column:1 / -1;">
        <div class="empty-icon">❤️</div>
        <h3 class="empty-title">你的遛娃清单还是空的</h3>
        <p class="empty-desc">去「去哪玩」挑选几个适合自家娃的好去处收藏起来，就能一键生成海报发给宝爸宝妈一起约！</p>
        <button id="goExploreBtn" class="btn btn-primary" type="button">🗺️ 去挑选遛娃好去处</button>
      </div>
    `;
    document.getElementById('goExploreBtn')?.addEventListener('click', () => switchView('explore'));
  } else {
    grid.innerHTML = savedSpots.map(renderSpotCardHtml).join('');
  }
}

/* ==========================================================================
   实景照片墙 & 发布实景照
   ========================================================================== */
function renderPhotoWall() {
  const city = getCurrentCity();
  const allPhotos = getAllPhotosForCity(city.id);

  // 地点筛选标签
  const uniqueSpots = [];
  const seen = new Set();
  allPhotos.forEach((p) => {
    if (!seen.has(p.spotId)) {
      seen.add(p.spotId);
      uniqueSpots.push({ id: p.spotId, name: p.spotName });
    }
  });

  const filterBar = document.getElementById('photoSpotFilterChips');
  filterBar.innerHTML = [
    `<button class="filter-chip ${activePhotoSpotFilter === 'all' ? 'is-active' : ''}" data-photo-spot="all" type="button">全部实景 (${allPhotos.length})</button>`,
    ...uniqueSpots.map(
      (s) => `
      <button
        class="filter-chip ${activePhotoSpotFilter === s.id ? 'is-active' : ''}"
        data-photo-spot="${escapeHtml(s.id)}"
        type="button"
      >${escapeHtml(s.name.split('（')[0])}</button>
    `
    ),
  ].join('');

  const visiblePhotos =
    activePhotoSpotFilter === 'all'
      ? allPhotos
      : allPhotos.filter((p) => p.spotId === activePhotoSpotFilter);

  document.getElementById('photoCountText').innerHTML = `共展示 <strong>${visiblePhotos.length}</strong> 条现场实拍`;

  const grid = document.getElementById('photoWallGrid');
  if (visiblePhotos.length === 0) {
    grid.innerHTML = `
      <div class="empty-state" style="grid-column:1 / -1;">
        <div class="empty-icon">📸</div>
        <h3 class="empty-title">${escapeHtml(city.name)}还没有实景照片分享</h3>
        <p class="empty-desc">周末带娃玩完，随手发几张现场照片和真实避坑经验，帮同城宝爸宝妈少走弯路！</p>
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

      return `
        <article class="photo-card">
          <div class="photo-media-grid ${countClass}">
            ${imgs
              .slice(0, 4)
              .map(
                (src) => `
              <div class="photo-media-item" data-lightbox-src="${escapeHtml(src)}">
                <img src="${escapeHtml(src)}" alt="${escapeHtml(post.spotName)}实景照片" loading="lazy" />
              </div>
            `
              )
              .join('')}
          </div>

          <div class="photo-card-body">
            <button class="photo-spot-link" data-action="open-detail" data-spot-id="${escapeHtml(post.spotId)}" type="button">
              📍 ${escapeHtml(post.spotName)}
            </button>
            <p class="photo-caption">${escapeHtml(post.caption)}</p>
            <div class="photo-tags-row">
              <span class="meta-tag">👶 娃：${escapeHtml(post.kidAge || '亲子出游')}</span>
              ${post.visitTime ? `<span class="meta-tag">🕒 ${escapeHtml(post.visitTime)}</span>` : ''}
              ${post.crowd ? `<span class="meta-tag is-free">👥 ${escapeHtml(post.crowd)}</span>` : ''}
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
                >${isLiked ? '👍' : '👍'} 有用 ${likeCount}</button>
                ${
                  !post.isStarter
                    ? `<button class="btn btn-ghost btn-sm" data-delete-photo="${escapeHtml(post.id)}" type="button" title="删除我发布的照片">删除</button>`
                    : ''
                }
              </div>
            </div>
          </div>
        </article>
      `;
    })
    .join('');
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
  document.getElementById('photoVisitTimeInput').value = '本周末刚去';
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

  const toProcess = files.slice(0, remaining);
  for (const file of toProcess) {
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
   城市切换 & 新增城市 / 新增地点
   ========================================================================== */
function openCityModal() {
  const cities = getAllCities();
  const grid = document.getElementById('cityGrid');

  grid.innerHTML = cities
    .map((c) => {
      const count = getCitySpots(c.id).length;
      const isCurrent = c.id === state.currentCityId;
      const isActive = c.status === 'active' || count > 0;
      return `
        <button class="city-card ${isCurrent ? 'is-current' : ''}" data-select-city="${escapeHtml(c.id)}" type="button">
          <div class="city-card-head">
            <span>📍 ${escapeHtml(c.name)}</span>
            <span class="city-status-tag ${isActive ? 'is-active' : 'is-expandable'}">
              ${count > 0 ? `${count} 处精选` : isActive ? '已启用' : '点击开通'}
            </span>
          </div>
          <div class="city-card-desc">${escapeHtml(c.tagline || '支持自由补充本城遛娃好去处')}</div>
        </button>
      `;
    })
    .join('');

  openModal('cityModal');
}

function selectCity(cityId) {
  state.currentCityId = cityId;
  if (!state.activatedCityIds.includes(cityId)) {
    state.activatedCityIds.push(cityId);
  }
  saveState(state);
  activePhotoSpotFilter = 'all';
  filters.district = 'all';
  updateHeaderCounts();
  renderFilterControls();
  renderSpotsGrid();
  if (activeView === 'photos') renderPhotoWall();
  closeModal('cityModal');
  const city = getCurrentCity();
  showToast(`已切换到「${city.name}」遛娃地图`);
}

function openAddSpotModal() {
  const city = getCurrentCity();
  document.getElementById('addSpotModalTitle').textContent = `➕ 为「${city.name}」补充遛娃地点`;
  document.getElementById('addSpotForm').reset();
  if (city.districts && city.districts[0]) {
    document.getElementById('spotDistrictInput').placeholder = `例如：${city.districts[0]}`;
  }
  openModal('addSpotModal');
}

/* ==========================================================================
   分享功能：海报 PNG + 微信群安利文案 + 直达链接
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
    (s, i) => `${i + 1}. 【${s.district}】${s.name}（${s.ageLabel} · ${s.priceText}）\n   玩什么：${(s.highlights && s.highlights[0]) || s.summary}`
  );
  return [
    `🪁 【${cityName}周末遛娃清单分享】整理了 ${spots.length} 处超适合带娃的好去处，宝爸宝妈直接抄作业！`,
    '',
    ...lines,
    '',
    `🔗 打开清单看详情与实景照：${shareUrl}`,
  ].join('\n');
}

async function openShareSpotModal(spotId) {
  const spot = getSpotById(spotId);
  if (!spot) return;
  const city = getAllCities().find((c) => c.id === spot.cityId) || getCurrentCity();
  const shareUrl = buildShareUrl({ cityId: city.id, spotId: spot.id });
  const text = buildSpotWechatText(spot, city.name, shareUrl);
  const spotPhotos = getPhotosForSpot(spot.id);
  const preferredPhoto = spotPhotos[0]?.images?.[0] || spot.cover;

  showToast('正在生成高清分享海报…');
  const dataUrl = await generateSpotPoster(spot, city.name, preferredPhoto);
  presentShareModal({
    title: `📤 分享「${spot.name}」给宝爸宝妈`,
    posterDataUrl: dataUrl,
    filename: `遛娃推荐-${spot.name.slice(0, 12)}.png`,
    text,
    url: shareUrl,
  });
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

  showToast('正在生成高清清单海报…');
  const dataUrl = await generateListPoster(spots, city.name, title);
  presentShareModal({
    title: `📤 分享「${title}」给宝爸宝妈`,
    posterDataUrl: dataUrl,
    filename: `${city.name}-周末遛娃清单.png`,
    text,
    url: shareUrl,
  });
}

function presentShareModal({ title, posterDataUrl, filename, text, url }) {
  currentSharePayload = { text, url };
  document.getElementById('shareModalTitle').textContent = title;
  document.getElementById('posterPreviewImg').src = posterDataUrl;
  const dl = document.getElementById('downloadPosterLink');
  dl.href = posterDataUrl;
  dl.download = filename;
  document.getElementById('shareCopyPreview').textContent = text;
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
        <button id="pickerShareBtn" class="btn btn-mint btn-sm" type="button">📤 分享给另一半/宝妈群</button>
        <button id="pickerRetryBtn" class="btn btn-outline btn-sm" type="button">🎲 换一个</button>
      </div>
    </div>
  `;

  document.getElementById('pickerViewDetailBtn').addEventListener('click', () => {
    closeModal('pickerModal');
    openSpotDetail(picked.id);
  });
  document.getElementById('pickerShareBtn').addEventListener('click', () => {
    closeModal('pickerModal');
    openShareSpotModal(picked.id);
  });
  document.getElementById('pickerRetryBtn').addEventListener('click', runWeekendPicker);
}

/* ==========================================================================
   URL 分享参数解析（打开别人分享的链接时自动直达）
   ========================================================================== */
function handleIncomingShareParams() {
  const params = new URLSearchParams(window.location.search);
  const cityParam = params.get('city');
  const spotParam = params.get('spot');
  const listParam = params.get('list');

  if (cityParam && getAllCities().some((c) => c.id === cityParam)) {
    state.currentCityId = cityParam;
    if (!state.activatedCityIds.includes(cityParam)) {
      state.activatedCityIds.push(cityParam);
    }
    saveState(state);
  }

  if (spotParam && getSpotById(spotParam)) {
    setTimeout(() => openSpotDetail(spotParam), 180);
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

  // 搜索框
  const searchInput = document.getElementById('searchInput');
  const clearBtn = document.getElementById('clearSearchBtn');
  searchInput.addEventListener('input', () => {
    filters.keyword = searchInput.value;
    clearBtn.classList.toggle('is-visible', filters.keyword.length > 0);
    renderSpotsGrid();
  });
  clearBtn.addEventListener('click', () => {
    searchInput.value = '';
    filters.keyword = '';
    clearBtn.classList.remove('is-visible');
    renderSpotsGrid();
  });

  // 热搜快捷词
  document.querySelectorAll('.hot-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      const kw = chip.dataset.keyword;
      searchInput.value = kw;
      filters.keyword = kw;
      clearBtn.classList.add('is-visible');
      renderSpotsGrid();
      document.getElementById('resultsSummary').scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  });

  // 多维筛选委托点击
  document.querySelector('.filter-panel').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-filter-type]');
    if (!btn) return;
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
    renderSpotsGrid();
  });

  document.getElementById('resetFiltersBtn').addEventListener('click', resetFilters);
  document.getElementById('sortSelect').addEventListener('change', (e) => {
    filters.sort = e.target.value;
    renderSpotsGrid();
  });

  // 卡片点击委托（探索页 + 收藏页 + 实景墙）
  document.addEventListener('click', (e) => {
    const closeBtn = e.target.closest('[data-close-modal]');
    if (closeBtn) {
      closeModal(closeBtn.dataset.closeModal);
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

    const removeDayBtn = e.target.closest('[data-remove-day]');
    if (removeDayBtn) {
      toggleWeekendPlan(removeDayBtn.dataset.removeDay, removeDayBtn.dataset.spotId);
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

    const delPhotoBtn = e.target.closest('[data-delete-photo]');
    if (delPhotoBtn) {
      const id = delPhotoBtn.dataset.deletePhoto;
      deleteUserPhoto(id).then(() => {
        userPhotos = userPhotos.filter((p) => p.id !== id);
        updateHeaderCounts();
        renderPhotoWall();
        renderSpotsGrid();
        showToast('已删除该条实景照片');
      });
      return;
    }

    const lightboxTrigger = e.target.closest('[data-lightbox-src]');
    if (lightboxTrigger) {
      openLightbox(lightboxTrigger.dataset.lightboxSrc);
      return;
    }

    const cityBtn = e.target.closest('[data-select-city]');
    if (cityBtn) {
      selectCity(cityBtn.dataset.selectCity);
      return;
    }

    const removeUploadBtn = e.target.closest('[data-remove-upload]');
    if (removeUploadBtn) {
      const idx = Number(removeUploadBtn.dataset.removeUpload);
      pendingUploadImages.splice(idx, 1);
      renderUploadPreviews();
      return;
    }
  });

  // 点击弹窗遮罩关闭
  document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closeModal(backdrop.id);
    });
  });

  // 灯箱关闭 & Esc 关闭
  document.getElementById('lightboxClose').addEventListener('click', closeLightbox);
  document.getElementById('lightbox').addEventListener('click', (e) => {
    if (e.target.id === 'lightbox') closeLightbox();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeLightbox();
      document.querySelectorAll('.modal-backdrop.is-open').forEach((m) => closeModal(m.id));
    }
  });

  // 城市切换按钮
  document.getElementById('citySwitcherBtn').addEventListener('click', openCityModal);
  document.getElementById('heroSwitchCityBtn').addEventListener('click', openCityModal);

  // 新增自定义城市表单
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

  // 补充新地点弹窗与提交
  document.getElementById('openAddSpotBtn').addEventListener('click', openAddSpotModal);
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
    const tips = document.getElementById('spotTipsInput').value.trim() || '建议周末早点出发，备齐水和换洗衣物。';
    const checkedAges = Array.from(
      document.querySelectorAll('#addSpotAgeChecks input[type="checkbox"]:checked')
    ).map((el) => el.value);
    const ageGroups = checkedAges.length ? checkedAges : ['1-3', '3-6'];

    const isFree = /免费|0元/.test(priceText);
    const isIndoor = category === 'indoor' || category === 'science';
    const amenities = [];
    if (isFree) amenities.push('free');
    if (isIndoor) amenities.push('indoor');
    amenities.push('stroller');

    const newSpot = {
      id: `custom-spot-${Date.now()}`,
      cityId: city.id,
      name,
      district,
      category,
      environment: isIndoor ? 'indoor' : 'outdoor',
      summary: highlights[0] || `${city.name}${district}宝爸宝妈推荐的周末亲子好去处。`,
      cover: CATEGORY_COVER_FALLBACK[category] || 'assets/sz_bay_park.jpg',
      ageGroups,
      ageLabel: `${ageGroups[0]} ~ ${ageGroups[ageGroups.length - 1]} 推荐`,
      ageNote: '由宝爸宝妈实测共创补充',
      priceLevel: isFree ? 'free' : 'medium',
      priceText,
      duration: '2 - 4 小时',
      openTime: '以现场开放时间为准',
      highlights: highlights.length ? highlights : ['周末亲子放风好去处'],
      transport: `导航搜索「${city.name}${name}」前往`,
      amenities,
      facilityDetail: {
        nursing: '建议出发前查看周边商场或园区指引',
        stroller: '★★★★☆ 亲子友好',
        dining: '周边有餐饮配套或可自带野餐零食',
      },
      tips,
      rating: 4.9,
      crowdLevel: '宝藏推荐',
      isCustom: true,
    };

    state.customSpots.unshift(newSpot);
    saveState(state);
    closeModal('addSpotModal');
    renderFilterControls();
    renderSpotsGrid();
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

    const post = {
      id: `user-photo-${Date.now()}`,
      cityId: spot.cityId,
      spotId: spot.id,
      spotName: spot.name,
      author: document.getElementById('photoAuthorInput').value.trim() || '热心宝妈',
      kidAge: document.getElementById('photoKidAgeInput').value.trim() || '3岁',
      visitTime: document.getElementById('photoVisitTimeInput').value.trim() || '近期实拍',
      crowd: document.getElementById('photoCrowdSelect').value,
      rating: 5,
      caption: document.getElementById('photoCaptionInput').value.trim(),
      images: [...pendingUploadImages],
      likes: 1,
      createdAt: new Date().toISOString(),
      isStarter: false,
    };

    await saveUserPhoto(post);
    userPhotos.unshift(post);
    pendingUploadImages = [];
    closeModal('uploadPhotoModal');
    updateHeaderCounts();
    renderSpotsGrid();
    switchView('photos');
    showToast('实景照片发布成功！已置顶展示在实景墙 📸');
  });

  // 分享相关按钮
  document.getElementById('heroShareListBtn').addEventListener('click', () => {
    const filtered = getFilteredSpots().slice(0, 6);
    const city = getCurrentCity();
    openShareListModal(filtered, `${city.name}周末遛娃精选推荐`);
  });

  document.getElementById('generateSavedPosterBtn').addEventListener('click', () => {
    const saved = state.savedSpotIds.map(getSpotById).filter(Boolean);
    const city = getCurrentCity();
    openShareListModal(saved, `我的${city.name}周末遛娃清单`);
  });

  document.getElementById('copySavedWechatBtn').addEventListener('click', () => {
    const saved = state.savedSpotIds.map(getSpotById).filter(Boolean);
    if (!saved.length) {
      showToast('先收藏至少 1 个地点再复制分享哦');
      return;
    }
    const city = getCurrentCity();
    const url = buildShareUrl({ cityId: city.id, spotIds: saved.map((s) => s.id) });
    copyText(buildListWechatText(saved, city.name, url));
  });

  document.getElementById('copyShareTextBtn').addEventListener('click', () => {
    copyText(currentSharePayload.text, '已复制微信安利文案，直接粘贴发给宝爸宝妈！');
  });

  document.getElementById('copyShareUrlBtn').addEventListener('click', () => {
    copyText(currentSharePayload.url, '已复制专属直达链接 🔗');
  });

  // 周末帮我选
  document.getElementById('openPickerBtn').addEventListener('click', () => {
    document.getElementById('pickerResultArea').innerHTML = '';
    openModal('pickerModal');
  });
  document.getElementById('runPickerBtn').addEventListener('click', runWeekendPicker);
}

async function init() {
  userPhotos = await getAllUserPhotos();
  bindEvents();
  handleIncomingShareParams();
  updateHeaderCounts();
  renderFilterControls();
  renderSpotsGrid();
}

init();
