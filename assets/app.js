"use strict";
/* ================= PURE_START (EXIF parsing + URL building; unit-tested) ================= */

function u16(dv, off, le){ return dv.getUint16(off, le); }
function u32(dv, off, le){ return dv.getUint32(off, le); }

/* Parse a TIFF block (the payload of EXIF) starting at `base` in the buffer.
   Returns {lat, lng, timeRaw} fields that could be found, or null. */
function parseTiff(buf, base){
  var dv = new DataView(buf);
  if (base + 8 > buf.byteLength) return null;
  var b0 = dv.getUint8(base), b1 = dv.getUint8(base + 1);
  var le;
  if (b0 === 0x49 && b1 === 0x49) le = true;        // "II"
  else if (b0 === 0x4D && b1 === 0x4D) le = false;  // "MM"
  else return null;
  if (u16(dv, base + 2, le) !== 42) return null;

  var typeSize = {1:1, 2:1, 3:2, 4:4, 5:8, 6:1, 7:1, 8:2, 9:4, 10:8, 11:4, 12:8};

  function readIFD(offset){
    var entries = {};
    if (!offset) return entries;
    var start = base + offset;
    if (start + 2 > buf.byteLength) return entries;
    var count = u16(dv, start, le);
    for (var i = 0; i < count; i++){
      var e = start + 2 + i * 12;
      if (e + 12 > buf.byteLength) break;
      var tag = u16(dv, e, le), type = u16(dv, e + 2, le), num = u32(dv, e + 4, le);
      var size = (typeSize[type] || 1) * num;
      var valOff = size <= 4 ? e + 8 : base + u32(dv, e + 8, le);
      entries[tag] = {type: type, count: num, off: valOff};
    }
    return entries;
  }
  function ascii(entry){
    if (!entry) return null;
    var s = "";
    for (var i = 0; i < entry.count; i++){
      var p = entry.off + i;
      if (p >= buf.byteLength) break;
      var c = dv.getUint8(p);
      if (c === 0) break;
      s += String.fromCharCode(c);
    }
    return s.trim() || null;
  }
  function rationals(entry){
    if (!entry) return null;
    var out = [];
    for (var i = 0; i < entry.count; i++){
      var p = entry.off + i * 8;
      if (p + 8 > buf.byteLength) return null;
      var num, den;
      if (entry.type === 10){ num = dv.getInt32(p, le); den = dv.getInt32(p + 4, le); }
      else { num = u32(dv, p, le); den = u32(dv, p + 4, le); }
      out.push(den === 0 ? 0 : num / den);
    }
    return out;
  }
  function pointer(entry){
    if (!entry) return 0;
    if (entry.type === 3) return u16(dv, entry.off, le);
    return u32(dv, entry.off, le);
  }

  var ifd0 = readIFD(u32(dv, base + 4, le));
  var result = {lat: null, lng: null, timeRaw: null};

  var exif = readIFD(pointer(ifd0[0x8769]));
  result.timeRaw = ascii(exif[0x9003]) || ascii(exif[0x9004]) || ascii(ifd0[0x0132]);

  var gps = readIFD(pointer(ifd0[0x8825]));
  var latRef = ascii(gps[1]), latVals = rationals(gps[2]);
  var lngRef = ascii(gps[3]), lngVals = rationals(gps[4]);
  function dms(vals, ref, negRef){
    if (!vals || vals.length < 3) return null;
    var v = vals[0] + vals[1] / 60 + vals[2] / 3600;
    if (ref && ref.toUpperCase().charAt(0) === negRef) v = -v;
    return v;
  }
  result.lat = dms(latVals, latRef, "S");
  result.lng = dms(lngVals, lngRef, "W");
  return result;
}

function findExifInJpeg(buf){
  var dv = new DataView(buf);
  if (buf.byteLength < 4 || dv.getUint8(0) !== 0xFF || dv.getUint8(1) !== 0xD8) return null;
  var off = 2;
  while (off + 4 <= buf.byteLength){
    if (dv.getUint8(off) !== 0xFF) break;
    var marker = dv.getUint8(off + 1);
    if (marker === 0xDA || marker === 0xD9) break;          // SOS / EOI
    if (marker >= 0xD0 && marker <= 0xD7){ off += 2; continue; }
    var len = dv.getUint16(off + 2, false);
    if (len < 2) break;
    if (marker === 0xE1 && off + 10 <= buf.byteLength &&
        dv.getUint8(off+4)===0x45 && dv.getUint8(off+5)===0x78 &&   // "Exif\0\0"
        dv.getUint8(off+6)===0x69 && dv.getUint8(off+7)===0x66 &&
        dv.getUint8(off+8)===0 && dv.getUint8(off+9)===0){
      return parseTiff(buf, off + 10);
    }
    off += 2 + len;
  }
  return null;
}

