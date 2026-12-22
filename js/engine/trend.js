// 動作重量趨勢：每場一個點。純函式，不碰畫面。
//   top   最重組的重量（動作自己的單位；負重動作是負重本身）
//   e1rm  最佳估計 1RM（Epley，同單位）：一般動作才有意義
//   reps  最多的一組次數（自重動作用這個）
// 只看正式組（sets）；跨課表都算（同一個動作）。
import { e1rm } from './stats.js';

const r1 = x => Math.round(x * 10) / 10;

/** 動作的識別：有 exId 用 exId，Strong 舊紀錄沒對到的用名稱。 */
export const exKey = e => (e.exId ? e.exId : `n:${e.name}`);

/** 歷史裡出現過的動作：key → { key, exId, name, count, last }，最近練的排前面。 */
export function exerciseIndex(sessions) {
  const m = new Map();
  for (const s of sessions) {
    for (const e of s.exercises || []) {
      if (!e.sets?.length) continue;
      const k = exKey(e);
      const x = m.get(k) || { key: k, exId: e.exId || null, name: e.name, count: 0, last: '' };
      x.count++;
      if (String(s.start) > x.last) x.last = String(s.start);
      m.set(k, x);
    }
  }
  return [...m.values()].sort((a, b) => b.last.localeCompare(a.last));
}

/** 一個動作每場的點，舊→新。 */
export function trendOf(sessions, key) {
  const pts = [];
  for (const s of sessions) {
    const e = (s.exercises || []).find(x => x.sets?.length && exKey(x) === key);
    if (!e) continue;
    pts.push({
      id: s.id, start: String(s.start), routineId: s.routineId || null,
      top: Math.max(...e.sets.map(x => x.w)),
      e1rm: r1(Math.max(...e.sets.map(x => e1rm(x.w, x.r)))),
      reps: Math.max(...e.sets.map(x => x.r)),
      sets: e.sets,
    });
  }
  return pts.sort((a, b) => a.start.localeCompare(b.start));
}

/** 最近 months 個月的點（months＝null 全部）。 */
export function lastMonths(points, months, now = new Date()) {
  if (!months) return points;
  const d = new Date(now); d.setMonth(d.getMonth() - months);
  const pad = n => String(n).padStart(2, '0');
  const cut = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  return points.filter(p => p.start.slice(0, 10) >= cut);
}

/** y 軸刻度：取 1／2／2.5／5×10^n 的整齊間距，大約 count 格。 */
export function niceTicks(min, max, count = 4) {
  if (min === max) { const pad = Math.abs(min) * 0.1 || 1; min -= pad; max += pad; }
  const raw = (max - min) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map(f => f * mag).find(s => s >= raw);
  const lo = Math.floor(min / step) * step, hi = Math.ceil(max / step) * step;
  const ticks = [];
  for (let v = lo; v <= hi + step / 1e6; v += step) ticks.push(Math.round(v * 1000) / 1000);
  return { lo, hi, step, ticks };
}
