/* Photo to Route — 3D landscape view (Relive-style) + video export.
   Lazy-loaded only when the user opens the 3D view. MapLibre GL JS is
   self-hosted under assets/map/. Map tiles: OpenFreeMap (OpenStreetMap
   data). Terrain: AWS Terrain Tiles (terrarium DEM). Route geometry:
   OSRM / FOSSGIS routing. Coordinates leave the device only after the
   user taps the 3D view button. */
(function(){
"use strict";
var STR = {
  zh: {
    viewMap: "地圖預覽", view3d: "3D 地貌",
    play: "▶ 播放飛行路線", pause: "⏸ 暫停", replay: "↺ 再播一次",
    exportVideo: "匯出影片", recording: "錄影中…請等飛行完成",
    preparing: "載入 3D 地貌中…", routeFallback: "搵唔到道路路線，顯示直線連接",
    needStops: "揀咗有 GPS 位置嘅相之後，就可以睇 3D 地貌路線。",
    dist: function(d){ return "路線長約 " + d; },
    ascent: function(a,d){ return "總爬升約 " + a + " 米 · 總下降約 " + d + " 米"; },
    elevTitle: "海拔剖面",
    note: "3D 地貌只會喺你撳開嗰陣先載入；座標會傳送俾地圖／路線服務（OpenFreeMap、AWS 地形、OSRM）嚟畫地圖同路線，相片本身唔會上載。",
    videoDone: "影片已準備好 ✓", videoFail: "呢個瀏覽器唔支援錄影匯出。",
    attribution: "© OpenStreetMap contributors · OpenFreeMap · Terrain: AWS Terrain Tiles",
    camNorth: "北向上", camFollow: "跟隨鏡頭", vfmtLand: "橫向影片", vfmtVert: "直向 9:16",
    videoTitle: "影片加標題／日期", cancelRec: "取消錄影", recCancelled: "已取消錄影。",
    elevSeek: "拖海拔剖面跳去嗰一點"
  },
  en: {
    viewMap: "Map preview", view3d: "3D landscape",
    play: "▶ Play flythrough", pause: "⏸ Pause", replay: "↺ Play again",
    exportVideo: "Export video", recording: "Recording… wait for the flythrough to finish",
    preparing: "Loading 3D landscape…", routeFallback: "No road route found — showing straight lines",
    needStops: "Pick photos with GPS locations to see the route in 3D landscape.",
    dist: function(d){ return "Route about " + d; },
    ascent: function(a,d){ return "Total ascent about " + a + " m · descent about " + d + " m"; },
    elevTitle: "Elevation profile",
    note: "The 3D landscape loads only when you open it; coordinates are sent to map/routing services (OpenFreeMap, AWS terrain, OSRM) to draw the map and route. Photos themselves are never uploaded.",
    videoDone: "Video ready ✓", videoFail: "This browser does not support video export recording.",
    attribution: "© OpenStreetMap contributors · OpenFreeMap · Terrain: AWS Terrain Tiles",
    camNorth: "North-up", camFollow: "Follow camera", vfmtLand: "Landscape video", vfmtVert: "Vertical 9:16",
    videoTitle: "Title/date overlay", cancelRec: "Cancel recording", recCancelled: "Recording cancelled.",
    elevSeek: "Drag the elevation profile to seek"
  }
};
function lang(){ return document.documentElement.lang === "en" ? "en" : "zh"; }
function t(k){ return STR[lang()][k]; }
function $(id){ return document.getElementById(id); }

var map = null, mapReady = false, assetsLoading = false;
var routeCoords = [], routeDistKm = 0, markers = [];
var playing = false, playStart = 0, playDur = 16000, playOffset = 0, rafId = null;
var recorder = null, recChunks = [], recording = false;
var currentKey = "";
var speed = 1, cameraMode = "north", videoFmt = "landscape", routeDurationSec = null, elevData = null;
var lastStatus = null, lastElev = null;

function stops(){ return (window.PhotoRoute && window.PhotoRoute.getStops()) || []; }
function mode(){ return (window.PhotoRoute && window.PhotoRoute.getMode()) || "walking"; }
function keyOf(){ return stops().map(function(p){ return p.lat + "," + p.lng; }).join(";") + "|" + mode(); }

function paintLabels(){
  $("viewMapBtn").textContent = t("viewMap");
  $("view3dBtn").textContent = t("view3d");
  $("play3dBtn").textContent = playing ? t("pause") : (playOffset > 0 && playOffset < 1 ? t("play") : (playOffset >= 1 ? t("replay") : t("play")));
  $("exportVideoBtn").textContent = recording ? t("cancelRec") : t("exportVideo");
  $("camNorthBtn").textContent = t("camNorth");
  $("camFollowBtn").textContent = t("camFollow");
  $("vfmtLandBtn").textContent = t("vfmtLand");
  $("vfmtVertBtn").textContent = t("vfmtVert");
  $("videoTitleLabel").textContent = t("videoTitle");
  $("elevCanvas").title = t("elevSeek");
  $("note3d").textContent = t("note");
  $("elevTitle").textContent = t("elevTitle");
  if (mapReady) setLabelLanguage();
  if (lastStatus) $("status3d").textContent = lastStatus();
  if (lastElev) $("elevStats").textContent = t("ascent")(lastElev[0], lastElev[1]);
}
function setStatus3d(fn){ lastStatus = fn; $("status3d").textContent = fn ? fn() : ""; }

function loadAssets(cb){
  if (window.maplibregl) return cb(true);
  if (assetsLoading) return;
  assetsLoading = true;
  var link = document.createElement("link");
  link.rel = "stylesheet"; link.href = "assets/map/maplibre-gl.css";
  document.head.appendChild(link);
  var s = document.createElement("script");
  s.src = "assets/map/maplibre-gl.js";
  s.onload = function(){ assetsLoading = false; cb(!!window.maplibregl); };
  s.onerror = function(){ assetsLoading = false; cb(false); };
  document.head.appendChild(s);
}

function routingUrl(pts){
  var coords = pts.map(function(p){ return p.lng + "," + p.lat; }).join(";");
  var m = mode();
  if (m === "walking") return "https://routing.openstreetmap.de/routed-foot/route/v1/driving/" + coords + "?overview=full&geometries=geojson";
  if (m === "bicycling") return "https://routing.openstreetmap.de/routed-bike/route/v1/driving/" + coords + "?overview=full&geometries=geojson";
  return "https://router.project-osrm.org/route/v1/driving/" + coords + "?overview=full&geometries=geojson";
}

function fetchRoute(pts){
  if (pts.length < 2) return Promise.resolve({coords: pts.map(function(p){ return [p.lng, p.lat]; }), fallback: false});
  return fetch(routingUrl(pts)).then(function(r){ return r.json(); }).then(function(j){
    if (j && j.routes && j.routes[0] && j.routes[0].geometry && j.routes[0].geometry.coordinates.length > 1)
      return {coords: j.routes[0].geometry.coordinates, fallback: false, dist: j.routes[0].distance, duration: j.routes[0].duration};
    throw new Error("no route");
  }).catch(function(){
    return {coords: pts.map(function(p){ return [p.lng, p.lat]; }), fallback: true};
  });
}

function hav(a, b){
  var R = 6371, rad = Math.PI / 180;
  var dLat = (b[1]-a[1])*rad, dLng = (b[0]-a[0])*rad;
  var s = Math.sin(dLat/2)*Math.sin(dLat/2) + Math.cos(a[1]*rad)*Math.cos(b[1]*rad)*Math.sin(dLng/2)*Math.sin(dLng/2);
  return 2 * R * Math.asin(Math.sqrt(s));
}
function lineLength(coords){
  var d = 0; for (var i = 1; i < coords.length; i++) d += hav(coords[i-1], coords[i]);
  return d;
}
function pointAt(coords, frac){
  var total = lineLength(coords), target = total * frac, acc = 0;
  for (var i = 1; i < coords.length; i++){
    var seg = hav(coords[i-1], coords[i]);
    if (acc + seg >= target){
      var f = seg ? (target - acc) / seg : 0;
      return [coords[i-1][0] + (coords[i][0]-coords[i-1][0])*f,
              coords[i-1][1] + (coords[i][1]-coords[i-1][1])*f];
    }
    acc += seg;
  }
  return coords[coords.length - 1];
}
function bearing(a, b){
  var rad = Math.PI / 180;
  var y = Math.sin((b[0]-a[0])*rad) * Math.cos(b[1]*rad);
  var x = Math.cos(a[1]*rad)*Math.sin(b[1]*rad) - Math.sin(a[1]*rad)*Math.cos(b[1]*rad)*Math.cos((b[0]-a[0])*rad);
  return Math.atan2(y, x) / rad;
}

function setLabelLanguage(){
  if (!map || !map.getStyle) return;
  var field = lang() === "en"
    ? ["coalesce", ["get", "name:en"], ["get", "name"]]
    : ["coalesce", ["get", "name:zh-Hant"], ["get", "name:zh"], ["get", "name"]];
  (map.getStyle().layers || []).forEach(function(l){
    if (l.type === "symbol" && l.layout && l.layout["text-field"]){
      try { map.setLayoutProperty(l.id, "text-field", field); } catch(e){}
    }
  });
}

function initMap(){
  var pts = stops();
  var center = pts.length ? [pts[0].lng, pts[0].lat] : [114.17, 22.32];
  map = new window.maplibregl.Map({
    container: "map3d",
    style: "https://tiles.openfreemap.org/styles/liberty",
    center: center, zoom: 12, pitch: 58, bearing: 0,
    canvasContextAttributes: {preserveDrawingBuffer: true},
    attributionControl: {compact: true, customAttribution: t("attribution")}
  });
  map.addControl(new window.maplibregl.NavigationControl({visualizePitch: true}), "top-right");
  map.on("load", function(){
    map.addSource("dem", {
      type: "raster-dem",
      tiles: ["https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"],
      encoding: "terrarium", tileSize: 256, maxzoom: 15
    });
    map.setTerrain({source: "dem", exaggeration: 1.4});
    try {
      map.setSky({"sky-color": "#a8c8ec", "horizon-color": "#eef4fb", "fog-color": "#dfe9f5",
                  "sky-horizon-blend": 0.6, "horizon-fog-blend": 0.6, "fog-ground-blend": 0.4});
    } catch(e){}
    map.addSource("route", {type: "geojson", data: {type: "Feature", geometry: {type: "LineString", coordinates: []}}});
    map.addLayer({id: "route-casing", type: "line", source: "route",
      layout: {"line-cap": "round", "line-join": "round"},
      paint: {"line-color": "#ffffff", "line-width": 7, "line-opacity": 0.9}});
    map.addLayer({id: "route-line", type: "line", source: "route",
      layout: {"line-cap": "round", "line-join": "round"},
      paint: {"line-color": "#e4572e", "line-width": 4}});
    if (!map.hasImage("walker-a")) map.addImage("walker-a", walkerImage(0), {pixelRatio: 2});
    if (!map.hasImage("walker-b")) map.addImage("walker-b", walkerImage(1), {pixelRatio: 2});
    map.addSource("walker", {type: "geojson", data: {type: "Feature", geometry: {type: "Point", coordinates: [0, 0]}}});
    map.addLayer({id: "walker", type: "symbol", source: "walker",
      layout: {"icon-image": "walker-a", "icon-size": 1.1, "icon-allow-overlap": true,
               "icon-ignore-placement": true, "icon-anchor": "bottom"}});
    mapReady = true;
    setLabelLanguage();
    refreshRoute(true);
  });
}


function walkerImage(pose){
  var c = document.createElement("canvas"); c.width = c.height = 96;
  var x = c.getContext("2d");
  var p = new Path2D("M13.5 5.5c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2z" +
    "M9.8 8.9L7 23h2.1l1.8-8 2.1 2v6h2v-7.5l-2.1-2 .6-3C14.8 12 16.8 13 19 13v-2" +
    "c-1.9 0-3.5-1-4.3-2.4l-1-1.6c-.4-.6-1-1-1.7-1-.3 0-.5.1-.8.1l-5.2 2.2v4.7h2v-3.4l1.8-.7z");
  x.translate(48, pose ? 46 : 50);
  x.scale(3.4, 3.4);
  x.translate(-12, -12);
  x.lineJoin = "round";
  x.strokeStyle = "rgba(90,60,0,.9)"; x.lineWidth = 1.1;
  x.stroke(p);
  x.fillStyle = "#ffc400";
  x.fill(p);
  return x.getImageData(0, 0, 96, 96);
}

function clearMarkers(){ markers.forEach(function(m){ m.remove(); }); markers = []; }

function refreshRoute(fit){
  var pts = stops();
  if (!mapReady) return;
  $("status3d").textContent = pts.length ? t("preparing") : t("needStops");
  fetchRoute(pts).then(function(res){
    routeCoords = res.coords;
    routeDistKm = res.dist ? res.dist / 1000 : lineLength(routeCoords);
    routeDurationSec = res.duration || null;
    document.dispatchEvent(new CustomEvent("photoroute:routeinfo", {detail: {
      distKm: routeDistKm, durationSec: routeDurationSec, fallback: !!res.fallback,
      coords: routeCoords, ascent: null, descent: null, highest: null, lowest: null}}));
    playDur = Math.min(30000, Math.max(10000, routeDistKm * 4000));
    playOffset = 0; stopPlay();
    map.getSource("route").setData({type: "Feature", geometry: {type: "LineString", coordinates: routeCoords}});
    setWalker(routeCoords.length ? routeCoords[0] : null);
    clearMarkers();
    pts.forEach(function(p, i){
      var el = document.createElement("div");
      el.className = "marker3d";
      el.innerHTML = '<img alt="" src="' + p.url + '"><span>' + (i + 1) + "</span>";
      el.title = p.name || "";
      markers.push(new window.maplibregl.Marker({element: el}).setLngLat([p.lng, p.lat]).addTo(map));
    });
    if (fit && routeCoords.length){
      var b = routeCoords.reduce(function(acc, c){
        return acc.extend(c);
      }, new window.maplibregl.LngLatBounds(routeCoords[0], routeCoords[0]));
      pts.forEach(function(p){ b.extend([p.lng, p.lat]); });
      map.resize();
      var cam = map.cameraForBounds(b, {padding: 55});
      if (cam){
        map.easeTo({center: cam.center, zoom: Math.min(Math.max(cam.zoom - 0.9, 3), 15),
                    pitch: 58, bearing: 0, duration: 1200});
      }
    }
    var dTxt = routeDistKm < 1 ? Math.round(routeDistKm * 1000) + (lang() === "en" ? " m" : " 米")
                               : routeDistKm.toFixed(1) + (lang() === "en" ? " km" : " 公里");
    var fb = res.fallback && pts.length >= 2, hasRoute = pts.length >= 2, distKm = routeDistKm;
    setStatus3d(function(){
      var d = distKm < 1 ? Math.round(distKm * 1000) + (lang() === "en" ? " m" : " 米")
                         : distKm.toFixed(1) + (lang() === "en" ? " km" : " 公里");
      return (hasRoute ? t("dist")(d) : "") + (fb ? " · " + t("routeFallback") : "");
    });
    $("play3dBtn").disabled = routeCoords.length < 2;
    $("exportVideoBtn").disabled = routeCoords.length < 2;
    setTimeout(drawElevation, 1600);
    paintLabels();
  });
}

function drawElevation(){
  if (!mapReady || routeCoords.length < 2 || !map.queryTerrainElevation) return;
  var N = 80, elevs = [], ok = 0;
  for (var i = 0; i <= N; i++){
    var c = pointAt(routeCoords, i / N);
    var e = null;
    try { e = map.queryTerrainElevation(c); } catch(err){}
    elevs.push(e); if (e !== null && e !== undefined) ok++;
  }
  var box = $("elevBox");
  if (ok < N / 2){ box.hidden = true; return; }
  var last = 0;
  elevs = elevs.map(function(e){ if (e === null || e === undefined) return last; last = e; return e; });
  var asc = 0, desc = 0;
  for (var j = 1; j < elevs.length; j++){
    var d = elevs[j] - elevs[j-1];
    if (d > 0) asc += d; else desc -= d;
  }
  lastElev = [Math.round(asc), Math.round(desc)];
  elevData = elevs;
  document.dispatchEvent(new CustomEvent("photoroute:routeinfo", {detail: {
    distKm: routeDistKm, durationSec: routeDurationSec, fallback: false,
    coords: routeCoords, ascent: asc, descent: desc,
    highest: Math.max.apply(null, elevs), lowest: Math.min.apply(null, elevs)}}));
  $("elevStats").textContent = t("ascent")(lastElev[0], lastElev[1]);
  box.hidden = false;
  var cv = $("elevCanvas"), ctx = cv.getContext("2d");
  var W = cv.width = cv.clientWidth * 2, H = cv.height = 140;
  var min = Math.min.apply(null, elevs), max = Math.max.apply(null, elevs);
  if (max - min < 10){ max = min + 10; }
  ctx.clearRect(0, 0, W, H);
  ctx.beginPath();
  elevs.forEach(function(e, i){
    var x = i / N * W, y = H - 8 - (e - min) / (max - min) * (H - 24);
    i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
  });
  ctx.strokeStyle = "#0b7a6e"; ctx.lineWidth = 3; ctx.stroke();
  ctx.lineTo(W, H); ctx.lineTo(0, H); ctx.closePath();
  ctx.fillStyle = "rgba(11,122,110,.18)"; ctx.fill();
}

var walkerPose = 0, walkerTick = 0;
function setWalker(pos){
  if (!mapReady || !map.getSource("walker")) return;
  map.getSource("walker").setData({type: "Feature",
    geometry: {type: "Point", coordinates: pos || [0, 0]}});
}
function setProgress(frac){
  $("progress3d").style.width = (frac * 100).toFixed(1) + "%";
  if (!mapReady || routeCoords.length < 2) return;
  setWalker(pointAt(routeCoords, frac));
  if (playing && ++walkerTick % 9 === 0){
    walkerPose = 1 - walkerPose;
    map.setLayoutProperty("walker", "icon-image", walkerPose ? "walker-b" : "walker-a");
  }
}

function stopPlay(){
  playing = false;
  if (rafId) cancelAnimationFrame(rafId);
  rafId = null;
  paintLabels();
}

function playStep(now){
  if (!playing) return;
  var frac = playOffset + (now - playStart) / (playDur / speed);
  if (frac >= 1){
    frac = 1; playOffset = 1;
    var end = routeCoords[routeCoords.length - 1];
    map.jumpTo({center: end, pitch: 58, bearing: cameraMode === "follow" ?
      bearing(routeCoords[routeCoords.length - 2], end) : 0});
    setProgress(1);
    stopPlay();
    if (recording) finishRecording();
    return;
  }
  var pos = pointAt(routeCoords, frac);
  var ahead = pointAt(routeCoords, Math.min(1, frac + 0.02));
  map.jumpTo({center: pos, bearing: cameraMode === "follow" ? bearing(pos, ahead) : 0, pitch: 62,
              zoom: Math.max(13, Math.min(16, 15.5 - Math.log10(routeDistKm + 1)))});
  setProgress(frac);
  rafId = requestAnimationFrame(playStep);
}

function seekTo(frac){
  if (routeCoords.length < 2) return;
  playOffset = Math.max(0, Math.min(1, frac));
  var pos = pointAt(routeCoords, playOffset);
  var ahead = pointAt(routeCoords, Math.min(1, playOffset + 0.02));
  map.jumpTo({center: pos, bearing: cameraMode === "follow" ? bearing(pos, ahead) : 0, pitch: 62,
              zoom: Math.max(13, Math.min(16, 15.5 - Math.log10(routeDistKm + 1)))});
  setProgress(playOffset);
  paintLabels();
}
function startPlay(fromStart){
  if (routeCoords.length < 2) return;
  if (fromStart || playOffset >= 1){ playOffset = 0; setProgress(0); }
  playing = true;
  playStart = performance.now();
  paintLabels();
  rafId = requestAnimationFrame(playStep);
}

function pickMime(){
  var types = ["video/mp4;codecs=avc1", "video/mp4", "video/webm;codecs=vp9", "video/webm"];
  for (var i = 0; i < types.length; i++)
    if (window.MediaRecorder && MediaRecorder.isTypeSupported(types[i])) return types[i];
  return "";
}

function finishRecording(){
  if (recorder && recorder.state !== "inactive") recorder.stop();
}

var recCancelled = false;
function exportVideo(){
  if (!mapReady) return;
  if (recording){ recCancelled = true; stopPlay(); finishRecording(); return; }
  var src = map.getCanvas();
  if (!src.captureStream || !window.MediaRecorder){ $("status3d").textContent = t("videoFail"); return; }
  var mime = pickMime();
  if (!mime){ $("status3d").textContent = t("videoFail"); return; }
  var vertical = videoFmt === "vertical";
  var showTitle = $("videoTitleToggle").checked;
  var titleText = ($("videoTitleInput").value || "").trim();
  var comp = document.createElement("canvas");
  comp.width = vertical ? 720 : 1280;
  comp.height = vertical ? 1280 : 720;
  var cx = comp.getContext("2d");
  var drawing = true;
  (function drawFrame(){
    if (!drawing) return;
    var sw = src.width, sh = src.height;
    var targetRatio = comp.width / comp.height, srcRatio = sw / sh;
    var dw, dh, dx, dy;
    if (srcRatio > targetRatio){ dh = sh; dw = sh * targetRatio; dx = (sw - dw) / 2; dy = 0; }
    else { dw = sw; dh = sw / targetRatio; dx = 0; dy = (sh - dh) / 2; }
    cx.fillStyle = "#0d2b26"; cx.fillRect(0, 0, comp.width, comp.height);
    cx.drawImage(src, dx, dy, dw, dh, 0, 0, comp.width, comp.height);
    if (showTitle){
      var date = new Date().toISOString().slice(0, 10);
      var label = titleText ? titleText + " · " + date : date;
      cx.fillStyle = "rgba(10,30,26,.55)";
      cx.fillRect(0, comp.height - 92, comp.width, 92);
      cx.fillStyle = "#ffffff";
      cx.font = "800 " + (vertical ? 40 : 44) + "px sans-serif";
      cx.fillText(label, 36, comp.height - 34, comp.width - 72);
    }
    requestAnimationFrame(drawFrame);
  })();
  recChunks = []; recCancelled = false;
  try {
    recorder = new MediaRecorder(comp.captureStream(30), {mimeType: mime, videoBitsPerSecond: 8000000});
  } catch(e){ drawing = false; $("status3d").textContent = t("videoFail"); return; }
  recording = true;
  paintLabels();
  recorder.ondataavailable = function(e){ if (e.data && e.data.size) recChunks.push(e.data); };
  recorder.onstop = function(){
    drawing = false;
    recording = false;
    paintLabels();
    if (recCancelled){ setStatus3d(function(){ return t("recCancelled"); }); return; }
    var ext = mime.indexOf("mp4") >= 0 ? "mp4" : "webm";
    var blob = new Blob(recChunks, {type: mime.split(";")[0]});
    var file = new File([blob], "photo-to-route-3d." + ext, {type: blob.type});
    setStatus3d(function(){ return t("videoDone"); });
    if (navigator.canShare && navigator.canShare({files: [file]})){
      navigator.share({files: [file], title: "Photo to Route 3D"}).catch(function(){ downloadBlob(blob, file.name); });
    } else downloadBlob(blob, file.name);
  };
  recorder.start(250);
  startPlay(true);
}
function downloadBlob(blob, name){
  var a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click();
  setTimeout(function(){ URL.revokeObjectURL(a.href); a.remove(); }, 4000);
}

function open3d(){
  $("map3dWrap").hidden = false;
  $("mapFrame").hidden = true;
  $("mapEmpty").hidden = true;
  $("viewMapBtn").setAttribute("aria-pressed", "false");
  $("view3dBtn").setAttribute("aria-pressed", "true");
  if (!stops().length){ $("status3d").textContent = t("needStops"); return; }
  $("status3d").textContent = t("preparing");
  loadAssets(function(ok){
    if (!ok){ $("status3d").textContent = t("videoFail"); return; }
    if (!map) initMap();
    else {
      map.resize();
      if (keyOf() !== currentKey){ currentKey = keyOf(); refreshRoute(true); }
    }
    currentKey = keyOf();
  });
}
function close3d(){
  stopPlay();
  $("map3dWrap").hidden = true;
  $("viewMapBtn").setAttribute("aria-pressed", "true");
  $("view3dBtn").setAttribute("aria-pressed", "false");
  if (window.PhotoRoute) window.PhotoRoute.render();
}

document.addEventListener("DOMContentLoaded", function(){});
$("view3dBtn").addEventListener("click", open3d);
$("viewMapBtn").addEventListener("click", close3d);
$("play3dBtn").addEventListener("click", function(){
  if (playing){ playOffset += (performance.now() - playStart) / (playDur / speed); stopPlay(); }
  else startPlay(false);
});
$("exportVideoBtn").addEventListener("click", exportVideo);
document.addEventListener("photoroute:render", function(){
  paintLabels();
  if (!$("map3dWrap").hidden && mapReady && keyOf() !== currentKey){
    currentKey = keyOf();
    refreshRoute(true);
  }
});
Array.prototype.forEach.call(document.querySelectorAll("#speedGroup button"), function(b){
  b.addEventListener("click", function(){
    if (playing) playOffset += (performance.now() - playStart) / (playDur / speed);
    speed = parseFloat(b.getAttribute("data-speed")) || 1;
    if (playing) playStart = performance.now();
    Array.prototype.forEach.call(document.querySelectorAll("#speedGroup button"), function(x){
      x.setAttribute("aria-pressed", x === b ? "true" : "false");
    });
  });
});
Array.prototype.forEach.call(document.querySelectorAll("#cameraGroup button"), function(b){
  b.addEventListener("click", function(){
    cameraMode = b.getAttribute("data-camera");
    Array.prototype.forEach.call(document.querySelectorAll("#cameraGroup button"), function(x){
      x.setAttribute("aria-pressed", x === b ? "true" : "false");
    });
    if (!playing && routeCoords.length > 1) seekTo(playOffset);
  });
});
Array.prototype.forEach.call(document.querySelectorAll("#videoFmtGroup button"), function(b){
  b.addEventListener("click", function(){
    videoFmt = b.getAttribute("data-vfmt");
    Array.prototype.forEach.call(document.querySelectorAll("#videoFmtGroup button"), function(x){
      x.setAttribute("aria-pressed", x === b ? "true" : "false");
    });
  });
});
(function(){
  var cv = $("elevCanvas"), scrubbing = false;
  function fracOf(e){
    var r = cv.getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
  }
  cv.style.touchAction = "none";
  cv.style.cursor = "pointer";
  cv.addEventListener("pointerdown", function(e){
    scrubbing = true; cv.setPointerCapture(e.pointerId);
    if (playing) stopPlay();
    seekTo(fracOf(e));
  });
  cv.addEventListener("pointermove", function(e){ if (scrubbing) seekTo(fracOf(e)); });
  cv.addEventListener("pointerup", function(){ scrubbing = false; });
  cv.addEventListener("pointercancel", function(){ scrubbing = false; });
})();
window.PhotoRoute3D = { loadAssets: loadAssets, seekTo: seekTo };
paintLabels();
})();
