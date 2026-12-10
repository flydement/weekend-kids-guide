/**
 * 亲子足迹与遛娃成就看板模块（v6.0）
 * - 跨城探索进度统计、6 大玩法品类分布、8 枚可解锁家庭徽章
 * - 支持一键生成高清成就分享海报
 */
import { escapeHtml } from './utils.js';

export function computeFamilyStats({ state, allCities, allSpots, userPhotos, categories }) {
  const visitedSet = new Set(state.visitedSpotIds || []);
  const visitedSpots = allSpots.filter((s) => visitedSet.has(s.id));
  const visitedCityIds = new Set(visitedSpots.map((s) => s.cityId));

  // 城市探索进度（优先展示有足迹的城市 + 当前城市）
  const cityProgress = allCities
    .map((c) => {
      const cSpots = allSpots.filter((s) => s.cityId === c.id);
      const done = cSpots.filter((s) => visitedSet.has(s.id)).length;
      const pct = cSpots.length > 0 ? Math.round((done / cSpots.length) * 100) : 0;
      return { id: c.id, name: c.name, done, total: cSpots.length, pct };
    })
    .filter((c) => c.total > 0)
    .sort((a, b) => b.done - a.done || b.pct - a.pct);

  // 6 大品类足迹分布
  const playCategories = (categories || []).filter((c) => c.id !== 'all');
  const categoryStats = playCategories.map((c) => {
    const count = visitedSpots.filter((s) => s.category === c.id).length;
    return { id: c.id, label: c.label, icon: c.icon, count };
  });

  const beachVisited = visitedSpots.filter((s) => s.category === 'beach').length;
  const scienceVisited = visitedSpots.filter((s) => s.category === 'science').length;
  const freeVisited = visitedSpots.filter((s) => s.priceLevel === 'free').length;
  const warnPhotosCount = (userPhotos || []).filter((p) => (Number(p.rating) || 5) <= 2).length;
  const maxCityPct = cityProgress.reduce((m, c) => Math.max(m, c.pct), 0);

  const badges = [
    {
      id: 'first-step',
      icon: '🌱',
      title: '初次启程',
      desc: '点亮第 1 处带娃去过足迹',
      unlocked: visitedSpots.length >= 1,
      progress: `${Math.min(visitedSpots.length, 1)}/1`,
    },
    {
      id: 'city-explorer',
      icon: '🏙️',
      title: '同城探索家',
      desc: '累计打卡 5 处遛娃好去处',
      unlocked: visitedSpots.length >= 5,
      progress: `${Math.min(visitedSpots.length, 5)}/5`,
    },
    {
      id: 'budget-master',
      icon: '🎟️',
      title: '免费放电王',
      desc: '打卡 3 处以上免费宝藏遛娃地',
      unlocked: freeVisited >= 3,
      progress: `${Math.min(freeVisited, 3)}/3`,
    },
    {
      id: 'water-lover',
      icon: '🏖️',
      title: '追风玩水达人',
      desc: '打卡 2 处海边/玩水地标',
      unlocked: beachVisited >= 2,
      progress: `${Math.min(beachVisited, 2)}/2`,
    },
    {
      id: 'little-scientist',
      icon: '🔭',
      title: '小小科学家',
      desc: '打卡 2 处科博研学场馆',
      unlocked: scienceVisited >= 2,
      progress: `${Math.min(scienceVisited, 2)}/2`,
    },
    {
      id: 'photo-sharer',
      icon: '📸',
      title: '热心晒图官',
      desc: '发布至少 1 条实景打卡照片',
      unlocked: (userPhotos || []).length >= 1,
      progress: `${Math.min((userPhotos || []).length, 1)}/1`,
    },
    {
      id: 'cross-city',
      icon: '🌍',
      title: '跨城遛娃王',
      desc: '在 2 座及以上城市留下足迹',
      unlocked: visitedCityIds.size >= 2,
      progress: `${Math.min(visitedCityIds.size, 2)}/2`,
    },
    {
      id: 'guard-angel',
      icon: '🛡️',
      title: '共创避坑官',
      desc: '补充自建地点或发布避雷提醒',
      unlocked: (state.customSpots || []).length >= 1 || warnPhotosCount >= 1,
      progress: (state.customSpots || []).length >= 1 || warnPhotosCount >= 1 ? '1/1' : '0/1',
    },
  ];

  const unlockedCount = badges.filter((b) => b.unlocked).length;

  return {
    totalVisited: visitedSpots.length,
    totalSpots: allSpots.length,
    visitedCitiesCount: visitedCityIds.size,
    totalSaved: (state.savedSpotIds || []).length,
    userPhotosCount: (userPhotos || []).length,
    maxCityPct,
    cityProgress,
    categoryStats,
    badges,
    unlockedCount,
  };
}