function findExifInPng(buf){
  var dv = new DataView(buf);
  var sig = [0x89,0x50,0x4E,0x47,0x0D,0x0A,0x1A,0x0A];
  if (buf.byteLength < 8) return null;
  for (var i = 0; i < 8; i++) if (dv.getUint8(i) !== sig[i]) return null;
  var off = 8;
  while (off + 12 <= buf.byteLength){
    var len = dv.getUint32(off, false);
    var type = String.fromCharCode(dv.getUint8(off+4), dv.getUint8(off+5), dv.getUint8(off+6), dv.getUint8(off+7));
    if (type === "eXIf") return parseTiff(buf, off + 8);
    if (type === "IEND") break;
    off += 12 + len;
  }
  return null;
}

function findExifInWebp(buf){
  var dv = new DataView(buf);
  function tag(o){ return String.fromCharCode(dv.getUint8(o),dv.getUint8(o+1),dv.getUint8(o+2),dv.getUint8(o+3)); }
  if (buf.byteLength < 20 || tag(0) !== "RIFF" || tag(8) !== "WEBP") return null;
  var off = 12;
  while (off + 8 <= buf.byteLength){
    var type = tag(off), len = dv.getUint32(off + 4, true);
    if (type === "EXIF"){
      var start = off + 8;
      // Some writers prefix "Exif\0\0"; TIFF normally starts directly.
      if (start + 6 <= buf.byteLength && tag(start) === "Exif") start += 6;
      return parseTiff(buf, start);
    }
    off += 8 + len + (len % 2);
  }
  return null;
}

/* HEIC/HEIF (ISO-BMFF): locate the 'Exif' item via meta > iinf + iloc. */
function findExifInHeif(buf){
  var dv = new DataView(buf);
  function tag(o){
    if (o + 4 > buf.byteLength) return "";
    return String.fromCharCode(dv.getUint8(o),dv.getUint8(o+1),dv.getUint8(o+2),dv.getUint8(o+3));
  }
  function boxes(start, end){
    var out = [], off = start;
    while (off + 8 <= end && off + 8 <= buf.byteLength){
      var size = dv.getUint32(off, false), type = tag(off + 4), header = 8;
      if (size === 1){ size = Number(dv.getBigUint64(off + 8, false)); header = 16; }
      else if (size === 0){ size = end - off; }
      if (size < header) break;
      out.push({type: type, start: off, data: off + header, end: Math.min(off + size, buf.byteLength)});
      off += size;
    }
    return out;
  }
  var top = boxes(0, buf.byteLength);
  var isHeif = top.some(function(b){
    if (b.type !== "ftyp") return false;
    var brands = "";
    for (var i = b.data; i + 4 <= b.end; i += 4) brands += tag(i) + " ";
    return /(heic|heix|hevc|heim|heis|hevm|hevs|mif1|mif2|msf1|avif|avis)/.test(brands);
  });
  if (!isHeif) return null;
  var meta = top.filter(function(b){ return b.type === "meta"; })[0];
  if (!meta) return null;
  var children = boxes(meta.data + 4, meta.end); // meta is a FullBox
  var iinf = children.filter(function(b){ return b.type === "iinf"; })[0];
  var iloc = children.filter(function(b){ return b.type === "iloc"; })[0];
  var idat = children.filter(function(b){ return b.type === "idat"; })[0];
  if (!iinf || !iloc) return null;

  var exifItemId = null;
  var iinfVer = dv.getUint8(iinf.data);
  var infeStart = iinf.data + 4 + (iinfVer === 0 ? 2 : 4);
  boxes(infeStart, iinf.end).forEach(function(b){
    if (b.type !== "infe") return;
    var ver = dv.getUint8(b.data);
    if (ver >= 2 && b.data + 12 <= b.end){
      var id = dv.getUint16(b.data + 4, false);
      var itemType = tag(b.data + 8);
      if (itemType === "Exif") exifItemId = id;
    }
  });
  if (exifItemId === null) return null;

  // Parse iloc to find where that item's bytes live.
  var p = iloc.data;
  var ilocVer = dv.getUint8(p); p += 4;
  var bA = dv.getUint8(p), bB = dv.getUint8(p + 1); p += 2;
  var offsetSize = bA >> 4, lengthSize = bA & 15;
  var baseOffsetSize = bB >> 4, indexSize = (ilocVer === 1 || ilocVer === 2) ? (bB & 15) : 0;
  var itemCount;
  if (ilocVer < 2){ itemCount = dv.getUint16(p, false); p += 2; }
  else { itemCount = dv.getUint32(p, false); p += 4; }
  function readUint(n){
    var v = 0;
    for (var i = 0; i < n; i++) v = v * 256 + dv.getUint8(p++);
    return v;
  }
  for (var i = 0; i < itemCount; i++){
    var itemId = ilocVer < 2 ? dv.getUint16(p, false) : dv.getUint32(p, false);
    p += ilocVer < 2 ? 2 : 4;
    var construction = 0;
    if (ilocVer === 1 || ilocVer === 2){ construction = dv.getUint16(p, false); p += 2; }
    p += 2; // data_reference_index
    var baseOffset = readUint(baseOffsetSize);
    var extentCount = dv.getUint16(p, false); p += 2;
    var extents = [];
    for (var j = 0; j < extentCount; j++){
      if ((ilocVer === 1 || ilocVer === 2) && indexSize > 0) readUint(indexSize);
      var eOff = readUint(offsetSize), eLen = readUint(lengthSize);
      extents.push({off: eOff, len: eLen});
    }
    if (itemId === exifItemId && extents.length){
      var origin = construction === 1 && idat ? idat.data : 0;
      var start = origin + baseOffset + extents[0].off;
      return parseExifItem(buf, start);
    }
  }
  return null;
}

