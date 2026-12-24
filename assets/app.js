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

/* --- Google Maps segments: each <=10 stops, shared endpoint --- */
function googleSegments(stops){
  if (!stops.length) return [];
  if (stops.length <= 10) return [stops.slice()];
  var segs = [];
  for (var i = 0; i < stops.length - 1; i += 9) segs.push(stops.slice(i, i + 10));
  return segs;
}
function googleUrlForPts(pts, mode){
  if (!pts.length) return null;
  if (pts.length === 1)
    return "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(coordStr(pts[0]));
  var url = "https://www.google.com/maps/dir/?api=1" +
    "&origin=" + encodeURIComponent(coordStr(pts[0])) +
    "&destination=" + encodeURIComponent(coordStr(pts[pts.length - 1]));
  if (pts.length > 2)
    url += "&waypoints=" + encodeURIComponent(pts.slice(1, -1).map(coordStr).join("|"));
  return url + "&travelmode=" + mode;
}

/* --- GPX / KML --- */
function xmlEsc(s){ return String(s == null ? "" : s).replace(/[&<>"']/g, function(c){
  return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]; }); }
function buildGpx(stops, coords, name){
  var pts = (coords && coords.length > 1)
    ? coords.map(function(c){ return {lat: c[1], lng: c[0]}; }) : stops;
  var wpts = stops.map(function(p, i){
    return '  <wpt lat="' + p.lat.toFixed(6) + '" lon="' + p.lng.toFixed(6) + '"><name>' +
      xmlEsc((i + 1) + ". " + (p.name || "Stop")) + "</name>" +
      (p.time ? "<time>" + new Date(p.time).toISOString() + "</time>" : "") + "</wpt>";
  }).join("\n");
  var trk = pts.map(function(p){
    return '      <trkpt lat="' + p.lat.toFixed(6) + '" lon="' + p.lng.toFixed(6) + '"></trkpt>';
  }).join("\n");
  return '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<gpx version="1.1" creator="Photo to Route" xmlns="http://www.topografix.com/GPX/1/1">\n' +
    "  <metadata><name>" + xmlEsc(name || "Photo to Route") + "</name></metadata>\n" +
    wpts + "\n  <trk><name>" + xmlEsc(name || "Photo to Route") + "</name><trkseg>\n" +
    trk + "\n  </trkseg></trk>\n</gpx>\n";
}
function buildKml(stops, coords, name){
  var pts = (coords && coords.length > 1)
    ? coords.map(function(c){ return {lat: c[1], lng: c[0]}; }) : stops;
  var line = pts.map(function(p){ return p.lng.toFixed(6) + "," + p.lat.toFixed(6) + ",0"; }).join(" ");
  var marks = stops.map(function(p, i){
    return "    <Placemark><name>" + xmlEsc((i + 1) + ". " + (p.name || "Stop")) + "</name>" +
      "<Point><coordinates>" + p.lng.toFixed(6) + "," + p.lat.toFixed(6) + ",0</coordinates></Point></Placemark>";
  }).join("\n");
  return '<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document>\n' +
    "  <name>" + xmlEsc(name || "Photo to Route") + "</name>\n" + marks + "\n" +
    "    <Placemark><name>Route</name><Style><LineStyle><color>ff2e57e4</color><width>4</width></LineStyle></Style>" +
    "<LineString><coordinates>" + line + "</coordinates></LineString></Placemark>\n</Document></kml>\n";
}
function parseGpx(text){
  var stops = [], m;
  var trkRe = /<trkpt[^>]*\blat="(-?[\d.]+)"[^>]*\blon="(-?[\d.]+)"[^>]*>([\s\S]*?)<\/trkpt>|<trkpt[^>]*\blat="(-?[\d.]+)"[^>]*\blon="(-?[\d.]+)"[^>]*\/>/g;
  var trk = [];
  while ((m = trkRe.exec(text)) !== null){
    var lat = parseFloat(m[1] || m[4]), lng = parseFloat(m[2] || m[5]);
    var timeM = m[3] ? /<time>([^<]+)<\/time>/.exec(m[3]) : null;
    if (isFinite(lat) && isFinite(lng)) trk.push({lat: lat, lng: lng, time: timeM ? Date.parse(timeM[1]) : null});
  }
  if (trk.length > 60){ // thin dense tracks to at most 60 stops, keep ends
    var thinned = [];
    for (var i = 0; i < 60; i++) thinned.push(trk[Math.round(i * (trk.length - 1) / 59)]);
    trk = thinned;
  }
  if (trk.length) return trk;
  var wptRe = /<wpt[^>]*\blat="(-?[\d.]+)"[^>]*\blon="(-?[\d.]+)"[^>]*>([\s\S]*?)<\/wpt>/g;
  while ((m = wptRe.exec(text)) !== null){
    var nameM = /<name>([^<]*)<\/name>/.exec(m[3] || "");
    var tM = /<time>([^<]+)<\/time>/.exec(m[3] || "");
    stops.push({lat: parseFloat(m[1]), lng: parseFloat(m[2]),
                name: nameM ? nameM[1] : null, time: tM ? Date.parse(tM[1]) : null});
  }
  return stops.filter(function(p){ return isFinite(p.lat) && isFinite(p.lng); });
}

