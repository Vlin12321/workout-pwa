// 每場檢討：跟同課表上一次比，並在需要時給一張建議卡（使用者按「套用」才改課表）。純函式，不碰畫面。
//
// 規則（2026-12-22 使用者定案；依據 docs/research-progression-firebase.md）：
//   停滯（progression.js 的 stalled：同重量 ≥3 場沒進步）或連續 2 場退步
//     → 還沒減過組：減 1 組（增重計畫規則 4；不低於 2 組）
//     → 減過組還是停滯：下一場降約 10%（取可掛的重量），組數恢復，再照雙重漸進往上爬（NSCA 減量做法，組合方式是推論）
//   退步 1 場：只標記，不給建議
//   自重動作做滿上限：建議改成負重（從最小一級開始）
//   減組後做滿要加重了：建議把那組加回來
//   上一場做滿、正要加重的動作不出停滯／退步卡（例如 13→12 下但仍達上限 12）
//   停滯不建議換變化式、不考慮休息時間（使用者決定：休息一律當作足夠）
//
// 課表動作（item）上的欄位：
//   origSets   減組前的組數（有＝減過組）
//   reducedAt  減組時這個課表×動作最後一場的開始時間；停滯只從這之後重新算
//              （AI 減組卡只記 reducedAt、不記 origSets：那是固定少做，之後不會提示加回來）
//   pin        { weight, from?, n?, at, why: 'deload'|'restore' }：下一場固定用這個重量，at 之後有這個動作的紀錄就失效
//              （失效的不刪：那場紀錄被刪掉重來時還要用）。restore＝組數變多但加重照舊（加回一組、AI 加組、手動加組）；
//              當時不知道級距時 weight 是 null、from 記原重量，等問到級距再算。
//              restore 的依據是 at 那場用 from 做滿 n 組：那場被刪掉、改成沒做滿、或上限調高，就不再加重
//   setsFrom   { n, at }：組數是在 at 那場之後改的，原本 n 組。只用來在訓練頁標「幾組 → 幾組」，練過一場就不再標

import { summarize, nextTarget } from './progression.js';

const r2 = x => Math.round(x * 100) / 100;

/**
 * 這場跟上一場比。
 * @returns {{ status: 'heavier'|'lighter'|'up'|'same'|'down', diff: number }} diff＝同重量時總次數差
 */
export function compareSets(prev, cur, n) {
  const a = summarize(prev, n), b = summarize(cur, n);
  if (b.top > a.top) return { status: 'heavier', diff: 0 };
  if (b.top < a.top) return { status: 'lighter', diff: 0 };
  const diff = b.totalAtTop - a.totalAtTop;
  return { status: diff > 0 ? 'up' : diff < 0 ? 'down' : 'same', diff };
}

/** 最後三場同重量、總次數一場比一場少（連續 2 場退步）。 */
export function regressedTwice(hist, n) {
  if (hist.length < 3) return false;
  const [a, b, c] = hist.slice(-3).map(h => summarize(h.sets, n));
  return a.top === b.top && b.top === c.top && a.totalAtTop > b.totalAtTop && b.totalAtTop > c.totalAtTop;
}

/**
 * 降約 10%：從現在的重量扣「最接近 10% 的整數格」（至少 1 格）。負重動作只看負重、不管體重（使用者決定），可以降到 +0。
 * 級距未知時用常見的一格（kg 2.5、lb 5）往下取整，免得給出掛不出來的重量。降不下去（已經是最輕）回 null。
 */
export function deloadWeight(top, ex) {
  const grid = ex.step || (ex.unit === 'lb' ? 5 : 2.5);
  const w = ex.step
    ? r2(top - Math.max(1, Math.round((top * 0.1) / grid)) * grid)
    : r2(Math.floor((top * 0.9) / grid) * grid);
  if (ex.kind === 'added') return top > 0 ? Math.max(0, w) : null;
  return w > 0 && w < top ? w : null;
}

/** pin 還有效嗎：at 之後這個課表還沒有這個動作的紀錄。 */
export function pinActive(item, hist) {
  const p = item.pin;
  if (!p || hist.some(h => String(h.start) > String(p.at))) return false;
  if (p.why !== 'restore' || p.n == null) return true;   // 沒記 n 的是 v0.3.1 以前存的，照舊
  const base = hist.find(h => String(h.start) === String(p.at));
  if (!base?.sets?.length) return false;
  const s = summarize(base.sets, p.n);
  return s.top === p.from && s.work.length >= p.n && !s.droppedAfterTop && s.work.every(x => x.r >= item.repMax);
}

