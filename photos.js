import {
  escapeHtml,
  getShortName,
  getPhotoRatingMeta,
  highlightKeywordHtml,
} from './utils.js';
import { compressImageFile } from './storage.js';

export function renderPhotoWallView({
  city,
  allPhotos,
  state,
  activePhotoSpotFilter,
  activePhotoRatingFilter,
  activePhotoSort,
  photoSearchKeyword = '',
  onResetFilters,
  onOpenUploadModal,
}) {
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

  const kw = String(photoSearchKeyword || '').trim().toLowerCase();
  if (kw) {
    visiblePhotos = visiblePhotos.filter((p) => {
      const hay = `${p.spotName || ''} ${p.caption || ''} ${p.author || ''} ${p.kidAge || ''} ${p.visitTime || ''} ${p.crowd || ''}`.toLowerCase();
      return hay.includes(kw);
    });
  }

  if (activePhotoSort === 'likes') {
    visiblePhotos.sort((a, b) => {
      const la = (a.likes || 0) + (state.likedPhotoIds.includes(a.id) ? 1 : 0);
      const lb = (b.likes || 0) + (state.likedPhotoIds.includes(b.id) ? 1 : 0);
      return lb - la;
    });
  }

  document.getElementById('photoCountText').innerHTML = `共展示 <strong>${visiblePhotos.length}</strong> 条现场实拍${kw ? `（关键词「${escapeHtml(kw)}」）` : ''}`;

  const grid = document.getElementById('photoWallGrid');
  if (visiblePhotos.length === 0) {
    if (allPhotos.length > 0) {
      const isWarnEmpty = activePhotoRatingFilter === 'warn' && !kw;
      grid.innerHTML = `
        <div class="empty-state" style="grid-column:1 / -1;">
          <div class="empty-icon">${isWarnEmpty ? '🛡️' : '🔎'}</div>
          <h3 class="empty-title">${
            kw
              ? `未找到包含「${escapeHtml(kw)}」的实景评价`
              : isWarnEmpty
              ? `${escapeHtml(city.name)}目前暂无 1-2★ 避雷吐槽`
              : '当前筛选条件下暂无实景照片'
          }</h3>
          <p class="empty-desc">${
            isWarnEmpty
              ? '如果带娃去过某地觉得踩坑、排队过久或设施不佳，欢迎直接打 1-2 星发布避雷提醒，帮同城宝爸宝妈绕坑！'
              : '清空搜索词或切换其他星级/地点标签查看全部实景分享，或者上传你的最新实拍。'
          }</p>
          <div style="display:flex; gap:10px; justify-content:center; flex-wrap:wrap;">
            <button id="resetPhotoFilterBtn" class="btn btn-outline" type="button">↺ 查看全部实景 (${allPhotos.length})</button>
            <button id="emptyPhotoUploadBtn" class="btn btn-mint" type="button">📷 发布实景 / 避雷评价</button>
          </div>
        </div>
      `;
      document.getElementById('resetPhotoFilterBtn')?.addEventListener('click', onResetFilters);
      document.getElementById('emptyPhotoUploadBtn')?.addEventListener('click', () => onOpenUploadModal());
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
    document.getElementById('emptyPhotoUploadBtn')?.addEventListener('click', () => onOpenUploadModal());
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
                📍 ${highlightKeywordHtml(getShortName(post.spotName), kw)}
              </button>
              <span class="spot-rating ${ratingMeta.badgeCls}">${ratingMeta.badgeText}</span>
            </div>

            <p class="photo-caption">${highlightKeywordHtml(post.caption, kw)}</p>
            <div class="photo-tags-row">
              <span class="meta-tag">👶 娃：${escapeHtml(post.kidAge || '亲子出游')}</span>
              ${post.visitTime ? `<span class="meta-tag">🕒 ${escapeHtml(post.visitTime)}</span>` : ''}
              ${post.crowd ? `<span class="meta-tag ${post.crowd === '较热闹' ? 'is-alert' : 'is-free'}">👥 ${escapeHtml(post.crowd)}</span>` : ''}
            </div>

            <div class="photo-meta-foot">
              <span class="author-pill">
                <span class="author-avatar">${escapeHtml(avatarChar)}</span>
                <span>${highlightKeywordHtml(post.author, kw)}</span>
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

export function updateUploadStarPickerUIView(starVal) {
  const n = Math.max(1, Math.min(5, Number(starVal) || 5));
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
  return n;
}

export function renderUploadPreviewsView(pendingUploadImages) {
  const grid = document.getElementById('uploadPreviewGrid');
  if (!grid) return;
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

export async function processSelectedPhotoFiles(fileList, pendingUploadImages, showToast) {
  const files = Array.from(fileList || []).filter((f) => f.type.startsWith('image/'));
  if (!files.length) return pendingUploadImages;

  const remaining = 4 - pendingUploadImages.length;
  if (remaining <= 0) {
    showToast('单条实景分享最多上传 4 张照片哦');
    return pendingUploadImages;
  }

  const next = [...pendingUploadImages];
  for (const file of files.slice(0, remaining)) {
    try {
      const dataUrl = await compressImageFile(file, 1200, 0.82);
      next.push(dataUrl);
    } catch {
      showToast(`图片 ${file.name} 处理失败，请换一张试试`);
    }
  }
  renderUploadPreviewsView(next);
  return next;
}
