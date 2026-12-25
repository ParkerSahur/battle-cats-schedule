/* Keeps a copy of the site, so it still opens without internet. Registered in app.js.
 *
 * Site files and data: always the newest from the network, and the saved copy only when offline.
 * So a new version of the site is never held back, and nothing here needs changing when files do.
 * data/cat-stats.json is big, so it is saved the first time Cat Stats is opened, not before.
 * Cat pictures never change, so a saved one is used straight away.
 */
"use strict";

const SITE = "bc-site-v1";
const ICONS = "bc-icons-v1";
const ICON_URL = "https://raw.githubusercontent.com/battlecatsinfo/img/";
// Saved on the first visit. Everything else is saved when it is first used.
const APP = [
  "./", "style.css", "app.js", "tracker.js", "cat-stats.js", "painted.js",
  "seed-engine.js", "seed-seeker-worker.js", "cat-stats-engine.js", "data/gacha.json",
];

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(caches.open(SITE).then((cache) => cache.addAll(APP)));
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith("bc-") && name !== SITE && name !== ICONS) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

async function networkFirst(event) {
  const { request } = event;
  const cache = await caches.open(SITE);
  try {
    const response = await fetch(request);
    if (response.status === 200) event.waitUntil(cache.put(request, response.clone()));
    return response;
  } catch (error) {
    const saved = await cache.match(request, { ignoreSearch: true });
    if (saved) return saved;
    throw error;
  }
}

async function savedFirst(event) {
  const cache = await caches.open(ICONS);
  const saved = await cache.match(event.request);
  if (saved) return saved;
  const response = await fetch(event.request);
  if (response.ok) event.waitUntil(cache.put(event.request, response.clone()));
  return response;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  if (new URL(request.url).origin === location.origin) event.respondWith(networkFirst(event));
  else if (request.url.startsWith(ICON_URL)) event.respondWith(savedFirst(event));
});
