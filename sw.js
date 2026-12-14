/**
 * 周末去哪里遛娃 PWA Service Worker (v6.0)
 * - HTML 导航请求：Network-First，离线时忽略查询参数回退到 index.html（分享链接离线可开）
 * - JS / CSS / JSON：Network-First（联网优先拿最新，离线自动回退缓存）
 * - 本地图片资源（assets/）：Cache-First（秒开并支持地下车库/郊野公园弱网浏览）
 */
const CACHE_NAME = 'weekend-kids-guide-v7.0';
const APP_SHELL = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './utils.js',
  './ics.js',
  './map.js',
  './compare.js',
  './stats.js',
  './detail.js',
  './photos.js',
  './share.js',
  './command.js',
  './data.js',
  './data_bayarea.js',
  './storage.js',
  './poster.js',
  './manifest.json',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .catch(() => {})
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // 页面导航请求：Network-First，离线时支持带 ?city=&spot= 参数的分享链接正常打开
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((res) => {
          if (res && res.ok && res.type === 'basic') {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put('./index.html', copy));
          }
          return res;
        })
        .catch(() =>
          caches
            .match(request, { ignoreSearch: true })
            .then((cached) => cached || caches.match('./index.html'))
        )
    );
    return;
  }

  // 静态图片资源走 Cache-First
  if (url.pathname.includes('/assets/') || request.destination === 'image') {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request)
          .then((res) => {
            if (res && res.ok && res.type === 'basic') {
              const copy = res.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
            }
            return res;
          })
          .catch(() => cached);
      })
    );
    return;
  }

  // 脚本、样式与配置走 Network-First，保证 GitHub Pages 发布后立刻生效
  event.respondWith(
    fetch(request)
      .then((res) => {
        if (res && res.ok && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        }
        return res;
      })
      .catch(() => caches.match(request))
  );
});
