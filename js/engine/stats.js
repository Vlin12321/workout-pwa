// 一場的時長、容量、PR；熱身提示；課表輪替。純函式，不碰畫面。
import { convert } from './parse.js';

const r1 = x => Math.round(x * 10) / 10;

/** 這組實際負荷（kg）。負重動作要加體重；沒有體重回 null。自重動作回 null（不算容量）。 */
export function loadKg(w, ex, bodyweightKg) {
  if (ex.kind === 'bodyweight') return null;
  const kg = convert(w, ex.unit, 'kg');
  if (ex.kind === 'added') return bodyweightKg ? bodyweightKg + kg : null;
  return kg;
}

/** 總容量（kg）。partial＝有動作沒算進去（負重動作沒體重、或匯入的舊動作單位未知）。 */
export function volume(session, exercises, bodyweightKg = null) {
  let kg = 0, partial = false;
  for (const e of session.exercises) {
    const ex = exercises[e.exId] || (e.unit ? { unit: e.unit, kind: 'weighted' } : null);
    if (!ex) { partial = true; continue; }
    for (const s of e.sets) {
      const l = loadKg(s.w, ex, bodyweightKg);
      if (l == null) { if (ex.kind === 'added') partial = true; continue; }
      kg += l * s.r;
    }
  }
  return { kg: Math.round(kg), partial };
}

/** Epley 估計 1RM。 */
export const e1rm = (w, r) => (r <= 1 ? w : w * (1 + r / 30));

function bestOf(e, ex, bw) {
  if (ex.kind === 'bodyweight') return Math.max(...e.sets.map(s => s.r));
  // 負重動作沒體重時，用負重本身比（同一個人前後比較仍然單調）
  const vals = e.sets.map(s => e1rm(ex.kind === 'added' ? (loadKg(s.w, ex, bw) ?? s.w) : convert(s.w, ex.unit, 'kg'), s.r));
  return Math.max(...vals);
}

/**
 * 這場破了哪些 PR：和「這場之前、所有課表」同一動作的最佳估計 1RM 比（自重動作比最多次數）。
 * 第一次做的動作不算 PR（匯入的歷史會讓幾乎每個動作都變成「第一次」）。
 */
export function prs(session, before, exercises, bodyweightKg = null) {
  const out = [];
  for (const e of session.exercises) {
    if (!e.exId || !e.sets.length) continue;
    const ex = exercises[e.exId];
    const prev = before.flatMap(s => s.exercises.filter(x => x.exId === e.exId && x.sets.length));
    if (!prev.length) continue;
    const prevBest = Math.max(...prev.map(x => bestOf(x, ex, bodyweightKg)));
    const now = bestOf(e, ex, bodyweightKg);
    if (now > prevBest + 1e-9) {
      out.push({ exId: e.exId, kind: ex.kind === 'bodyweight' ? 'reps' : 'e1rm', value: r1(now), prev: r1(prevBest) });
    }
  }
  return out;
}

export function durationMin(start, end) {
  if (!start || !end) return null;
  return Math.round((new Date(end) - new Date(start)) / 60000);
}

// ---- 熱身提示（不存檔）----

const PLAN = { full: [[0.5, 8], [0.7, 5], [0.85, '2–3']], single: [[0.5, 8]] };

/** 依工作重量算熱身組，四捨五入到可掛的重量。槓鈴動作不低於空槓。 */
export function warmupSets(workWeight, ex, mode) {
  if (!mode || !PLAN[mode] || workWeight == null || ex.kind === 'bodyweight') return [];
  const inc = ex.step || (ex.unit === 'kg' ? 2.5 : 5);
  const bar = /barbell/i.test(ex.name || '') ? (ex.unit === 'kg' ? 20 : 45) : 0;
  return PLAN[mode].map(([p, r]) => {
    let w = Math.round((workWeight * p) / inc) * inc;
    w = Math.round(Math.max(w, bar) * 100) / 100;
    return { w, r };
  });
}

// ---- 課表輪替 ----

/** 下一個該練的課表：最後一場的下一個；沒有紀錄就第一個。 */
export function nextRoutineId(routines, sessions) {
  const done = sessions.filter(s => s.routineId && routines.some(r => r.id === s.routineId))
    .sort((a, b) => String(a.start).localeCompare(String(b.start)));
  if (!done.length) return routines[0].id;
  const i = routines.findIndex(r => r.id === done[done.length - 1].routineId);
  return routines[(i + 1) % routines.length].id;
}

export function lastDateOf(routineId, sessions) {
  const d = sessions.filter(s => s.routineId === routineId).map(s => s.start).sort();
  return d.length ? d[d.length - 1] : null;
}
