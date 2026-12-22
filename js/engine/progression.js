// 第一層規則：雙重漸進。純函式，不碰畫面。規則出處：fitness/增重計畫.md、企劃「自動調課表規則」。
//
//   所有工作組都做到次數上限（或超過）→ 下一場 + 最小一級
//   還有組沒做滿 → 重量不變，每組目標 = 上次該組次數 + 1（不超過上限）
//   同重量連續 3 場（從總次數最好那場算起、含那場）沒再進步 → 標「停滯」，只標記、不自動改
//
// 試算時補上的細則（企劃「試算發現的規則缺口」）：
//   - 只看前 N 組（N＝課表組數）
//   - 同一場用了兩種重量：以最重的重量判斷。最重之前較輕的組（漸增上去）只要次數做滿就照算；
//     最重之後又降重（例如 60→55）＝撐不住，算未滿，下一場留在最重的重量
//   - 進度以「課表×動作」各自算：history 只放同一個課表裡這個動作的紀錄
//   - 自重動作做滿上限不加重量，改提示「改負重或換較難的變化式」
//   - 最小級距未知（step = null）時回 needsStep，讓 App 問使用者一次
//   - 減過組（item.reducedAt）：有沒有做滿只看減組之後的場次。減組前那場少看一組剛好「做滿」不算，
//     下一場先用原重量把新的組數做滿一次，才加重

const r2 = x => Math.round(x * 100) / 100;

/** 一場裡這個動作的判斷基準：前 N 組、最重重量、是否降重。 */
export function summarize(sets, n) {
  const work = sets.slice(0, n);
  const top = Math.max(...work.map(s => s.w));
  const firstTop = work.findIndex(s => s.w === top);
  const droppedAfterTop = work.slice(firstTop).some(s => s.w < top);
  const atTop = work.filter(s => s.w === top);
  return { work, top, droppedAfterTop, totalAtTop: atTop.reduce((a, s) => a + s.r, 0) };
}

/**
 * @param item    課表裡的動作：{ sets, repMax, reducedAt? }
 * @param ex      動作設定：{ unit, step, kind }
 * @param history 同課表×同動作的過去紀錄，舊→新：[{ start, sets: [{ w, r }] }]
 * @returns {{
 *   hasHistory: boolean,
 *   full: boolean,          上一場是否做滿
 *   lastTop: number|null,   上一場判斷用的重量
 *   nextWeight: number|null 下一場重量；需要加重但不知道級距時為 null
 *   increase: boolean,      下一場要加重
 *   needsStep: boolean,     要加重但級距未知
 *   targets: number[],      下一場每組的目標次數
 *   stalled: boolean,       同重量 ≥3 場沒進步
 *   stallSessions: number,  同重量沒進步的場數（含最好那場）
 *   capped: boolean,        自重動作做滿上限
 * }}
 */
export function nextTarget(item, ex, history) {
  const n = item.sets, cap = item.repMax;
  const base = {
    hasHistory: false, full: false, lastTop: null, nextWeight: null, increase: false,
    needsStep: false, targets: Array(n).fill(cap), stalled: false, stallSessions: 0, capped: false,
  };
  const valid = (history || []).filter(h => h.sets && h.sets.length);
  if (!valid.length) return base;

  const last = valid[valid.length - 1];
  const s = summarize(last.sets, n);
  const isFull = si => si.work.length >= n && si.work.every(x => x.r >= cap) && !si.droppedAfterTop;
  const afterReduce = h => !item.reducedAt || String(h.start) > String(item.reducedAt);
  const full = isFull(s) && afterReduce(last);

  // 停滯（同重量連續 3 場總次數沒增加）：從最後一場往回找「同重量、沒做滿」的連續場次，再看最好的總次數出現在第幾場。
  // 做滿的場次不算：那是該加重卻沒加，不是練不上去。
  const streak = [];
  for (let i = valid.length - 1; i >= 0; i--) {
    const si = summarize(valid[i].sets, n);
    if (si.top !== s.top || isFull(si) || !afterReduce(valid[i])) break;
    streak.unshift(si.totalAtTop);
  }
  const best = streak.length ? Math.max(...streak) : 0;
  const stallSessions = streak.length ? streak.length - streak.indexOf(best) : 0;
  const stalled = stallSessions >= 3;

  if (full) {
    if (ex.kind === 'bodyweight') {
      return { ...base, hasHistory: true, full, lastTop: s.top, nextWeight: s.top, capped: true };
    }
    if (ex.step == null) {
      return { ...base, hasHistory: true, full, lastTop: s.top, increase: true, needsStep: true };
    }
    return { ...base, hasHistory: true, full, lastTop: s.top, nextWeight: r2(s.top + ex.step), increase: true };
  }

  // 未滿：重量不變，每組 +1 下。那組沒在最重重量做（或沒做）→ 以最重重量最後一組的次數當目標
  const topSets = s.work.filter(x => x.w === s.top);
  const fallback = Math.min(cap, topSets[topSets.length - 1].r);
  const targets = Array.from({ length: n }, (_, i) => {
    const x = s.work[i];
    return x && x.w === s.top ? Math.min(cap, x.r + 1) : fallback;
  });
  return {
    ...base, hasHistory: true, full, lastTop: s.top, nextWeight: s.top, targets,
    stalled, stallSessions,
  };
}

/** 已知級距後補算加重後的重量（needsStep 那種情況）。 */
export function applyStep(result, step) {
  if (!result.needsStep) return result;
  return { ...result, needsStep: false, nextWeight: r2(result.lastTop + step) };
}

/** 從所有場次中挑出「某課表×某動作」的紀錄，舊→新。 */
export function historyFor(sessions, routineId, exId) {
  return sessions
    .filter(s => s.routineId === routineId)
    .sort((a, b) => String(a.start).localeCompare(String(b.start)))
    .map(s => {
      const e = s.exercises.find(x => x.exId === exId);
      return e ? { start: s.start, sets: e.sets } : null;
    })
    .filter(Boolean);
}
