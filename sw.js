/* Photo to Route service worker: cache app shell, network-first for APIs. */
var CACHE = "photo-to-route-v20270101a";
var SHELL = ["./", "index.html", "assets/style.css?v=20270101a", "assets/app.js?v=20270101a", "assets/route3d.js?v=20270101a",
  "assets/favicon.svg", "assets/icons/icon-192.png", "assets/icons/icon-512.png", "assets/icons/icon-maskable-512.png",
  "assets/icons/apple-touch-icon.png",
  "assets/map/maplibre-gl.js", "assets/map/maplibre-gl.css", "manifest.webmanifest"];
self.addEventListener("install", function(e){
  e.waitUntil(caches.open(CACHE).then(function(c){ return c.addAll(SHELL); })
    .then(function(){ return self.skipWaiting(); }));
});
self.addEventListener("activate", function(e){
  e.waitUntil(caches.keys().then(function(keys){
    return Promise.all(keys.filter(function(k){ return k.indexOf("photo-to-route-") === 0 && k !== CACHE; })
      .map(function(k){ return caches.delete(k); }));
  }).then(function(){ return self.clients.claim(); }));
});
self.addEventListener("fetch", function(e){
  var url = new URL(e.request.url);
  if (e.request.method !== "GET") return;
  if (url.origin !== self.location.origin) return; // map/routing APIs: network only
  e.respondWith(
    fetch(e.request).then(function(res){
      var copy = res.clone();
      caches.open(CACHE).then(function(c){ c.put(e.request, copy); });
      return res;
    }).catch(function(){ return caches.match(e.request, {ignoreSearch: true}); })
  );
});
