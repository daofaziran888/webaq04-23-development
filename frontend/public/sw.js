/**
 * 现场图册离线外壳 Service Worker。
 *
 * 职责只限于「应用外壳可离线打开」：HTML、图册脚本与打包产物采用缓存优先、
 * 网络回填。业务剖面内容不在这里缓存——离线能查到几段完全由已完成的离线交付
 * 回执决定（见 src/atlas），避免浏览器缓存把新版路线偷换成离线答案。
 */
const SW_VERSION = 'atlas-shell-v2'
// 只预缓存生产构建中确定存在的导航文档；带哈希的 JS/CSS 在首次访问时由下方运行时缓存回填。
// 注意：addAll 是原子操作，混入 404 资源会导致整个 Service Worker 安装失败。
const SHELL_URLS = ['/', '/index.html', '/desk.html']

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SW_VERSION).then((cache) => cache.addAll(SHELL_URLS)).then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== SW_VERSION).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return

  // 导航请求：离线时回退到已缓存的对应页面，保证图册能重开。
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone()
          caches.open(SW_VERSION).then((cache) => cache.put(request, copy))
          return response
        })
        .catch(() => caches.match(request).then((hit) => hit || caches.match('/desk.html'))),
    )
    return
  }

  // 静态资产：缓存优先，未命中再走网络并回填。
  event.respondWith(
    caches.match(request).then(
      (hit) =>
        hit ||
        fetch(request).then((response) => {
          if (response.ok) {
            const copy = response.clone()
            caches.open(SW_VERSION).then((cache) => cache.put(request, copy))
          }
          return response
        }),
    ),
  )
})