/* Exif item payload: 4-byte offset to the TIFF header (or "Exif\0\0" prefix). */
function parseExifItem(buf, start){
  var dv = new DataView(buf);
  if (start + 8 > buf.byteLength) return null;
  if (dv.getUint8(start)===0x45 && dv.getUint8(start+1)===0x78 &&
      dv.getUint8(start+2)===0x69 && dv.getUint8(start+3)===0x66){
    return parseTiff(buf, start + 6);
  }
  var skip = dv.getUint32(start, false);
  var tiffAt = start + 4 + skip;
  var r = (skip < 1024) ? parseTiff(buf, tiffAt) : null;
  if (r) return r;
  // Fallback: scan a small window for a TIFF header.
  for (var i = start; i < Math.min(start + 128, buf.byteLength - 4); i++){
    var a = dv.getUint8(i), b = dv.getUint8(i + 1);
    if ((a === 0x49 && b === 0x49 && dv.getUint16(i + 2, true) === 42) ||
        (a === 0x4D && b === 0x4D && dv.getUint16(i + 2, false) === 42)){
      return parseTiff(buf, i);
    }
  }
  return null;
}

/* Main entry: ArrayBuffer -> {lat, lng, timeRaw, found} ; found=false when no EXIF at all. */
function parsePhotoExif(buf){
  var r = null;
  try {
    r = findExifInJpeg(buf) || findExifInHeif(buf) || findExifInPng(buf) || findExifInWebp(buf) || parseTiff(buf, 0);
  } catch (e) { r = null; }
  if (!r) return {lat: null, lng: null, timeRaw: null, found: false};
  var lat = r.lat, lng = r.lng;
  if (lat === null || lng === null || !isFinite(lat) || !isFinite(lng) ||
      Math.abs(lat) > 90 || Math.abs(lng) > 180 || (lat === 0 && lng === 0)){
    lat = null; lng = null;
  }
  return {lat: lat, lng: lng, timeRaw: r.timeRaw || null, found: true};
}

/* "2026:12:20 18:30:05" -> Date (local) or null */
function parseExifTime(raw){
  if (!raw) return null;
  var m = /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/.exec(raw.trim());
  if (!m) return null;
  var d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
  return isNaN(d.getTime()) ? null : d;
}

var MODE_DIRFLG = {walking: "w", driving: "d", transit: "r", bicycling: "b"};

function coordStr(p){ return p.lat.toFixed(6) + "," + p.lng.toFixed(6); }

/* Official Google Maps directions URL (api=1). Single stop -> search URL. */
function googleMapsUrl(stops, mode){
  if (!stops.length) return null;
  if (stops.length === 1){
    return "https://www.google.com/maps/search/?api=1&query=" + coordStr(stops[0]);
  }
  var pts = stops;
  if (stops.length > 10){
    pts = [];
    for (var i = 0; i < 10; i++) pts.push(stops[Math.round(i * (stops.length - 1) / 9)]);
  }
  var url = "https://www.google.com/maps/dir/?api=1" +
    "&origin=" + encodeURIComponent(coordStr(pts[0])) +
    "&destination=" + encodeURIComponent(coordStr(pts[pts.length - 1]));
  if (pts.length > 2){
    url += "&waypoints=" + encodeURIComponent(pts.slice(1, -1).map(coordStr).join("|"));
  }
  url += "&travelmode=" + mode;
  return url;
}

/* Keyless embedded preview of the same route. */
function googleEmbedUrl(stops, mode){
  if (!stops.length) return null;
  if (stops.length === 1){
    return "https://maps.google.com/maps?q=" + coordStr(stops[0]) + "&z=16&output=embed";
  }
  var dest = stops.slice(1).map(coordStr).join("+to:");
  return "https://maps.google.com/maps?saddr=" + coordStr(stops[0]) +
         "&daddr=" + dest + "&dirflg=" + (MODE_DIRFLG[mode] || "w") + "&output=embed";
}

function haversineKm(a, b){
  var R = 6371, rad = Math.PI / 180;
  var dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  var s = Math.sin(dLat/2)*Math.sin(dLat/2) +
          Math.cos(a.lat*rad)*Math.cos(b.lat*rad)*Math.sin(dLng/2)*Math.sin(dLng/2);
  return 2 * R * Math.asin(Math.sqrt(s));
}
/* ================= PURE_END ================= */


