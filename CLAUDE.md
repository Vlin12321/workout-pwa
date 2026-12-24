# CLAUDE.md — workout-pwa

iPhone 用的健身紀錄 PWA，取代 Strong：課表輪替、記組數、**練完自動算好下一場重量**（雙重漸進）。
企劃（Claude Docs）：https://claude.ai/artifact/Y99LXFFfb2Ad7ZVyk6YE6G
規則出處：`../fitness/增重計畫.md`（雙重漸進）；訓練紀錄本體仍在 `../fitness/訓練紀錄.md`。

零依賴純前端（ES modules，無建置步驟）＋ GitHub Pages。版本號在 `js/version.js`（改版時同步改 `sw.js` 的 `CACHE`）。

## 執行

```
python tools/dev_server.py 8782     # 或根目錄 .claude/launch.json 的 workout-pwa（送 no-store，避免 module 快取）
node --test tests/*.test.js         # 用檔案形式，別用 node --test tests/
python -m unittest tests.test_ai_review   # 電腦端 AI 檢討（假 Firestore、假 claude）
python tools/make_icons.py          # 改圖示時
```

本機（http）不註冊 Service Worker，只有 https（Pages）才註冊——它只回快取、不在背景更新（v0.3.2 起，避免新舊檔案混用），**更新只靠換 `CACHE` 版本號，改版沒 bump 手機就收不到**（tests/backup.test.js 會檢查版本一致、離線清單沒漏檔）。

## 架構

```
index.html / css/style.css / manifest.webmanifest / sw.js / icons/
js/
  version.js          VERSION
  library.js          內建動作庫（名稱｜部位｜類別），動作選單用；不收有氧、計時、輔助類
  names.js            動作中文名（動作＋器材對照表組出來）；設定頁切換 中文／English／雙語，app.js 的 nm()（一行）／nmH()（雙語兩行）
  program.js          預設課表（六個、輪替順序）與動作設定（單位、最小級距、自重/負重、休息秒數、匯入別名）
                      只是第一次開 App 的預設值；使用者改過的存在 IndexedDB，不回寫這個檔
  store.js            IndexedDB（連線被 iOS 切斷會重開再試一次，還是不行丟 StorageError → app.js 顯示提示）：kv（program、settings、draft、snapshot、syncQueue、syncMeta）＋ sessions；寫入時通知 sync.js（onChange）
  sync.js             雲端同步：匿名登入＋上傳佇列（結構與佇列格式寫在檔頭）；Firebase SDK 從 gstatic CDN 動態載入（13.5.1）；唯一的下載是 AI 檢討 fetchReviews（存 kv 'reviews'）
  firebase-config.js  Firebase 網頁設定（可公開）
  app.js              畫面（版面照 Strong）：開始鍛鍊（課表清單＋預覽＋課表編輯 openRoutineEditor）/ 訓練中（拖曳排序 startDrag）/ 完成摘要 / 歷程（卡片＋詳細頁＋編輯紀錄 openSessionEditor）/ 統計（renderStats：部位組數）/ 設定（匯入、文字大小、語系、備份；動作的單位／級距改在訓練中表頭的單位選單 openKindSheet）
                      動作選單 pickExercise()：可搜尋；Strong 舊紀錄裡沒對到的動作「建立」後會把同名舊紀錄連上（補 exId、重算容量）
  engine/             純函式零 DOM，全部有測試
    progression.js    第一層規則（雙重漸進、停滯標記、級距未知時 needsStep；減過組只看減組之後有沒有做滿）
    backup.js         備份檔檢查與整理（壞場次略過、課表壞掉保留現在的）；還原前 app.js restoreFrom 會先存本機快照
    parse.js          Strong 分享文字與簡寫格式的解析、對應課表與動作（mapToProgram）
    csv.js            Strong「匯出 Strong 資料」CSV 的解析（格式觀察寫在檔頭：沒有單位欄、標記列）
    stats.js          容量、PR（Epley 估計 1RM）、時長、熱身提示、課表輪替；prIndex 逐組 PR 標記（1RM／整場容量／同次數以上最重）
    review.js         每場檢討：compareSets（跟上一場比）、suggest／applySuggestion（建議卡）；planNext（下一場目標＝規則＋減組＋pin，App 與 review_context 都用這個）；keepIncrease（組數變多時保住該加的重量）；課表動作上的 origSets／reducedAt／pin 欄位說明在檔頭
                      AI 加組卡：addSetBlock（能不能套用）／applyAddSet；減組卡：cutSetBlock／applyCutSet；app.js 的 aiCard／aiReviewHtml／actAi 畫在統計頁上方與歷程詳細頁
    trend.js          動作趨勢：exerciseIndex、trendOf（每場最重組／估計 1RM／最多次數）、niceTicks；畫圖在 app.js openTrend（手刻 SVG、單一 y 軸）
    parts.js          部位組數（動作名稱→部位的規則表、一輪＝每課表各取第 k 場）；tests/parts.test.js 用使用者 10-19 手算表驗證
firestore.rules       Firestore 安全規則（改完跑 python tools/deploy_rules.py）
tools/
  ai_review.py        電腦端 AI 檢討（流程、登入過期處理、參數寫在檔頭）；排程 workout-pwa-ai-review 每天 23:50 跑
  review_context.mjs  把一場訓練整理成給 Claude 的 JSON（用 App 的引擎：比對、規則卡、部位組數、課表）
  install_review_task.ps1  註冊排程（-Status 看狀態、-Remove 移除）
secrets/              服務帳戶金鑰（gitignore；電腦端排程讀寫 Firestore 用，絕不能進 repo 或貼進對話）
  ai-review/          AI 檢討的 state.json（登入停止記號、失敗次數）、log.txt（每次花多少 token 也記在這）
tests/                整個目錄只在本機（gitignore）：fixtures 是真實訓練資料，期望值也是實際重量次數
  fixtures/
```