/* --- Shareable route link (URL hash) --- */
function encodeShareRoute(stops, mode){
  var data = {m: mode, s: stops.map(function(p){
    return [Math.round(p.lat * 1e6) / 1e6, Math.round(p.lng * 1e6) / 1e6,
            p.time ? Math.round(new Date(p.time).getTime() / 1000) : 0];
  })};
  var b64 = btoa(unescape(encodeURIComponent(JSON.stringify(data))));
  return b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function decodeShareRoute(str){
  try {
    var b64 = str.replace(/-/g, "+").replace(/_/g, "/");
    while (b64.length % 4) b64 += "=";
    var data = JSON.parse(decodeURIComponent(escape(atob(b64))));
    if (!data || !Array.isArray(data.s)) return null;
    var stops = data.s.filter(function(a){
      return Array.isArray(a) && isFinite(a[0]) && isFinite(a[1]) &&
             Math.abs(a[0]) <= 90 && Math.abs(a[1]) <= 180;
    }).map(function(a){ return {lat: a[0], lng: a[1], time: a[2] ? a[2] * 1000 : null}; });
    if (!stops.length) return null;
    var modes = ["walking", "driving", "transit", "bicycling"];
    return {stops: stops, mode: modes.indexOf(data.m) >= 0 ? data.m : "walking"};
  } catch (e) { return null; }
}

/* --- Outlier / duplicate detection (never auto-deletes) --- */
function detectIssues(stops){
  var issues = {}; // index -> "dup" | "outlier"
  for (var i = 1; i < stops.length; i++)
    if (haversineKm(stops[i-1], stops[i]) < 0.025) issues[i] = "dup";
  for (var j = 1; j < stops.length - 1; j++){
    if (issues[j]) continue;
    var d1 = haversineKm(stops[j-1], stops[j]), d2 = haversineKm(stops[j], stops[j+1]);
    var direct = haversineKm(stops[j-1], stops[j+1]);
    if (d1 + d2 > 2 && direct > 0.05 && (d1 + d2) / direct > 3) issues[j] = "outlier";
  }
  return issues;
}

/* --- Stats maths --- */
function computeStats(stops, route){
  var straightKm = 0;
  for (var i = 1; i < stops.length; i++) straightKm += haversineKm(stops[i-1], stops[i]);
  var times = stops.filter(function(p){ return p.time; })
                   .map(function(p){ return new Date(p.time).getTime(); });
  var spanMin = times.length >= 2 ? (Math.max.apply(null, times) - Math.min.apply(null, times)) / 60000 : null;
  var distKm = route && route.distKm ? route.distKm : straightKm;
  return {
    stops: stops.length,
    straightKm: straightKm,
    distKm: distKm,
    routed: !!(route && route.distKm && !route.fallback),
    durationSec: route && route.durationSec ? route.durationSec : null,
    ascent: route && route.ascent != null ? route.ascent : null,
    descent: route && route.descent != null ? route.descent : null,
    highest: route && route.highest != null ? route.highest : null,
    lowest: route && route.lowest != null ? route.lowest : null,
    spanMin: spanMin,
    paceMinPerKm: spanMin && distKm > 0.05 ? spanMin / distKm : null
  };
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

/* --- Extra strings for 2026-12-24 improvements --- */
Object.assign(STR.zh, {
  helpBtn: "使用說明", helpTitle: "使用說明",
  helpBody: "<h3>揀相</h3><p>撳「撳呢度揀相」一次過揀多張相。iPhone 揀相嗰陣如果見到「選項」，開返「位置」，唔好俾系統移除位置資料。相片本身要有 GPS 資料先讀到位置。冇位置嘅相會列喺「冇加入路線嘅相」，可以撳「喺地圖設定位置」自己喺地圖撳返個位置。</p>" +
    "<h3>檢查同修正停靠點</h3><p>停靠點預設按拍攝時間排；用 ↑ ↓ 調次序、✕ 移除，或者「掉轉路線」。如果某個停靠點同隔籬重複，或者位置跳得好遠（可能 GPS 出錯），會出提示徽章，你可以移除或者保留，app 唔會自動刪。</p>" +
    "<h3>交通方式同地圖預覽</h3><p>揀步行／揸車／公共交通／踩單車，預覽即刻更新。地圖預覽係 Google Maps；「3D 地貌」係立體地形地圖，路線跟道路行。</p>" +
    "<h3>3D 飛行同匯出影片</h3><p>撳「播放飛行路線」，黃色行人會沿路線行，北面永遠喺地圖上方（亦可揀「跟隨鏡頭」）。速度有 0.5×／1×／2×。拖海拔剖面可以跳去路線嗰一點。「匯出影片」會錄低成段飛行，可以揀橫向或者直向 9:16，仲可以加標題／日期；錄完經分享表儲存或者下載。</p>" +
    "<h3>Google Maps 10 個停靠點上限</h3><p>Google Maps 路線連結最多 10 個停靠點。超過嗰陣會分做幾段（第 1 段、第 2 段…），每段最多 10 個，段與段之間共用一個停靠點，逐段開就唔會漏。</p>" +
    "<h3>匯出、分享同儲存</h3><p>可以匯出 GPX／KML 俾行山 app、複製分享連結俾朋友（開連結就睇到同一條路線，唔使相）、匯出路線摘要圖，亦可以匯入 GPX 軌跡。路線可以命名儲存喺呢部裝置，之後再開返。</p>" +
    "<h3>安裝做 App（PWA）</h3><p>喺 Safari 開 GitHub 版，撳分享 →「加入主畫面」，就可以好似 app 咁開，開得更快。</p>" +
    "<h3>私隱</h3><p>相片唔會上載，EXIF 喺裝置入面讀。座標會傳送俾：Google Maps（預覽同開啟路線）、OpenStreetMap Nominatim（停靠點地名）、OpenFreeMap／AWS 地形／OSRM 路線服務（開 3D 嗰陣）。儲存嘅路線同設定只存喺你部裝置嘅瀏覽器。</p>",
  gpxImport: "匯入 GPX 軌跡", gpxImported: function(n){ return "已匯入 GPX，" + n + " 個停靠點。"; },
  gpxFail: "讀唔到呢個 GPX 檔案。",
  setOnMap: "喺地圖設定位置", pickerTitle: "喺地圖設定位置",
  pickerHint: "撳地圖上面相片影攝嘅位置，嗰張相就會加入路線。",
  pickerDone: "已加入路線 ✓", pickerLoadFail: "地圖載入唔到，請檢查網絡再試。",
  dupBadge: "同上一個停靠點好接近（可能重複）", outlierBadge: "位置跳得好遠（可能 GPS 出錯）",
  keepBtn: "保留", removeBtn: "移除",
  placeLoading: "搵緊地名…",
  statsTitle: "路線統計", statDist: "路線距離", statDistEst: "路線距離（直線估算）",
  statDuration: "預計時間", statAscent: "總爬升", statDescent: "總下降",
  statHigh: "最高點", statLow: "最低點", statSpan: "相片時間跨度", statPace: "平均速度",
  paceUnit: function(p){ return p + " 分鐘／公里"; },
  segmentNote: function(n){ return "超過 10 個停靠點，Google Maps 路線分做 " + n + " 段逐段開（每段最多 10 個，共用段尾停靠點）："; },
  segmentBtn: function(i){ return "第 " + i + " 段"; },
  shareLinkBtn: "複製分享連結", shareCopied: "分享連結已複製 ✓",
  summaryPngBtn: "匯出摘要圖", exportDone: "已準備好 ✓", exportFail: "匯出失敗，請再試。",
  savedTitle: "已儲存路線", savedSub: "儲存喺呢部裝置嘅瀏覽器（唔包相片檔案），之後可以再開返。",
  saveRouteBtn: "儲存路線", saveNamePh: "路線名稱（可留空）",
  savedEmpty: "未有儲存路線。", savedOk: "已儲存 ✓", savedNeedStops: "揀咗相先可以儲存路線。",
  loadBtn: "開啟", deleteBtn: "刪除", savedDeleted: "已刪除。",
  defaultRouteName: function(d){ return "路線 " + d; },
  summaryCardTitle: "相片變路線", stopsWord: function(n){ return n + " 個停靠點"; },
  privacy2: "<strong>相片唔會上載。</strong>讀取位置（EXIF）全部喺你部裝置嘅瀏覽器入面做；座標會傳送俾 Google Maps 載入預覽、OpenStreetMap Nominatim 顯示停靠點地名，開 3D 嗰陣亦會傳俾地圖／地形／路線服務。設定同儲存嘅路線只存喺呢部裝置。",
  waypointWarn2: function(n){ return "留意：Google Maps 路線連結最多 10 個停靠點。你而家有 " + n + " 個，下面會分段逐段開啟，唔會漏停靠點；app 入面預覽同 3D 路線包含全部停靠點。"; }
});
Object.assign(STR.en, {
  helpBtn: "Help", helpTitle: "Help",
  helpBody: "<h3>Picking photos</h3><p>Tap “Tap here to pick photos” and select several at once. On iPhone, if you see “Options” in the picker, turn on “Location” so the system does not strip location data. Photos need GPS data for a location to be read. Photos without a location are listed under “Photos not added to the route” — tap “Set location on map” to place them yourself.</p>" +
    "<h3>Checking and fixing stops</h3><p>Stops are ordered by capture time; use ↑ ↓ to reorder, ✕ to remove, or “Reverse route”. A stop that duplicates its neighbour or jumps far away (possible bad GPS) gets a warning badge — remove or keep it; the app never deletes automatically.</p>" +
    "<h3>Travel mode and map preview</h3><p>Choose walking / driving / transit / cycling and the preview updates instantly. Map preview is Google Maps; “3D landscape” is a terrain map with the route following roads.</p>" +
    "<h3>3D flythrough and video export</h3><p>Tap “Play flythrough” and the yellow pedestrian walks the route with north always at the top (or choose the follow camera). Speeds: 0.5× / 1× / 2×. Drag the elevation profile to jump to that point. “Export video” records the flythrough in landscape or vertical 9:16, with an optional title/date overlay; save via the share sheet or download.</p>" +
    "<h3>Google Maps 10-stop limit</h3><p>A Google Maps directions link holds at most 10 stops. With more, the route is split into segments (Segment 1, Segment 2…), each up to 10 stops sharing the boundary stop, so nothing is skipped.</p>" +
    "<h3>Export, share and save</h3><p>Export GPX / KML for hiking apps, copy a share link (opening it shows the same route, no photos needed), export a summary image, or import a GPX track. Routes can be named and saved on this device to reopen later.</p>" +
    "<h3>Install as an app (PWA)</h3><p>Open the GitHub version in Safari, tap Share → “Add to Home Screen”, and it opens like an app, faster.</p>" +
    "<h3>Privacy</h3><p>Photos are never uploaded; EXIF is read on your device. Coordinates are sent to Google Maps (preview and opening the route), OpenStreetMap Nominatim (stop place names), and — when you open 3D — map/terrain/routing services. Saved routes and settings stay in this device's browser.</p>",
  gpxImport: "Import GPX track", gpxImported: function(n){ return "GPX imported — " + n + " stops."; },
  gpxFail: "Could not read this GPX file.",
  setOnMap: "Set location on map", pickerTitle: "Set location on map",
  pickerHint: "Tap the map where this photo was taken and it will join the route.",
  pickerDone: "Added to the route ✓", pickerLoadFail: "The map could not load — check your connection and try again.",
  dupBadge: "Very close to the previous stop (possible duplicate)", outlierBadge: "Jumps far from its neighbours (possible bad GPS)",
  keepBtn: "Keep", removeBtn: "Remove",
  placeLoading: "Looking up place…",
  statsTitle: "Route stats", statDist: "Route distance", statDistEst: "Route distance (straight-line estimate)",
  statDuration: "Estimated time", statAscent: "Total ascent", statDescent: "Total descent",
  statHigh: "Highest point", statLow: "Lowest point", statSpan: "Photo time span", statPace: "Average pace",
  paceUnit: function(p){ return p + " min/km"; },
  segmentNote: function(n){ return "More than 10 stops — open the Google Maps route in " + n + " segments (up to 10 stops each, sharing the boundary stop):"; },
  segmentBtn: function(i){ return "Segment " + i; },
  shareLinkBtn: "Copy share link", shareCopied: "Share link copied ✓",
  summaryPngBtn: "Export summary image", exportDone: "Ready ✓", exportFail: "Export failed — please try again.",
  savedTitle: "Saved routes", savedSub: "Saved in this device's browser (photo files are not included) to reopen later.",
  saveRouteBtn: "Save route", saveNamePh: "Route name (optional)",
  savedEmpty: "No saved routes yet.", savedOk: "Saved ✓", savedNeedStops: "Pick photos before saving a route.",
  loadBtn: "Open", deleteBtn: "Delete", savedDeleted: "Deleted.",
  defaultRouteName: function(d){ return "Route " + d; },
  summaryCardTitle: "Photo to Route", stopsWord: function(n){ return n + " stops"; },
  privacy2: "<strong>Photos are never uploaded.</strong> Location data (EXIF) is read entirely in your device's browser; coordinates are sent to Google Maps for the preview, to OpenStreetMap Nominatim for stop place names, and to map/terrain/routing services when you open 3D. Settings and saved routes stay on this device.",
  waypointWarn2: function(n){ return "Note: a Google Maps directions link holds at most 10 stops. You have " + n + ", so use the segment buttons below to open it in parts with nothing skipped; the in-app preview and 3D route include every stop."; }
});

function t(key){ return STR[LANG][key]; }

/* ================= UI ================= */
var state = { stops: [], skipped: [], mode: "walking", seq: 0, status: null, routeInfo: null, dismissed: {} };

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
  if (!p.url) return '<span class="thumb">' + pin + '<span class="noimg">' + escapeHtml(t("photoName")) + "</span></span>";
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

  var issues = detectIssues(stops);
  $("stopsList").innerHTML = stops.map(function(p, i){
    var role = n === 1 ? t("rolePlace") : i === 0 ? t("roleStart") : i === n - 1 ? t("roleEnd") : t("roleVia");
    var roleCls = (i === n - 1 && n > 1) ? "role end" : "role";
    var when = fmtTime(p.time);
    var issue = issues[i] && !state.dismissed[p.id] ? issues[i] : null;
    var place = p.place && p.place[LANG];
    return '<li class="stop">' + thumbHtml(p, i + 1) +
      '<div class="stop-info">' +
        '<div class="stop-top"><span class="' + roleCls + '">' + role + '</span>' +
        '<span class="fname">' + escapeHtml(p.name) + "</span></div>" +
        '<div class="coords">' + p.lat.toFixed(6) + ", " + p.lng.toFixed(6) + "</div>" +
        '<div class="place" data-place-id="' + p.id + '">' + (place ? escapeHtml(place) : "") + "</div>" +
        (issue ? '<div class="issue-badge">' + escapeHtml(t(issue === "dup" ? "dupBadge" : "outlierBadge")) +
          ' <button type="button" class="mini-btn" data-issue-remove="' + i + '">' + escapeHtml(t("removeBtn")) + "</button>" +
          ' <button type="button" class="mini-btn" data-issue-keep="' + i + '">' + escapeHtml(t("keepBtn")) + "</button></div>" : "") +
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
      '<div class="skip-reason">' + reason + "</div>" +
      '<button type="button" class="mini-btn" data-skip-place="' + i + '">' + escapeHtml(t("setOnMap")) + "</button></div>" +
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

  var warn = $("waypointWarn");
  if (n > 10){
    warn.hidden = false;
    warn.textContent = t("waypointWarn2")(n);
  } else warn.hidden = true;

  var segs = n > 10 ? googleSegments(stops) : [];
  $("segmentBox").hidden = !segs.length;
  if (segs.length){
    $("segmentNote").textContent = t("segmentNote")(segs.length);
    $("segmentBtns").innerHTML = segs.map(function(seg, i){
      return '<a class="tool seg-btn" target="_blank" rel="noopener" href="' +
        escapeHtml(googleUrlForPts(seg, state.mode)) + '">' + escapeHtml(t("segmentBtn")(i + 1)) + "</a>";
    }).join("");
  }
  ["shareLinkBtn","gpxBtn","kmlBtn","summaryPngBtn"].forEach(function(id){ $(id).disabled = n < 1; });
  paintStats();
  queuePlaceNames();
}

$("stopsList").addEventListener("click", function(e){
  var rm = e.target.closest("button[data-issue-remove]");
  if (rm){ var ri = +rm.getAttribute("data-issue-remove");
    if (state.stops[ri].url) URL.revokeObjectURL(state.stops[ri].url);
    state.stops.splice(ri, 1); render(); return; }
  var kp = e.target.closest("button[data-issue-keep]");
  if (kp){ state.dismissed[state.stops[+kp.getAttribute("data-issue-keep")].id] = true; render(); return; }
  var btn = e.target.closest("button[data-act]");
  if (!btn) return;
  var i = +btn.getAttribute("data-i"), act = btn.getAttribute("data-act");
  if (act === "remove"){
    if (state.stops[i].url) URL.revokeObjectURL(state.stops[i].url);
    state.stops.splice(i, 1);
  } else if (act === "up" && i > 0){
    var t = state.stops[i-1]; state.stops[i-1] = state.stops[i]; state.stops[i] = t;
  } else if (act === "down" && i < state.stops.length - 1){
    var t2 = state.stops[i+1]; state.stops[i+1] = state.stops[i]; state.stops[i] = t2;
  }
  render();
});
$("skippedList").addEventListener("click", function(e){
  var place = e.target.closest("button[data-skip-place]");
  if (place){ openPicker(+place.getAttribute("data-skip-place")); return; }
  var btn = e.target.closest("button[data-skip-remove]");
  if (!btn) return;
  var i = +btn.getAttribute("data-skip-remove");
  if (state.skipped[i].url) URL.revokeObjectURL(state.skipped[i].url);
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
  state.stops.concat(state.skipped).forEach(function(p){ if (p.url) URL.revokeObjectURL(p.url); });
  state.routeInfo = null; state.dismissed = {};
  state.stops = []; state.skipped = [];
  setStatus(null);
  render();
});

Array.prototype.forEach.call(document.querySelectorAll(".modes button"), function(btn){
  btn.addEventListener("click", function(){
    state.mode = btn.getAttribute("data-mode");
    try { localStorage.setItem("ptr-mode", state.mode); } catch(e){}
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
  $("privacyText").innerHTML = t("privacy2");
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
  try { localStorage.setItem("ptr-lang", lang); } catch(e){}
  paintFeatureLabels();
  paintStatus();
  render();
}
$("langZh").addEventListener("click", function(){ applyLang("zh"); });
(function(){ var _savedLang = "zh", _savedMode = null;
try { _savedLang = localStorage.getItem("ptr-lang") || "zh";
      _savedMode = localStorage.getItem("ptr-mode"); } catch(e){}
if (["walking","driving","transit","bicycling"].indexOf(_savedMode) >= 0) state.mode = _savedMode;
syncModeButtons();
if (location.hash.indexOf("#r=") === 0){
  var _shared = decodeShareRoute(location.hash.slice(3));
  if (_shared){
    state.mode = _shared.mode; syncModeButtons();
    state.stops = _shared.stops.map(function(p){
      return {id: ++state.seq, name: "Stop", url: "", lat: p.lat, lng: p.lng,
              time: p.time ? new Date(p.time) : null, found: true};
    });
  }
}
applyLang(_savedLang === "en" ? "en" : "zh");
if ("serviceWorker" in navigator && location.protocol === "https:" &&
    /(^|\.)github\.io$/.test(location.hostname)){
  navigator.serviceWorker.register("sw.js").catch(function(){});
} })();
$("langEn").addEventListener("click", function(){ applyLang("en"); });


/* ================= 2026-12-24 improvements ================= */
function fmtDist(km){
  return km < 1 ? t("metres")(Math.round(km * 1000)) : t("km")(km.toFixed(1));
}
function fmtDur(sec){
  var m = Math.round(sec / 60);
  return m >= 60 ? t("hoursMins")(Math.floor(m / 60), m % 60) : t("mins")(m);
}
function paintStats(){
  var card = $("statsCard"), stops = state.stops;
  if (stops.length < 2){ card.hidden = true; card.innerHTML = ""; return; }
  var s = computeStats(stops, state.routeInfo);
  var rows = [];
  rows.push([s.routed ? t("statDist") : t("statDistEst"), fmtDist(s.distKm)]);
  if (s.durationSec) rows.push([t("statDuration"), fmtDur(s.durationSec)]);
  if (s.ascent != null) rows.push([t("statAscent"), Math.round(s.ascent) + (LANG === "en" ? " m" : " 米")]);
  if (s.descent != null) rows.push([t("statDescent"), Math.round(s.descent) + (LANG === "en" ? " m" : " 米")]);
  if (s.highest != null) rows.push([t("statHigh"), Math.round(s.highest) + (LANG === "en" ? " m" : " 米")]);
  if (s.lowest != null) rows.push([t("statLow"), Math.round(s.lowest) + (LANG === "en" ? " m" : " 米")]);
  if (s.spanMin) rows.push([t("statSpan"), fmtDur(s.spanMin * 60)]);
  if (s.paceMinPerKm) rows.push([t("statPace"), t("paceUnit")(s.paceMinPerKm.toFixed(1))]);
  card.hidden = false;
  card.innerHTML = "<h3>" + escapeHtml(t("statsTitle")) + "</h3><div class=\"stats-grid\">" +
    rows.map(function(r){ return '<div class="stat"><span>' + escapeHtml(r[0]) +
      "</span><b>" + escapeHtml(r[1]) + "</b></div>"; }).join("") + "</div>";
}
document.addEventListener("photoroute:routeinfo", function(e){
  state.routeInfo = e.detail || null;
  paintStats();
});

/* Place names via Nominatim, throttled + cached */
var placeCache = {}, placeQueue = [], placeBusy = false;
function queuePlaceNames(){
  state.stops.forEach(function(p){
    if (p.place && p.place[LANG] !== undefined) return;
    var key = p.lat.toFixed(5) + "," + p.lng.toFixed(5) + "," + LANG;
    if (placeCache[key] !== undefined){
      p.place = p.place || {}; p.place[LANG] = placeCache[key]; paintPlace(p); return;
    }
    if (!placeQueue.some(function(q){ return q.key === key; }))
      placeQueue.push({key: key, p: p, lang: LANG});
  });
  pumpPlaces();
}
function paintPlace(p){
  var el = document.querySelector('[data-place-id="' + p.id + '"]');
  if (el && p.place) el.textContent = p.place[LANG] || "";
}
function pumpPlaces(){
  if (placeBusy || !placeQueue.length) return;
  placeBusy = true;
  var q = placeQueue.shift();
  var url = "https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=14&lat=" +
    q.p.lat + "&lon=" + q.p.lng + "&accept-language=" + (q.lang === "en" ? "en" : "zh-HK");
  fetch(url).then(function(r){ return r.json(); }).then(function(j){
    var a = (j && j.address) || {};
    var name = j && (j.name || a.neighbourhood || a.suburb || a.village || a.town ||
                     a.city_district || a.city || a.county) || "";
    placeCache[q.key] = name;
    q.p.place = q.p.place || {}; q.p.place[q.lang] = name;
    paintPlace(q.p);
  }).catch(function(){
    placeCache[q.key] = "";
    q.p.place = q.p.place || {}; q.p.place[q.lang] = "";
  }).then(function(){
    setTimeout(function(){ placeBusy = false; pumpPlaces(); }, 1100);
  });
}

/* Help modal */
$("helpBtn").addEventListener("click", function(){
  $("helpTitle").textContent = t("helpTitle");
  $("helpBody").innerHTML = t("helpBody");
  $("helpModal").hidden = false;
});
$("helpClose").addEventListener("click", function(){ $("helpModal").hidden = true; });
$("helpModal").addEventListener("click", function(e){ if (e.target === this) this.hidden = true; });

/* Map picker for skipped photos */
var pickerMap = null, pickerIdx = null;
function openPicker(idx){
  pickerIdx = idx;
  $("pickerTitle").textContent = t("pickerTitle");
  $("pickerHint").textContent = t("pickerHint");
  $("pickerNote").textContent = "";
  $("pickerModal").hidden = false;
  var load = window.PhotoRoute3D && window.PhotoRoute3D.loadAssets;
  if (!load){ $("pickerNote").textContent = t("pickerLoadFail"); return; }
  load(function(ok){
    if (!ok){ $("pickerNote").textContent = t("pickerLoadFail"); return; }
    var c = state.stops.length ? [state.stops[0].lng, state.stops[0].lat] : [114.17, 22.32];
    if (!pickerMap){
      pickerMap = new window.maplibregl.Map({
        container: "pickerMap",
        style: "https://tiles.openfreemap.org/styles/liberty",
        center: c, zoom: 12,
        attributionControl: {compact: true}
      });
      pickerMap.addControl(new window.maplibregl.NavigationControl(), "top-right");
      pickerMap.on("click", function(e){
        if (pickerIdx === null) return;
        var p = state.skipped[pickerIdx];
        if (!p) return;
        p.lat = e.lngLat.lat; p.lng = e.lngLat.lng; p.place = null;
        state.skipped.splice(pickerIdx, 1);
        state.stops.push(p);
        state.stops.sort(function(a, b){
          if (a.time && b.time) return a.time - b.time;
          if (a.time) return -1;
          if (b.time) return 1;
          return a.id - b.id;
        });
        pickerIdx = null;
        $("pickerModal").hidden = true;
        setStatus("added", 1);
        render();
      });
    } else {
      pickerMap.resize();
      pickerMap.jumpTo({center: c, zoom: 12});
    }
  });
}
$("pickerClose").addEventListener("click", function(){
  $("pickerModal").hidden = true; pickerIdx = null;
});
$("pickerModal").addEventListener("click", function(e){
  if (e.target === this){ this.hidden = true; pickerIdx = null; }
});

/* Export helpers: visible feedback + share/download fallback */
function exportNote(msg){
  $("exportNote").textContent = msg;
  setTimeout(function(){ if ($("exportNote").textContent === msg) $("exportNote").textContent = ""; }, 3500);
}
function shareOrDownload(blob, name){
  var file = null;
  try { file = new File([blob], name, {type: blob.type}); } catch(e){}
  function dl(){
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(function(){ URL.revokeObjectURL(a.href); a.remove(); }, 4000);
    exportNote(t("exportDone"));
  }
  if (file && navigator.canShare && navigator.canShare({files: [file]})){
    navigator.share({files: [file], title: name})
      .then(function(){ exportNote(t("exportDone")); })
      .catch(function(err){ if (!err || err.name !== "AbortError") dl(); });
  } else dl();
}
function routeCoordsForExport(){
  return state.routeInfo && state.routeInfo.coords && state.routeInfo.coords.length > 1
    ? state.routeInfo.coords : null;
}
$("gpxBtn").addEventListener("click", function(){
  try {
    shareOrDownload(new Blob([buildGpx(state.stops, routeCoordsForExport(), "Photo to Route")],
      {type: "application/gpx+xml"}), "photo-to-route.gpx");
  } catch(e){ exportNote(t("exportFail")); }
});
$("kmlBtn").addEventListener("click", function(){
  try {
    shareOrDownload(new Blob([buildKml(state.stops, routeCoordsForExport(), "Photo to Route")],
      {type: "application/vnd.google-earth.kml+xml"}), "photo-to-route.kml");
  } catch(e){ exportNote(t("exportFail")); }
});
$("gpxImportBtn").addEventListener("click", function(){ $("gpxInput").click(); });
$("gpxInput").addEventListener("change", function(){
  var f = this.files && this.files[0];
  this.value = "";
  if (!f) return;
  f.text().then(function(text){
    var pts = parseGpx(text);
    if (!pts.length){ exportNote(t("gpxFail")); setStatus(null); $("status").textContent = t("gpxFail"); return; }
    pts.forEach(function(p){
      state.stops.push({id: ++state.seq, name: p.name || "GPX", url: "",
        lat: p.lat, lng: p.lng, time: p.time ? new Date(p.time) : null, found: true});
    });
    $("status").textContent = t("gpxImported")(pts.length);
    render();
  }).catch(function(){ $("status").textContent = t("gpxFail"); });
});
$("shareLinkBtn").addEventListener("click", function(){
  if (!state.stops.length) return;
  var url = location.origin + location.pathname + "#r=" + encodeShareRoute(state.stops, state.mode);
  function done(){ exportNote(t("shareCopied")); }
  if (navigator.clipboard && navigator.clipboard.writeText)
    navigator.clipboard.writeText(url).then(done, function(){ fallbackCopy(url, done); });
  else fallbackCopy(url, done);
});

/* Summary image card (PNG) */
$("summaryPngBtn").addEventListener("click", function(){
  try { shareOrDownload(summaryPngBlob(), "photo-to-route-summary.png"); }
  catch(e){ exportNote(t("exportFail")); }
});
function summaryPngBlob(){
  var W = 1080, H = 1350, cv = document.createElement("canvas");
  cv.width = W; cv.height = H;
  var x = cv.getContext("2d");
  x.fillStyle = "#0d2b26"; x.fillRect(0, 0, W, H);
  x.fillStyle = "#ffffff"; x.font = "900 64px sans-serif";
  x.fillText(t("summaryCardTitle"), 64, 110);
  x.font = "400 36px sans-serif"; x.fillStyle = "#bfe3da";
  x.fillText(new Date().toISOString().slice(0, 10) + " · " + t("stopsWord")(state.stops.length), 64, 168);
  // schematic route
  var stops = state.stops;
  var lats = stops.map(function(p){ return p.lat; }), lngs = stops.map(function(p){ return p.lng; });
  var minLa = Math.min.apply(null, lats), maxLa = Math.max.apply(null, lats);
  var minLn = Math.min.apply(null, lngs), maxLn = Math.max.apply(null, lngs);
  var padLa = (maxLa - minLa) * 0.15 + 0.001, padLn = (maxLn - minLn) * 0.15 + 0.001;
  function px(p){
    return [80 + (p.lng - minLn + padLn) / (maxLn - minLn + 2 * padLn) * (W - 160),
            240 + (1 - (p.lat - minLa + padLa) / (maxLa - minLa + 2 * padLa)) * 620];
  }
  x.strokeStyle = "#e4572e"; x.lineWidth = 10; x.lineJoin = "round"; x.lineCap = "round";
  x.beginPath();
  stops.forEach(function(p, i){ var q = px(p); i ? x.lineTo(q[0], q[1]) : x.moveTo(q[0], q[1]); });
  x.stroke();
  stops.forEach(function(p, i){
    var q = px(p);
    x.fillStyle = "#ffc400"; x.beginPath(); x.arc(q[0], q[1], 26, 0, Math.PI * 2); x.fill();
    x.fillStyle = "#14201c"; x.font = "900 30px sans-serif"; x.textAlign = "center";
    x.fillText(String(i + 1), q[0], q[1] + 11); x.textAlign = "left";
  });
  var s = computeStats(stops, state.routeInfo);
  var lines = [[s.routed ? t("statDist") : t("statDistEst"), fmtDist(s.distKm)]];
  if (s.durationSec) lines.push([t("statDuration"), fmtDur(s.durationSec)]);
  if (s.ascent != null) lines.push([t("statAscent"), Math.round(s.ascent) + " m"]);
  if (s.descent != null) lines.push([t("statDescent"), Math.round(s.descent) + " m"]);
  if (s.spanMin) lines.push([t("statSpan"), fmtDur(s.spanMin * 60)]);
  x.font = "400 40px sans-serif";
  lines.forEach(function(r, i){
    x.fillStyle = "#bfe3da"; x.fillText(r[0], 64, 980 + i * 66);
    x.fillStyle = "#ffffff"; x.font = "800 44px sans-serif";
    x.fillText(r[1], 560, 980 + i * 66); x.font = "400 40px sans-serif";
  });
  var bin = atob(cv.toDataURL("image/png").split(",")[1]);
  var arr = new Uint8Array(bin.length);
  for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], {type: "image/png"});
}

/* Saved routes (localStorage, GitHub version) */
function loadSaved(){
  try { return JSON.parse(localStorage.getItem("ptr-saved-routes") || "[]"); }
  catch(e){ return []; }
}
function storeSaved(list){
  try { localStorage.setItem("ptr-saved-routes", JSON.stringify(list)); } catch(e){}
}
function paintSaved(){
  var list = loadSaved();
  $("savedTitle").textContent = t("savedTitle");
  $("savedSub").textContent = t("savedSub");
  $("saveRouteBtn").textContent = t("saveRouteBtn");
  $("saveName").placeholder = t("saveNamePh");
  $("savedList").innerHTML = list.length ? list.map(function(r, i){
    return '<div class="saved-item"><div class="stop-info"><div class="fname">' +
      escapeHtml(r.name) + '</div><div class="when">' + escapeHtml(t("stopsWord")(r.stops.length)) +
      " · " + escapeHtml(r.savedAt || "") + '</div></div>' +
      '<button type="button" class="mini-btn" data-saved-load="' + i + '">' + escapeHtml(t("loadBtn")) + "</button>" +
      '<button type="button" class="mini-btn danger" data-saved-del="' + i + '">' + escapeHtml(t("deleteBtn")) + "</button></div>";
  }).join("") : '<p class="empty-note">' + escapeHtml(t("savedEmpty")) + "</p>";
}
$("saveRouteBtn").addEventListener("click", function(){
  if (!state.stops.length){ $("savedNote").textContent = t("savedNeedStops"); return; }
  var name = $("saveName").value.trim() ||
    t("defaultRouteName")(new Date().toISOString().slice(0, 10));
  var list = loadSaved();
  list.unshift({name: name, mode: state.mode, savedAt: new Date().toISOString().slice(0, 10),
    stops: state.stops.map(function(p){
      return {lat: p.lat, lng: p.lng, name: p.name,
              time: p.time ? new Date(p.time).getTime() : null};
    })});
  storeSaved(list.slice(0, 30));
  $("saveName").value = "";
  $("savedNote").textContent = t("savedOk");
  paintSaved();
});
$("savedList").addEventListener("click", function(e){
  var load = e.target.closest("button[data-saved-load]");
  var del = e.target.closest("button[data-saved-del]");
  var list = loadSaved();
  if (del){
    list.splice(+del.getAttribute("data-saved-del"), 1);
    storeSaved(list); paintSaved();
    $("savedNote").textContent = t("savedDeleted");
    return;
  }
  if (!load) return;
  var r = list[+load.getAttribute("data-saved-load")];
  if (!r) return;
  state.stops = r.stops.map(function(p){
    return {id: ++state.seq, name: p.name || "Stop", url: "", lat: p.lat, lng: p.lng,
            time: p.time ? new Date(p.time) : null, found: true};
  });
  state.mode = r.mode || "walking";
  syncModeButtons();
  state.routeInfo = null;
  render();
});
function syncModeButtons(){
  Array.prototype.forEach.call(document.querySelectorAll(".modes button"), function(b){
    b.setAttribute("aria-pressed", b.getAttribute("data-mode") === state.mode ? "true" : "false");
  });
}
function paintFeatureLabels(){
  $("helpBtn").textContent = t("helpBtn");
  $("gpxImportBtn").textContent = t("gpxImport");
  $("shareLinkBtn").textContent = t("shareLinkBtn");
  $("summaryPngBtn").textContent = t("summaryPngBtn");
  $("gpxBtn").textContent = "GPX";
  $("kmlBtn").textContent = "KML";
  paintSaved();
}

window.PhotoRoute = {
  getStops: function(){ return state.stops; },
  getMode: function(){ return state.mode; },
  render: render
};
var _render = render;
render = function(){ _render(); document.dispatchEvent(new Event("photoroute:render")); };

var _savedLang = "zh", _savedMode = null;
try { _savedLang = localStorage.getItem("ptr-lang") || "zh";
      _savedMode = localStorage.getItem("ptr-mode"); } catch(e){}
if (["walking","driving","transit","bicycling"].indexOf(_savedMode) >= 0) state.mode = _savedMode;
syncModeButtons();
if (location.hash.indexOf("#r=") === 0){
  var _shared = decodeShareRoute(location.hash.slice(3));
  if (_shared){
    state.mode = _shared.mode; syncModeButtons();
    state.stops = _shared.stops.map(function(p){
      return {id: ++state.seq, name: "Stop", url: "", lat: p.lat, lng: p.lng,
              time: p.time ? new Date(p.time) : null, found: true};
    });
  }
}
applyLang(_savedLang === "en" ? "en" : "zh");
if ("serviceWorker" in navigator && location.protocol === "https:" &&
    /(^|\.)github\.io$/.test(location.hostname)){
  navigator.serviceWorker.register("sw.js").catch(function(){});
}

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
