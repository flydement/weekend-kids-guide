import {
  getShortPrice,
  getShortName,
  getPhotoRatingMeta,
  calcDayRouteKm,
  estimateWeekendBudget,
} from './utils.js';
import { buildShareUrl } from './storage.js';
import {
  generateSpotPoster,
  generateListPoster,
  generatePhotoCardPoster,
  generateWeekendPlanPoster,
  generateAchievementPoster,
} from './poster.js';

export function buildSpotWechatText(spot, cityName, shareUrl) {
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

export function buildListWechatText(spots, cityName, shareUrl) {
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

export function buildWeekendPlanWechatText(
  satSpots,
  sunSpots,
  packingItems,
  cityName,
  shareUrl,
  { planNotes = {}, getPlanSlotMeta } = {}
) {
  const fmt = (list) =>
    list.length
      ? list
          .map((s, i) => {
            const slotPrefix = typeof getPlanSlotMeta === 'function' ? getPlanSlotMeta(s.id).short : '';
            const note = planNotes?.[s.id] ? `（📝 ${planNotes[s.id]}）` : '';
            return `  ${i + 1}. ${slotPrefix}${s.name}【${s.district} · ${getShortPrice(s)}】${note}`;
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

export function createShareController({
  getState,
  getUserPhotos,
  getAllCities,
  getCurrentCity,
  getAllSpots,
  getSpotById,
  getPhotosForSpot,
  getPhotoPostById,
  getPlanSlotMeta,
  getMergedWeekendPackingItems,
  categories,
  renderAchievementModalView,
  openModal,
  showToast,
  setSharePayload,
}) {
  let isGeneratingPoster = false;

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

  function presentShareModal({ title, posterDataUrl, filename, text, url }) {
    setSharePayload({ text, url, title });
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
    const state = getState();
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
    const text = buildWeekendPlanWechatText(satSpots, sunSpots, packing, city.name, shareUrl, {
      planNotes: state.planNotes || {},
      getPlanSlotMeta,
    });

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
          planSlots: state.planSlots || {},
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

  function openAchievementModal() {
    const state = getState();
    const city = getCurrentCity();
    renderAchievementModalView({
      state,
      currentCity: city,
      allCities: getAllCities(),
      allSpots: getAllSpots(),
      userPhotos: getUserPhotos(),
      categories,
      openModal,
      onGeneratePoster: async (stats) => {
        const kidName = state.kidProfile?.nickname || '我们家';
        await runWithPosterGuard('正在生成亲子遛娃成就战报海报…', async () => {
          const dataUrl = await generateAchievementPoster(stats, kidName, city.name);
          const unlockedNames = stats.badges
            .filter((b) => b.unlocked)
            .map((b) => `${b.icon}${b.title}`)
            .join('、');
          const text = `🏆 【${kidName}的亲子遛娃成就战报】\n已解锁 ${stats.unlockedCount}/${stats.badges.length} 枚徽章（${stats.rankTitle}）！累计打卡 ${stats.visitedCount} 处遛娃地、收藏 ${stats.savedCount} 处、晒出 ${stats.photoCount} 条真实攻略${unlockedNames ? `。已获徽章：${unlockedNames}` : ''}`;
          presentShareModal({
            title: `🏆 分享「${kidName}的亲子遛娃成就战报」`,
            posterDataUrl: dataUrl,
            filename: `${kidName}-亲子遛娃成就战报.png`,
            text,
            url: buildShareUrl({ cityId: city.id }),
          });
        });
      },
    });
  }

  return {
    runWithPosterGuard,
    presentShareModal,
    openShareSpotModal,
    openSharePhotoModal,
    openShareListModal,
    openShareWeekendPlanModal,
    openAchievementModal,
  };
}
