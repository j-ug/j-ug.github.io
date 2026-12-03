const CACHE = "safelink-night-city-3";
const FILES = [
  "index.html", "style.css", "pixel.css", "app.js", "city.js", "routing.js", "map.js", "ui.js", "tools.js",
  "assets/logo.svg", "assets/nunito.woff2", "assets/pixelify.woff2", "assets/maplibre.js", "assets/maplibre.css",
  "data/central.json", "data/woraiyur.json", "data/manapparai.json", "data/srirangam.json",
  "data/thillai.json", "data/tamil-nadu.json", "data/landmarks.json", "data/route.wasm"
];
const asset = name => new URL(name, self.registration.scope).href;
const known = new Set(FILES.map(asset));

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const shell = await fetch(asset("index.html"), {cache:"reload"});
    if (!shell.ok || !((await shell.clone().text()).includes("<title>SafeLink Night City"))) {
      throw Error("SafeLink offline shell is unavailable.");
    }
    await cache.put(asset("index.html"),shell);
    await cache.addAll(FILES.slice(1).map(name => new Request(asset(name),{cache:"reload"})));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith("safelink-night-city-") && key !== CACHE) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.mode === "navigate" && [self.registration.scope,asset("index.html")].includes(url.origin + url.pathname)) {
    event.respondWith(fetch(request).catch(async () =>
      (await (await caches.open(CACHE)).match(asset("index.html"))) || Response.error()
    ));
    return;
  }
  const cacheKey = url.search === "?v=3" ? url.origin + url.pathname : url.href;
  if (known.has(cacheKey) && request.mode !== "navigate") {
    event.respondWith((async () => (await (await caches.open(CACHE)).match(cacheKey)) || fetch(request))());
  }
});