/** 改組數時記下原本幾組。at＝這個課表×動作最後一場的開始時間；沒有紀錄就不用記。改回原本的組數就清掉。 */
export function markSets(item, next, at) {
  const { setsFrom, ...rest } = next;
  if (!at) return rest;
  const old = item.setsFrom;
  const n = old && String(old.at) >= String(at) ? old.n : item.sets;   // 還沒練又再改：跟最早那次比
  return n === next.sets ? rest : { ...rest, setsFrom: { n, at } };
}

/**
 * 這場跟上一場比，重量和組數調了什麼（訓練頁的標示用）。
 * @param res planNext 的結果
 * @returns {{ w: [number, number]|null, sets: [number, number]|null }} [原本, 這場]；沒變＝null
 */
export function planChange(item, ex, hist, res) {
  const w = ex.kind !== 'bodyweight' && res.lastTop != null && res.nextWeight != null && res.nextWeight !== res.lastTop
    ? [res.lastTop, res.nextWeight] : null;
  const fresh = at => !!at && !hist.some(h => String(h.start) > String(at));
  let n = null;
  if (hist.length) {
    if (fresh(item.setsFrom?.at)) n = item.setsFrom.n;
    // v0.3.2 以前套用的沒有 setsFrom，用減組與加回一組的標記推
    else if (item.origSets && fresh(item.reducedAt)) n = item.origSets;
    else if (item.pin?.why === 'restore' && item.pin.n && pinActive(item, hist)) n = item.pin.n;
  }
  return { w, sets: n && n !== item.sets ? [n, item.sets] : null };
}

/** 減過組的話，停滯只看減組之後的場次。 */
export function stallAfterReduce(item, ex, hist) {
  const h = item.reducedAt ? hist.filter(x => String(x.start) > String(item.reducedAt)) : hist;
  if (!h.length) return { stalled: false, stallSessions: 0, regressed2: false };
  const r = nextTarget(item, ex, h);
  return { stalled: r.stalled, stallSessions: r.stallSessions, regressed2: regressedTwice(h, item.sets) };
}

/**
 * 下一場的目標：雙重漸進的結果，加上減組後重算的停滯、還沒用掉的 pin。App 與電腦端 AI 檢討都用這個。
 * @param hist 同課表×同動作的紀錄（不要放其他課表的；參考其他課表時直接用 nextTarget）
 * @returns nextTarget 的結果，另加 pinned: 'deload'|'restore'|undefined
 */
export function planNext(item, ex, hist) {
  let res = nextTarget(item, ex, hist);
  if (item.reducedAt) {
    const st = stallAfterReduce(item, ex, hist);
    res = { ...res, stalled: st.stalled, stallSessions: st.stallSessions };
  }
  if (!pinActive(item, hist)) return res;
  const { why, from } = item.pin;
  if (why !== 'restore') return { ...res, nextWeight: item.pin.weight, increase: false, needsStep: false, pinned: why };
  const lastTop = from ?? res.lastTop;
  const weight = item.pin.weight ?? (ex.step != null && lastTop != null ? r2(lastTop + ex.step) : null);
  return {
    ...res, lastTop, nextWeight: weight, increase: true, needsStep: weight == null, pinned: why,
    targets: Array(item.sets).fill(item.repMax), stalled: false, stallSessions: 0,
  };
}

/**
 * 組數變多時保住「這次該加的重量」：組數一多，上一場就變成「沒做滿」，加重會被吃掉。
 * @param item 改之前的課表動作；next 改好的（會回傳新物件，不改原物件）
 */
export function keepIncrease(item, next, ex, hist) {
  if (!ex || !hist?.length || next.sets <= item.sets || pinActive(item, hist)) return next;
  const r = nextTarget({ ...item, repMax: next.repMax }, ex, hist);   // 同時調高上限的話，用新上限看有沒有做滿
  if (!r.increase) return next;
  return { ...next, pin: { weight: r.nextWeight, from: r.lastTop, n: item.sets, at: hist[hist.length - 1].start, why: 'restore' } };
}

/**
 * 這個課表×動作要不要出建議卡。
 * @param item  課表裡的動作 { sets, repMax, origSets?, reducedAt?, pin? }
 * @param ex    動作設定 { unit, step, kind }
 * @param hist  同課表×同動作的紀錄，舊→新（不要放其他課表的）
 * @returns null | { type: 'dropSet'|'deload'|'toAdded'|'restoreSet', ... }
 */
