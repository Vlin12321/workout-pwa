// 每場檢討：跟同課表上一次比，並在需要時給一張建議卡（使用者按「套用」才改課表）。純函式，不碰畫面。
//
// 規則（2026-12-22 使用者定案；依據 docs/research-progression-firebase.md）：
//   停滯（progression.js 的 stalled：同重量 ≥3 場沒進步）或連續 2 場退步
//     → 還沒減過組：減 1 組（增重計畫規則 4；不低於 2 組）
//     → 減過組還是停滯：下一場降約 10%（取可掛的重量），組數恢復，再照雙重漸進往上爬（NSCA 減量做法，組合方式是推論）
//   退步 1 場：只標記，不給建議
//   自重動作做滿上限：建議改成負重（從最小一級開始）
//   減組後做滿要加重了：建議把那組加回來
//   停滯不建議換變化式、不考慮休息時間（使用者決定：休息一律當作足夠）
//
// 課表動作（item）上的欄位：
//   origSets   減組前的組數（有＝減過組）
//   reducedAt  減組時這個課表×動作最後一場的開始時間；停滯只從這之後重新算
//   pin        { weight, at, why: 'deload'|'restore' }：下一場固定用這個重量，at 之後有這個動作的紀錄就失效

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

/** 降約 10%：從現在的重量扣「最接近 10% 的整數格」（至少 1 格）；級距未知取到 0.5。負重動作有體重時用總負荷算。 */
export function deloadWeight(top, ex, bodyweightKg = null) {
  if (ex.kind === 'added') {
    const total = bodyweightKg ? bodyweightKg + top : null;
    const cut = total ? total * 0.1 : top * 0.1;
    const steps = ex.step ? Math.max(1, Math.round(cut / ex.step)) : null;
    return Math.max(0, steps ? r2(top - steps * ex.step) : Math.floor((top - cut) * 2) / 2);
  }
  const cut = top * 0.1;
  if (ex.step) return r2(top - Math.max(1, Math.round(cut / ex.step)) * ex.step);
  return Math.floor((top - cut) * 2) / 2;
}

/** pin 還有效嗎：at 之後這個課表還沒有這個動作的紀錄。 */
export const pinActive = (item, hist) => !!item.pin && !hist.some(h => String(h.start) > String(item.pin.at));

/** 減過組的話，停滯只看減組之後的場次。 */
export function stallAfterReduce(item, ex, hist) {
  const h = item.reducedAt ? hist.filter(x => String(x.start) > String(item.reducedAt)) : hist;
  if (!h.length) return { stalled: false, stallSessions: 0, regressed2: false };
  const r = nextTarget(item, ex, h);
  return { stalled: r.stalled, stallSessions: r.stallSessions, regressed2: regressedTwice(h, item.sets) };
}

/**
 * 這個課表×動作要不要出建議卡。
 * @param item  課表裡的動作 { sets, repMax, origSets?, reducedAt?, pin? }
 * @param ex    動作設定 { unit, step, kind }
 * @param hist  同課表×同動作的紀錄，舊→新（不要放其他課表的）
 * @returns null | { type: 'dropSet'|'deload'|'toAdded'|'restoreSet', ... }
 */
export function suggest(item, ex, hist, { bodyweightKg = null } = {}) {
  if (!hist.length || pinActive(item, hist)) return null;
  const res = nextTarget(item, ex, hist);
  const last = hist[hist.length - 1].start;
  if (res.capped) return { type: 'toAdded', at: last };
  if (item.origSets && res.increase) {
    return { type: 'restoreSet', from: item.sets, to: item.origSets, weight: res.nextWeight, needsStep: res.needsStep, at: last };
  }
  const st = stallAfterReduce(item, ex, hist);
  if (!st.stalled && !st.regressed2) return null;
  const why = st.stalled ? { reason: 'stall', sessions: st.stallSessions } : { reason: 'regress', sessions: 2 };
  if (!item.origSets && item.sets > 2) return { type: 'dropSet', from: item.sets, to: item.sets - 1, ...why, at: last };
  if (ex.kind === 'bodyweight') return null;   // 沒有重量可降
  return {
    type: 'deload', from: res.lastTop, weight: deloadWeight(res.lastTop, ex, bodyweightKg),
    sets: item.origSets || item.sets, ...why, at: last,
  };
}

// ---- AI 檢討的加組卡（v0.3.1）----
// 電腦端排程寫進 Firestore users/{uid}/reviews/{id} 的 addSets[]：{ routineId, ex, add, why }。
// 套用／略過記在 program.aiAdd[`${reviewId}|${i}`] = 'a'｜'s'（跟著 program 上傳，電腦端也看得到）。
export const ADD_SET_MAX = 6;   // 加完不超過這個組數

/** 這張加組卡現在能不能套用；不能就回原因（顯示在卡片上，只留「略過」）。 */
export function addSetBlock(item, add) {
  if (!item) return '課表裡已經沒有這個動作';
  if (item.origSets) return '這個動作正在減組（規則建議），先不加';
  if (item.sets + add > ADD_SET_MAX) return `加完會超過 ${ADD_SET_MAX} 組`;
  return null;
}

/** 套用加組：回傳改好的 item（不改原物件）。 */
export const applyAddSet = (item, add) => ({ ...item, sets: item.sets + add });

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
    if (sg.weight != null) it.pin = { weight: sg.weight, at: sg.at, why: 'restore' };
  }
  return it;
}
