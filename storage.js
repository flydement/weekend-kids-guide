/**
 * 本地持久化与图片存储引擎
 * - localStorage: 收藏夹、周末行程、点赞状态、自定义城市、自定义地点
 * - IndexedDB: 用户发布的实景照片帖（支持多图高清压缩保存，突破 localStorage 5MB 限制）
 */

const LS_KEY = 'weekend_kids_guide_v1';
const DB_NAME = 'WeekendKidsGuideDB';
const DB_VERSION = 1;
const STORE_PHOTOS = 'user_photos';

const DEFAULT_STATE = {
  currentCityId: 'shenzhen',
  savedSpotIds: ['sz-bay-park', 'sz-happy-harbor'],
  weekendPlan: {
    saturday: ['sz-bay-park'],
    sunday: ['sz-science-new'],
  },
  likedPhotoIds: [],
  customCities: [],
  customSpots: [],
  activatedCityIds: ['shenzhen'],
};

export function loadState() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return structuredClone(DEFAULT_STATE);
    const parsed = JSON.parse(raw);
    return {
      ...structuredClone(DEFAULT_STATE),
      ...parsed,
      weekendPlan: {
        saturday: Array.isArray(parsed?.weekendPlan?.saturday) ? parsed.weekendPlan.saturday : [],
        sunday: Array.isArray(parsed?.weekendPlan?.sunday) ? parsed.weekendPlan.sunday : [],
      },
      savedSpotIds: Array.isArray(parsed?.savedSpotIds) ? parsed.savedSpotIds : [],
      likedPhotoIds: Array.isArray(parsed?.likedPhotoIds) ? parsed.likedPhotoIds : [],
      customCities: Array.isArray(parsed?.customCities) ? parsed.customCities : [],
      customSpots: Array.isArray(parsed?.customSpots) ? parsed.customSpots : [],
      activatedCityIds: Array.isArray(parsed?.activatedCityIds)
        ? Array.from(new Set(['shenzhen', ...parsed.activatedCityIds]))
        : ['shenzhen'],
    };
  } catch {
    return structuredClone(DEFAULT_STATE);
  }
}

export function saveState(state) {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(state));
  } catch (err) {
    console.warn('localStorage 保存失败:', err);
  }
}

function openDB() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(STORE_PHOTOS)) {
        const store = db.createObjectStore(STORE_PHOTOS, { keyPath: 'id' });
        store.createIndex('createdAt', 'createdAt', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function getAllUserPhotos() {
  try {
    const db = await openDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_PHOTOS, 'readonly');
      const req = tx.objectStore(STORE_PHOTOS).getAll();
      req.onsuccess = () => {
        const list = req.result || [];
        list.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
        resolve(list);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    try {
      const fallback = JSON.parse(localStorage.getItem(`${LS_KEY}_photos`) || '[]');
      return Array.isArray(fallback) ? fallback : [];
    } catch {
      return [];
    }
  }
}

export async function saveUserPhoto(photoPost) {
  try {
    const db = await openDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_PHOTOS, 'readwrite');
      tx.objectStore(STORE_PHOTOS).put(photoPost);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    const list = await getAllUserPhotos();
    const updated = [photoPost, ...list.filter((p) => p.id !== photoPost.id)];
    localStorage.setItem(`${LS_KEY}_photos`, JSON.stringify(updated.slice(0, 12)));
  }
}

export async function deleteUserPhoto(photoId) {
  try {
    const db = await openDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_PHOTOS, 'readwrite');
      tx.objectStore(STORE_PHOTOS).delete(photoId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    const list = await getAllUserPhotos();
    localStorage.setItem(
      `${LS_KEY}_photos`,
      JSON.stringify(list.filter((p) => p.id !== photoId))
    );
  }
}

/**
 * 将用户选择的本地照片压缩为适配移动与桌面端的清晰 JPEG DataURL
 */
export function compressImageFile(file, maxSide = 1200, quality = 0.82) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('图片解码失败'));
      img.onload = () => {
        let { width, height } = img;
        if (width > maxSide || height > maxSide) {
          if (width >= height) {
            height = Math.round((height * maxSide) / width);
            width = maxSide;
          } else {
            width = Math.round((width * maxSide) / height);
            height = maxSide;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

/**
 * 编码分享链接（支持分享单个地点或整个周末收藏清单）
 */
export function buildShareUrl({ spotId, spotIds, cityId }) {
  const url = new URL(window.location.href);
  url.hash = '';
  url.search = '';
  if (cityId) url.searchParams.set('city', cityId);
  if (spotId) {
    url.searchParams.set('spot', spotId);
  } else if (Array.isArray(spotIds) && spotIds.length > 0) {
    url.searchParams.set('list', spotIds.slice(0, 12).join(','));
  }
  return url.toString();
}