export function suggest(item, ex, hist) {
  if (!hist.length || pinActive(item, hist)) return null;
  const res = nextTarget(item, ex, hist);
  const last = hist[hist.length - 1].start;
  if (res.capped) return { type: 'toAdded', at: last };
  if (item.origSets && res.increase) {
    return { type: 'restoreSet', from: item.sets, to: item.origSets, weight: res.nextWeight, top: res.lastTop, needsStep: res.needsStep, at: last };
  }
  if (res.increase) return null;
  const st = stallAfterReduce(item, ex, hist);
  if (!st.stalled && !st.regressed2) return null;
  const why = st.stalled ? { reason: 'stall', sessions: st.stallSessions } : { reason: 'regress', sessions: 2 };
  if (!item.origSets && item.sets > 2) return { type: 'dropSet', from: item.sets, to: item.sets - 1, ...why, at: last };
  if (ex.kind === 'bodyweight') return null;   // 沒有重量可降
  const weight = deloadWeight(res.lastTop, ex);
  if (weight == null) return null;   // 已經是最輕的一格
  return {
    type: 'deload', from: res.lastTop, weight,
    sets: item.origSets || item.sets, ...why, at: last,
  };
}

// ---- AI 檢討的加組卡（v0.3.1）、減組卡（v0.3.5）----
// 電腦端排程寫進 Firestore users/{uid}/reviews/{id} 的 addSets[]：{ routineId, ex, add, why }。
// 減組卡是 cutSets[]：{ routineId, ex, cut, why }（部位超過上限時）。
// 套用／略過記在 program.aiAdd[`${reviewId}|${i}`]（減組卡是 `${reviewId}|c${i}`）= 'a'｜'s'（跟著 program 上傳，電腦端也看得到）。
export const ADD_SET_MAX = 6;   // 加完不超過這個組數
export const CUT_SET_MIN = 2;   // 減完不少於這個組數（跟規則減組一樣）

/** 這張加組卡現在能不能套用；不能就回原因（顯示在卡片上，只留「略過」）。 */
export function addSetBlock(item, add) {
  if (!item) return '課表裡已經沒有這個動作';
  if (item.origSets) return '這個動作正在減組（規則建議），先不加';
  if (item.sets + add > ADD_SET_MAX) return `加完會超過 ${ADD_SET_MAX} 組`;
  return null;
}

/** 套用加組：回傳改好的 item（不改原物件）。給 ex、hist（同課表紀錄）時，正要加重的重量會先固定下來。 */
export const applyAddSet = (item, add, ex, hist) =>
  markSets(item, keepIncrease(item, { ...item, sets: item.sets + add }, ex, hist), hist?.[hist.length - 1]?.start);

/** 這張減組卡現在能不能套用；不能就回原因。 */
export function cutSetBlock(item, cut) {
  if (!item) return '課表裡已經沒有這個動作';
  if (item.origSets) return '這個動作已經照規則減過組，先不再減';
  if (item.sets - cut < CUT_SET_MIN) return `減完會少於 ${CUT_SET_MIN} 組`;
  return null;
}

/**
 * 套用減組：回傳改好的 item（不改原物件）。
 * 原本就做滿、正要加重的照樣加重；沒做滿的記 reducedAt，先用原重量把新的組數做滿一次才加重
 * （不然少看一組會剛好變成「做滿」）。
 */
export function applyCutSet(item, cut, ex, hist) {
  const next = { ...item, sets: item.sets - cut }, at = hist?.[hist.length - 1]?.start;
  if (at && !pinActive(item, hist) && !nextTarget(item, ex, hist).full) next.reducedAt = at;
  return markSets(item, next, at);
}

/**
 * 套用建議：回傳改好的 item（不改原物件）。
 * toAdded 只回原 item：要改的是動作的記錄方式（App 用 setExKind）。
 */
export function applySuggestion(item, sg) {
  const it = { ...item };
  if (sg.type === 'dropSet') { it.origSets = item.sets; it.sets = sg.to; it.reducedAt = sg.at; }
  else if (sg.type === 'deload') {
    it.sets = sg.sets; delete it.origSets; delete it.reducedAt;
    it.pin = { weight: sg.weight, at: sg.at, why: 'deload' };
  } else if (sg.type === 'restoreSet') {
    it.sets = sg.to; delete it.origSets; delete it.reducedAt;
    // 組數加回來後前 N 組會變成「沒做滿」，加重會被吃掉：下一場重量先固定成這次算好的
    // （級距未知時 weight 是 null：先記原重量，開始訓練問到級距再算）
    it.pin = { weight: sg.weight ?? null, from: sg.top, n: item.sets, at: sg.at, why: 'restore' };
  }
  return it.sets === item.sets ? it : markSets(item, it, sg.at);
}
