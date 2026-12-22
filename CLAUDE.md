# CLAUDE.md — workout-pwa

iPhone 用的健身紀錄 PWA，取代 Strong：課表輪替、記組數、**練完自動算好下一場重量**（雙重漸進）。
企劃（Claude Docs）：https://claude.ai/artifact/Y99LXFFfb2Ad7ZVyk6YE6G
規則出處：`../fitness/增重計畫.md`（雙重漸進）；訓練紀錄本體仍在 `../fitness/訓練紀錄.md`。

零依賴純前端（ES modules，無建置步驟）＋ GitHub Pages。版本號在 `js/version.js`（改版時同步改 `sw.js` 的 `CACHE`）。

## 執行

```
python tools/dev_server.py 8782     # 或根目錄 .claude/launch.json 的 workout-pwa（送 no-store，避免 module 快取）
node --test tests/*.test.js         # 用檔案形式，別用 node --test tests/
python tools/make_icons.py          # 改圖示時
```

本機（http）不註冊 Service Worker，只有 https（Pages）才註冊——它是「先回快取、背景更新」，開發時會讓改動要重整兩次才看得到。

## 架構

```
index.html / css/style.css / manifest.webmanifest / sw.js / icons/
js/
  version.js          VERSION
  library.js          內建動作庫（名稱｜部位｜類別），動作選單用；不收有氧、計時、輔助類
  names.js            動作中文名（動作＋器材對照表組出來）；設定頁切換 中文／English／雙語，app.js 的 nm()（一行）／nmH()（雙語兩行）
  program.js          預設課表（六個、輪替順序）與動作設定（單位、最小級距、自重/負重、休息秒數、匯入別名）
                      只是第一次開 App 的預設值；使用者改過的存在 IndexedDB，不回寫這個檔
  store.js            IndexedDB：kv（program、settings、draft、snapshot）＋ sessions
  app.js              畫面（版面照 Strong）：開始鍛鍊（課表清單＋預覽＋課表編輯 openRoutineEditor）/ 訓練中（拖曳排序 startDrag）/ 完成摘要 / 歷程（卡片＋詳細頁）/ 設定（匯入、文字大小、語系、備份；動作的單位／級距改在訓練中表頭的單位選單 openKindSheet）
                      動作選單 pickExercise()：可搜尋；Strong 舊紀錄裡沒對到的動作「建立」後會把同名舊紀錄連上（補 exId、重算容量）
  engine/             純函式零 DOM，全部有測試
    progression.js    第一層規則（雙重漸進、停滯標記、級距未知時 needsStep）
    parse.js          Strong 分享文字與簡寫格式的解析、對應課表與動作（mapToProgram）
    csv.js            Strong「匯出 Strong 資料」CSV 的解析（格式觀察寫在檔頭：沒有單位欄、標記列）
    stats.js          容量、PR（Epley 估計 1RM）、時長、熱身提示、課表輪替；prIndex 逐組 PR 標記（1RM／整場容量／同次數以上最重）
tests/                整個目錄只在本機（gitignore）：fixtures 是真實訓練資料，期望值也是實際重量次數
  fixtures/
```

## 規則重點（改之前先看企劃「自動調課表規則」）

- 進度以「課表×動作」各自算（腿 A、腿 B 的 Hip Thrust 不共用）。最小級距是「動作」層級（同一台機器）。
- 只看前 N 組；同場兩種重量以最重的為準，最重之後降重＝未滿；最重之前漸增上去的組次數做滿照算。
- 停滯：同重量、**沒做滿**的連續場次中，最好的總次數之後已過 ≥3 場。做滿卻沒加重的場次不算停滯。
- 第一層只標記停滯，不自動改課表（第二層檢討要使用者按套用，尚未實作）。
- 課表×動作沒有紀錄（剛換進課表的動作）時，目標改參考其他課表／舊紀錄裡這個動作的最後一場，畫面標「參考其他課表的紀錄」。
- 「下一場」＝最久沒練的課表（2026-12-22 使用者選的，不照固定輪替；沒練過的最優先）。
- 組別類型：draft 的組有 t（w 熱身／d 遞減／f 力竭）。存檔時 w、d 放 `extra`，`sets` 只放正式組（含 f），引擎（加重、容量、PR）只看 sets。
- 休息秒數存在動作上（訓練中改了會記住）；0＝不計時。
- `tests/progression.test.js` 的 33 列＝企劃「規則試算」表，改規則要讓這張表仍然全過，或先跟使用者確認表要改。

## 資料

- **全部歷史用 CSV**：`tests/fixtures/strong_workouts-2026-12-21.csv`（2024-03-21～2026-12-21，582 場）是使用者實際匯出的檔案，中文介面。CSV 沒有單位欄，重量是動作在 Strong 裡的單位 → 單位靠 `program.js`；對不上的舊動作單位未知（容量不算、標＊）。
- 分享文字只有一份真正的原文（12-20 背 A），其他 16 場是簡寫；分享原文的其他變體（熱身組、自重、英文介面）是推測的格式，**拿到新的原文就補進 fixtures**。
- 匯入去重以開始時間（到分鐘）判斷；之前貼文字匯入的場次遇到 CSV 會被換成 CSV 版。
- fixtures 照使用者貼的原樣保留，包含 `../fitness/訓練紀錄.md` 標「待確認」的那兩筆疑似轉貼錯誤。
- 資料目前只存在手機（IndexedDB）。第二階段接 Firestore（匿名登入），資料結構已按「一位使用者一份」設計。

## 樣式

- `css/style.css` 一律用 rem（1px 邊框除外）：設定頁「文字大小」靠改 html 的 font-size 整體縮放，寫 px 的地方不會跟著縮。不要用 CSS zoom（測過版面會壞）。
- 彈出框鎖背景用 `html.lock`（overflow:hidden），不要把 body 設 position:fixed（iPhone 主畫面 App 底部會露出色塊）。

## 部署

GitHub repo `Vlin12321/workout-pwa`（公開，Pages 免費版需要），Pages 從 main 根目錄出。
`tests/` 不進 repo（見上）。repo 裡不放任何訓練資料，資料只在手機。

## 目前狀態與待辦（2026-12-22 交接，v0.2.7）

企劃已同步到 v0.2.7（開頭「目前進度」一節＋「已確認的決定」表）。

- **MVP 功能都上線了**，等使用者用 iPhone 實練一輪（六場）不開 Strong＝驗收。他回報手感問題就照單修，一次一版。
- MVP 唯一沒做的：匯入 Strong 時把「第一組低於該場最重組 90%」標成「可能是熱身」並列清單確認（企劃「熱身組」一節）。影響只有容量偏高，加重判斷不受影響；要做先問他。
- 第二階段全未做：Firestore 同步（匿名登入）、每輪檢討（排程讀 Firestore→寫待確認變更→推 TG）、部位組數表、重量趨勢圖、記錄實際組間休息秒數。順序跟他確認再動工。
- 休息倒數通知：iOS PWA 做不到本機通知，要原生 App（Capacitor Local Notifications）；他說先不做。
- 使用者的溝通方式：一次丟編號清單（常附 Strong 截圖），直接照做；真的有歧義才問。介面大致照 Strong，但他要求的差異化（單欄課表清單、中英切換、文字大小）要保留，不要做運動／商店頁，不要用 Strong 的動作圖（用字母方塊）。
- 每次瀏覽器測試完要刪掉測試用 IndexedDB（`workout-pwa`）並 preview_stop。
