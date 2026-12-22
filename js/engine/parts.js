// 部位組數：照使用者自訂的計算規則（fitness/訓練紀錄.md「組數計算規則」）。純函式，不碰畫面。
//
//   主動作算 1 組給主要部位；推的動作 → 三頭 0.5 組，拉的動作 → 二頭 0.5 組
//   腿不套半組：蹲類→股四頭、硬舉類／腿彎舉→股二頭、臀推／髖外展→臀
//   背拆上背（划船）與背闊（引體、下拉）；肩拆前、側、後三角
//   目標每輪各部位 10 組；手臂允許到 16
//   孤立動作（飛鳥、側平舉、反向飛鳥、Face Pull）不套半組
//
// 上限的依據：手臂 16 是使用者自己的規則；其他部位用 ACSM 2026 position stand
// 「每肌群每週至少 10 組、約 18～20 組後效益遞減」的 20（docs/research-progression-firebase.md A6）。
// 只算正式組（session.exercises[].sets；W、D 組存在 extra，不算）。

export const PART_LIST = [
  { id: 'chest',     label: '胸',     target: 10, max: 20 },
  { id: 'frontDelt', label: '前三角', target: 10, max: 20 },
  { id: 'sideDelt',  label: '側三角', target: 10, max: 20 },
  { id: 'rearDelt',  label: '後三角', target: 10, max: 20 },
  { id: 'upperBack', label: '上背',   target: 10, max: 20 },
  { id: 'lats',      label: '背闊',   target: 10, max: 20 },
  { id: 'triceps',   label: '三頭',   target: 10, max: 16 },
  { id: 'biceps',    label: '二頭',   target: 10, max: 16 },
  { id: 'quads',     label: '股四頭', target: 10, max: 20 },
  { id: 'hams',      label: '股二頭', target: 10, max: 20 },
  { id: 'glutes',    label: '臀',     target: 10, max: 20 },
  { id: 'core',      label: '核心',   target: null, max: null },
  { id: 'other',     label: '其他',   target: null, max: null },   // 內收、下背、小腿：使用者的表不算這些
];

// 由上往下比對，第一條對到的為準（順序有意義：例如 leg curl 要在 curl 之前、glute kickback 要在 kickback 之前、
// incline row 要在 incline 之前、straight arm pulldown 要在 pulldown 之前）
const RULES = [
  [/adductor|back extension|hyperextension|superman|羅馬椅|calf|小腿/, { other: 1 }],
  [/crunch|sit ?up|knee raise|leg raise|ab wheel|twist|wood ?chop|dead bug|mountain|plank|torso rotation/, { core: 1 }],
  [/abductor|hip thrust|glute|bridge|pull through/, { glutes: 1 }],
  [/leg curl|hamstring|nordic/, { hams: 1 }],
  [/deadlift|\brdl\b|rack pull|good ?morning|stiff/, { hams: 1 }],
  [/squat|leg press|lunge|step.?up|box jump|leg extension|sissy|hack|鐘擺/, { quads: 1 }],
  [/reverse fly|rear delt|face pull/, { rearDelt: 1 }],
  [/lateral raise|upright row/, { sideDelt: 1 }],
  [/front raise/, { frontDelt: 1 }],
  [/pullover|straight.?arm|直臂/, { lats: 1 }],
  [/\brow(s|ing)?\b|划船|滑船/, { upperBack: 1, biceps: 0.5 }],
  [/handstand|overhead press|shoulder press|military|arnold|push press|landmine press/, { frontDelt: 1, triceps: 0.5 }],
  [/bench dip|tricep|skull|pushdown|kickback|french press/, { triceps: 1 }],
  [/curl/, { biceps: 1 }],
  [/\bfly\b|flye|pec deck|crossover|around the world/, { chest: 1 }],
  [/bench press|chest press|spoto|下胸|push ?up|\bdip|floor press|incline|decline/, { chest: 1, triceps: 0.5 }],
  [/pull ?up|chin ?up|pull ?down/, { lats: 1, biceps: 0.5 }],
  [/shrug/, { upperBack: 1 }],
];

/** 動作名稱 → 每組算給哪些部位幾組；認不出來回 null。 */
export function partsOf(name) {
  const n = String(name || '').toLowerCase();
  for (const [re, map] of RULES) if (re.test(n)) return map;
  return null;
}

/**
 * 一輪：每個課表各取「由新往舊第 k 場」（k＝0 是最近一輪）。
 * @returns {{ sessions: object[], missing: string[] }} missing＝這一輪沒有紀錄的課表 id
 */
export function roundSessions(sessions, routineIds, k = 0) {
  const out = [], missing = [];
  for (const rid of routineIds) {
    const mine = sessions.filter(s => s.routineId === rid).sort((a, b) => String(b.start).localeCompare(String(a.start)));
    if (mine[k]) out.push(mine[k]); else missing.push(rid);
  }
  out.sort((a, b) => String(a.start).localeCompare(String(b.start)));
  return { sessions: out, missing };
}

/** 往前最多能翻幾輪（至少一個課表還有紀錄）。 */
export function roundCount(sessions, routineIds) {
  return Math.max(0, ...routineIds.map(rid => sessions.filter(s => s.routineId === rid).length));
}

/**
 * 部位組數。
 * @param nameOf  (sessionExercise) => 動作名稱
 * @returns {{
 *   totals: Record<string, number>,                         部位 → 組數
 *   detail: Record<string, {name: string, sets: number}[]>, 部位 → 哪些動作貢獻了幾組（同名動作合併）
 *   unknown: string[],                                      認不出部位的動作（不算進表）
 * }}
 */
export function partSets(sessions, nameOf) {
  const totals = Object.fromEntries(PART_LIST.map(p => [p.id, 0]));
  const detail = Object.fromEntries(PART_LIST.map(p => [p.id, new Map()]));
  const unknown = new Set();
  for (const s of sessions) {
    for (const e of s.exercises || []) {
      const n = e.sets?.length || 0;
      if (!n) continue;
      const name = nameOf(e);
      const map = partsOf(name);
      if (!map) { unknown.add(name); continue; }
      for (const [pid, w] of Object.entries(map)) {
        totals[pid] += n * w;
        detail[pid].set(name, (detail[pid].get(name) || 0) + n * w);
      }
    }
  }
  return {
    totals,
    detail: Object.fromEntries(Object.entries(detail).map(([pid, m]) => [pid, [...m].map(([name, sets]) => ({ name, sets })).sort((a, b) => b.sets - a.sets)])),
    unknown: [...unknown],
  };
}

/** 'low'＝不到目標、'ok'、'high'＝超過上限；沒有目標的部位回 null。 */
export function partStatus(part, n) {
  if (part.target == null) return null;
  if (n < part.target) return 'low';
  if (n > part.max) return 'high';
  return 'ok';
}
