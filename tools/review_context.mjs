// AI 檢討的輸入整理（電腦端排程 tools/ai_review.py 呼叫）：用 App 同一套引擎把一場訓練算成精簡的 JSON，
// 讓 Claude 不用自己重算比對、規則卡、部位組數，也省 token。
//
// 用法：node tools/review_context.mjs <dump.json> <sessionId>   → stdout 一行 JSON
//   dump.json＝{ program, settings, sessions }（Firestore users/{uid} 的內容，ai_review.py 寫的暫存檔）
//
// 這個檔不含任何個人資料；輸出（含實際重量）只在暫存檔與 Claude 的輸入裡，不寫進 repo。

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { compareSets, suggest, planNext } from '../js/engine/review.js';
import { historyFor } from '../js/engine/progression.js';
import { roundSessions, partSets, partsOf, partStatus, PART_LIST } from '../js/engine/parts.js';
import { zhName } from '../js/names.js';

const fmtW = w => String(Math.round(Number(w) * 100) / 100);
const nameOf = (program, e) => program.exercises?.[e.exId]?.name || e.name;
const label = name => { const z = zhName(name); return z && z !== name ? `${z}（${name}）` : name; };

/** 一組組寫成「80×12,12,10」；同場不同重量分段。負重動作前面加 +，自重只寫次數。 */
export function setsText(sets, ex) {
  if (!sets?.length) return '';
  if (ex?.kind === 'bodyweight') return `自重×${sets.map(s => s.r).join(',')}`;
  const out = [];
  for (const s of sets) {
    const w = `${ex?.kind === 'added' ? '+' : ''}${fmtW(s.w)}`;
    const t = s.t === 'f' ? 'F' : '';
    if (out.length && out[out.length - 1].w === w) out[out.length - 1].r.push(`${s.r}${t}`);
    else out.push({ w, r: [`${s.r}${t}`] });
  }
  return out.map(x => `${x.w}×${x.r.join(',')}`).join(' / ') + (ex?.unit && ex.kind !== 'bodyweight' ? ` ${ex.unit}` : '');
}

/** 規則卡（App 完成頁會出的那張），寫成一句話給 Claude 看。 */
function cardText(sg, ex) {
  if (!sg) return null;
  const W = w => `${ex.kind === 'added' ? '+' : ''}${fmtW(w)} ${ex.unit}`;
  const why = sg.reason === 'regress' ? '連續 2 場退步' : `同重量 ${sg.sessions} 場沒進步`;
  if (sg.type === 'dropSet') return `減組：${why}，組數 ${sg.from}→${sg.to}`;
  if (sg.type === 'deload') return `降重：減組後仍${sg.reason === 'regress' ? '退步' : '停滯'}，${W(sg.from)}→${W(sg.weight)}、組數回 ${sg.sets}`;
  if (sg.type === 'toAdded') return '改負重：自重每組做滿上限';
  return `加回一組：減組後做滿，${sg.from}→${sg.to} 組${sg.weight != null ? `、下一場 ${W(sg.weight)}` : ''}`;
}

/**
 * @param data      { program, settings, sessions }
 * @param sessionId 要檢討的那場
 * @param recent    同課表往前列幾場（給 AI 看前後變化）
 */
