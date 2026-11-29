const CACHE_NAME = "kurekaki-v3";
const PRECACHE_ASSETS = [
  "./",
  "./index.html",
  "./style.css",
  "./parse.js",
  "./app.js",
  "./pwa-register.js",
  "./manifest.json",
  "./icon.svg",
  "./ocr-setup.html",
  "./gas/Code.gs",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // フォントなど外部はそのまま

  // ネットワーク優先：常に最新を取得し、オフライン時だけキャッシュを使う
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok && url.search === "") {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
        }
        return res;
      })
      .catch(() =>
        caches.match(req, { ignoreSearch: true }).then((cached) => cached || (req.mode === "navigate" ? caches.match("./index.html") : undefined))
      )
  );
});
