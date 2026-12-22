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
/** 下一場＝最久沒練的課表（沒練過的最優先；一樣久照課表順序）。不照固定輪替，因為實際上常常跳著練。 */
export function nextRoutineId(routines, sessions) {
  if (!routines.length) return null;
  const last = new Map(routines.map(r => [r.id, '']));
  for (const s of sessions) if (last.has(s.routineId) && String(s.start) > last.get(s.routineId)) last.set(s.routineId, String(s.start));
  return routines.reduce((best, r) => (last.get(r.id) < last.get(best.id) ? r : best), routines[0]).id;
}

export function lastDateOf(routineId, sessions) {
  const d = sessions.filter(s => s.routineId === routineId).map(s => s.start).sort();
  return d.length ? d[d.length - 1] : null;
}

// ---- 歷程用：逐組 PR 標記（1RM、容量、重量三種）----
// 1RM、重量和 Strong 在 2026-12-21 那場標的一致；Strong 的「VOL.」沒公開定義、用實際資料也對不上，這裡用整場總容量。

/**
 * 依時間順序走一遍所有場次，標出破紀錄的組。第一次做的動作不標（匯入的歷史第一場不算 PR）。
 *   1rm    這組的估計 1RM 超過之前（含同一場前面的組）的最高
 *   vol    這個動作整場的總容量超過之前任何一場；標在這場的最佳組上
 *   weight 這組的重量，超過之前「同樣或更多次數」做過的最重（例如以前 85×10、80×12，這次 85×11 就算）
 *   reps   自重動作：次數超過之前最多
 * 重量一律換成 kg 比，同一動作換過單位也能比。
 * @returns Map<sessionId, { count, marks: { [exIndex]: { [setIndex]: string[] } } }>
 */
export function prIndex(sessions, exercises) {
  const best = new Map();   // exId → { e1rm, vol, reps, wAt: Map<次數, 最重 kg> }
  const out = new Map();
  const ordered = [...sessions].sort((a, b) => String(a.start).localeCompare(String(b.start)));
  for (const s of ordered) {
    const info = { count: 0, marks: {} };
    const tag = (ei, si, t) => { ((info.marks[ei] ||= {})[si] ||= []).push(t); info.count++; };
    s.exercises.forEach((e, ei) => {
      const ex = e.exId && exercises[e.exId];
      if (!ex || !e.sets.length) return;
      const seen = best.has(e.exId);
      const b = best.get(e.exId) || { e1rm: 0, vol: 0, reps: 0, wAt: new Map() };
      if (ex.kind === 'bodyweight') {
        e.sets.forEach((st, si) => { if (seen && st.r > b.reps) tag(ei, si, 'reps'); b.reps = Math.max(b.reps, st.r); });
      } else {
        const kg = e.sets.map(st => convert(st.w, ex.unit, 'kg'));
        const total = e.sets.reduce((a, st, si) => a + kg[si] * st.r, 0);
        const top = e.sets.indexOf(bestSet(e.sets, ex));
        e.sets.forEach((st, si) => {
          const w = kg[si], one = e1rm(w, st.r);
          let atLeast = 0;
          for (const [r, x] of b.wAt) if (r >= st.r && x > atLeast) atLeast = x;
          if (seen && one > b.e1rm + 1e-9) tag(ei, si, '1rm');
          if (seen && si === top && total > b.vol + 1e-9) tag(ei, si, 'vol');
          if (seen && w > atLeast + 1e-9) tag(ei, si, 'weight');
          b.e1rm = Math.max(b.e1rm, one);
          b.wAt.set(st.r, Math.max(b.wAt.get(st.r) || 0, w));
        });
        b.vol = Math.max(b.vol, total);
      }
      best.set(e.exId, b);
    });
    out.set(s.id, info);
  }
  return out;
}

/** 這個動作在這場的最佳組（估計 1RM 最高；自重比次數）。 */
export function bestSet(sets, ex) {
  if (!sets.length) return null;
  const score = s => (ex?.kind === 'bodyweight' ? s.r : e1rm(Number(s.w) || 0, s.r));
  return sets.reduce((a, s) => (score(s) > score(a) ? s : a));
}