/* ================= i18n (in-memory only; nothing is stored) ================= */
var LANG = "zh";
var STR = {
  zh: {
    docTitle: "Photo to Route｜相片變路線",
    appTitle: '相片變<span class="route-word">路線</span> Photo to Route',
    intro: "揀幾張相，自動讀出每張相入面嘅 GPS 位置，按拍攝時間排好，砌成一條 Google Maps 路線。",
    step1: "揀相（可揀多張）", step2: "檢查次序", step3: "預覽路線、開 Google Maps",
    pickTitle: "揀相",
    pickSub: "喺 iPhone 會開 Photo Library（相簿）；電腦可以拖放相片入嚟。支援 JPEG、HEIC、PNG、WebP。",
    dropTitle: "撳呢度揀相", dropMore: "再加相",
    dropSmall: "可以一次過揀多張相",
    privacy: "<strong>相片唔會上載，唔會儲存任何資料。</strong>讀取位置（EXIF）全部喺你部裝置嘅瀏覽器入面做，重新整理頁面就會清除；只有砌好路線之後，座標會傳送俾 Google Maps 載入預覽地圖。",
    tipsTitle: "啲相讀唔到位置？睇吓呢度",
    tip1: "相片本身要有 GPS 資料：影相嗰陣要開咗「位置服務」，而且相機 App 要有位置權限（設定 → 私隱與保安 → 位置服務 → 相機）。",
    tip2: "喺 iPhone 揀相嗰陣，如果見到「選項」，記得開返「位置」，唔好俾系統移除位置資料。",
    tip3: "經 WhatsApp、社交平台下載返嚟嘅相，通常已經俾人洗走咗位置資料，讀唔到係正常。",
    tip4: "截圖一般冇 GPS 位置。",
    stopsTitle: "路線停靠點",
    stopsTitleN: function(n){ return "路線停靠點（" + n + " 個）"; },
    sortBtn: "按拍攝時間排", reverseBtn: "掉轉路線", clearBtn: "清除全部",
    stopsSub: "預設按拍攝時間排次序；用 ↑ ↓ 可以自己調，✕ 移除嗰張相。",
    stopsEmpty: "未揀相。揀咗之後，每張有位置嘅相會變成路線上面一個停靠點。",
    skippedTitle: "冇加入路線嘅相",
    skippedSub: "以下相片讀唔到位置，所以冇放入路線：",
    previewTitle: "路線預覽",
    previewSub: "Google Maps 即時預覽，改次序或者交通方式會即刻更新。",
    modesLabel: "交通方式",
    modeWalking: "步行", modeDriving: "揸車", modeTransit: "公共交通", modeBicycling: "踩單車",
    mapEmptyTitle: "地圖預覽會喺呢度出現",
    mapEmptySub: "揀咗有 GPS 位置嘅相之後，成條路線會即刻喺度預覽到。",
    mapFrameTitle: "Google Maps 路線預覽",
    openRoute: "喺 Google Maps 開啟路線",
    openPlace: "喺 Google Maps 開啟呢個位置",
    copyBtn: "複製路線連結", copied: "已複製連結 ✓",
    footer: "路線由 Google Maps 計算；實際路程同時間以 Google Maps 顯示為準。",
    pickerLabel: "揀相", stopsLabel: "路線停靠點", previewLabel: "路線預覽",
    reading: function(n){ return "讀緊 " + n + " 張相嘅位置資料…"; },
    addedBoth: function(a,b){ return "加咗 " + a + " 個停靠點；有 " + b + " 張相讀唔到位置（見下面）。"; },
    added: function(a){ return "加咗 " + a + " 個停靠點，路線已經砌好。"; },
    addedNone: "呢批相全部讀唔到位置資料，未能砌路線。",
    photoName: "相片", noPreview: "預覽唔到",
    rolePlace: "位置", roleStart: "起點", roleEnd: "終點", roleVia: "途經",
    takenAt: function(t){ return "拍攝：" + t; },
    noTime: "冇拍攝時間資料",
    moveUp: "上移", moveDown: "下移", removePhoto: "移除呢張相",
    skipNoGps: "相片入面冇 GPS 位置資料",
    skipNoExif: "讀唔到 EXIF 資料（可能係格式唔支援，或者位置俾人移除咗）",
    sumOne: "<span><b>1</b> 個位置</span>",
    sumStops: function(n){ return "<span><b>" + n + "</b> 個停靠點</span>"; },
    sumDist: function(d){ return "<span>停靠點之間直線距離合共約 <b>" + d + "</b>（實際路程以 Google Maps 為準）</span>"; },
    metres: function(m){ return m + " 米"; }, km: function(k){ return k + " 公里"; },
    sumSpan: function(d){ return "<span>相片時間跨度約 <b>" + d + "</b></span>"; },
    hoursMins: function(h,m){ return h + " 小時 " + m + " 分鐘"; },
    mins: function(m){ return m + " 分鐘"; },
    waypointWarn: function(n){ return "留意：Google Maps 路線連結最多支援起點、終點加 8 個途經點（合共 10 個）。你而家有 " + n + " 個停靠點，開 Google Maps 嗰陣會自動抽樣 10 個停靠點（包括起點同終點），避免 Google Maps 載入唔到；app 入面預覽同 3D 路線仍然包含全部停靠點。"; }
  },
  en: {
    docTitle: "Photo to Route",
    appTitle: 'Photo to <span class="route-word">Route</span>',
    intro: "Pick a few photos and the app reads the GPS location inside each one, orders them by capture time, and builds a Google Maps route.",
    step1: "Pick photos (multiple OK)", step2: "Check the order", step3: "Preview the route, open Google Maps",
    pickTitle: "Pick photos",
    pickSub: "On iPhone this opens your Photo Library; on a computer you can also drag and drop photos here. JPEG, HEIC, PNG and WebP are supported.",
    dropTitle: "Tap here to pick photos", dropMore: "Add more photos",
    dropSmall: "You can select multiple photos at once",
    privacy: "<strong>Photos are never uploaded, and nothing is stored.</strong> Location data (EXIF) is read entirely in your device's browser and is cleared when you refresh the page; only after the route is built are the coordinates sent to Google Maps to load the preview map.",
    tipsTitle: "Photos with no readable location? Read this",
    tip1: "The photo itself needs GPS data: Location Services must have been on when you took it, and the Camera app needs location permission (Settings → Privacy & Security → Location Services → Camera).",
    tip2: "On iPhone, if you see “Options” while picking photos, make sure “Location” is turned on so the system does not strip the location data.",
    tip3: "Photos downloaded via WhatsApp or social platforms have usually had their location data removed, so it is normal that nothing can be read from them.",
    tip4: "Screenshots generally have no GPS location.",
    stopsTitle: "Route stops",
    stopsTitleN: function(n){ return "Route stops (" + n + ")"; },
    sortBtn: "Sort by capture time", reverseBtn: "Reverse route", clearBtn: "Clear all",
    stopsSub: "Ordered by capture time by default; use ↑ ↓ to adjust, ✕ to remove a photo.",
    stopsEmpty: "No photos picked yet. Once you pick some, each photo with a location becomes a stop on the route.",
    skippedTitle: "Photos not added to the route",
    skippedSub: "No location could be read from these photos, so they were left out of the route:",
    previewTitle: "Route preview",
    previewSub: "Live Google Maps preview — changing the order or travel mode updates it instantly.",
    modesLabel: "Travel mode",
    modeWalking: "Walking", modeDriving: "Driving", modeTransit: "Transit", modeBicycling: "Cycling",
    mapEmptyTitle: "The map preview will appear here",
    mapEmptySub: "Once you pick photos with GPS locations, the whole route will preview here right away.",
    mapFrameTitle: "Google Maps route preview",
    openRoute: "Open route in Google Maps",
    openPlace: "Open this place in Google Maps",
    copyBtn: "Copy route link", copied: "Link copied ✓",
    footer: "The route is calculated by Google Maps; actual distance and time are as shown in Google Maps.",
    pickerLabel: "Pick photos", stopsLabel: "Route stops", previewLabel: "Route preview",
    reading: function(n){ return "Reading location data from " + n + (n === 1 ? " photo…" : " photos…"); },
    addedBoth: function(a,b){ return "Added " + a + (a === 1 ? " stop" : " stops") + "; " + b + (b === 1 ? " photo" : " photos") + " had no readable location (see below)."; },
    added: function(a){ return "Added " + a + (a === 1 ? " stop" : " stops") + " — your route is ready."; },
    addedNone: "No location data could be read from any of these photos, so no route could be built.",
    photoName: "Photo", noPreview: "No preview",
    rolePlace: "Location", roleStart: "Start", roleEnd: "End", roleVia: "Via",
    takenAt: function(t){ return "Taken: " + t; },
    noTime: "No capture time data",
    moveUp: "Move up", moveDown: "Move down", removePhoto: "Remove this photo",
    skipNoGps: "No GPS location data in this photo",
    skipNoExif: "Could not read EXIF data (unsupported format, or the location was removed)",
    sumOne: "<span><b>1</b> location</span>",
    sumStops: function(n){ return "<span><b>" + n + "</b> stops</span>"; },
    sumDist: function(d){ return "<span>Straight-line distance between stops totals about <b>" + d + "</b> (actual route distance per Google Maps)</span>"; },
    metres: function(m){ return m + " m"; }, km: function(k){ return k + " km"; },
    sumSpan: function(d){ return "<span>Photos span about <b>" + d + "</b></span>"; },
    hoursMins: function(h,m){ return h + " h " + m + " min"; },
    mins: function(m){ return m + " min"; },
    waypointWarn: function(n){ return "Note: a Google Maps directions link supports at most a start, an end and 8 waypoints (10 stops in total). You currently have " + n + " stops, so the Google Maps link automatically samples 10 stops (including start and end) to avoid Google Maps failing to load; the in-app preview and 3D route still include every stop."; }
  }
};
function t(key){ return STR[LANG][key]; }

