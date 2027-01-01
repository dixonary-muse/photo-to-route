# Photo to Route｜相片變路線

**▶ 開啟 App / Open the app: https://dixonary-muse.github.io/photo-to-route/**

揀多張相，自動讀每張相嘅拍攝位置同時間，串成一條 Google Maps 路線，仲可以睇 3D 地貌飛行同匯出影片。唔使安裝，手機瀏覽器直接開就用得，亦可以加入主畫面當 app 用。

Pick multiple photos and turn their locations into one Google Maps route, with a 3D landscape flythrough and video export. No installation needed — open it in your phone browser, or add it to your home screen as an app.

## 功能 · Features

- 一次過喺 **Photo Library 揀多張相**（電腦可以拖放）；喺裝置入面讀 **EXIF GPS 位置同拍攝時間**，按時間排成停靠點
- 停靠點可以調次序、移除、掉轉、按拍攝時間重新排序；每個停靠點顯示**地名**（OpenStreetMap Nominatim）
- 重複或者位置跳得好遠嘅停靠點會出**提示徽章**，可以移除或者保留，唔會自動刪
- 讀唔到位置嘅相分開列出原因，可以**喺地圖設定位置**加入路線
- 步行／揸車／公共交通／踩單車；app 入面預覽 Google Maps 路線，撳掣開 Google Maps 或者複製連結
- Google Maps 連結最多 **10 個停靠點**；超過會**分段**（第 1 段、第 2 段…，每段最多 10 個、共用段尾）逐段開啟，唔會漏
- **路線統計卡**：距離、預計時間、總爬升／下降、最高／最低點、相片時間跨度、平均速度
- **匯出 GPX／KML**、**匯入 GPX** 軌跡、**複製分享連結**（開連結睇到同一條路線，唔使相）、**匯出摘要圖** PNG
- **儲存路線**喺裝置（命名、再開、刪除；唔包相片檔案）
- **使用說明**、**中英文介面**、**字體大小**小／中／大；語言、字體同交通方式選擇會記住，語言同字體並同其他 Dixonary GitHub 小工具共用
- **PWA**：可以加入主畫面，app 本體快取，開得更快

- Pick **multiple photos** from your Photo Library at once (drag and drop on desktop); EXIF GPS location and capture time are read on your device and stops are ordered by time
- Reorder, remove, reverse or re-sort stops; each stop shows a **place name** (OpenStreetMap Nominatim)
- Duplicate or far-jumping stops get a **warning badge** — remove or keep; nothing is auto-deleted
- Photos without readable location are listed with the reason and can be placed with **Set location on map**
- Walking / driving / transit / cycling; preview the Google Maps route in the app, open it in Google Maps, or copy the link
- Google Maps links hold at most **10 stops**; with more, open the route in **segments** (Segment 1, Segment 2…, up to 10 each, sharing the boundary stop) so nothing is skipped
- **Route stats card**: distance, estimated time, total ascent/descent, highest/lowest point, photo time span, average pace
- **Export GPX / KML**, **import a GPX** track, **copy a share link** (opening it shows the same route, no photos needed), **export a summary image** PNG
- **Save routes** on the device (name, reopen, delete; photo files not included)
- **Help guide**, **Chinese / English** interface, **font size** small / medium / large; language, font size and travel mode are remembered, with language and font size shared with the other Dixonary GitHub mini apps
- **PWA**: add to home screen; the app shell is cached for faster opening

## 3D 地貌 · 3D landscape

撳「3D 地貌」可以好似 Relive 咁喺 3D 地形上面睇返成條路線：路線跟道路行、相片停靠點、海拔剖面（拖剖面可以跳去嗰一點）、總爬升／下降。播放飛行嗰陣黃色行人會沿路線行，**北面永遠喺地圖上方**（亦可揀跟隨鏡頭），速度 0.5×／1×／2×。**匯出影片**可以揀橫向或者直向 9:16，加標題／日期，經分享表儲存或者下載。3D 只會喺你撳開嗰陣先載入。

Tap "3D landscape" to see the route over 3D terrain, Relive-style: road-following route, photo stops, elevation profile (drag it to seek), total ascent/descent. During the flythrough a yellow pedestrian walks the route with **north always at the top** (or choose the follow camera), at 0.5× / 1× / 2× speed. **Export video** in landscape or vertical 9:16 with an optional title/date overlay, saved via the share sheet or download. The 3D view loads only when you open it.

## 安裝做 App · Install as an app (PWA)

iPhone Safari 開上面條連結 → 分享 →「加入主畫面」。Android Chrome 開連結 → 選單 →「安裝應用程式／加入主畫面」。

On iPhone Safari open the link above → Share → "Add to Home Screen". On Android Chrome open the link → menu → "Install app / Add to Home screen".

## 私隱 · Privacy

相片只會喺你自己部機嘅瀏覽器入面處理，**唔會上載**。座標會傳送俾：Google Maps（預覽同開啟路線）、OpenStreetMap Nominatim（停靠點地名），開 3D 嗰陣亦會傳俾 OpenFreeMap（底圖）、AWS 地形同 OSRM／FOSSGIS（路線計算）。設定同儲存嘅路線只存喺你部裝置嘅瀏覽器（localStorage），唔會傳送出去。

Photos are processed only in your own browser — **never uploaded**. Coordinates are sent to Google Maps (preview and opening the route), OpenStreetMap Nominatim (stop place names), and — when you open 3D — OpenFreeMap (basemap), AWS Terrain Tiles and OSRM/FOSSGIS (routing). Settings and saved routes stay in your device's browser (localStorage) and are not sent anywhere.

## 備註 · Notes

- iPhone 揀相嗰陣如果讀唔到位置，喺揀相畫面撳「選項」，開返「位置」再揀過
- Google Maps 路線連結最多 10 個停靠點，超過會分段開啟
- 預計時間同距離係路線服務估算，實際以 Google Maps／現場為準
- 影片匯出格式視乎瀏覽器支援（優先 MP4，唔支援就 WebM）

- On iPhone, if locations cannot be read, tap "Options" in the photo picker, turn on "Location", and pick again
- A Google Maps directions link holds at most 10 stops; longer routes open in segments
- Estimated time and distance come from the routing service; actual figures per Google Maps / on the ground
- Video format depends on browser support (MP4 preferred, WebM fallback)

## 技術 · Tech

檔案：`index.html`、`manifest.webmanifest`、`sw.js`、`assets/style.css`、`assets/app.js`、`assets/route3d.js`、`assets/map/maplibre-gl.js`／`.css`（自架 MapLibre）、`assets/icons/`、`assets/favicon.svg`。瀏覽器平行載入，經 GitHub Pages 發布，純瀏覽器運行；發布版 JS/CSS 已 minify。

Files: `index.html`, `manifest.webmanifest`, `sw.js`, `assets/style.css`, `assets/app.js`, `assets/route3d.js`, `assets/map/maplibre-gl.js` / `.css` (self-hosted MapLibre), `assets/icons/`, `assets/favicon.svg`. Loaded in parallel by the browser, hosted on GitHub Pages, running entirely in the browser; published JS/CSS is minified.
