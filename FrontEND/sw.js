/******************************************************
 * MasterCAL Pro — Service Worker
 *
 * Strategy:
 *   - App shell (html/css/js/icons/manifest):
 *     cache-first, so the app opens instantly and even offline.
 *   - API calls to Apps Script (script.google.com):
 *     never cached — always network, because the Sheet does
 *     the live calculation.
 *
 * Bump CACHE_VERSION whenever any shell file changes so users
 * pick up the new version.
 ******************************************************/

const CACHE_VERSION = "mastercal-v217";

const SHELL = [
  "./",
  "./index.html",
  "./styles.css",
  "./app.js",
  "./manifest.json",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
  "./icons/apple-touch-icon.png",
  "./icons/favicon-32.png"
];


/* Install: pre-cache the shell (ignore any single miss so install never fails).
   cache: "reload" skips the browser's own HTTP cache, so a new version never caches the OLD files. */
self.addEventListener("install", function (event) {
  event.waitUntil(
    caches.open(CACHE_VERSION).then(function (cache) {
      return Promise.all(SHELL.map(function (url) {
        return fetch(new Request(url, { cache: "reload" }))
          .then(function (res) { if (res && res.ok) return cache.put(url, res); })
          .catch(function () { /* skip a missing file */ });
      }));
    })
  );
  self.skipWaiting();
});


/* Activate: drop old caches. */
self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(
        keys
          .filter(function (k) { return k !== CACHE_VERSION; })
          .map(function (k) { return caches.delete(k); })
      );
    })
  );
  self.clients.claim();
});


/* Fetch. */
self.addEventListener("fetch", function (event) {

  const url = new URL(event.request.url);

  /* Never cache the Apps Script API — always network. */
  if (url.hostname.indexOf("script.google.com") !== -1 ||
      url.hostname.indexOf("googleusercontent.com") !== -1) {
    return;
  }

  /* The Standalone app (/MasterCAL/standalone/) has its own service worker: never answer for it here
     (this worker's scope covers that folder too, and its offline fallback would open the OLD MasterCAL page
     inside the Standalone app). */
  if (url.pathname.indexOf("/standalone/") !== -1 || /\/standalone$/.test(url.pathname)) return;

  /* the riyasewana helper script: always from the network (Tampermonkey installs / updates it from here) */
  if (/\.user\.js$/.test(url.pathname)) return;

  /* Only GET requests are cacheable. */
  if (event.request.method !== "GET") return;

  /* Shell: cache-first, fall back to network, then index for navigations. */
  event.respondWith(
    /* ignoreSearch: index.html loads "app.js?v=NN" but the shell is stored as "app.js" */
    caches.open(CACHE_VERSION).then(function (cache) {   /* only this app's own cache (not the Standalone app's) */
      return cache.match(event.request, { ignoreSearch: true }).then(function (cached) {
        if (cached) return cached;
        return fetch(event.request).catch(function () {
          return event.request.mode === "navigate" ? cache.match("./index.html") : Response.error();
        });
      });
    })
  );
});