/* ================= UI ================= */
var state = { stops: [], skipped: [], mode: "walking", seq: 0, status: null };

var $ = function(id){ return document.getElementById(id); };
var fileInput = $("fileInput"), dropBtn = $("dropBtn"), statusEl = $("status");

dropBtn.addEventListener("click", function(){ fileInput.click(); });
fileInput.addEventListener("change", function(){
  if (fileInput.files && fileInput.files.length) handleFiles(Array.prototype.slice.call(fileInput.files));
  fileInput.value = "";
});
["dragenter","dragover"].forEach(function(ev){
  dropBtn.addEventListener(ev, function(e){ e.preventDefault(); dropBtn.classList.add("drag"); });
});
["dragleave","drop"].forEach(function(ev){
  dropBtn.addEventListener(ev, function(e){ e.preventDefault(); dropBtn.classList.remove("drag"); });
});
dropBtn.addEventListener("drop", function(e){
  var files = Array.prototype.slice.call(e.dataTransfer.files || [])
    .filter(function(f){ return /^image\//.test(f.type) || /\.(heic|heif)$/i.test(f.name); });
  if (files.length) handleFiles(files);
});

function setStatus(key, a, b){
  state.status = key ? {key: key, a: a, b: b} : null;
  paintStatus();
}
function paintStatus(){
  if (!state.status){ statusEl.textContent = ""; return; }
  var v = t(state.status.key);
  statusEl.textContent = typeof v === "function" ? v(state.status.a, state.status.b) : v;
}

function handleFiles(files){
  setStatus("reading", files.length);
  var batch = [];
  var chain = Promise.resolve();
  files.forEach(function(file){
    chain = chain.then(function(){
      return file.arrayBuffer().then(function(buf){
        var ex = parsePhotoExif(buf);
        batch.push({
          id: ++state.seq,
          name: file.name || t("photoName"),
          url: URL.createObjectURL(file),
          lat: ex.lat, lng: ex.lng,
          time: parseExifTime(ex.timeRaw),
          found: ex.found
        });
      }).catch(function(){
        batch.push({id: ++state.seq, name: file.name || t("photoName"),
                    url: URL.createObjectURL(file), lat: null, lng: null, time: null, found: false});
      });
    });
  });
  chain.then(function(){
    var located = batch.filter(function(p){ return p.lat !== null; });
    var skipped = batch.filter(function(p){ return p.lat === null; });
    // Default order: capture time; photos without a time keep selection order after timed ones.
    located.sort(function(a, b){
      if (a.time && b.time) return a.time - b.time;
      if (a.time) return -1;
      if (b.time) return 1;
      return a.id - b.id;
    });
    state.stops = state.stops.concat(located);
    state.skipped = state.skipped.concat(skipped);
    if (located.length && skipped.length)
      setStatus("addedBoth", located.length, skipped.length);
    else if (located.length)
      setStatus("added", located.length);
    else
      setStatus("addedNone");
    render();
  });
}

function fmtTime(d){
  if (!d) return null;
  function pad(n){ return (n < 10 ? "0" : "") + n; }
  return d.getFullYear() + "-" + pad(d.getMonth()+1) + "-" + pad(d.getDate()) +
         " " + pad(d.getHours()) + ":" + pad(d.getMinutes());
}

function thumbHtml(p, num){
  var pin = num ? '<span class="pin-num"><span>' + num + "</span></span>" : "";
  return '<span class="thumb">' + pin +
    '<img src="' + p.url + '" alt="' + escapeHtml(p.name) + '" ' +
    'onerror="this.outerHTML=\'<span class=&quot;noimg&quot;>' + escapeHtml(t("noPreview")) + '</span>\'"></span>';
}
function escapeHtml(s){
  return String(s).replace(/[&<>"']/g, function(c){
    return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c];
  });
}

function render(){
  var stops = state.stops, n = stops.length;

  // --- stop list ---
  $("stopsEmpty").hidden = n > 0;
  $("stopsTitle").textContent = n ? t("stopsTitleN")(n) : t("stopsTitle");
  $("sortBtn").disabled = n < 2;
  $("reverseBtn").disabled = n < 2;
  $("clearBtn").disabled = !(n || state.skipped.length);
  $("dropTitle").textContent = (n || state.skipped.length) ? t("dropMore") : t("dropTitle");

  $("stopsList").innerHTML = stops.map(function(p, i){
    var role = n === 1 ? t("rolePlace") : i === 0 ? t("roleStart") : i === n - 1 ? t("roleEnd") : t("roleVia");
    var roleCls = (i === n - 1 && n > 1) ? "role end" : "role";
    var when = fmtTime(p.time);
    return '<li class="stop">' + thumbHtml(p, i + 1) +
      '<div class="stop-info">' +
        '<div class="stop-top"><span class="' + roleCls + '">' + role + '</span>' +
        '<span class="fname">' + escapeHtml(p.name) + "</span></div>" +
        '<div class="coords">' + p.lat.toFixed(6) + ", " + p.lng.toFixed(6) + "</div>" +
        (when ? '<div class="when">' + escapeHtml(t("takenAt")(when)) + "</div>" : '<div class="when">' + escapeHtml(t("noTime")) + "</div>") +
      "</div>" +
      '<div class="stop-btns">' +
        '<button type="button" class="icon-btn" data-act="up" data-i="' + i + '" aria-label="' + escapeHtml(t("moveUp")) + '" ' + (i === 0 ? "disabled" : "") + ">↑</button>" +
        '<button type="button" class="icon-btn" data-act="down" data-i="' + i + '" aria-label="' + escapeHtml(t("moveDown")) + '" ' + (i === n - 1 ? "disabled" : "") + ">↓</button>" +
        '<button type="button" class="icon-btn remove" data-act="remove" data-i="' + i + '" aria-label="' + escapeHtml(t("removePhoto")) + '">✕</button>' +
      "</div></li>";
  }).join("");

  // --- skipped ---
  $("skippedBox").hidden = state.skipped.length === 0;
  $("skippedList").innerHTML = state.skipped.map(function(p, i){
    var reason = p.found ? t("skipNoGps") : t("skipNoExif");
    return '<div class="skip-item">' + thumbHtml(p, 0) +
      '<div class="stop-info"><div class="fname">' + escapeHtml(p.name) + "</div>" +
      '<div class="skip-reason">' + reason + "</div></div>" +
      '<button type="button" class="icon-btn remove" data-skip-remove="' + i + '" aria-label="' + escapeHtml(t("removePhoto")) + '">✕</button></div>';
  }).join("");

  // --- map preview + links ---
  var frame = $("mapFrame"), empty = $("mapEmpty");
  var in3d = !$("map3dWrap").hidden;
  var embed = googleEmbedUrl(stops, state.mode);
  var link = googleMapsUrl(stops, state.mode);
  if (embed){
    if (frame.getAttribute("src") !== embed) frame.setAttribute("src", embed);
    frame.hidden = in3d; empty.hidden = true;
  } else {
    frame.hidden = true; frame.removeAttribute("src"); empty.hidden = in3d;
  }

  var openBtn = $("openBtn"), sticky = $("stickyBar"), stickyBtn = $("stickyOpenBtn");
  if (link){
    openBtn.href = link; openBtn.removeAttribute("aria-disabled");
    stickyBtn.href = link; sticky.hidden = false;
    document.body.classList.add("has-sticky");
    $("openBtnText").textContent = n === 1 ? t("openPlace") : t("openRoute");
    stickyBtn.textContent = $("openBtnText").textContent;
  } else {
    openBtn.href = "#"; openBtn.setAttribute("aria-disabled", "true");
    sticky.hidden = true; document.body.classList.remove("has-sticky");
    $("openBtnText").textContent = t("openRoute");
    stickyBtn.textContent = t("openRoute");
  }
  $("copyBtn").disabled = !link;

  // --- summary ---
  var parts = [];
  if (n === 1) parts.push(t("sumOne"));
  if (n >= 2){
    var km = 0;
    for (var i = 1; i < n; i++) km += haversineKm(stops[i-1], stops[i]);
    parts.push(t("sumStops")(n));
    parts.push(t("sumDist")(km < 1 ? t("metres")(Math.round(km * 1000)) : t("km")(km.toFixed(1))));
  }
  var times = stops.filter(function(p){ return p.time; }).map(function(p){ return p.time; });
  if (times.length >= 2){
    var spanMin = Math.round((Math.max.apply(null, times) - Math.min.apply(null, times)) / 60000);
    if (spanMin > 0) parts.push(t("sumSpan")(
      spanMin >= 60 ? t("hoursMins")(Math.floor(spanMin/60), spanMin%60) : t("mins")(spanMin)));
  }
  $("summary").innerHTML = parts.join("");

  // Google Maps directions URLs support up to 9 waypoints between origin and destination.
  var warn = $("waypointWarn");
  if (n > 10){
    warn.hidden = false;
    warn.textContent = t("waypointWarn")(n);
  } else warn.hidden = true;
}

$("stopsList").addEventListener("click", function(e){
  var btn = e.target.closest("button[data-act]");
  if (!btn) return;
  var i = +btn.getAttribute("data-i"), act = btn.getAttribute("data-act");
  if (act === "remove"){
    URL.revokeObjectURL(state.stops[i].url);
    state.stops.splice(i, 1);
  } else if (act === "up" && i > 0){
    var t = state.stops[i-1]; state.stops[i-1] = state.stops[i]; state.stops[i] = t;
  } else if (act === "down" && i < state.stops.length - 1){
    var t2 = state.stops[i+1]; state.stops[i+1] = state.stops[i]; state.stops[i] = t2;
  }
  render();
});
$("skippedList").addEventListener("click", function(e){
  var btn = e.target.closest("button[data-skip-remove]");
  if (!btn) return;
  var i = +btn.getAttribute("data-skip-remove");
  URL.revokeObjectURL(state.skipped[i].url);
  state.skipped.splice(i, 1);
  render();
});
$("sortBtn").addEventListener("click", function(){
  state.stops.sort(function(a, b){
    if (a.time && b.time) return a.time - b.time;
    if (a.time) return -1;
    if (b.time) return 1;
    return a.id - b.id;
  });
  render();
});
$("reverseBtn").addEventListener("click", function(){ state.stops.reverse(); render(); });
$("clearBtn").addEventListener("click", function(){
  state.stops.concat(state.skipped).forEach(function(p){ URL.revokeObjectURL(p.url); });
  state.stops = []; state.skipped = [];
  setStatus(null);
  render();
});

Array.prototype.forEach.call(document.querySelectorAll(".modes button"), function(btn){
  btn.addEventListener("click", function(){
    state.mode = btn.getAttribute("data-mode");
    Array.prototype.forEach.call(document.querySelectorAll(".modes button"), function(b){
      b.setAttribute("aria-pressed", b === btn ? "true" : "false");
    });
    render();
  });
});

$("copyBtn").addEventListener("click", function(){
  var link = googleMapsUrl(state.stops, state.mode);
  if (!link) return;
  function done(){ $("copyNote").textContent = t("copied"); setTimeout(function(){ $("copyNote").textContent = ""; }, 2500); }
  if (navigator.clipboard && navigator.clipboard.writeText){
    navigator.clipboard.writeText(link).then(done, function(){ fallbackCopy(link, done); });
  } else fallbackCopy(link, done);
});
function fallbackCopy(text, done){
  var ta = document.createElement("textarea");
  ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
  document.body.appendChild(ta); ta.select();
  try { document.execCommand("copy"); done(); } catch (e) { $("copyNote").textContent = text; }
  document.body.removeChild(ta);
}

function applyLang(lang){
  LANG = lang;
  document.documentElement.lang = lang === "en" ? "en" : "zh-Hant-HK";
  document.title = t("docTitle");
  $("appTitle").innerHTML = t("appTitle");
  $("privacyText").innerHTML = t("privacy");
  Array.prototype.forEach.call(document.querySelectorAll("[data-i18n]"), function(el){
    el.textContent = t(el.getAttribute("data-i18n"));
  });
  $("pickerSection").setAttribute("aria-label", t("pickerLabel"));
  $("stopsSection").setAttribute("aria-label", t("stopsLabel"));
  $("previewSection").setAttribute("aria-label", t("previewLabel"));
  $("modesGroup").setAttribute("aria-label", t("modesLabel"));
  $("mapFrame").title = t("mapFrameTitle");
  $("langZh").setAttribute("aria-pressed", lang === "zh" ? "true" : "false");
  $("langEn").setAttribute("aria-pressed", lang === "en" ? "true" : "false");
  $("copyNote").textContent = "";
  paintStatus();
  render();
}
$("langZh").addEventListener("click", function(){ applyLang("zh"); });
$("langEn").addEventListener("click", function(){ applyLang("en"); });

window.PhotoRoute = {
  getStops: function(){ return state.stops; },
  getMode: function(){ return state.mode; },
  render: render
};
var _render = render;
render = function(){ _render(); document.dispatchEvent(new Event("photoroute:render")); };

applyLang("zh");

/* Font size control: small / medium / large, remembered in localStorage. */
(function(){
  var KEY="font-size", sizes=["small","medium","large"];
  function apply(size){
    if(sizes.indexOf(size)<0) size="medium";
    document.documentElement.setAttribute("data-font-size",size);
    var btns=document.querySelectorAll(".font-size-control button");
    for(var i=0;i<btns.length;i++)
      btns[i].setAttribute("aria-pressed",btns[i].getAttribute("data-size")===size?"true":"false");
    return size;
  }
  var saved=null;
  try{ saved=localStorage.getItem(KEY); }catch(e){}
  var control=document.createElement("div");
  control.className="font-size-control";
  control.setAttribute("role","group");
  control.setAttribute("aria-label","字體大小 Font size");
  [["small","小","Small"],["medium","中","Medium"],["large","大","Large"]].forEach(function(item){
    var b=document.createElement("button");
    b.type="button";
    b.textContent=item[1];
    b.title=item[2];
    b.setAttribute("data-size",item[0]);
    b.setAttribute("aria-label","字體"+item[1]+" Font size "+item[2].toLowerCase());
    b.addEventListener("click",function(){
      apply(item[0]);
      try{ localStorage.setItem(KEY,item[0]); }catch(e){}
    });
    control.appendChild(b);
  });
  document.body.appendChild(control);
  apply(saved);
})();
