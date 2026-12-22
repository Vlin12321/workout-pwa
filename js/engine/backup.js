// 備份檔的檢查與整理。純函式，不碰畫面、不碰資料庫。
//
// 備份檔是使用者選的檔案，不能假設格式一定對：一筆壞掉的場次寫進資料庫，開始頁和歷程就會整頁打不開。
//   - 整份不像備份檔 → 丟錯誤，什麼都不寫
//   - 個別場次壞掉（沒有 id、時間、動作）→ 略過並回報幾場；數字欄位轉成數字，其他欄位照原樣留著
//   - 課表壞掉 → program 回 null，App 保留手機上現在的課表
//   - 動作設定取聯集：備份之後才建立的動作要留著，不然它的紀錄會跟動作脫鉤

const isObj = x => !!x && typeof x === 'object' && !Array.isArray(x);
const START = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const KINDS = new Set(['weighted', 'added', 'bodyweight']);
const num = x => { const n = Number(x); return Number.isFinite(n) ? n : 0; };
const numOrNull = x => (x == null || x === '' || !Number.isFinite(Number(x)) ? null : Number(x));
const count = (x, max) => { const n = Math.round(Number(x)); return n >= 1 && n <= max ? n : null; };
const unitOf = u => (u === 'kg' || u === 'lb' ? u : '');

function cleanSets(list) {
  return (Array.isArray(list) ? list : []).filter(isObj).map(s => {
    const { t, ...rest } = s;
    return { ...rest, w: num(s.w), r: num(s.r), ...(['w', 'd', 'f'].includes(t) ? { t } : {}) };
  });
}

/** 一場紀錄；格式救不回來回 null。 */
export function cleanSession(s) {
  if (!isObj(s) || typeof s.id !== 'string' || !s.id || !START.test(s.start || '') || Number.isNaN(Date.parse(s.start))) return null;
  if (!Array.isArray(s.exercises)) return null;
  const exercises = s.exercises.filter(e => isObj(e) && (e.name || e.exId)).map(e => {
    const { extra, ...rest } = e;
    const ex = cleanSets(extra);
    // 舊動作的單位本來就可能是空的（未知），照原樣；只擋不認得的內容
    return { ...rest, exId: e.exId ? String(e.exId) : null, name: String(e.name || e.exId), ...(e.unit ? { unit: unitOf(e.unit) } : {}), sets: cleanSets(e.sets), ...(ex.length ? { extra: ex } : {}) };
  }).filter(e => e.sets.length);
  if (!exercises.length) return null;
  const out = { ...s, title: String(s.title ?? ''), exercises };
  if (isObj(s.stats)) {
    out.stats = { ...s.stats, durationMin: numOrNull(s.stats.durationMin), volumeKg: numOrNull(s.stats.volumeKg), prs: Array.isArray(s.stats.prs) ? s.stats.prs : [] };
  } else delete out.stats;
  if (s.warnings != null) out.warnings = Array.isArray(s.warnings) ? s.warnings.map(String) : [];
  return out;
}

/** 課表與動作設定；不能用回 null。 */
export function cleanProgram(p) {
  if (!isObj(p) || !Array.isArray(p.routines) || !isObj(p.exercises)) return null;
  const exercises = {};
  for (const [id, e] of Object.entries(p.exercises)) {
    if (!isObj(e) || !e.name) continue;
    const step = numOrNull(e.step), rest = numOrNull(e.rest);
    exercises[id] = {
      ...e, name: String(e.name), unit: unitOf(e.unit) || 'kg', kind: KINDS.has(e.kind) ? e.kind : 'weighted',
      step: step > 0 ? step : null, ...(rest != null && rest >= 0 ? { rest } : { rest: undefined }),
      ...(e.aliases != null ? { aliases: Array.isArray(e.aliases) ? e.aliases.map(String) : [] } : {}),
    };
  }
  const routines = [];
  for (const r of p.routines) {
    if (!isObj(r) || typeof r.id !== 'string' || !r.id || !Array.isArray(r.items)) return null;
    const items = r.items.filter(i => isObj(i) && exercises[i.ex] && count(i.sets, 20) && count(i.repMax, 100))
      .map(i => {
        const { pin, origSets, setsFrom, ...rest } = i;
        const okPin = isObj(pin) && pin.at && (pin.weight == null || Number.isFinite(Number(pin.weight)));
        return { ...rest, sets: count(i.sets, 20), repMax: count(i.repMax, 100), ...(count(origSets, 20) ? { origSets: count(origSets, 20) } : {}), ...(okPin ? { pin } : {}),
          ...(isObj(setsFrom) && count(setsFrom.n, 20) && setsFrom.at ? { setsFrom: { n: count(setsFrom.n, 20), at: String(setsFrom.at) } } : {}) };
      });
    const { titleEx, ...rr } = r;
    const te = Array.isArray(titleEx) ? titleEx.filter(id => items.some(i => i.ex === id)) : [];
    routines.push({ ...rr, ...(te.length ? { titleEx: te } : {}), base: String(r.base || r.id), mainCount: count(r.mainCount, 20) || 1, items });
  }
  return routines.length ? { ...p, exercises, routines } : null;
}

function cleanSettings(s) {
  if (!isObj(s)) return null;
  const { scale, ...rest } = s;
  return { ...rest, ...(scale >= 0.5 && scale <= 1.5 ? { scale: Number(scale) } : {}) };   // 字級壞掉整個版面會看不到
}

/** 轉成字串來比內容：欄位順序不影響。 */
const stable = x => JSON.stringify(x, (k, v) => (isObj(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));

/**
 * 檢查備份檔並算出要寫入的內容（還沒寫）。
 * @param data 備份檔 JSON.parse 的結果
 * @param now  手機上現在的 { program, settings, sessions }
 * @returns {{ program: object|null, settings: object|null, sessions: object[], bad: number, fresh: number, replaced: number, exportedAt: string|null }}
 *   program＝null 表示備份裡的課表不能用，保留現在的；bad＝略過的壞場次；fresh＝手機上沒有的；replaced＝會蓋掉內容不同的同一場
 */
export function planRestore(data, now) {
  if (!isObj(data) || data.app !== 'workout-pwa' || !Array.isArray(data.sessions)) throw new Error('不是這個 App 的備份檔');
  const sessions = data.sessions.map(cleanSession).filter(Boolean);
  const program = cleanProgram(data.program);
  if (!sessions.length && !program) throw new Error('備份檔裡沒有可以用的資料');
  if (program) program.exercises = { ...(now.program?.exercises || {}), ...program.exercises };
  // 手機上的也整理成同一個格式再比，才不會把沒變的也說成「內容不同」
  const have = new Map((now.sessions || []).map(s => [s.id, stable(cleanSession(s))]));
  return {
    program, settings: cleanSettings(data.settings), sessions,
    bad: data.sessions.length - sessions.length,
    fresh: sessions.filter(s => !have.has(s.id)).length,
    replaced: sessions.filter(s => have.has(s.id) && have.get(s.id) !== stable(s)).length,
    exportedAt: typeof data.exportedAt === 'string' && !Number.isNaN(Date.parse(data.exportedAt)) ? data.exportedAt : null,
  };
}