export function renderAchievementModalView({
  state,
  currentCity,
  allCities,
  allSpots,
  userPhotos,
  categories,
  openModal,
  onGeneratePoster,
}) {
  const stats = computeFamilyStats({ state, allCities, allSpots, userPhotos, categories });
  const body = document.getElementById('achievementModalBody');
  if (!body) return;

  const kidName = state.kidProfile?.nickname ? `${state.kidProfile.nickname}一家` : '我们家';
  const maxCatCount = Math.max(1, ...stats.categoryStats.map((c) => c.count));
  const topCities = stats.cityProgress.slice(0, 6);

  body.innerHTML = `
    <div class="ach-hero-banner">
      <div>
        <div class="ach-hero-kicker">🏆 ${escapeHtml(kidName)}的周末亲子成长档案</div>
        <h3 class="ach-hero-title">已打卡 ${stats.totalVisited} 处宝藏去处 · 点亮 ${stats.unlockedCount}/${stats.badges.length} 枚徽章</h3>
      </div>
      <button id="generateAchievementPosterBtn" class="btn btn-primary btn-sm" type="button">🖼️ 生成成就分享海报</button>
    </div>

    <div class="city-overview-stats">
      <div class="city-stat-box">
        <div class="city-stat-num">${stats.totalVisited}</div>
        <div class="city-stat-label">累计去过</div>
      </div>
      <div class="city-stat-box">
        <div class="city-stat-num">${stats.visitedCitiesCount}</div>
        <div class="city-stat-label">探索城市</div>
      </div>
      <div class="city-stat-box">
        <div class="city-stat-num">${stats.totalSaved}</div>
        <div class="city-stat-label">收藏清单</div>
      </div>
      <div class="city-stat-box">
        <div class="city-stat-num">${stats.userPhotosCount}</div>
        <div class="city-stat-label">实景分享</div>
      </div>
    </div>

    <div class="ach-section">
      <h4 class="ach-section-title">🏅 家庭遛娃成就徽章（已解锁 ${stats.unlockedCount} / ${stats.badges.length}）</h4>
      <div class="ach-badges-grid">
        ${stats.badges
          .map(
            (b) => `
          <div class="ach-badge-card ${b.unlocked ? 'is-unlocked' : ''}">
            <div class="ach-badge-icon">${b.icon}</div>
            <div class="ach-badge-info">
              <div class="ach-badge-title">
                <span>${escapeHtml(b.title)}</span>
                <span class="ach-badge-prog">${b.unlocked ? '已解锁' : b.progress}</span>
              </div>
              <div class="ach-badge-desc">${escapeHtml(b.desc)}</div>
            </div>
          </div>
        `
          )
          .join('')}
      </div>
    </div>

    <div class="ach-split-grid">
      <div class="ach-section">
        <h4 class="ach-section-title">🎯 玩法偏好分布</h4>
        <div class="ach-bars-list">
          ${stats.categoryStats
            .map((c) => {
              const w = Math.round((c.count / maxCatCount) * 100);
              return `
              <div class="ach-bar-row">
                <span class="ach-bar-label">${c.icon} ${escapeHtml(c.label)}</span>
                <div class="ach-bar-track"><div class="ach-bar-fill" style="width:${c.count > 0 ? Math.max(10, w) : 0}%;"></div></div>
                <span class="ach-bar-val">${c.count} 处</span>
              </div>
            `;
            })
            .join('')}
        </div>
      </div>

      <div class="ach-section">
        <h4 class="ach-section-title">🗺️ 城市探索进度</h4>
        <div class="ach-bars-list">
          ${topCities
            .map(
              (c) => `
            <div class="ach-bar-row">
              <span class="ach-bar-label">${escapeHtml(c.name)}${c.id === currentCity.id ? ' · 当前' : ''}</span>
              <div class="ach-bar-track"><div class="ach-bar-fill is-mint" style="width:${c.pct}%;"></div></div>
              <span class="ach-bar-val">${c.done}/${c.total}</span>
            </div>
          `
            )
            .join('')}
        </div>
      </div>
    </div>
  `;

  document.getElementById('generateAchievementPosterBtn')?.addEventListener('click', () => {
    onGeneratePoster(stats, kidName);
  });

  openModal('achievementModal');
}