## 規則重點（改之前先看企劃「自動調課表規則」）

- 進度以「課表×動作」各自算（腿 A、腿 B 的 Hip Thrust 不共用）。最小級距是「動作」層級（同一台機器）。
- 只看前 N 組；同場兩種重量以最重的為準，最重之後降重＝未滿；最重之前漸增上去的組次數做滿照算。
- 停滯：同重量、**沒做滿**的連續場次，從總次數最好那場算起（**含那場**）≥3 場。做滿卻沒加重的場次不算停滯。
- 第一層只標記停滯，不自動改課表；第二層檢討出建議卡，使用者按「套用」才改（v0.2.9）。
- 減組後要用原重量把新的組數做滿一次才加重；加回一組／AI 加組／手動加組不會吃掉正要加的重量（用 `pin` 固定，用過的 pin 不刪、有新紀錄自己失效）。
- 打勾要有次數與重量（負重動作可以 +0）；空白不當 0。改重量只帶到同類型的組（熱身／遞減／正式互不影響）。
- **全部不管體重**（2026-12-22 使用者決定）：App 不問、不存、不算體重；負重動作降重只看負重（+16 → +14），不算進容量；AI 檢討也不送體重。
- 課表×動作沒有紀錄（剛換進課表的動作）時，目標改參考其他課表／舊紀錄裡這個動作的最後一場，畫面標「參考其他課表的紀錄」。
- 「下一場」＝最久沒練的課表（2026-12-22 使用者選的，不照固定輪替；沒練過的最優先）。
- 組別類型：draft 的組有 t（w 熱身／d 遞減／f 力竭）。存檔時 w、d 放 `extra`，`sets` 只放正式組（含 f），引擎（加重、容量、PR）只看 sets。
- 休息秒數存在動作上（訓練中改了會記住）；0＝不計時。倒數列一次加減 5 秒，時間到只留「關閉」（使用者要求）。
- 訓練頁的調整標示（使用者要求看得出增重、減重、加減組）：`planChange` 算、開始訓練時存在 draft 的 `change`；組數靠課表動作的 `setsFrom {n, at}`，改組數的地方都要過 `markSets`。
- 提膝上限 4×10（2026-12-22 使用者定，原暫定 15）；load() 裡有一次性 migration（`program.mig.kneeRaise10`）把手機上已存的 15 改成 10。
- `tests/progression.test.js` 的 33 列＝企劃「規則試算」表，改規則要讓這張表仍然全過，或先跟使用者確認表要改。

## 資料

- **全部歷史用 CSV**：`tests/fixtures/strong_workouts-2026-12-21.csv`（2024-03-21～2026-12-21，582 場）是使用者實際匯出的檔案，中文介面。CSV 沒有單位欄，重量是動作在 Strong 裡的單位 → 單位靠 `program.js`；對不上的舊動作單位未知（容量不算、標＊）。
- 分享文字只有一份真正的原文（12-20 背 A），其他 16 場是簡寫；分享原文的其他變體（熱身組、自重、英文介面）是推測的格式，**拿到新的原文就補進 fixtures**。
- 匯入去重以開始時間（到分鐘）判斷；之前貼文字匯入的場次遇到 CSV 會被換成 CSV 版（手動編輯過的 `edited` 場次除外）。改過開始時間的場次再匯入同一份 CSV 會變成兩場（對不上時間）。
- fixtures 照使用者貼的原樣保留，包含 `../fitness/訓練紀錄.md` 標「待確認」的那兩筆疑似轉貼錯誤。
- 手機 IndexedDB 是主體；v0.3.0 起自動上傳到 Firestore `users/{uid}/`（program、settings 在 user 文件，sessions 子集合）。只上傳不下載（單一裝置），唯一例外是 `reviews` 子集合（v0.3.1，電腦端寫、App 只讀；加組卡的套用／略過記在 `program.aiAdd[檢討id|第幾張]`＝a／s、減組卡是 `檢討id|c第幾張`，跟著 program 上傳）。
- 匿名帳號綁 iPhone 上的 App：刪 App／清 Safari 資料＝新 uid，舊雲端資料接不回（使用者已被告知，備份仍要匯出）。電腦端**只認白名單** `secrets/ai-review/uids.json` 裡的 uid（v0.3.2；匿名登入開放、設定公開，任何人都能建帳號冒充，不可改回「取 updatedAt 最新的」）。
- 瀏覽器測試會在真專案建匿名帳號：測完用 firebase_admin 刪掉（`db.recursive_delete(users/{uid})`＋`auth.delete_user`），本機還要刪 `firebaseLocalStorageDb` 等 IndexedDB。Python 已裝 firebase-admin。

