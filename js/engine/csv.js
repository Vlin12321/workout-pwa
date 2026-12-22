// Strong「匯出 Strong 資料」的 CSV。純函式，不碰畫面。
//
// 實際檔案（2026-12-21 使用者匯出，中文介面）觀察到的格式：
//   - UTF-8 帶 BOM，欄位：日期,鍛鍊名稱,時長,運動名稱,訓練組順序,重量,次,距離,秒,備註,鍛鍊備註,RPE
//     英文介面的欄名照第三方文件是 Date,Workout Name,Duration,Exercise Name,Set Order,Weight,Reps,...（未實測）
//   - 一組一列；同一場的每列「日期」完全相同（到秒），用它當場次的 key
//   - **沒有單位欄**：重量是該動作在 Strong 裡設定的單位（lb 機械就是 lb 數字），所以單位要靠課表的動作設定
//   - 訓練組順序：數字＝工作組；「熱」＝熱身組；「遞」＝遞減組；「休息計時器」＝休息計時列（重量次數都 0、秒數有值）
//   - 時長：「1時2分」「58分」
//
// 輸出和 parseWorkouts 一樣的形狀，交給 mapToProgram 對應課表：
//   [{ date, title, link: null, durationMin, exercises: [{ name, sets: [{ w, r, unit: null, mode }] }], warnings }]
//   unit 為 null（CSV 沒有），mapToProgram 會用動作設定的單位。

/** 標準 CSV 拆列（支援引號、引號內逗號與換行、"" 跳脫）。 */
export function splitCsv(text) {
  const rows = [];
  let row = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else q = false;
      } else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter(r => r.length > 1 || r[0] !== '');
}

const COLS = {
  date: ['日期', 'date'],
  title: ['鍛鍊名稱', 'workout name'],
  duration: ['時長', 'duration'],
  exercise: ['運動名稱', 'exercise name'],
  order: ['訓練組順序', 'set order'],
  weight: ['重量', 'weight'],
  reps: ['次', 'reps'],
  seconds: ['秒', 'seconds'],
};

export function looksLikeStrongCsv(text) {
  const first = text.replace(/^﻿/, '').split(/\r?\n/, 1)[0].toLowerCase();
  return (first.includes('日期') && first.includes('運動名稱')) || (first.includes('date') && first.includes('exercise name'));
}

/** 「1時2分」「58分」「1h 2m」「1:02:00」→ 分鐘 */
export function parseDuration(s) {
  if (!s) return null;
  s = String(s).trim();
  let m = s.match(/^(\d+):(\d{2})(?::(\d{2}))?$/);
  if (m) return m[3] != null ? Number(m[1]) * 60 + Number(m[2]) : Number(m[1]);
  const h = s.match(/(\d+)\s*(時|小時|h)/i), mi = s.match(/(\d+)\s*(分|m(?!s))/i);
  if (!h && !mi) return null;
  return (h ? Number(h[1]) * 60 : 0) + (mi ? Number(mi[1]) : 0);
}

const WARMUP = /^(熱|熱身|w|warm[- ]?up)$/i;
const DROP = /^(遞|遞減|d|drop)$/i;
const REST = /^(休息計時器|rest timer)$/i;

export function parseStrongCsv(text) {
  const rows = splitCsv(text.replace(/^﻿/, ''));
  if (!rows.length) return { sessions: [], skipped: { warmup: 0, drop: 0, rest: 0, other: 0 } };
  const head = rows[0].map(h => h.trim().toLowerCase());
  const idx = {};
  for (const [k, names] of Object.entries(COLS)) idx[k] = head.findIndex(h => names.includes(h));
  for (const k of ['date', 'title', 'exercise', 'order', 'weight', 'reps']) {
    if (idx[k] < 0) throw new Error(`CSV 少了欄位：${COLS[k][0]}／${COLS[k][1]}`);
  }

  const skipped = { warmup: 0, drop: 0, rest: 0, other: 0 };
  const byKey = new Map();
  for (const r of rows.slice(1)) {
    const get = k => (idx[k] >= 0 ? (r[idx[k]] ?? '').trim() : '');
    const dateRaw = get('date');
    const dm = dateRaw.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
    if (!dm) { skipped.other++; continue; }
    const key = dateRaw;
    let s = byKey.get(key);
    if (!s) {
      s = {
        date: `${dm[1]}-${dm[2]}-${dm[3]}T${dm[4]}:${dm[5]}`,
        title: get('title'),
        link: null,
        durationMin: parseDuration(get('duration')),
        exercises: [],
        warnings: [],
      };
      byKey.set(key, s);
    }
    const order = get('order');
    if (REST.test(order)) { skipped.rest++; continue; }
    if (WARMUP.test(order)) { skipped.warmup++; continue; }
    if (DROP.test(order)) { skipped.drop++; continue; }
    if (!/^\d+$/.test(order)) skipped.other++; // 不認得的標記（例如失敗組）照工作組算，只計數

    const name = get('exercise');
    const w = Number(get('weight')) || 0;
    const reps = Math.round(Number(get('reps')) || 0);
    if (!name || reps <= 0) { skipped.other++; continue; }
    let ex = s.exercises[s.exercises.length - 1];
    if (!ex || ex.name !== name) { ex = { name, sets: [] }; s.exercises.push(ex); }
    ex.sets.push({ w, r: reps, unit: null, mode: 'weighted' });
  }
  const sessions = [...byKey.values()].filter(s => s.exercises.length);
  return { sessions, skipped };
}
