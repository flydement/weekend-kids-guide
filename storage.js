/**
 * 本地持久化与图片存储引擎（v4.0）
 * - localStorage: 收藏夹、已去过足迹、行前打包勾选与自定义物品、周末行程与备注、
 *                 对比列表、实景留言与昵称、点赞、自定义城市与地点
 * - IndexedDB: 用户发布的实景照片帖（支持多图高清压缩保存，突破 localStorage 5MB 限制）
 */

const LS_KEY = 'weekend_kids_guide_v1';
const DB_NAME = 'WeekendKidsGuideDB';
const DB_VERSION = 1;
const STORE_PHOTOS = 'user_photos';

const BUILTIN_CITY_IDS = [
  'shenzhen',
  'guangzhou',
  'hongkong',
  'zhuhai',
  'dongguan',
  'huizhou',
  'shanghai',
  'hangzhou',
  'beijing',
  'chengdu',
  'nanjing',
  'suzhou',
];

const DEFAULT_STATE = {
  currentCityId: 'shenzhen',
  savedSpotIds: ['sz-bay-park', 'sz-happy-harbor'],
  visitedSpotIds: ['sz-bay-park'],
  recentSpotIds: [],
  searchHistory: [],
  kidProfile: {
    nickname: '',
    ageGroup: 'all',
    needsStroller: false,
    preferFree: false,
  },
  packingChecks: {},
  customPackingItems: {},
  weekendPackingChecks: {},
  photoComments: {},
  weekendPlan: {
    saturday: ['sz-bay-park'],
    sunday: ['sz-science-new'],
  },
  planNotes: {},
  planSlots: {},
  compareSpotIds: [],
  userNickname: '',
  likedPhotoIds: [],
  customCities: [],
  customSpots: [],
  activatedCityIds: [...BUILTIN_CITY_IDS],
};

const VALID_KID_AGES = new Set(['all', '0-1', '1-3', '3-6', '6-12']);

function dedupeStringIds(arr, limit = Infinity) {
  if (!Array.isArray(arr)) return [];
  const seen = new Set();
  const out = [];
  for (const item of arr) {
    if (typeof item === 'string' && item.trim() && !seen.has(item.trim())) {
      const clean = item.trim();
      seen.add(clean);
      out.push(clean);
      if (out.length >= limit) break;
    }
  }
  return out;
}

function sanitizeKidProfile(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    nickname: typeof src.nickname === 'string' ? src.nickname.trim().slice(0, 16) : '',
    ageGroup: VALID_KID_AGES.has(src.ageGroup) ? src.ageGroup : 'all',
    needsStroller: Boolean(src.needsStroller),
    preferFree: Boolean(src.preferFree),
  };
}

function sanitizeState(src) {
  const base = structuredClone(DEFAULT_STATE);
  if (!src || typeof src !== 'object') return base;
  return {
    ...base,
    ...src,
    currentCityId:
      typeof src?.currentCityId === 'string' && src.currentCityId.trim()
        ? src.currentCityId.trim()
        : base.currentCityId,
    weekendPlan: {
      saturday: dedupeStringIds(src?.weekendPlan?.saturday),
      sunday: dedupeStringIds(src?.weekendPlan?.sunday),
    },
    savedSpotIds: dedupeStringIds(src?.savedSpotIds),
    visitedSpotIds: dedupeStringIds(src?.visitedSpotIds),
    recentSpotIds: dedupeStringIds(src?.recentSpotIds, 6),
    searchHistory: dedupeStringIds(src?.searchHistory, 6),
    kidProfile: sanitizeKidProfile(src?.kidProfile),
    packingChecks:
      src?.packingChecks && typeof src.packingChecks === 'object' ? src.packingChecks : {},
    customPackingItems:
      src?.customPackingItems && typeof src.customPackingItems === 'object'
        ? src.customPackingItems
        : {},
    weekendPackingChecks:
      src?.weekendPackingChecks && typeof src.weekendPackingChecks === 'object'
        ? src.weekendPackingChecks
        : {},
    photoComments:
      src?.photoComments && typeof src.photoComments === 'object' ? src.photoComments : {},
    planNotes: src?.planNotes && typeof src.planNotes === 'object' ? src.planNotes : {},
    planSlots: src?.planSlots && typeof src.planSlots === 'object' ? src.planSlots : {},
    compareSpotIds: dedupeStringIds(src?.compareSpotIds, 3),
    userNickname: typeof src?.userNickname === 'string' ? src.userNickname : '',
    likedPhotoIds: dedupeStringIds(src?.likedPhotoIds),
    customCities: Array.isArray(src?.customCities) ? src.customCities : [],
    customSpots: Array.isArray(src?.customSpots) ? src.customSpots : [],
    activatedCityIds: Array.isArray(src?.activatedCityIds)
      ? Array.from(new Set([...BUILTIN_CITY_IDS, ...src.activatedCityIds]))
      : [...BUILTIN_CITY_IDS],
  };
}

