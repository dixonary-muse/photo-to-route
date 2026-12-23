# Photo to Route｜相片變路線

**▶ 開啟 App / Open the app: https://dixonary-muse.github.io/photo-to-route/**

揀多張相，自動讀每張相嘅拍攝位置同時間，串成一條 Google Maps 路線。唔使安裝，手機瀏覽器直接開就用得。

Pick multiple photos and turn their locations into one Google Maps route. No installation needed — just open it in your phone browser.

## 功能 · Features

- 一次過喺 **Photo Library 揀多張相**（電腦可以拖放）
- 喺你部機嘅瀏覽器入面讀每張相嘅 **EXIF GPS 位置同拍攝時間**，按時間排成停靠點
- 停靠點可以調次序、移除、掉轉，或者按拍攝時間重新排序
- 喺 app 入面直接**預覽成條 Google Maps 路線**
- 可揀步行／揸車／公共交通／踩單車，撳「喺 Google Maps 開啟路線」跳去 Google Maps，亦可以複製連結
- 讀唔到位置嘅相會分開列出原因，唔會靜靜雞消失
- **中英文介面**切換
- **字體大小**小／中／大切換，選擇會記住

- Pick **multiple photos** from your Photo Library at once (drag and drop on desktop)
- Reads each photo's **EXIF GPS location and capture time** in your browser and orders the stops by time
- Reorder, remove or reverse stops, or re-sort by capture time
- **Preview the full Google Maps route** inside the app
- Choose walking / driving / transit / cycling, open the route in Google Maps, or copy the link
- Photos without readable location are listed separately with the reason
- **Chinese / English** interface toggle
- **Font size** small / medium / large toggle, remembered

## 私隱 · Privacy

相片只會喺你自己部機嘅瀏覽器入面處理，**唔會上載、唔會儲存**。

Photos are processed only in your own browser — **never uploaded, never stored**.

## 備註 · Notes

- iPhone 揀相嗰陣如果讀唔到位置，喺揀相畫面撳「選項」，開返「位置」再揀過
- Google Maps 路線最多 11 個停靠點（起點＋9 個途經點＋終點），多過會提示

- On iPhone, if locations cannot be read, tap "Options" in the photo picker, turn on "Location", and pick again
- A Google Maps route supports up to 11 stops (origin + 9 waypoints + destination); the app warns you if you pick more

## 技術 · Tech

檔案結構：`index.html` + `assets/style.css` + `assets/app.js` + `assets/images/`，瀏覽器會平行載入，經 GitHub Pages 發布，純瀏覽器運行。冇任何儲存或資料提交。

File structure: `index.html` + `assets/style.css` + `assets/app.js` + `assets/images/`, loaded in parallel by the browser. Hosted on GitHub Pages, running entirely in the browser. No storage or data submission.

> Published `assets/app.js` and `assets/style.css` are minified for faster loading. 發布版 JS/CSS 已 minify，載入更快。

## 3D 地貌 · 3D landscape

撳「3D 地貌」可以好似 Relive 咁喺 3D 地形上面睇返成條路線：相片停靠點、海拔剖面、總爬升／下降，仲可以播放飛行路線同**匯出影片**（經分享表儲存或者下載）。3D 地貌只會喺你撳開嗰陣先載入，座標會傳送俾地圖／路線服務（OpenFreeMap、AWS 地形、OSRM）嚟畫地圖同路線，相片本身唔會上載。

Tap "3D landscape" to see the route over 3D terrain, Relive-style: photo stops, elevation profile, total ascent/descent, a flythrough playback, and **video export** (save via the share sheet or download). The 3D view loads only when you open it; coordinates go to map/routing services (OpenFreeMap, AWS terrain, OSRM) to draw the map and route — photos themselves are never uploaded.
