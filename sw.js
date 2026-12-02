// Offline support: the app shell is cached when the service worker
// installs, and every same-origin request goes network-first (so a
// deploy is picked up right away) with the cache as the fallback when
// there's no connection. Bump CACHE to drop everything cached before.
var CACHE = 'tba-v7';
var CORE = [
  "404.html",
  "abuse.html",
  "whatsnew.html",
  "about.html",
  "admin-announcements.html",
  "admin-contracts.html",
  "admin-reports.html",
  "admin-system.html",
  "admin-signin.html",
  "admin-user.html",
  "admin-users.html",
  "admin-verifications.html",
  "admin.html",
  "announcements.html",
  "businesses.html",
  "calendar.html",
  "help.html",
  "home.html",
  "index.html",
  "influencers.html",
  "login.html",
  "messaging.html",
  "network.html",
  "privacy.html",
  "profile.html",
  "search.html",
  "settings.html",
  "signup.html",
  "terms.html",
  "videos.html",
  "assets/about.css",
  "assets/admin-contracts.css",
  "assets/admin-system.css",
  "assets/admin.css",
  "assets/calendar.css",
  "assets/home.css",
  "assets/landing.css",
  "assets/messaging.css",
  "assets/network.css",
  "assets/profile.css",
  "assets/settings.css",
  "assets/signin.css",
  "assets/videos.css",
  "assets/bg/business.svg",
  "assets/bg/creator.svg",
  "assets/bg/landing.svg",
  "assets/bg/signup.svg",
  "assets/users-data.js",
  "assets/auth.js",
  "assets/features.js",
  "assets/extras.js",
  "assets/whatsnew.js",
  "assets/icon-192.png",
  "manifest.webmanifest"
];

self.addEventListener('install', function (event) {
  event.waitUntil(caches.open(CACHE).then(function (cache) {
    // Anything the server marks no-store (signed-in pages, the API) is never kept.
    return Promise.all(CORE.map(function (u) {
      return fetch(u, { credentials: 'same-origin' }).then(function (res) {
        if (res && res.ok && !/no-store/i.test(res.headers.get('Cache-Control') || '')) return cache.put(u, res);
      }).catch(function () {});
    }));
  }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (event) {
  var req = event.request;
  var url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin || url.pathname.indexOf('/api/') === 0) return;

  event.respondWith(
    fetch(req).then(function (res) {
      if (res && res.ok && !/no-store/i.test(res.headers.get('Cache-Control') || '')) {
        var copy = res.clone();
        caches.open(CACHE).then(function (cache) { cache.put(req, copy); });
      }
      return res;
    }).catch(function () {
      return caches.match(req).then(function (hit) {
        if (hit) return hit;
        if (req.mode === 'navigate') return caches.match('index.html');
        return Response.error();
      });
    })
  );
});


// Push notifications: a short heads-up from the server (never message text). Tapping it opens the site.
self.addEventListener('push', function (event) {
  var data = {};
  try { data = event.data ? event.data.json() : {}; } catch (e) { data = {}; }
  var url = typeof data.url === 'string' && /^\/[A-Za-z0-9_.\-?=&#%\/]*$/.test(data.url) ? data.url : '/home.html';
  event.waitUntil(self.registration.showNotification(String(data.title || 'THE INTROductory').slice(0, 80), {
    body: String(data.body || '').slice(0, 140), tag: String(data.tag || 'tba').slice(0, 40), icon: 'assets/icon-192.png', badge: 'assets/icon-192.png', data: { url: url }
  }));
});
self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  var target = new URL((event.notification.data && event.notification.data.url) || '/home.html', self.location.origin).href;
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
    for (var i = 0; i < list.length; i++) { if (list[i].url === target && 'focus' in list[i]) return list[i].focus(); }
    return self.clients.openWindow(target);
  }));
});