export function loadState() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return structuredClone(DEFAULT_STATE);
    return sanitizeState(JSON.parse(raw));
  } catch {
    return structuredClone(DEFAULT_STATE);
  }
}

export function saveState(state) {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(state));
    return true;
  } catch (err) {
    console.warn('localStorage 保存失败:', err);
    return false;
  }
}

let dbPromise = null;

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      dbPromise = null;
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
    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => {
        dbPromise = null;
      };
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error);
    };
  });
  return dbPromise;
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
    const useObjectUrl = typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function';
    const objectUrl = useObjectUrl ? URL.createObjectURL(file) : null;
    const cleanup = () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };

    const decodeAndCompress = (src) => {
      const img = new Image();
      img.onerror = () => {
        cleanup();
        reject(new Error('图片解码失败'));
      };
      img.onload = () => {
        try {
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
        } catch (err) {
          reject(err);
        } finally {
          cleanup();
        }
      };
      img.src = src;
    };

    if (objectUrl) {
      decodeAndCompress(objectUrl);
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.onload = () => decodeAndCompress(reader.result);
    reader.readAsDataURL(file);
  });
}

/**
 * 编码分享链接（支持分享单个地点、收藏清单、或周六+周日完整两日行程）
 */
export function buildShareUrl({ spotId, spotIds, satIds, sunIds, cityId }) {
  const url = new URL(window.location.href);
  url.hash = '';
  url.search = '';
  if (cityId) url.searchParams.set('city', cityId);
  if (spotId) {
    url.searchParams.set('spot', spotId);
  } else if (
    (Array.isArray(satIds) && satIds.length > 0) ||
    (Array.isArray(sunIds) && sunIds.length > 0)
  ) {
    if (Array.isArray(satIds) && satIds.length > 0) {
      url.searchParams.set('sat', satIds.slice(0, 8).join(','));
    }
    if (Array.isArray(sunIds) && sunIds.length > 0) {
      url.searchParams.set('sun', sunIds.slice(0, 8).join(','));
    }
  } else if (Array.isArray(spotIds) && spotIds.length > 0) {
    url.searchParams.set('list', spotIds.slice(0, 12).join(','));
  }
  return url.toString();
}

/**
 * 批量恢复备份中的用户实景照片（写入 IndexedDB，降级至 localStorage）
 */
export async function restoreUserPhotos(photos) {
  if (!Array.isArray(photos) || photos.length === 0) return 0;
  const validPhotos = photos.filter(
    (p) => p && typeof p === 'object' && typeof p.id === 'string' && Array.isArray(p.images) && p.images.length > 0
  );
  if (!validPhotos.length) return 0;
  try {
    const db = await openDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_PHOTOS, 'readwrite');
      const store = tx.objectStore(STORE_PHOTOS);
      for (const photo of validPhotos) {
        store.put(photo);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    return validPhotos.length;
  } catch {
    const existing = await getAllUserPhotos();
    const byId = new Map(existing.map((p) => [p.id, p]));
    for (const photo of validPhotos) {
      byId.set(photo.id, photo);
    }
    const merged = Array.from(byId.values()).slice(0, 12);
    localStorage.setItem(`${LS_KEY}_photos`, JSON.stringify(merged));
    return validPhotos.length;
  }
}

/**
 * 导出用户本地遛娃档案 JSON v5（收藏、足迹、宝宝档案、行程、备注、装备、自定义城市与地点、实景照片）
 */
export function exportBackupJson(state, userPhotos = []) {
  const payload = {
    app: 'weekend-kids-guide',
    version: 5,
    exportedAt: new Date().toISOString(),
    data: state,
    photos: Array.isArray(userPhotos) ? userPhotos : [],
  };
  return JSON.stringify(payload, null, 2);
}

/**
 * 解析并安全恢复导入的 JSON 备份（兼容 v2 / v3 / v4 / v5，返回 { state, photos }）
 */
export function parseBackupJson(rawText) {
  const parsed = JSON.parse(rawText);
  const src = parsed?.data && typeof parsed.data === 'object' ? parsed.data : parsed;
  if (!src || typeof src !== 'object') {
    throw new Error('备份文件格式不正确');
  }
  const photos = Array.isArray(parsed?.photos) ? parsed.photos : [];
  return {
    state: sanitizeState(src),
    photos,
  };
}
