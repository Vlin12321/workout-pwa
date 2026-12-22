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
  program.js          預設課表（六個、輪替順序）與動作設定（單位、最小級距、自重/負重、休息秒數、匯入別名）
                      只是第一次開 App 的預設值；使用者改過的存在 IndexedDB，不回寫這個檔
  store.js            IndexedDB：kv（program、settings、draft、snapshot）＋ sessions
  app.js              畫面：今天 / 訓練中 / 完成摘要 / 紀錄 / 設定（匯入、備份、課表設定）
  engine/             純函式零 DOM，全部有測試
    progression.js    第一層規則（雙重漸進、停滯標記、級距未知時 needsStep）
    parse.js          Strong 分享文字與簡寫格式的解析、對應課表與動作（mapToProgram）
    csv.js            Strong「匯出 Strong 資料」CSV 的解析（格式觀察寫在檔頭：沒有單位欄、標記列）
    stats.js          容量、PR（Epley 估計 1RM）、時長、熱身提示、課表輪替
tests/                整個目錄只在本機（gitignore）：fixtures 是真實訓練資料，期望值也是實際重量次數
  fixtures/
```

## 規則重點（改之前先看企劃「自動調課表規則」）

- 進度以「課表×動作」各自算（腿 A、腿 B 的 Hip Thrust 不共用）。最小級距是「動作」層級（同一台機器）。
- 只看前 N 組；同場兩種重量以最重的為準，最重之後降重＝未滿；最重之前漸增上去的組次數做滿照算。
- 停滯：同重量、**沒做滿**的連續場次中，最好的總次數之後已過 ≥3 場。做滿卻沒加重的場次不算停滯。
- 第一層只標記停滯，不自動改課表（第二層檢討要使用者按套用，尚未實作）。
- `tests/progression.test.js` 的 33 列＝企劃「規則試算」表，改規則要讓這張表仍然全過，或先跟使用者確認表要改。

## 資料

- **全部歷史用 CSV**：`tests/fixtures/strong_workouts-2026-12-21.csv`（2024-03-21～2026-12-21，582 場）是使用者實際匯出的檔案，中文介面。CSV 沒有單位欄，重量是動作在 Strong 裡的單位 → 單位靠 `program.js`；對不上的舊動作單位未知（容量不算、標＊）。
- 分享文字只有一份真正的原文（12-20 背 A），其他 16 場是簡寫；分享原文的其他變體（熱身組、自重、英文介面）是推測的格式，**拿到新的原文就補進 fixtures**。
- 匯入去重以開始時間（到分鐘）判斷；之前貼文字匯入的場次遇到 CSV 會被換成 CSV 版。
- fixtures 照使用者貼的原樣保留，包含 `../fitness/訓練紀錄.md` 標「待確認」的那兩筆疑似轉貼錯誤。
- 資料目前只存在手機（IndexedDB）。第二階段接 Firestore（匿名登入），資料結構已按「一位使用者一份」設計。

## 部署

GitHub repo `Vlin12321/workout-pwa`（公開，Pages 免費版需要），Pages 從 main 根目錄出。
`tests/` 不進 repo（見上）。repo 裡不放任何訓練資料，資料只在手機。

## 待辦

見 `CHANGELOG.md` 最上面一版的「待確認」與企劃「功能範圍」第 2、3 階段。