export function buildContext(data, sessionId, { recent = 4 } = {}) {
  const { program } = data;
  const sessions = [...data.sessions].sort((a, b) => String(a.start).localeCompare(String(b.start)));
  const s = sessions.find(x => x.id === sessionId);
  if (!s) throw new Error(`找不到場次 ${sessionId}`);
  const routine = program.routines.find(r => r.id === s.routineId) || null;
  const exDef = e => program.exercises?.[e.exId] || { name: e.name, unit: e.unit || '', kind: 'weighted' };
  const upTo = sessions.filter(x => String(x.start) <= String(s.start));   // 只看這場（含）以前

  const exercises = s.exercises.map(e => {
    const ex = exDef(e);
    const item = routine?.items.find(i => i.ex === e.exId) || null;
    const hist = routine && e.exId ? historyFor(upTo, routine.id, e.exId) : [];
    const prev = hist.length >= 2 ? hist[hist.length - 2] : null;
    const out = { ex: e.exId || null, name: label(nameOf(program, e)), sets: setsText(e.sets, ex) };
    if (e.extra?.length) out.extra = setsText(e.extra, ex);
    if (prev) {
      out.prev = setsText(prev.sets, ex);
      const c = compareSets(prev.sets, e.sets, item?.sets || e.sets.length);
      out.vsPrev = { heavier: '加重', lighter: '降重', up: `進步 +${c.diff} 下`, same: '持平', down: `退步 ${c.diff} 下` }[c.status];
    }
    if (item && ex) {
      out.target = `${item.sets} 組 × 上限 ${item.repMax} 下`;
      const r = planNext(item, ex, hist);
      if (r.stalled) out.stalled = `停滯 ${r.stallSessions} 場`;
      if (r.increase) out.next = `下一場加重 → ${r.needsStep ? '再加一格（級距未知）' : fmtW(r.nextWeight)}`;
      if (item.origSets) out.reduced = `減組中（原 ${item.origSets} 組）`;
      if (r.pinned === 'deload') out.pinned = `下一場固定 ${fmtW(r.nextWeight)}（降重再爬）`;
      const card = cardText(suggest(item, ex, hist), ex);
      if (card) out.ruleCard = card;
    }
    return out;
  });

  // 同課表往前幾場（含這場之前），每場一行
  const history = routine ? upTo.filter(x => x.routineId === routine.id && x.id !== s.id).slice(-recent).map(x => ({
    date: String(x.start).slice(0, 10),
    exercises: x.exercises.map(e => `${label(nameOf(program, e))} ${setsText(e.sets, exDef(e))}`),
  })) : [];

  // 部位組數：最近一輪（以這場為止）
  const ids = program.routines.map(r => r.id);
  const { sessions: round, missing } = roundSessions(upTo, ids, 0);
  const { totals, detail } = partSets(round, e => nameOf(program, e));
  // planned：照現在的課表練完一輪會是幾組（剛套用過加／減組、還沒練到的也算進去）
  const planned = partSets(program.routines.map(r => ({
    exercises: r.items.map(i => ({ exId: i.ex, sets: Array(i.sets).fill(0) })),
  })), e => program.exercises?.[e.exId]?.name || e.exId).totals;
  const parts = PART_LIST.filter(p => p.target != null).map(p => ({
    part: p.id, label: p.label, sets: totals[p.id], planned: planned[p.id], target: p.target, max: p.max,
    status: partStatus(p, totals[p.id]) || 'ok',
    from: detail[p.id].map(d => `${zhName(d.name) || d.name} ${fmtW(d.sets)}`).join('、'),
  }));

  const routines = program.routines.map(r => ({
    id: r.id, name: r.base,
    items: r.items.map(i => ({
      ex: i.ex, name: label(program.exercises?.[i.ex]?.name || i.ex), sets: i.sets, repMax: i.repMax,
      parts: partsOf(program.exercises?.[i.ex]?.name) || {},
      ...(i.origSets ? { reduced: true } : {}),
    })),
  }));

  return {
    session: {
      id: s.id, date: String(s.start).slice(0, 16).replace('T', ' '),
      routine: routine ? { id: routine.id, name: routine.base } : null,
      durationMin: s.stats?.durationMin ?? null,
      exercises,
    },
    history,
    parts: { range: round.length ? `${String(round[0].start).slice(0, 10)}～${String(round[round.length - 1].start).slice(0, 10)}` : '', missing, list: parts },
    routines,
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [dump, id] = process.argv.slice(2);
  const data = JSON.parse(readFileSync(dump, 'utf8'));
  process.stdout.write(JSON.stringify(buildContext(data, id)));
}