## 樣式

- `css/style.css` 一律用 rem（1px 邊框除外）：設定頁「文字大小」靠改 html 的 font-size 整體縮放，寫 px 的地方不會跟著縮。不要用 CSS zoom（測過版面會壞）。
- 彈出框鎖背景用 `html.lock`（overflow:hidden），不要把 body 設 position:fixed（iPhone 主畫面 App 底部會露出色塊）。
- iOS 收鍵盤後 `visualViewport.offsetTop` 可能不歸零，固定元素會整排上移（v0.3.7，app.js `fixViewport`／css `html.vvfix` 補償）。新增 position:fixed 或 sticky 的元素要一起加進 `html.vvfix` 那兩行；電腦上重現不了，用假的 offsetTop 測。

## 部署

GitHub repo `Vlin12321/workout-pwa`（公開，Pages 免費版需要），Pages 從 main 根目錄出。
`tests/` 不進 repo（見上）。repo 裡不放任何訓練資料，資料只在手機。

## 目前狀態與待辦（2026-12-24，v0.3.7）

企劃已同步到 v0.2.7（開頭「目前進度」一節＋「已確認的決定」表）。

- **v0.3.2 是審計修正**（報告 `../docs/reports/audit-workout-pwa-2026-12-22.md`，30 項）。手機已加入白名單、電腦已 `/login`；待他用 App 練完第一場，確認 23:50 的檢討有寫進 App 並推 TG。
- **MVP 功能都上線了**，等使用者用 iPhone 實練一輪（六場）不開 Strong＝驗收。他回報手感問題就照單修，一次一版。
- 匯入熱身標記：**不做**（2026-12-22 使用者說匯入的紀錄都不含熱身組）。
- 第二階段（2026-12-22 重新定案，未動工）：
  - 順序：~~部位組數表~~（v0.2.8）→ ~~每場比對與建議卡~~（v0.2.9）→ ~~趨勢圖~~（v0.2.10）→ ~~Firestore 同步~~（v0.3.0，Firebase 專案 `workout-pwa-45b12`、asia-east1、匿名登入不開自動清理）→ ~~排程 AI 檢討~~（v0.3.1，見下面「AI 檢討（v0.3.1）」）。
  - 檢討改成**每場跟同課表上一次比**（完成摘要頁標進步／持平／退步＋建議卡「套用／略過」），不等六個課表一輪。
  - **不做組間休息秒數**：休息一律假設足夠，建議裡不出「休息太短」。
  - **停滯不換變化式**：建議卡只有「減 1 組」；`../fitness/增重計畫.md` 規則 4 與企劃要同步改。
  - 建議卡規則（v0.2.9 已實作；`增重計畫.md` 規則 4、5 與企劃「第二層：每場檢討」已同步；2026-12-22 使用者定案，依據 `docs/research-progression-firebase.md`）：停滯 3 場→減 1 組（每動作最多減 1 次、不低於 2 組）；減組後仍停滯→下一場降約 10%（取可掛重量）、組數恢復再爬；退步 1 場只標記，連續 2 場退步＝停滯；自重做滿→提示改負重（從最小一級）；減組後做滿加重→提示加回那組。
  - 部位組數不足的「加組建議」交給 AI（v0.3.1 的加組卡）。
  - **規則 vs AI 分工（2026-12-22 使用者定案）**：建議卡（加重／減組／降重的時機與數字）**維持規則決定**，不改成 AI——一致、即時、離線可用、有 33 列試算表把關。AI 檢討只做補充：跨動作／部位的判斷、部位組數不足時建議加在哪個課表哪個動作（可出「加組」卡，一樣套用／略過）、參考使用者的其他健身紀錄、用文字說明原因。AI 認為某張規則卡這次不適用時只寫說明，**不改、不撤規則卡**，由使用者自己略過。**紀錄一律當作正確**（v0.3.4，使用者要求）：不抓異常、不請他確認有沒有記錯；v0.3.3 以前的舊檢討還有 `anomalies` 欄位，App 照樣顯示。（這個 repo 是公開的：檢討內容與個人紀錄細節不寫進 repo 檔案。）
  - **AI 檢討（v0.3.1）**：觸發時機 2026-12-22 使用者改成**每天 23:50**（原本是練完 30 分鐘內）。排程 `workout-pwa-ai-review` 23:50 跑 `tools/ai_review.py`，之後到 03:50 每 30 分鐘再看一次（同一天第二場、額度網路出錯補做），電腦沒開就開機後補跑（pythonw、不跳視窗）：只查最近 7 天 `source=='app'` 且沒有 review 的場次，沒有就結束（不花 token、讀取量只有那幾天的場次）；有才整份讀下來、`claude -p --model sonnet --tools "" --system-prompt …`（空暫存資料夾當 cwd，不載 CLAUDE.md／hook）。給 Claude 的背景只有 `../fitness/增重計畫.md` 的「訓練：雙重漸進」一節，含敏感字眼的行整行濾掉（字表在 `secrets/ai-review/sensitive.txt`，**不可寫進程式或文件**：repo 公開；讀不到字表就不送個人背景）（只在 prompt，不進 repo）；找不到那一節就不送。加組卡程式再驗一次：部位要是 low、`planned`（照現在課表算一輪）加上待處理的加組卡也低於目標（v0.3.6，免得套用後還沒練到又重複建議）、動作在課表、沒減組、加完 ≤6 組、沒有同一張待處理。
    - 減組卡（v0.3.5，`cutSets`，使用者要求）：部位超過上限時建議固定減 1～2 組。程式再驗：實際組數與 `planned`（照現在課表算一輪）都超過上限、動作直接練那個部位（係數 1）、減完 ≥2 組且沒有部位的 planned 低於目標、沒減組、沒有同動作的待處理卡、28 天內沒被略過。跟規則的減組不同：不記 `origSets`，之後不提示加回來。
    - 登入過期：回覆含 authenticate／OAuth 等 → `secrets/ai-review/state.json` 記 auth_blocked＋推一次 TG（24 小時內不重推），之後排程直接結束；`~/.claude/.credentials.json` 修改時間變了（使用者 /login）就自動恢復，或 `python tools/ai_review.py --resume`。額度／網路／逾時這類暫時性錯誤不計次、拉長間隔一直試（卡超過 6 小時推一次 TG）；其他錯誤滿 3 次推 TG 跳過。
    - 白名單：`--allow <代碼前 8 碼>`、`--disallow`、`--status`。雲端出現不認得的 uid 會推 TG（24 小時最多一則），重裝 App 換 uid 時也是走這條。檢討後又改過的場次，App 標「可能過期」（`sessionEdited`），不重做。
    - 測試：`--dry-run` 印 prompt；`--session ID --uid UID` 強制檢討；`--no-tg`；環境變數 `WORKOUT_REVIEW_CLAUDE` 換成假 claude（假的放 scratchpad，不進 repo）。
    - 2026-12-22 用 fixture 建測試帳號、假 claude 驗過整條流程（寫回、App 顯示、統計頁與詳細頁的套用／略過、program.aiAdd 上傳、不合規卡被丟、登入過期停下），測試帳號已刪。**還沒用真的 Claude 跑過**：當時電腦端 claude 登入過期、手機也還沒同步過（Firestore 是空的）。使用者 /login＋手機開 App 同步、練完一場後，看 log.txt 確認第一次真實檢討（JSON 解析走 structured_output，沒有就從 result 抓；token 用量也在 log）。
  - 體重×主項判斷表留在對話，App 不做。
- 休息倒數通知：iOS PWA 做不到本機通知，要原生 App（Capacitor Local Notifications）；他說先不做。
- 使用者的溝通方式：一次丟編號清單（常附 Strong 截圖），直接照做；真的有歧義才問。介面大致照 Strong，但他要求的差異化（單欄課表清單、中英切換、文字大小）要保留，不要做運動／商店頁，不要用 Strong 的動作圖（用字母方塊）。
- 每次瀏覽器測試完要刪掉測試用 IndexedDB（`workout-pwa`）並 preview_stop。刪法：先導到同源的 `/manifest.webmanifest`（App 不在跑、沒占連線）再 `indexedDB.deleteDatabase`。
- 瀏覽器窗格的 `localhost:8782` IndexedDB 在 2026-12-22 卡死（open／delete 都不回應），改用 `http://127.0.0.1:8782` 測；測試資料用 fetch `/tests/fixtures/…csv` 塞進 `#impcsv` 再 dispatch change（file_upload 工具對 hidden input 沒效）。
