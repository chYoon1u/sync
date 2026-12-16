// Vite prepends the static file list and a content hash as "shell".
const scope = self.registration.scope
const prefix = 'sync-shell:' + scope + ':'
const cacheName = prefix + shell.revision
const index = new URL('index.html', scope).href
const assets = new Set(shell.assets.map((file) => new URL(file, scope).href))

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName)
    // A partial download must not replace the last working version.
    await cache.addAll([index, ...assets].map((url) => new Request(url, {
      cache: 'reload', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
    })))
    await self.skipWaiting()
  })())
})

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys()
    await Promise.all(keys.filter((key) => key.startsWith(prefix) && key !== cacheName)
      .map((key) => caches.delete(key)))
    await self.clients.claim()
  })())
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return
  // Exact URLs exclude API calls, third-party resources and OAuth/error query strings.
  if (request.mode === 'navigate' && (request.url === scope || request.url === index)) {
    event.respondWith(fetch(request).catch(async (error) => {
      const fallback = await caches.match(index, { cacheName })
      if (!fallback) throw error
      return fallback
    }))
  } else if (assets.has(request.url)) {
    event.respondWith(caches.match(request.url, { cacheName }).then((hit) => hit ?? fetch(request)))
  }
})
