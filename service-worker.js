
    // Service Worker with Smart Update Detection
    // Ensures website changes are immediately reflected in the installed app
    // Strategy: Network-first for HTML/manifest, Cache-first for other assets

    const CACHE_NAME = 'veloce-v1'
    const HOSTNAME_WHITELIST = [
        self.location.hostname,
        'fonts.gstatic.com',
        'fonts.googleapis.com',
        'cdnjs.cloudflare.com'
    ]

    const ASSETS_TO_CACHE = [
        '/',
        '/index.html',
        '/manifest.json'
    ]

    // Files that should ALWAYS check network first (to detect updates immediately)
    const NETWORK_PRIORITY = ['/index.html', '/manifest.json']

    // The Util Function to hack URLs of intercepted requests
    const getFixedUrl = (req) => {
        var now = Date.now()
        var url = new URL(req.url)

        // 1. fixed http URL
        // Just keep syncing with location.protocol
        // fetch(httpURL) belongs to active mixed content.
        // And fetch(httpRequest) is not supported yet.
        url.protocol = self.location.protocol

        // 2. add query for caching-busting.
        // Github Pages served with Cache-Control: max-age=600
        // max-age on mutable content is error-prone, with SW life of bugs can even extend.
        // Until cache mode of Fetch API landed, we have to workaround cache-busting with query string.
        // Cache-Control-Bug: https://bugs.chromium.org/p/chromium/issues/detail?id=453190
        if (url.hostname === self.location.hostname) {
            url.search += (url.search ? '&' : '?') + 'cache-bust=' + now
        }
        return url.href
    }

    /**
     *  @Lifecycle Install
     *  Pre-cache essential assets
     */
    self.addEventListener('install', event => {
      event.waitUntil(
        caches.open(CACHE_NAME)
          .then(cache => {
            return cache.addAll(ASSETS_TO_CACHE)
          })
          .then(() => self.skipWaiting())
      )
    })

    /**
     *  @Lifecycle Activate
     *  New one activated when old isnt being used.
     *  Clean up old caches and claim clients immediately for faster updates
     */
    self.addEventListener('activate', event => {
      event.waitUntil(
        caches.keys()
          .then(cacheNames => {
            return Promise.all(
              cacheNames.map(cacheName => {
                if (cacheName !== CACHE_NAME) {
                  console.log('Veloce: Cleaning old cache version')
                  return caches.delete(cacheName)
                }
              })
            )
          })
          .then(() => {
            console.log('Veloce: Service Worker activated')
            return self.clients.claim()
          })
      )
    })

    /**
     *  @Functional Fetch
     *  All network requests are being intercepted here.
     *
     *  void respondWith(Promise<Response> r)
     */
    self.addEventListener('fetch', event => {
      const url = new URL(event.request.url)
      const isOwnHost = url.hostname === self.location.hostname
      const isWhitelisted = HOSTNAME_WHITELIST.indexOf(url.hostname) > -1
      const isNetworkPriority = NETWORK_PRIORITY.some(path => url.pathname.includes(path))

      if (isWhitelisted || isOwnHost) {
        // For HTML/manifest: NETWORK FIRST to detect website updates immediately
        if (isNetworkPriority && isOwnHost) {
          event.respondWith(
            fetch(event.request, { cache: 'no-store' })
              .then(response => {
                if (response && response.ok) {
                  const responseClone = response.clone()
                  caches.open(CACHE_NAME).then(cache => {
                    cache.put(event.request, responseClone)
                  })
                }
                return response
              })
              .catch(_ => {
                return caches.match(event.request)
                  .then(cachedResponse => cachedResponse || caches.match('/index.html'))
              })
          )
        }
        // For other assets: Cache first
        else {
          const cached = caches.match(event.request)
          const fixedUrl = getFixedUrl(event.request)
          const fetched = fetch(fixedUrl, { cache: 'no-store' })
          const fetchedCopy = fetched.then(resp => resp.clone())

          event.respondWith(
            Promise.race([fetched.catch(_ => cached), cached])
              .then(resp => resp || fetched)
              .catch(_ => caches.match('/index.html'))
          )

          event.waitUntil(
            Promise.all([fetchedCopy, caches.open(CACHE_NAME)])
              .then(([response, cache]) => response && response.ok && cache.put(event.request, response))
              .catch(_ => { })
          )
        }
      }
    })
