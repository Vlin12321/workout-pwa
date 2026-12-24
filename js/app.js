import { VERSION } from './version.js';
import { LIBRARY, PARTS, CATS, kindOfCat } from './library.js';
import { zhName } from './names.js';
import { defaultProgram, routineTitle } from './program.js';
import * as store from './store.js';
import { parseWorkouts, mapToProgram, normName, findExercise } from './engine/parse.js';
import { parseStrongCsv, looksLikeStrongCsv } from './engine/csv.js';
import { nextTarget, historyFor, applyStep } from './engine/progression.js';
import { volume, prs, durationMin, warmupSets, nextRoutineId, lastDateOf, prIndex, bestSet, e1rm } from './engine/stats.js';
import { PART_LIST, partSets, roundSessions, roundCount, partStatus } from './engine/parts.js';
import { compareSets, suggest, applySuggestion, planNext, planChange, markSets, keepIncrease, addSetBlock, applyAddSet, cutSetBlock, applyCutSet } from './engine/review.js';
import { planRestore } from './engine/backup.js';
import { exerciseIndex, trendOf, lastMonths, niceTicks } from './engine/trend.js';
import { initSync, syncNow, syncState, onSyncChange, onReviews } from './sync.js';

// ---------------- 狀態 ----------------

const S = {
  program: null,
  settings: {},
  sessions: [],        // 舊→新
  draft: null,         // 進行中的訓練
  importPreview: null,
  persist: '…',
  prIdx: null,         // 逐組 PR 標記（快取；場次或動作變了就清掉）
  statRound: 0,        // 統計頁：0＝最近一輪，往前翻 +1
  statOpen: new Set(), // 統計頁：展開來源動作的部位
  statOld: false,      // 統計頁：展開不在課表裡的舊動作
  reviews: [],         // AI 檢討（電腦端排程寫進 Firestore，sync.js 下載；新→舊）
  aiOld: false,        // 統計頁：展開較早的 AI 檢討
  trendRange: 12,      // 趨勢圖：最近幾個月（null＝全部）
  trendMetric: 'e1rm', // 趨勢圖：e1rm 估計 1RM（預設：次數組合不同也能比）｜top 最重組
};

const $ = sel => document.querySelector(sel);
const view = () => $('#view');

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtW = w => (w == null || w === '' ? '' : String(Math.round(Number(w) * 100) / 100));
const pad = n => String(n).padStart(2, '0');
/** 輸入框的字轉數字：逗號小數（62,5）也收；空白或看不懂回 NaN（不能當 0）。 */
const numOf = v => { const s = String(v ?? '').trim().replace(',', '.'); return s === '' ? NaN : Number(s); };
const WD = '日一二三四五六';

function localIso(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function fmtDate(iso, withTime = true) {
  if (!iso) return '';
  const d = new Date(iso);
  return `${d.getMonth() + 1}/${d.getDate()}（${WD[d.getDay()]}）` + (withTime ? ` ${pad(d.getHours())}:${pad(d.getMinutes())}` : '');
}
const fmtDay = iso => { const d = new Date(iso); return `${d.getMonth() + 1}月${d.getDate()}日 星期${WD[d.getDay()]}`; };
const fmtLong = iso => { const d = new Date(iso); return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 星期${WD[d.getDay()]} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const monthLabel = iso => { const d = new Date(iso); return `${d.getFullYear()}年${d.getMonth() + 1}月`; };
const fmtDur = m => (m == null ? '' : m >= 60 ? `${Math.floor(m / 60)}時${m % 60}分` : `${m}分`);
const fmtRest = sec => (!sec ? '關閉' : `${Math.floor(sec / 60)}:${pad(sec % 60)}`);
function daysAgo(iso) {
  const a = new Date(iso); a.setHours(0, 0, 0, 0);
  const b = new Date(); b.setHours(0, 0, 0, 0);
  const n = Math.round((b - a) / 86400000);
  return n === 0 ? '今天' : n === 1 ? '昨天' : `${n} 天前`;
}
/** 一組的文字：85 kg × 11、+16 kg × 10、自重 × 12 */
function setLabel(s, ex) {
  if (ex?.kind === 'bodyweight') return `自重 × ${s.r}`;
  return `${ex?.kind === 'added' ? '+' : ''}${fmtW(s.w)}${ex?.unit ? ` ${ex.unit}` : ''} × ${s.r}`;
}
function fmtSets(sets, ex) {
  if (!sets.length) return '';
  const groups = [];
  for (const s of sets) {
    const g = groups[groups.length - 1];
    if (g && g.w === s.w) g.r.push(s.r); else groups.push({ w: s.w, r: [s.r] });
  }
  return groups.map(g => {
    const w = ex?.kind === 'bodyweight' ? '自重' : `${ex?.kind === 'added' ? '+' : ''}${fmtW(g.w)} ${ex?.unit || ''}`;
    return `${w} × ${g.r.join(',')}`;
  }).join('；');
}

const ICON = {
  clock: '<svg class="ic" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="currentColor"/><path d="M12 6v6l4 2" stroke="var(--bg)" stroke-width="2.2" fill="none" stroke-linecap="round"/></svg>',
  weight: '<svg class="ic" viewBox="0 0 24 24"><circle cx="12" cy="5" r="3" fill="currentColor"/><path d="M5 21l2.5-11h9L19 21z" fill="currentColor"/></svg>',
  trophy: '<svg class="ic" viewBox="0 0 24 24"><path d="M7 3h10v5a5 5 0 0 1-10 0zM7 5H3v2a4 4 0 0 0 4 4M17 5h4v2a4 4 0 0 1-4 4" fill="currentColor" stroke="currentColor" stroke-width="1.5"/><path d="M10 14h4v4h3v3H7v-3h3z" fill="currentColor"/></svg>',
};
const PR_LABEL = { '1rm': '1RM', vol: '容量', weight: '重量', reps: '次數' };

// ---------------- 底部彈出框 ----------------

/**
 * 開一個底部（或全螢幕）彈出框。框裡的按鈕用 data-s，不用 data-act，免得被全頁的點擊處理接走。
 * keep＝點框外不關（編輯畫面用：誤觸上緣會把還沒存的修改全部丟掉）。
 */
function openSheet(html, { full = false, center = false, keep = false, onAct } = {}) {
  const bg = document.createElement('div');
  bg.className = 'sheet-bg' + (full ? ' full' : '') + (center ? ' mid' : '');
  bg.innerHTML = `<div class="sheet" role="dialog" aria-modal="true">${html}</div>`;
  const close = () => { if (!bg.isConnected) return; dropFocus(bg); bg.remove(); lockScroll(false); };
  bg.addEventListener('click', ev => {
    if (ev.target === bg) { if (!keep) { close(); onAct?.('dismiss', null, close); } return; }
    const b = ev.target.closest('[data-s]');
    if (b) onAct?.(b.dataset.s, b, close);
  });
  document.body.appendChild(bg);
  lockScroll(true);
  return { el: bg, close };
}

// iOS 收起鍵盤後，畫面偏移（visualViewport.offsetTop）有時不歸零：底部分頁列會停在畫面中間、訓練標題列跑到畫面外。
// 沒在打字時先輕推一下捲動讓它歸位；還是歪的就用 --vv 把固定元素移回來（css 的 html.vvfix）。
const typing = () => !!document.activeElement?.matches?.('input, textarea, select');
/** 換掉畫面前先讓裡面的輸入框失焦；輸入框直接被移除時 iOS 不一定會送失焦事件。 */
function dropFocus(root) { if (typing() && root.contains(document.activeElement)) document.activeElement.blur(); }
function fixViewport() {
  const vv = window.visualViewport;
  const off = vv && !typing() && Math.abs(vv.scale - 1) < 0.01 ? Math.round(vv.offsetTop) : 0;   // 雙指放大時的偏移是正常的
  const root = document.documentElement;
  root.classList.toggle('vvfix', off > 1);
  root.style.setProperty('--vv', `${off > 1 ? off : 0}px`);
}
let vpTimer = null;
function settleViewport() {
  clearTimeout(vpTimer);
  vpTimer = setTimeout(() => {   // 等鍵盤收完；換到另一個輸入框時不動
    if (!typing() && window.visualViewport?.offsetTop > 1 && Math.abs(window.visualViewport.scale - 1) < 0.01) {
      const y = window.scrollY;
      window.scrollTo(0, y > 0 ? y - 1 : 1);
      window.scrollTo(0, y);
    }
    requestAnimationFrame(fixViewport);
  }, 350);
}
document.addEventListener('focusin', fixViewport);
document.addEventListener('focusout', settleViewport);
window.visualViewport?.addEventListener('resize', settleViewport);
window.visualViewport?.addEventListener('scroll', () => {
  if (document.documentElement.classList.contains('vvfix')) fixViewport();   // 已經在補：跟著更新，歸零就馬上拿掉
  else settleViewport();
});

// 彈出框開著時鎖住背景：html／body overflow:hidden（iOS 16 起有效）＋框內 overscroll-behavior:contain。
// 不用「把 body 固定住」的做法：iOS 主畫面 App 上會讓底部多出一條沒蓋到的色塊。
function lockScroll() {
  document.documentElement.classList.toggle('lock', document.querySelectorAll('.sheet-bg').length > 0);
}

// App 內的確認框。不用 window.confirm：iOS 上系統對話框可能被擋或沒跳出來，按了像沒反應。
function ask(message, okLabel = '確定', danger = false) {
  return new Promise(resolve => {
    openSheet(`
      <p>${esc(message)}</p>
      <div class="row end">
        <button class="btn ghost" data-s="no">取消</button>
        <button class="btn ${danger ? 'danger-fill' : 'primary'}" data-s="yes">${esc(okLabel)}</button>
      </div>`, { onAct: (a, b, close) => { close(); resolve(a === 'yes'); } });
  });
}

function toast(msg, ms = 2600) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove('show'), ms);
}

// 資料庫寫不進去時一定要讓人知道（store.js 已經重開連線試過一次）；沒有別人接的錯誤都會到這裡
const storageFail = () => toast('⚠ 沒有存進手機。先不要關 App；一直出現的話，關掉重開再確認紀錄。', 8000);
window.addEventListener('unhandledrejection', ev => { if (ev.reason?.name === 'StorageError') storageFail(); });

const routineById = id => S.program.routines.find(r => r.id === id);
const sortSessions = () => S.sessions.sort((a, b) => String(a.start).localeCompare(String(b.start)));
const exOf = e => S.program.exercises[e.exId] || { name: e.name, unit: e.unit || '', kind: 'weighted' };
const getPrIdx = () => (S.prIdx ||= prIndex(S.sessions, S.program.exercises));
const saveProgram = () => store.kvSet('program', S.program);
// 動作名稱語系：zh／en／both（設定頁切換）。nm＝一行文字（雙語時只放中文，用在擠的地方）；nmH＝雙語時中文＋英文小字
const lang = () => S.settings.lang || 'both';
const nm = name => (lang() === 'en' ? name : zhName(name) || name);
const nmH = name => {
  const zh = lang() !== 'en' && zhName(name);
  if (!zh) return esc(name);
  return lang() === 'both' ? `${esc(zh)}<small class="en">${esc(name)}</small>` : esc(zh);
};
/** 畫面上顯示的課表名稱（存進紀錄的 title 還是 routineTitle 的英文簡稱）：中文時用動作中文名 */
const routineLabel = r => {
  if (lang() === 'en') return routineTitle(r, S.program.exercises);
  const ids = r.titleEx || r.items.slice(0, r.mainCount).map(i => i.ex);
  return `${r.base}｜${ids.map(id => { const e = S.program.exercises[id]; return e ? zhName(e.name) || e.short || e.name : id; }).join('＋')}`;
};
// 整體縮放（字和版面一起）
const SCALES = [0.8, 0.85, 0.9, 1, 1.1];
const scale = () => S.settings.scale || 1;
// 版面全部用 rem 寫，改 html 的字級就整體縮放
const applyScale = () => { document.documentElement.style.fontSize = `${16 * scale()}px`; };
const bigTitle = t => `<div class="title-row"><h1 class="big-title">${t}</h1><span class="ver">v${VERSION}</span></div>`;

// ---------------- 規則 ----------------

/** 這個課表×動作的歷史；這個課表還沒做過這個動作（剛換進來的）就參考其他課表／舊紀錄。 */
function histOf(routineId, exId) {
  const own = routineId ? historyFor(S.sessions, routineId, exId) : [];
  if (own.length) return { hist: own, other: false };
  const all = [];
  for (const s of S.sessions) {
    const e = s.exercises.find(x => x.exId === exId && x.sets.length);
    if (e) all.push({ start: s.start, sets: e.sets });
  }
  return { hist: all, other: all.length > 0 };
}

function planItem(routineId, item) {
  const ex = S.program.exercises[item.ex];
  const { hist, other } = histOf(routineId, item.ex);
  // 減組、降重再爬、加回一組這些標記是這個課表自己的，參考其他課表的紀錄時不套
  const res = other ? nextTarget({ sets: item.sets, repMax: item.repMax }, ex, hist) : planNext(item, ex, hist);
  const change = planChange(other ? { sets: item.sets } : item, ex, hist, res);
  return { item, ex, res, change, last: hist[hist.length - 1] || null, other };
}
const planFor = routineId => routineById(routineId).items.map(it => planItem(routineId, it));

function badge(res) {
  if (res.pinned === 'deload') return '<span class="tag blue">降重再爬</span>';
  if (res.capped) return '<span class="tag gold">做滿上限</span>';
  if (res.increase) return '<span class="tag up">↑ 加重</span>';
  if (res.stalled) return `<span class="tag warn">停滯 ${res.stallSessions} 場</span>`;
  return '';
}

/** 標籤說明（ⓘ） */
function openTagInfo() {
  openSheet(`
    <div class="sh-head"><span></span><b>標籤是什麼意思</b><button class="link" data-s="close">關閉</button></div>
    <dl class="taginfo">
      <dt><span class="tag up">↑ 加重</span></dt>
      <dd>上一場這個動作的每一組都做到「次數上限」，這場加一格重量、次數從頭再練上去（雙重漸進）。</dd>
      <dt><span class="tag blue">↓ 降重</span></dt>
      <dd>套用了「降約 10%」的建議。訓練頁會寫出原本和這場的重量，例如 76 → 68.5 kg。</dd>
      <dt><span class="tag up">＋1 組</span> <span class="tag blue">−1 組</span></dt>
      <dd>這場的組數跟上次練的時候不一樣，例如（4 → 5）。練過一場之後就不再標。</dd>
      <dt><span class="tag warn">停滯 N 場</span></dt>
      <dd>同一個重量一直沒做滿，從總次數最好的那場算起（含那場）已經 N 場沒再進步；3 場以上才標。完成頁和課表預覽會出建議（先減 1 組；減過還停滯就降約 10% 再爬），按「套用」才會改課表。</dd>
      <dt><span class="tag blue">降重再爬</span></dt>
      <dd>套用了「降約 10%」的建議：這場先用比較輕的重量，做滿就照規則往上加。</dd>
      <dt><span class="tag gold">做滿上限</span></dt>
      <dd>自重動作每組都做到上限了，沒有重量可以加：建議改成負重（完成頁或課表預覽的建議按「套用」，或點表頭的單位選「負重」）。</dd>
      <dt><b>再加一格</b></dt>
      <dd>該加重了，但還不知道這台機器／這支槓一次最少能加多少（最輕的槓片、插銷往下一格）。開始訓練時會問一次，之後自動照這個加。</dd>
      <dt><b>參考其他課表</b></dt>
      <dd>這個動作在這個課表還沒做過，目標先照它在其他課表最後一次的紀錄。</dd>
    </dl>`, { onAct: (a, b, close) => close() });
}

function targetText(p) {
  const { res, ex } = p;
  if (!res.hasHistory) return '沒有紀錄，第一次自己填';
  const unit = ex.kind === 'bodyweight' ? '' : ` ${ex.unit}`;
  const w = ex.kind === 'bodyweight' ? '自重' : `${ex.kind === 'added' ? '+' : ''}${fmtW(res.nextWeight ?? res.lastTop)}${unit}`;
  const reps = res.targets.every(t => t === res.targets[0]) ? `${res.targets[0]}×${res.targets.length}` : res.targets.join(',');
  if (res.needsStep) return `${fmtW(res.lastTop)}${unit} 再加一格 × ${reps}`;
  return `${w} × ${reps}`;
}

/** 臨時加進來的動作用哪個組數／上限：其他課表有這個動作就照它，沒有就照上次做的組數、上限 12。 */
function itemFor(exId) {
  for (const r of S.program.routines) {
    const it = r.items.find(i => i.ex === exId);
    if (it) return { ex: exId, sets: it.sets, repMax: it.repMax };
  }
  const { hist } = histOf(null, exId);
  const n = hist.length ? hist[hist.length - 1].sets.length : 3;
  return { ex: exId, sets: Math.min(8, Math.max(1, n)), repMax: 12 };
}

// ---------------- 建議卡（每場檢討） ----------------

/** 這個課表現在有哪些建議（略過的那張，到下次練完前不再出現）。 */
function suggestionsFor(rid) {
  const r = routineById(rid);
  if (!r) return [];
  const skips = S.program.reviewSkips || {};
  const out = [];
  for (const item of r.items) {
    const ex = S.program.exercises[item.ex];
    if (!ex) continue;
    const sg = suggest(item, ex, historyFor(S.sessions, rid, item.ex));
    if (!sg) continue;
    const key = `${rid}|${item.ex}`;
    if (skips[key] === `${sg.type}@${sg.at}`) continue;
    out.push({ rid, item, ex, sg, key });
  }
  return out;
}

function sgText({ item, ex, sg }) {
  const name = esc(nm(ex.name));
  const W = w => `${ex.kind === 'added' ? '+' : ''}${fmtW(w)} ${ex.unit}`;
  const why = sg.reason === 'regress' ? '連續 2 場退步' : `同重量 ${sg.sessions} 場沒進步`;
  if (sg.type === 'dropSet') return { title: `${name}：${why}`, body: `建議組數 ${sg.from} → ${sg.to}，少一組先把次數練滿（增重計畫規則 4）。之後做滿要加重時，會提示把這組加回來。` };
  if (sg.type === 'deload') return { title: `${name}：減組後還是${sg.reason === 'regress' ? '退步' : '停滯'}`, body: `建議下一場降到 ${W(sg.weight)}（現在 ${W(sg.from)}，約 −10%），組數回到 ${sg.sets} 組，再照規則往上加（NSCA 的減量做法）。` };
  if (sg.type === 'toAdded') return { title: `${name}：每組都做到 ${item.repMax} 下了`, body: '建議改成負重（夾啞鈴或綁腳踝砝碼），從最小一級開始加。套用後，下次開始訓練會問一格多重。' };
  return { title: `${name}：做滿了，要加重`, body: `建議把減掉的那組加回來：${sg.from} → ${sg.to} 組${sg.weight != null ? `，下一場 ${W(sg.weight)}` : ''}。` };
}

/** attr：頁面上用 data-act，彈出框裡用 data-s。 */
function sgCards(list, attr = 'data-act') {
  return list.map(x => {
    const t = sgText(x);
    return `
      <div class="sg">
        <div class="sg-title">${t.title}</div>
        <div class="sg-body">${t.body}</div>
        <div class="row sg-btns">
          <button class="btn primary chip" ${attr}="sgapply" data-rid="${esc(x.rid)}" data-ex="${esc(x.item.ex)}">套用</button>
          <button class="btn ghost chip" ${attr}="sgskip" data-rid="${esc(x.rid)}" data-ex="${esc(x.item.ex)}">略過</button>
        </div>
      </div>`;
  }).join('');
}

async function actSuggestion(rid, exId, act) {
  const x = suggestionsFor(rid).find(y => y.item.ex === exId);
  if (!x) return;
  if (act === 'sgskip') {
    (S.program.reviewSkips ||= {})[x.key] = `${x.sg.type}@${x.sg.at}`;
    await saveProgram();
    toast('略過了；下次練完會再看一次');
    return;
  }
  if (x.sg.type === 'toAdded') { await setExKind(exId, 'added', x.ex.unit || 'kg'); return; }
  const r = routineById(rid);
  r.items[r.items.indexOf(x.item)] = applySuggestion(x.item, x.sg);
  await saveProgram();
  toast('課表改好了');
}

// ---------------- AI 檢討（電腦端排程寫的，v0.3.1） ----------------
// 只補充說明與加組／減組卡；規則建議卡照舊由規則決定。套用／略過記在 program.aiAdd[`${檢討id}|${key}`]＝'a'｜'s'，
// key：加組卡是第幾張（0、1），減組卡前面加 c（c0、c1）。

const reviewOf = sid => S.reviews.find(r => r.sessionId === sid);
const aiState = (rv, key) => S.program.aiAdd?.[`${rv.id}|${key}`];
/** 一則檢討的加組、減組卡，統一成 { key, a, n（組數變化，減組是負的）, block() }。 */
const aiCards = rv => [
  ...(rv.addSets || []).map((a, i) => ({ key: String(i), a, n: a.add, block: item => addSetBlock(item, a.add) })),
  ...(rv.cutSets || []).map((a, i) => ({ key: `c${i}`, a, n: -a.cut, block: item => cutSetBlock(item, a.cut) })),
];
const aiPending = rv => aiCards(rv).some(c => !aiState(rv, c.key));
const exLabel = id => (id && S.program.exercises[id] ? nm(S.program.exercises[id].name) : '');

/** attr：頁面上用 data-act，彈出框裡用 data-s。 */
function aiReviewHtml(rv, { attr = 'data-act', title = true } = {}) {
  const partLabel = id => PART_LIST.find(p => p.id === id)?.label || id;
  const cards = aiCards(rv).map(({ key, a, n, block: check }) => {
    const r = routineById(a.routineId);
    const item = r?.items.find(x => x.ex === a.ex);
    const st = aiState(rv, key);
    const block = st ? null : check(item);
    const name = esc(exLabel(a.ex) || a.exName || a.ex);
    const now = item ? item.sets : a.from;
    const head = `${esc(r?.base || a.routineName || a.routineId)}｜${name}：${st === 'a' ? `已${n > 0 ? '加' : '減'} ${Math.abs(n)} 組` : `${now} → ${now + n} 組`}`;
    return `
      <div class="sg ai-add ${st ? 'done' : ''}">
        <div class="sg-title">${head}</div>
        <div class="sg-body">${esc(partLabel(a.part))}組數${n > 0 ? '不足' : '超過上限'}：${esc(a.why)}${block ? `<br><span class="warn-text">${esc(block)}</span>` : ''}</div>
        ${st ? `<div class="muted small">${st === 'a' ? '已套用' : '已略過'}</div>` : `
        <div class="row sg-btns">
          ${block ? '' : `<button class="btn primary chip" ${attr}="aiapply" data-rv="${esc(rv.id)}" data-i="${key}">套用</button>`}
          <button class="btn ghost chip" ${attr}="aiskip" data-rv="${esc(rv.id)}" data-i="${key}">略過</button>
        </div>`}
      </div>`;
  }).join('');
  const notes = (rv.notes || []).map(n => `<li>${n.ex && exLabel(n.ex) ? `<b>${esc(exLabel(n.ex))}</b>：` : ''}${esc(n.text)}</li>`).join('');
  // 檢討之後又改過那場紀錄：內容可能對不上了（不重做檢討，只標示）
  const src = S.sessions.find(x => x.id === rv.sessionId);
  const stale = src && 'sessionEdited' in rv && (src.edited || null) !== (rv.sessionEdited || null);
  const anomalies = (rv.anomalies || []).map(n => `<li class="warn-text">⚠ ${n.ex && exLabel(n.ex) ? `${esc(exLabel(n.ex))}：` : ''}${esc(n.text)}</li>`).join('');
  return `
    ${title ? `<div class="sec-row0"><h3>AI 檢討</h3><span class="muted small">${esc(rv.routineName || '')} · ${rv.sessionStart ? md(rv.sessionStart) : ''}</span></div>` : '<h3>AI 檢討</h3>'}
    ${stale ? '<p class="warn-text small">這場在檢討之後改過，下面的內容可能過期。</p>' : ''}
    ${rv.summary ? `<p class="ai-sum">${esc(rv.summary)}</p>` : ''}
    ${notes || anomalies ? `<ul class="ai-notes">${anomalies}${notes}</ul>` : ''}
    ${cards}`;
}

/** 統計頁上方：最新一則檢討，較早但還有卡片沒處理的也列出來；其他收起來。 */
function aiCard() {
  if (!S.reviews.length) return '';
  const [latest, ...older] = S.reviews;
  const pend = older.filter(aiPending);
  const rest = older.filter(r => !aiPending(r));
  return `
    <div class="card ai-card">
      ${aiReviewHtml(latest)}
      ${pend.map(r => `<div class="ai-sep"></div>${aiReviewHtml(r)}`).join('')}
      ${rest.length ? `<button class="btn ghost chip" data-act="aiold">${S.aiOld ? '收起' : `較早的檢討 ${rest.length} 則`}</button>
        ${S.aiOld ? rest.map(r => `<div class="ai-sep"></div>${aiReviewHtml(r)}`).join('') : ''}` : ''}
      <p class="muted small">AI 寫的補充說明（電腦每天 23:50 檢討當天練的，電腦沒開就等下次開機）。加重、停滯時減組這些建議卡還是照規則，不受影響。</p>
    </div>`;
}

async function actAi(rvId, key, act) {
  const rv = S.reviews.find(r => r.id === rvId);
  const c = rv && aiCards(rv).find(x => x.key === key);
  if (!c || aiState(rv, key)) return;
  const { a, n } = c;
  if (act === 'aiapply') {
    const r = routineById(a.routineId);
    const item = r?.items.find(x => x.ex === a.ex);
    const why = c.block(item);
    if (why) { toast(why); return; }
    r.items[r.items.indexOf(item)] = (n > 0 ? applyAddSet : applyCutSet)(item, Math.abs(n), S.program.exercises[a.ex], historyFor(S.sessions, a.routineId, a.ex));
    toast(`${r.base} ${exLabel(a.ex)} 改成 ${item.sets + n} 組`);
  } else toast('略過了');
  (S.program.aiAdd ||= {})[`${rvId}|${key}`] = act === 'aiapply' ? 'a' : 's';
  await saveProgram();
}

const CMP_TAG = c => ({
  heavier: '<span class="tag up">↑ 加重</span>',
  lighter: '<span class="tag">降重</span>',
  up: `<span class="tag up">進步 +${c.diff} 下</span>`,
  same: '<span class="tag">持平</span>',
  down: `<span class="tag warn">退步 ${-c.diff} 下</span>`,
}[c.status]);

/** 完成頁：這場每個動作跟同課表上一次比（只看前 N 組，N＝課表組數）。 */
function compareCard(s) {
  const r = s.routineId && routineById(s.routineId);
  if (!r) return '';
  const rows = s.exercises.filter(e => e.exId).map(e => {
    const ex = exOf(e);
    const n = r.items.find(i => i.ex === e.exId)?.sets || e.sets.length;
    let prev = null;
    for (let i = S.sessions.length - 1; i >= 0 && !prev; i--) {
      const x = S.sessions[i];
      if (x.routineId === s.routineId && x.start < s.start) prev = x.exercises.find(y => y.exId === e.exId && y.sets.length) || null;
    }
    const head = `<div class="pname"><span>${nmH(ex.name)}</span>${prev ? CMP_TAG(compareSets(prev.sets, e.sets, n)) : '<span class="tag">第一次</span>'}</div>`;
    return `<li>${head}<div class="ptarget">${prev ? `上次 ${esc(fmtSets(prev.sets.slice(0, n), ex))}<br>` : ''}這次 ${esc(fmtSets(e.sets.slice(0, n), ex))}</div></li>`;
  }).join('');
  return rows ? `<div class="card"><h3>跟上次比</h3><ul class="plan">${rows}</ul></div>` : '';
}

// ---------------- 開始鍛鍊 ----------------

function renderStart() {
  const routines = S.program.routines;
  const nextId = nextRoutineId(routines, S.sessions);
  const byName = S.settings.startSort === 'name';
  // 日期：上次練的日期由舊到新（最久沒練＝下一場在最上面，剛練完在最下面）；沒練過的排最前；名稱：照課表名稱
  const lastOf = new Map(routines.map(r => [r.id, lastDateOf(r.id, S.sessions) || '']));
  const order = (a, b) => routines.indexOf(a) - routines.indexOf(b);
  const list = [...routines].sort(byName
    ? (a, b) => a.base.localeCompare(b.base, 'zh-Hant') || order(a, b)
    : (a, b) => lastOf.get(a.id).localeCompare(lastOf.get(b.id)) || order(a, b));
  view().innerHTML = `
    ${bigTitle('開始鍛鍊')}
    ${S.draft ? `
      <div class="card resume">
        <div><b>進行中：</b>${esc(S.draft.title)}（${fmtDate(S.draft.start)} 開始）</div>
        <div class="row">
          <button class="btn primary" data-act="resume">繼續</button>
          <button class="btn ghost" data-act="discard">放棄這場</button>
        </div>
      </div>` : `<div class="pad"><button class="btn primary wide" data-act="empty">開始一段空的鍛鍊</button></div>`}
    <div class="sec-row">
      <h2 class="sec-title">課表</h2>
      <div class="seg" role="group" aria-label="排序">
        <button class="${byName ? '' : 'on'}" data-act="tsort" data-v="date">日期</button>
        <button class="${byName ? 'on' : ''}" data-act="tsort" data-v="name">名稱</button>
      </div>
    </div>
    <div class="tlist">
      ${list.map(r => {
        const last = lastOf.get(r.id);
        const nInc = r.items.length ? planFor(r.id).filter(p => p.res.increase).length : 0;
        const nSg = suggestionsFor(r.id).length;
        return `
        <div class="tcard ${r.id === nextId ? 'next' : ''}" data-act="preview" data-rid="${esc(r.id)}">
          <div class="tc-head">
            <div class="tc-title">${esc(r.base)}${r.id === nextId ? '<span class="tag blue">下一場</span>' : ''}</div>
            <button class="link tc-edit" data-act="redit" data-rid="${esc(r.id)}">編輯</button>
          </div>
          <div class="tc-foot">${ICON.clock}${last ? `${fmtDate(last, false)} · ${daysAgo(last)}` : '還沒練過'}${nInc ? `<span class="up-text">${nInc} 項要加重</span>` : ''}${nSg ? `<span class="warn-text">${nSg} 項建議</span>` : ''}</div>
          <ul class="tc-list">${r.items.map(i => `<li>${esc(nm(S.program.exercises[i.ex]?.name || i.ex))}</li>`).join('') || '<li>（還沒有動作）</li>'}</ul>
        </div>`;
      }).join('')}
    </div>
    <div class="pad"><button class="btn tint wide" data-act="radd">＋ 新增課表</button></div>
    ${S.sessions.length ? '' : `
      <div class="card">還沒有任何紀錄。到「設定」選 Strong 匯出的 CSV，下一場的重量就會自動算好。</div>`}
  `;
}

function openPreview(rid) {
  const r = routineById(rid);
  const last = lastDateOf(rid, S.sessions);
  const plan = r.items.length ? planFor(rid) : [];
  const nInc = plan.filter(p => p.res.increase).length;
  const LIB = new Map(LIBRARY.map(L => [normName(L.name), L]));
  openSheet(`
    <div class="sh-head pv-head"><button class="xbtn" data-s="close" aria-label="關閉">✕</button><b>${esc(r.base)}</b><button class="link" data-s="edit">編輯</button></div>
    <div class="pv-meta">
      <span>${last ? `上次 ${daysAgo(last)}` : '還沒練過'}${nInc ? ` · <b class="up-text">${nInc} 個要加重</b>` : ''}</span>
      <button class="ibtn" data-s="info" aria-label="標籤說明">i</button>
    </div>
    ${sgCards(suggestionsFor(rid), 'data-s')}
    <ul class="pv-list">
      ${plan.map(p => {
        const part = PARTS[LIB.get(normName(p.ex.name))?.part];
        return `
        <li>
          <span class="pk-av">${esc(p.ex.name[0])}</span>
          <div class="pv-txt">
            <b>${p.item.sets} × ${esc(nm(p.ex.name))}</b>
            <span>${esc(targetText(p))}${part ? ` · ${part}` : ''}</span>
            ${p.other ? '<span class="pv-note">參考其他課表的紀錄</span>' : ''}
          </div>
          <span class="pv-tag">${badge(p.res)}</span>
        </li>`;
      }).join('') || '<li class="muted">這個課表還沒有動作，按「編輯」加。</li>'}
    </ul>
    ${S.draft ? '<p class="muted small">已經有一場進行中，先完成或放棄才能開始新的。</p>'
      : `<button class="btn primary big wide" data-s="start" ${r.items.length ? '' : 'disabled'}>開始訓練</button>`}`, {
    center: true,
    onAct: async (a, b, close) => {
      if (a === 'close' || a === 'dismiss') close();
      else if (a === 'info') openTagInfo();
      else if (a === 'edit') { close(); openRoutineEditor(rid); }
      else if (a === 'start') { close(); await startWorkout(rid); }
      else if (a === 'sgapply' || a === 'sgskip') { await actSuggestion(b.dataset.rid, b.dataset.ex, a); close(); openPreview(rid); }
    },
  });
}

// ---------------- 訓練中 ----------------

function makeDraftEx(routineId, item) {
  const p = planItem(routineId, item);
  const { ex, res } = p;
  const w = ex.kind === 'bodyweight' ? 0 : (res.nextWeight ?? res.lastTop ?? '');
  return {
    exId: item.ex,
    name: ex.name,
    unit: ex.unit,
    kind: ex.kind,
    warmup: item.warmup || null,
    cfg: { sets: item.sets, repMax: item.repMax, warmup: item.warmup || null },
    needsStep: res.needsStep,
    lastTop: res.lastTop,
    other: p.other,
    flag: res.pinned === 'deload' ? 'deload' : res.capped ? 'capped' : res.stalled ? `stalled:${res.stallSessions}` : res.increase ? 'up' : '',
    change: p.change,   // 這場調了什麼：{ w: [原本, 這場]|null, sets: [原本, 這場]|null }
    prev: p.last ? p.last.sets.map(s => ({ w: s.w, r: s.r })) : [],
    sets: res.targets.map(t => ({ w, r: t, target: t, done: false })),
  };
}

function newDraft(routineId) {
  const r = routineId && routineById(routineId);
  return {
    routineId: r ? routineId : null,
    title: r ? routineTitle(r, S.program.exercises) : '空白訓練',
    start: localIso(),
    startMs: Date.now(),
    restEnd: null,
    restAlerted: true,
    exercises: r ? r.items.map(it => makeDraftEx(routineId, it)) : [],
  };
}

async function startWorkout(rid) {
  unlockAudio();
  S.draft = newDraft(rid);
  await store.kvSet('draft', S.draft);
  location.hash = '#/workout';
}

let saveTimer = null;
/** 進行中的訓練立刻寫進手機；寫不進去就提示並隔幾秒再試。 */
function saveDraftNow() {
  clearTimeout(saveTimer);
  saveTimer = null;
  return store.kvSet('draft', S.draft).catch(e => {
    console.warn('draft', e);
    storageFail();
    saveTimer ||= setTimeout(saveDraftNow, 4000);
  });
}
/** 打字時用：停 0.3 秒再寫。打勾、切到背景用 saveDraftNow。 */
function saveDraft() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveDraftNow, 300);
}

const isWork = s => s.t !== 'w' && s.t !== 'd';
/** 這組能不能算完成；不行就回原因。空白不能當 0 存進去：下一場的重量會跟著算錯。 */
function badSet(e, s) {
  const r = numOf(s.r), w = numOf(s.w);
  if (!(Number.isInteger(r) && r > 0)) return '次數還沒填好';
  if (e.kind === 'bodyweight') return null;
  if (!(w >= 0)) return '重量還沒填好';
  if (w === 0 && e.kind !== 'added') return '重量是 0；沒有掛重量的動作，點表頭的單位改成「自重」';
  return null;
}

const STEP_CHOICES = { kg: [1, 1.25, 2.5, 5], lb: [2.5, 5, 10] };
const restOf = e => e.rest ?? S.program.exercises[e.exId]?.rest ?? 120;

/** 每組的顯示：熱身 W、遞減 D、力竭 F，其他照順序編號（熱身、遞減不佔號）；pi＝對到「上一次」的第幾組（只對一般組與力竭組） */
function setRows(e) {
  let n = 0;
  return e.sets.map((s, si) => {
    const work = s.t !== 'w' && s.t !== 'd';
    const pi = work ? n++ : -1;
    return { s, si, pi, label: s.t === 'w' ? 'W' : s.t === 'd' ? 'D' : s.t === 'f' ? 'F' : String(pi + 1) };
  });
}

/** 動作名稱下面的標籤：這場調了重量、組數的話寫出「原本 → 這場」；增加綠色、減少藍色。 */
function exTags(e) {
  const c = e.change || {}, out = [];
  const plus = e.kind === 'added' ? '+' : '';
  if (c.w) {
    const up = c.w[1] > c.w[0];
    out.push(`<span class="tag chg ${up ? 'up' : 'blue'}">${up ? '↑ 加重' : '↓ 降重'} ${plus}${fmtW(c.w[0])} → ${plus}${fmtW(c.w[1])} ${esc(e.unit)}</span>`);
  } else if (e.flag === 'up') out.push('<span class="tag up">↑ 加重</span>');
  else if (e.flag === 'deload') out.push('<span class="tag blue">降重再爬</span>');
  if (c.sets) {
    const d = c.sets[1] - c.sets[0];
    out.push(`<span class="tag chg ${d > 0 ? 'up' : 'blue'}">${d > 0 ? '＋' : '−'}${Math.abs(d)} 組（${c.sets[0]} → ${c.sets[1]}）</span>`);
  }
  if (e.flag === 'capped') out.push('<span class="tag gold">做滿上限：可改成負重</span>');
  else if (e.flag?.startsWith('stalled')) out.push(`<span class="tag warn">停滯 ${e.flag.split(':')[1]} 場</span>`);
  return out.join('');
}
/** 重量欄的顏色：正式組、而且還是調整後的那個重量才標。 */
const wClass = (e, s) => {
  const c = e.change?.w;
  return c && isWork(s) && numOf(s.w) === c[1] ? (c[1] > c[0] ? ' chg-up' : ' chg-down') : '';
};

function renderWorkout() {
  const d = S.draft;
  if (!d) { location.hash = '#/'; return; }
  dropFocus(view());
  view().innerHTML = `
    <div class="wbar">
      <button class="pill timer" data-act="timer" aria-label="自選計時器">⏱</button>
      <div class="elapsed" id="elapsed">0:00</div>
      <div class="wtitle">${esc(d.routineId && routineById(d.routineId) ? routineLabel(routineById(d.routineId)) : d.title)}</div>
      <button class="btn ghost danger slim" data-act="discard">放棄</button>
      <button class="btn primary slim" data-act="finish">完成</button>
    </div>
    ${d.exercises.map((e, ei) => {
      const ex = S.program.exercises[e.exId] || e;
      const flag = exTags(e);
      const workW = (e.sets.find(x => !x.t) || e.sets[0])?.w;   // 熱身建議照正式組的重量算
      const wu = warmupSets(workW === '' ? null : Number(workW), ex, e.warmup);
      const prev = e.prev || [];
      const wHead = e.kind === 'bodyweight' ? '' : `${e.kind === 'added' ? '+' : ''}${e.unit}`;
      return `
      <section class="ex" data-ei="${ei}">
        <div class="ex-head">
          <span class="drag" aria-label="拖曳排序">≡</span>
          <h3 class="exname">${nmH(e.name)}</h3>
          <button class="pill" data-act="rest" aria-label="休息時間">⏱ ${fmtRest(restOf(e))}</button>
          <button class="pill" data-act="exmenu" aria-label="動作選單">•••</button>
        </div>
        ${flag || e.other ? `<div class="ex-sub">${e.other ? '<span class="muted small">參考其他課表的紀錄</span>' : '<span></span>'}<span class="ex-tags">${flag}<button class="ibtn" data-act="taginfo" aria-label="標籤說明">i</button></span></div>` : ''}
        ${e.needsStep ? `
          <div class="stepask">
            該加重了，但還不知道這個動作一次最少能加多少 ${esc(e.unit)}（最輕的槓片、或機器插銷往下一格）。選了會記住，之後自動照這個加，只問這一次。
            <div class="row">
              ${(STEP_CHOICES[e.unit] || STEP_CHOICES.kg).map(s => `<button class="btn chip" data-act="step" data-step="${s}">${s}</button>`).join('')}
              <input class="stepin" inputmode="decimal" placeholder="其他">
              <button class="btn chip" data-act="step-custom">好</button>
            </div>
          </div>` : ''}
        ${wu.length ? `
          <div class="warm ${e.warmup}">
            <span>${e.warmup === 'single' ? '選配熱身' : '熱身建議'}：${wu.map(x => `${ex.kind === 'added' ? '+' : ''}${fmtW(x.w)}×${x.r}`).join(' · ')}</span>
            ${e.sets.some(x => x.t === 'w') ? '' : '<button class="btn chip" data-act="addwarm">加入</button>'}
          </div>` : ''}
        <div class="sets">
          <div class="set head"><span>訓練組</span><span>上一次</span><button class="unit" data-act="unit" aria-label="換單位或記錄方式">${esc(kindLabel(e))}</button><span>次</span><span>✓</span></div>
          ${setRows(e).map(({ s, si, label, pi }) => `
            <div class="swipe"><button class="swdel" data-act="swdel" tabindex="-1">刪除</button><div class="set ${s.done ? 'done' : ''} ${s.t ? `t-${esc(s.t)}` : ''}" data-si="${si}">
              <button class="idx${e.change?.sets && pi >= e.change.sets[0] && pi < e.change.sets[1] ? ' chg-up' : ''}" data-act="setmenu" aria-label="第 ${si + 1} 組：類型或刪除">${label}</button>
              ${prev[pi] ? `<button class="prev" data-act="useprev" data-pi="${pi}" aria-label="帶入上一次">${esc(setLabel(prev[pi], e))}</button>` : '<span class="prev">—</span>'}
              ${e.kind === 'bodyweight'
                ? '<span class="bw">自重</span>'
                : `<input class="w${wClass(e, s)}" inputmode="decimal" value="${fmtW(s.w)}" aria-label="重量">`}
              <input class="r" inputmode="numeric" value="${esc(s.r)}" aria-label="次數">
              <button class="chk" data-act="check" aria-label="完成這組">✓</button>
            </div></div>`).join('')}
        </div>
        <button class="btn addset" data-act="addset">＋ 新增組</button>
      </section>`;
    }).join('')}
    <div class="pad"><button class="btn wide tint" data-act="addex">＋ 新增動作</button></div>
    <div class="spacer"></div>
  `;
  tick();
}

function startRest(seconds, label = '休息') {
  if (!(seconds > 0)) return;
  S.draft.restLabel = label;
  S.draft.restEnd = Date.now() + seconds * 1000;
  S.draft.restAlerted = false;
  saveDraft();
  $('#rest').classList.add('show');
  tick();
}

function tick() {
  const d = S.draft;
  const el = $('#elapsed');
  if (d && el) {
    const sec = Math.floor((Date.now() - d.startMs) / 1000);
    el.textContent = `${Math.floor(sec / 3600) ? Math.floor(sec / 3600) + ':' + pad(Math.floor(sec / 60) % 60) : Math.floor(sec / 60)}:${pad(sec % 60)}`;
  }
  const bar = $('#rest');
  if (!d || !d.restEnd) { bar.classList.remove('show'); return; }
  const left = Math.ceil((d.restEnd - Date.now()) / 1000);
  // 提醒不看現在在哪一頁：休息時去看歷程也要響
  if (left <= 0 && !d.restAlerted) {
    d.restAlerted = true;
    saveDraft();
    beep();
    if (location.hash !== '#/workout') toast(`${d.restLabel || '休息'}結束`);
  }
  if (location.hash !== '#/workout') { bar.classList.remove('show'); return; }
  bar.classList.add('show');
  bar.classList.toggle('over', left <= 0);
  $('#rest-label').textContent = d.restLabel || '休息';
  $('#rest-time').textContent = left > 0 ? `${Math.floor(left / 60)}:${pad(left % 60)}` : '休息結束';
  $('#rest-skip').textContent = left > 0 ? '跳過' : '關閉';
}

let audio = null;
/** 在點擊裡呼叫。iPhone 切到別的 App 再回來，音效會被暫停，要在下一次點擊時恢復。 */
function unlockAudio() {
  if (audio) { if (audio.state !== 'running') audio.resume?.().catch(() => {}); return; }
  try { audio = new (window.AudioContext || window.webkitAudioContext)(); } catch { audio = null; }
}
function beep() {
  navigator.vibrate?.([200, 100, 200]);
  if (!audio) return;
  const t0 = audio.currentTime;
  for (let i = 0; i < 3; i++) {
    const o = audio.createOscillator(), g = audio.createGain();
    o.frequency.value = 880;
    g.gain.setValueAtTime(0.25, t0 + i * 0.3);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + i * 0.3 + 0.2);
    o.connect(g).connect(audio.destination);
    o.start(t0 + i * 0.3);
    o.stop(t0 + i * 0.3 + 0.22);
  }
}

let wakeLock = null;
async function keepAwake(on) {
  try {
    if (on && !wakeLock && navigator.wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } else if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch { /* 不支援就算了 */ }
}

async function setStep(ei, step) {
  const e = S.draft.exercises[ei];
  if (!(step > 0)) { toast('級距要是正數'); return; }
  S.program.exercises[e.exId].step = step;
  await saveProgram();
  const w = applyStep({ needsStep: true, lastTop: e.lastTop }, step).nextWeight;
  e.needsStep = false;
  e.change = { ...e.change, w: [e.lastTop, w] };
  for (const s of e.sets) if (!s.done && isWork(s)) s.w = w;
  // 同一場其他課表位置也用這個動作的話一起更新（例如 Leg Extension 在腿 A、腿 B 都有）
  for (const o of S.draft.exercises) {
    if (o !== e && o.exId === e.exId && o.needsStep) {
      o.needsStep = false;
      o.change = { ...o.change, w: [o.lastTop, applyStep({ needsStep: true, lastTop: o.lastTop }, step).nextWeight] };
      for (const s of o.sets) if (!s.done && isWork(s)) s.w = applyStep({ needsStep: true, lastTop: o.lastTop }, step).nextWeight;
    }
  }
  saveDraft();
  renderWorkout();
  toast(`記住了：${nm(e.name)} 一格 ${step} ${e.unit}`);
}

/** 休息時間選單：選了就記到這個動作，下次也用。 */
function openRestSheet(ei) {
  const e = S.draft.exercises[ei];
  const cur = restOf(e);
  const opts = [0, 30, 60, 90, 120, 150, 180, 240, 300];
  openSheet(`
    <div class="sh-head"><span></span><b>休息時間</b><span></span></div>
    <p class="muted small">${esc(nm(e.name))}。選了會記住，之後練這個動作也用這個時間。</p>
    <div class="restgrid">
      ${opts.map(s => `<button class="btn ${s === cur ? 'primary' : ''}" data-s="set" data-sec="${s}">${fmtRest(s)}</button>`).join('')}
    </div>
    <div class="row">
      <input class="restin" inputmode="numeric" placeholder="自訂秒數" style="flex:1">
      <button class="btn" data-s="custom">好</button>
    </div>`, {
    onAct: async (a, b, close) => {
      let sec;
      if (a === 'set') sec = Number(b.dataset.sec);
      else if (a === 'custom') sec = Math.round(numOf(b.closest('.sheet').querySelector('.restin').value));   // 空白不是 0（0＝不計時）
      else return;
      if (!(sec >= 0) || sec > 1800) { toast('秒數要在 0～1800'); return; }
      close();
      e.rest = sec;
      if (S.program.exercises[e.exId]) { S.program.exercises[e.exId].rest = sec; await saveProgram(); }
      for (const o of S.draft.exercises) if (o.exId === e.exId) o.rest = sec;
      saveDraft(); renderWorkout();
      toast(`${nm(e.name)} 休息 ${fmtRest(sec)}`);
    },
  });
}

/** 左上角的自選計時器：跟組間休息共用底下那條倒數，不記到任何動作。 */
function openTimerSheet() {
  const opts = [30, 60, 90, 120, 150, 180, 240, 300, 600];
  openSheet(`
    <div class="sh-head"><span></span><b>計時器</b><span></span></div>
    <div class="restgrid">
      ${opts.map(s => `<button class="btn" data-s="set" data-sec="${s}">${fmtRest(s)}</button>`).join('')}
    </div>
    <div class="row end">
      <input class="mm" inputmode="numeric" placeholder="分" style="width:70px"><span>：</span>
      <input class="ss" inputmode="numeric" placeholder="秒" style="width:70px">
      <button class="btn primary" data-s="custom">開始</button>
    </div>
    ${S.draft?.restEnd ? '<div class="row"><button class="btn ghost" data-s="stop">停止目前的倒數</button></div>' : ''}`, {
    onAct: (a, b, close) => {
      let sec;
      if (a === 'set') sec = Number(b.dataset.sec);
      else if (a === 'custom') {
        const sh = b.closest('.sheet');
        sec = (Math.round(Number(sh.querySelector('.mm').value)) || 0) * 60 + (Math.round(Number(sh.querySelector('.ss').value)) || 0);
      } else if (a === 'stop') { close(); S.draft.restEnd = null; saveDraft(); tick(); return; }
      else return;
      if (!(sec > 0) || sec > 3600) { toast('時間要在 1 秒到 60 分之間'); return; }
      close();
      unlockAudio();
      startRest(sec, '計時');
    },
  });
}

function openExMenu(ei) {
  const d = S.draft;
  const e = d.exercises[ei];
  openSheet(`
    <div class="sh-head"><span></span><b>${esc(nm(e.name))}</b><span></span></div>
    <div class="menu">
      <button data-s="swap">換動作</button>
      <button data-s="rest">休息時間（${fmtRest(restOf(e))}）</button>
      <button data-s="remove" class="danger-text">移除這個動作</button>
      <button data-s="close" class="muted">取消</button>
    </div>`, {
    onAct: async (a, b, close) => {
      if (a === 'dismiss') return;
      close();
      if (a === 'swap') {
        const done = e.sets.filter(s => s.done).length;
        if (done && !(await ask(`已經打勾 ${done} 組，換掉這些組就不會存。確定換？`, '換'))) return;
        const id = await pickExercise('換成哪個動作');
        if (!id) return;
        const ne = makeDraftEx(d.routineId, { ...itemFor(id), ...(e.cfg ? { sets: e.cfg.sets, repMax: e.cfg.repMax } : {}), ex: id });
        d.exercises[ei] = ne;
      } else if (a === 'rest') { openRestSheet(ei); return; }
      else if (a === 'remove') {
        const done = e.sets.filter(s => s.done).length;
        if (done && !(await ask(`已經打勾 ${done} 組，移除就不會存。確定移除？`, '移除', true))) return;
        d.exercises.splice(ei, 1);
      } else return;
      saveDraft(); renderWorkout();
    },
  });
}

/** 點組號：設定組別類型（照 Strong：熱身、遞減、力竭）或刪除。熱身、遞減組不算進加重判斷和容量。 */
function openSetMenu(ei, si) {
  const e = S.draft.exercises[ei];
  const st = e.sets[si];
  const opt = (t, letter, label, note) => `<button data-s="type" data-t="${t}" class="${st.t === t || (!st.t && !t) ? 'on' : ''}"><b class="tl t-${t || 'n'}">${letter}</b>${label}<small>${note}</small></button>`;
  openSheet(`
    <div class="sh-head"><span></span><b>${esc(nm(e.name))}</b><span></span></div>
    <div class="menu settype">
      ${opt('w', 'W', '熱身組', '不算進加重與容量')}
      ${opt('d', 'D', '遞減組', '不算進加重與容量')}
      ${opt('f', 'F', '力竭組', '照一般組算')}
      ${opt('', '#', '一般組', '')}
      <button data-s="del" class="danger-text">刪除這組</button>
      <button data-s="close" class="muted">取消</button>
    </div>`, {
    onAct: (a, b, close) => {
      close();
      if (a === 'type') { if (b.dataset.t) st.t = b.dataset.t; else delete st.t; }
      else if (a === 'del') e.sets.splice(si, 1);
      else return;
      saveDraft(); renderWorkout();
    },
  });
}

const kindLabel = ex => (ex.kind === 'bodyweight' ? '自重' : `${ex.kind === 'added' ? '+' : ''}${ex.unit || 'kg'}`);

/**
 * 換單位／記錄方式（kg、lb、自重、負重 +kg／+lb）：動作層級，連同已連上的舊紀錄一起。
 * 舊紀錄的數字不變（Strong 的 CSV 本來就沒記單位），容量重算。
 */
function openKindSheet(exId, after) {
  const ex = S.program.exercises[exId];
  if (!ex) return;
  const opts = [['weighted', 'kg', 'kg'], ['weighted', 'lb', 'lb'], ['bodyweight', ex.unit || 'kg', '自重（只記次數）'], ['added', 'kg', '負重 +kg（引體、撐體加重）'], ['added', 'lb', '負重 +lb']];
  openSheet(`
    <div class="sh-head"><span></span><b>${esc(nm(ex.name))}</b><span></span></div>
    <div class="menu">
      ${opts.map(([k, u, label], i) => `<button data-s="k" data-i="${i}" class="${ex.kind === k && (k === 'bodyweight' || ex.unit === u) ? 'on' : ''}">${label}</button>`).join('')}
      <button data-s="close" class="muted">取消</button>
    </div>`, {
    onAct: async (a, b, close) => {
      close();
      if (a !== 'k') return;
      const [kind, unit] = opts[Number(b.dataset.i)];
      await setExKind(exId, kind, unit);
      after?.();
    },
  });
}

async function setExKind(exId, kind, unit) {
  const ex = S.program.exercises[exId];
  if (ex.kind === kind && ex.unit === unit) return;
  const nOld = S.sessions.filter(s => s.exercises.some(x => x.exId === exId)).length;
  if (nOld && ex.unit !== unit && !(await ask(`把 ${nm(ex.name)} 改成 ${unit}？過去 ${nOld} 場的數字不變、單位一起改成 ${unit}（Strong 的 CSV 本來就沒記單位）。`, `改成 ${unit}`))) return;
  const wasBw = ex.kind === 'bodyweight';
  // 級距跟單位走：各單位分開記，換回來時還原
  if (ex.unit !== unit) { ex.steps = { ...(ex.steps || {}), [ex.unit]: ex.step }; ex.step = ex.steps[unit] ?? null; }
  ex.kind = kind; ex.unit = unit;
  await saveProgram();
  for (const o of S.draft?.exercises || []) {
    if (o.exId !== exId) continue;
    o.unit = unit; o.kind = kind;
    for (const st of o.sets) if (!st.done) st.w = kind === 'bodyweight' ? 0 : wasBw ? '' : st.w;
  }
  const changed = [];
  for (const s of S.sessions) {
    let hit = false;
    for (const x of s.exercises) if (x.exId === exId) { x.unit = unit; hit = true; }
    if (hit) { const v = volume(s, S.program.exercises); s.stats = { ...(s.stats || {}), volumeKg: v.kg, volumePartial: v.partial }; changed.push(s); }
  }
  if (changed.length) await store.putSessions(changed);
  S.prIdx = null;
  if (S.draft) saveDraft();
  toast(`${nm(ex.name)}：${kindLabel(ex)}`);
}

// 左滑一組露出「刪除」按鈕（照 Strong）；右滑或點別處收回；直向滑照常捲動
const swipeW = sw => sw.querySelector('.swdel')?.offsetWidth || 84;
function closeSwipes(except) {
  document.querySelectorAll('.swipe.open').forEach(sw => {
    if (sw === except) return;
    sw.classList.remove('open');
    sw.querySelector('.set').style.transform = '';
    setTimeout(() => { if (!sw.classList.contains('open')) sw.classList.remove('on'); }, 160);
  });
}
document.addEventListener('pointerdown', ev => {
  if (!S.draft || location.hash !== '#/workout' || ev.button > 0 || dragging) return;
  if (ev.target.closest('.swdel')) return;
  const row = ev.target.closest('.swipe > .set');
  if (!row) { closeSwipes(); return; }
  const sw = row.parentElement;
  const W = swipeW(sw);
  const base = sw.classList.contains('open') ? -W : 0;
  closeSwipes(sw);
  const x0 = ev.clientX, y0 = ev.clientY;
  let mode = null, dx = base;
  const mv = e => {
    const mx = e.clientX - x0, my = e.clientY - y0;
    if (!mode) {
      if (Math.abs(mx) > 10 && Math.abs(mx) > Math.abs(my) * 1.2) { mode = 'swipe'; row.classList.add('swiping'); sw.classList.add('on'); document.activeElement?.blur?.(); }
      else if (Math.abs(my) > 10) { end(); return; }
      else return;
    }
    dx = Math.max(-row.offsetWidth * 0.5, Math.min(0, base + mx));
    row.style.transform = `translateX(${dx}px)`;
  };
  const end = () => {
    removeEventListener('pointermove', mv); removeEventListener('pointerup', end); removeEventListener('pointercancel', end);
    if (mode !== 'swipe') { if (base) closeSwipes(); return; }
    row.classList.remove('swiping');
    if (dx < -W / 2) { sw.classList.add('open'); row.style.transform = `translateX(${-W}px)`; }
    else { sw.classList.add('open'); closeSwipes(); }
  };
  addEventListener('pointermove', mv); addEventListener('pointerup', end); addEventListener('pointercancel', end);
});

// ---- 拖曳排序（訓練中的動作、課表編輯的動作共用）----
// 用 pointer 事件；拖曳中擋掉 touchmove，iOS 才不會邊拖邊捲動頁面。
let dragging = false;
document.addEventListener('touchmove', e => { if (dragging) e.preventDefault(); }, { passive: false });

/**
 * @param collapse 拖曳時加在 container 上的 class（訓練中把每個動作收成只剩標題，比較好拖），也代表頁面要跟著自動捲動
 * @param onDrop (from, to) 位置有變才呼叫
 */
function startDrag(ev, item, { container, itemSel, collapse, onDrop, scroller = window }) {
  dragging = true;
  const win = scroller === window;
  const sy = () => (win ? window.scrollY : scroller.scrollTop);
  const scrollByY = d => (win ? window.scrollBy(0, d) : (scroller.scrollTop += d));
  if (collapse) {
    container.classList.add(collapse);
    const r = item.getBoundingClientRect();
    scrollByY(r.top + r.height / 2 - ev.clientY);
  }
  const items = [...container.querySelectorAll(itemSel)];
  const from = items.indexOf(item);
  const mid = items.map(x => { const r = x.getBoundingClientRect(); return r.top + sy() + r.height / 2; });
  const shift = items.length > 1 ? Math.abs(from < items.length - 1 ? mid[from + 1] - mid[from] : mid[from] - mid[from - 1]) : 0;
  const y0 = ev.clientY + sy();
  // 收合後捲不到的時候（例如在最上面），被拖的那個不在手指下：先補上這段差距，讓它貼著手指
  const off = collapse ? ev.clientY + sy() - mid[from] : 0;
  const bounds = () => (win ? { top: 0, bottom: innerHeight } : scroller.getBoundingClientRect());
  let y = ev.clientY, to = from, raf = 0;
  item.classList.add('dragging');
  const update = () => {
    const dy = y + sy() - y0 + off;
    item.style.transform = `translateY(${dy}px)`;
    const c = mid[from] + dy;
    to = from;
    mid.forEach((m, i) => { if (i < from && c < m && i < to) to = i; if (i > from && c > m) to = i; });
    items.forEach((x, i) => {
      if (i === from) return;
      const sh = from < to && i > from && i <= to ? -shift : to < from && i >= to && i < from ? shift : 0;
      x.style.transform = sh ? `translateY(${sh}px)` : '';
    });
  };
  const loop = () => {
    const bd = bounds();
    if (y < bd.top + 80) scrollByY(-10); else if (y > bd.bottom - 120) scrollByY(10);
    update();
    raf = requestAnimationFrame(loop);
  };
  const move = e => { y = e.clientY; update(); };
  const end = () => {
    cancelAnimationFrame(raf);
    dragging = false;
    removeEventListener('pointermove', move); removeEventListener('pointerup', end); removeEventListener('pointercancel', end);
    items.forEach(x => { x.style.transform = ''; x.classList.remove('dragging'); });
    if (collapse) container.classList.remove(collapse);
    if (to !== from) onDrop(from, to);
  };
  addEventListener('pointermove', move); addEventListener('pointerup', end); addEventListener('pointercancel', end);
  loop();
}

/** 按住 ≡ 立刻拖；按住動作名稱移動一點點也開始拖（名稱設了 touch-action:none，不會變成捲動頁面）。 */
function dragFrom(ev, item, opts) {
  if (ev.target.closest('.drag')) { ev.preventDefault(); startDrag(ev, item, opts); return; }
  if (!ev.target.closest('.exname')) return;
  const x0 = ev.clientX, y0 = ev.clientY;
  const mv = e => { if (Math.hypot(e.clientX - x0, e.clientY - y0) > 6) { stop(); startDrag(ev, item, opts); } };
  const stop = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', stop); removeEventListener('pointercancel', stop); };
  addEventListener('pointermove', mv); addEventListener('pointerup', stop); addEventListener('pointercancel', stop);
}

document.addEventListener('pointerdown', ev => {
  if (!S.draft || location.hash !== '#/workout' || ev.button > 0) return;
  const ex = ev.target.closest('#view .ex');
  if (!ex || !ev.target.closest('.ex-head')) return;
  dragFrom(ev, ex, {
    container: view(), itemSel: '.ex', collapse: 'reorder',
    onDrop: (f, t) => {
      const a = S.draft.exercises;
      a.splice(t, 0, a.splice(f, 1)[0]);
      saveDraft(); renderWorkout();
      view().querySelectorAll('.ex')[t]?.scrollIntoView({ block: 'center' });
    },
  });
});

// ---------------- 課表編輯（開始鍛鍊頁的「編輯」「新增課表」、預覽的「編輯」） ----------------

function openRoutineEditor(rid) {
  const P = S.program;
  const orig = rid ? routineById(rid) : null;
  const w = { base: orig?.base || '', items: orig ? orig.items.map(i => ({ ...i })) : [] };
  // 版面跟訓練中一樣：每組一列。「次」＝次數上限（做滿就加重），每組共用；重量由程式算，這裡只顯示
  const exBlock = (it, ii) => {
    const ex = P.exercises[it.ex] || { name: it.ex, unit: 'kg', kind: 'weighted' };
    const p = planItem(orig?.id || null, it);
    const prev = p.last ? p.last.sets : [];
    const nw = ex.kind === 'bodyweight' ? '自重' : p.res.hasHistory ? `${ex.kind === 'added' ? '+' : ''}${fmtW(p.res.nextWeight ?? p.res.lastTop)}` : '—';
    return `
      <div class="ed-ex" data-ii="${ii}">
        <div class="ex-head">
          <span class="drag" aria-label="拖曳排序">≡</span>
          <h3 class="exname">${nmH(ex.name)}</h3>
          <button class="pill" data-s="swap">換</button>
          <button class="pill danger" data-s="del" aria-label="移除動作">✕</button>
        </div>
        <div class="sets">
          <div class="set head ed"><span>訓練組</span><span>上一次</span><button class="unit" data-s="unit" aria-label="換單位或記錄方式">${esc(kindLabel(ex))}</button><span>次</span></div>
          ${Array.from({ length: it.sets }, (_, si) => `
            <div class="set ed" data-si="${si}">
              <button class="idx" data-s="delset" aria-label="刪除第 ${si + 1} 組">${si + 1}</button>
              <span class="prev">${prev[si] ? esc(setLabel(prev[si], ex)) : '—'}</span>
              <span class="autow">${esc(nw)}</span>
              <input class="r" data-k="repMax" inputmode="numeric" value="${esc(it.repMax)}" aria-label="次數上限">
            </div>`).join('')}
        </div>
        <button class="btn addset" data-s="addset">＋ 新增組</button>
      </div>`;
  };
  const body = () => `
    <label class="field col">名稱<input class="rname" value="${esc(w.base)}" placeholder="不填就用第一個動作的名稱"></label>
    <div class="ed-list">${w.items.map(exBlock).join('') || '<p class="muted small">還沒有動作，按下面「新增動作」。</p>'}</div>
    <div class="row"><button class="btn tint wide" data-s="add">＋ 新增動作</button></div>
    <p class="muted small">「次」是次數上限：每組都做滿就加重。重量程式會算，不用填。點組號刪掉那組；按住 ≡ 上下拖曳調順序。</p>
    ${orig ? '<div class="row"><button class="btn ghost danger wide" data-s="delr">刪除這個課表</button></div>' : ''}`;
  let sheet = null;
  const readInputs = () => {
    w.base = sheet.el.querySelector('.rname').value.trim();
    sheet.el.querySelectorAll('.ed-ex').forEach(blk => {
      const it = w.items[Number(blk.dataset.ii)];
      const v = Math.round(Number(blk.querySelector('input[data-k="repMax"]')?.value));
      if (v > 0) it.repMax = v;
    });
  };
  const redraw = () => { const sc = sheet.el.querySelector('.sheet'); const y = sc.scrollTop; sheet.el.querySelector('.sh-body').innerHTML = body(); sc.scrollTop = y; };
  sheet = openSheet(`
    <div class="sh-head"><button class="link" data-s="cancel">取消</button><b>${orig ? '編輯課表' : '新增課表'}</b><button class="link" data-s="save">儲存</button></div>
    <div class="sh-body">${body()}</div>`, {
    full: true, keep: true,
    onAct: async (a, b, close) => {
      readInputs();
      const blk = b?.closest('.ed-ex');
      const ii = blk ? Number(blk.dataset.ii) : null;
      if (a === 'cancel') close();
      else if (a === 'add' || a === 'swap') {
        const id = await pickExercise(a === 'add' ? '新增動作' : '換成哪個動作');
        if (!id) return;
        if (a === 'add') { const it = itemFor(id); w.items.push({ ex: id, sets: it.sets, repMax: it.repMax }); }
        else { const { origSets, reducedAt, pin, setsFrom, ...rest } = w.items[ii]; w.items[ii] = { ...rest, ex: id }; }
        redraw();
      } else if (a === 'del') { w.items.splice(ii, 1); redraw(); }
      else if (a === 'unit') openKindSheet(w.items[ii].ex, redraw);
      else if (a === 'addset') { w.items[ii].sets = Math.min(12, w.items[ii].sets + 1); delete w.items[ii].origSets; delete w.items[ii].reducedAt; redraw(); }
      else if (a === 'delset') {
        if (w.items[ii].sets <= 1) { toast('至少一組；不要這個動作就按 ✕'); return; }
        w.items[ii].sets--; delete w.items[ii].origSets; delete w.items[ii].reducedAt; redraw();
      } else if (a === 'delr') {
        if (!(await ask(`刪除課表「${orig.base}」？過去的紀錄不會刪。`, '刪除', true))) return;
        P.routines.splice(P.routines.indexOf(orig), 1);
        await saveProgram();
        close(); render();
      } else if (a === 'save') {
        if (!w.items.length) { toast('至少要有一個動作'); return; }
        // 沒取名就用第一個動作的名稱；撞名就加編號
        if (!w.base) {
          const b0 = nm(P.exercises[w.items[0].ex]?.name || '課表');
          let n = 1, nmT = b0;
          while (P.routines.some(r => r !== orig && r.base === nmT)) nmT = `${b0} ${++n}`;
          w.base = nmT;
        }
        if (P.routines.some(r => r !== orig && r.base === w.base)) { toast('已經有同名的課表'); return; }
        if (orig) {
          // 手動加組也一樣：上一場做滿、正要加的重量不能因為組數變多就不見
          const items = w.items.map(it => {
            const old = orig.items.find(o => o.ex === it.ex);
            if (!old) return it;
            const h = historyFor(S.sessions, orig.id, it.ex);
            const kept = keepIncrease(old, it, P.exercises[it.ex], h);
            return kept.sets === old.sets ? kept : markSets(old, kept, h[h.length - 1]?.start);
          });
          orig.base = w.base; orig.items = items; fixTitleEx(orig);
        }
        else P.routines.push({ id: `r${Date.now().toString(36)}`, base: w.base, mainCount: 1, items: w.items });
        await saveProgram();
        close(); render();
        toast('課表已存');
      }
    },
  });
  // 次數上限每組共用：改一格，同動作的其他格跟著變
  sheet.el.addEventListener('input', ev => {
    const t = ev.target;
    if (!t.matches('input[data-k="repMax"]')) return;
    t.closest('.ed-ex').querySelectorAll('input[data-k="repMax"]').forEach(x => { if (x !== t) x.value = t.value; });
  });
  sheet.el.addEventListener('pointerdown', ev => {
    const blk = ev.target.closest('.ed-ex');
    if (!blk || !ev.target.closest('.ex-head') || ev.button > 0) return;
    readInputs();
    dragFrom(ev, blk, {
      container: sheet.el.querySelector('.ed-list'), itemSel: '.ed-ex', collapse: 'reorder',
      scroller: sheet.el.querySelector('.sheet'),
      onDrop: (f, t) => { w.items.splice(t, 0, w.items.splice(f, 1)[0]); redraw(); },
    });
  });
}

/** 一行文字輸入框。取消回 null。 */
function promptText(message, value = '', okLabel = '好') {
  return new Promise(resolve => {
    const sh = openSheet(`
      <p>${esc(message)}</p>
      <input class="ptext" value="${esc(value)}" style="width:100%">
      <div class="row end">
        <button class="btn ghost" data-s="no">取消</button>
        <button class="btn primary" data-s="yes">${esc(okLabel)}</button>
      </div>`, {
      onAct: (a, b, close) => {
        const v = sh.el.querySelector('.ptext').value.trim();
        if (a === 'yes' && !v) { toast('還沒填'); return; }
        close(); resolve(a === 'yes' ? v : null);
      },
    });
    setTimeout(() => sh.el.querySelector('.ptext')?.focus(), 50);
  });
}

async function addExerciseToDraft() {
  const id = await pickExercise('新增動作');
  if (!id) return;
  S.draft.exercises.push(makeDraftEx(S.draft.routineId, itemFor(id)));
  saveDraft(); renderWorkout();
  window.scrollTo(0, document.body.scrollHeight);
}

let finishing = false;
async function finishWorkout() {
  if (finishing || !S.draft) return;   // 連點兩下不要存兩次
  finishing = true;
  try { await finishDraft(); } finally { finishing = false; }
}

async function finishDraft() {
  const d = S.draft;
  const undone = d.exercises.reduce((a, e) => a + e.sets.filter(s => !s.done).length, 0);
  const doneCount = d.exercises.reduce((a, e) => a + e.sets.filter(s => s.done).length, 0);
  if (!doneCount) {
    if (await ask('一組都還沒打勾。要放棄這場嗎？', '放棄這場', true)) await discardDraft();
    return;
  }
  // 打勾之後又把重量或次數清掉的
  for (const [ei, e] of d.exercises.entries()) {
    const bad = e.sets.find(s => s.done && badSet(e, s));
    if (!bad) continue;
    toast(`${nm(e.name)}：有打勾的組${badSet(e, bad)}`, 5000);
    view().querySelectorAll('.ex')[ei]?.scrollIntoView({ block: 'center' });
    return;
  }
  if (undone && !(await ask(`還有 ${undone} 組沒打勾，沒打勾的不會存。確定完成？`, '完成'))) return;

  // 這次換過、加過、刪過或調過順序的動作，問要不要寫回課表（照 Strong）
  const r = d.routineId && routineById(d.routineId);
  if (r && d.exercises.map(e => e.exId).join() !== r.items.map(i => i.ex).join()
      && await ask('這次的動作和課表不一樣（換過、加過或刪過）。要把課表也改成這樣嗎？', '更新課表')) {
    r.items = d.exercises.map(e => {
      // 本來就在課表裡的照課表現在的設定（訓練中途可能套用過建議或編輯過），不要用開練當時的舊組數蓋掉
      const old = r.items.find(i => i.ex === e.exId);
      if (old) return { ...old };
      const c = e.cfg || { sets: e.sets.length, repMax: 12 };
      return { ex: e.exId, sets: c.sets, repMax: c.repMax, ...(c.warmup ? { warmup: c.warmup } : {}) };
    });
    fixTitleEx(r);
    await saveProgram();
  }

  // 空的鍛鍊：問要不要存成課表（照 Strong）；存了這場就算那個課表的第一場
  let newR = null;
  if (!r && await ask('要把這次的動作存成新的課表嗎？', '存成課表')) {
    const P = S.program;
    let n = 1;
    while (P.routines.some(x => x.base === `課表 ${n}`)) n++;
    const base = await promptText('課表名稱', `課表 ${n}`, '存');
    if (base && P.routines.some(x => x.base === base)) toast('已經有同名的課表，沒有存');
    else if (base) {
      newR = {
        id: `r${Date.now().toString(36)}`, base, mainCount: 1,
        items: d.exercises.filter(e => e.exId && e.sets.some(s => s.done && s.t !== 'w' && s.t !== 'd')).map(e => {
          const done = e.sets.filter(s => s.done && s.t !== 'w' && s.t !== 'd');
          return { ex: e.exId, sets: Math.max(1, done.length), repMax: Math.max(...done.map(s => numOf(s.r) || 0)) || 12 };
        }),
      };
      if (newR.items.length) {
        P.routines.push(newR);
        await saveProgram();
        d.routineId = newR.id;   // 後面存檔失敗、再按一次完成時，這場還是算這個課表的
        saveDraft();
      } else newR = null;
    }
  }

  const end = localIso();
  const session = {
    id: `app-${d.start}`,
    routineId: newR ? newR.id : d.routineId,
    title: r ? routineTitle(r, S.program.exercises) : newR ? routineTitle(newR, S.program.exercises) : d.title,
    start: d.start,
    end,
    source: 'app',
    exercises: d.exercises
      .map(e => {
        const done = e.sets.filter(s => s.done);
        const pack = s => ({ w: numOf(s.w) || 0, r: numOf(s.r) || 0, ...(s.t ? { t: s.t } : {}) });
        // 熱身、遞減組另外存在 extra：加重判斷、容量、PR 只看 sets（跟匯入 Strong CSV 略過這兩種一致）
        const extra = done.filter(s => s.t === 'w' || s.t === 'd').map(pack);
        return { exId: e.exId, name: e.name, unit: e.unit, sets: done.filter(s => s.t !== 'w' && s.t !== 'd').map(pack), ...(extra.length ? { extra } : {}) };
      })
      .filter(e => e.sets.length),   // 只有熱身組的動作不存（加重判斷需要正式組）
  };
  const before = S.sessions.filter(s => s.start < session.start);
  const v = volume(session, S.program.exercises);
  session.stats = {
    durationMin: Math.max(1, Math.round((Date.now() - d.startMs) / 60000)),
    volumeKg: v.kg, volumePartial: v.partial,
    prs: prs(session, before, S.program.exercises),
  };
  await store.putSessions([session]);
  S.sessions.push(session);
  // 用過的 pin（降重、加回一組固定的重量）不刪：有了這場紀錄它自己會失效；這場刪掉重來時還要用
  sortSessions();
  S.prIdx = null;
  S.draft = null;
  clearTimeout(saveTimer); saveTimer = null;
  await store.kvDel('draft');
  await saveSnapshot().catch(e => console.warn('snapshot', e));   // 紀錄已經存好了，快照失敗不擋
  keepAwake(false);
  location.hash = `#/summary/${encodeURIComponent(session.id)}`;
}

async function discardDraft() {
  S.draft = null;
  await store.kvDel('draft');
  keepAwake(false);
  location.hash = '#/';
  render();
}

// ---------------- 選動作（版面照 Strong 的「運動」頁：字母分組、部位／類別篩選、右側索引） ----------------

const catOfKind = ex => (ex.kind === 'added' ? 'wbw' : ex.kind === 'bodyweight' ? 'bw' : '');

/**
 * 動作清單＝內建動作庫＋課表裡的動作＋Strong 紀錄裡還沒對到的動作，同名合併。
 * 每項：{ name, part, cat, exId（已建立的動作才有）, n（練過幾場）, last（最近一次）, histName }
 */
function buildCatalog() {
  const items = new Map();
  for (const L of LIBRARY) items.set(normName(L.name), { ...L, exId: null, n: 0, last: '' });
  const exCount = new Map(), histName = new Map();
  for (const s of S.sessions) {
    for (const e of s.exercises) {
      const [m, k, nm] = e.exId ? [exCount, e.exId, null] : e.name ? [histName, normName(e.name), e.name] : [];
      if (!m) continue;
      const c = m.get(k) || { name: nm, n: 0, last: '' };
      c.n++; if (s.start > c.last) { c.last = s.start; if (nm) c.name = nm; }
      m.set(k, c);
    }
  }
  for (const [id, ex] of Object.entries(S.program.exercises)) {
    const lib = [ex.name, ...(ex.aliases || [])].map(normName).map(k => items.get(k)).find(x => x && !x.exId);
    if (lib) items.delete(normName(lib.name));
    const c = exCount.get(id) || { n: 0, last: '' };
    items.set(normName(ex.name), { name: ex.name, part: lib?.part || 'other', cat: catOfKind(ex) || (lib && !['bw', 'wbw'].includes(lib.cat) ? lib.cat : 'other'), exId: id, n: c.n, last: c.last });
  }
  for (const [k, c] of histName) {
    const it = items.get(k);
    if (it && it.exId) continue;
    if (it) { it.n += c.n; it.last = c.last; it.histName = c.name; }
    else items.set(k, { name: c.name, part: 'other', cat: '', exId: null, n: c.n, last: c.last, histName: c.name });
  }
  return [...items.values()].sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
}

const letterOf = name => (/^[a-z]/i.test(name) ? name[0].toUpperCase() : '#');

/** 開動作選單，回傳選到的動作 id（取消回 null）。選到還沒建立的動作會先設定單位、類型。 */
function pickExercise(title = '選動作') {
  const all = buildCatalog();
  return new Promise(resolve => {
    let done = false;
    const finish = v => { if (!done) { done = true; resolve(v); } };
    const sh = openSheet(`
      <div class="pk-top">
        <div class="sh-head"><button class="link" data-s="close">取消</button><b>${esc(title)}</b><button class="link" data-s="new">新增</button></div>
        <input class="search" type="search" placeholder="搜尋" autocomplete="off">
        <div class="pk-filters">
          <select class="fpart"><option value="">任何身體部位</option>${Object.entries(PARTS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>
          <select class="fcat"><option value="">任何類別</option>${Object.entries(CATS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>
          <select class="fsort"><option value="az">A→Z</option><option value="n">練最多</option><option value="last">最近練</option></select>
        </div>
      </div>
      <div class="plist"></div>
      <div class="azbar"></div>`, {
      full: true,
      onAct: async (a, b, close) => {
        if (a === 'dismiss' || a === 'close') { close(); finish(null); }
        else if (a === 'az') sh.el.querySelector(`[data-az="${b.dataset.l}"]`)?.scrollIntoView({ block: 'start' });
        else if (a === 'pick') {
          const it = shown[Number(b.dataset.i)];
          close();
          // 直接建立：單位先用 kg，訓練中點表頭的 kg／lb 就能換
          finish(it.exId || await createExercise(it.histName || it.name, 'kg', kindOfCat(it.cat)));
        } else if (a === 'new') { close(); finish(await newExerciseSheet(q.value.trim(), {})); }
      },
    });
    const $$ = c => sh.el.querySelector(c);
    const q = $$('.search'), fp = $$('.fpart'), fc = $$('.fcat'), fs = $$('.fsort');
    let shown = [];
    const draw = () => {
      const nq = normName(q.value);
      shown = all.filter(it => (!nq || normName(it.name).includes(nq) || (zhName(it.name) || '').includes(q.value.trim())) && (!fp.value || it.part === fp.value) && (!fc.value || it.cat === fc.value));
      const az = fs.value === 'az';
      if (fs.value === 'n') shown.sort((a, b) => b.n - a.n);
      else if (fs.value === 'last') shown.sort((a, b) => b.last.localeCompare(a.last));
      let html = '', cur = null;
      const letters = [];
      shown.forEach((it, i) => {
        const l = letterOf(it.name);
        if (az && l !== cur) { html += `<div class="pk-letter" data-az="${l}">${l}</div>`; letters.push(l); cur = l; }
        const sub = [PARTS[it.part] || '其他', CATS[it.cat]].filter(Boolean).join(' · ');
        const used = [it.n ? `練過 ${it.n} 場` : '', it.last ? `最近 ${it.last.slice(0, 7)}` : ''].filter(Boolean).join(' · ');
        html += `<button class="pk-item" data-s="pick" data-i="${i}">
          <span class="pk-av">${esc(it.name[0])}</span>
          <span class="pk-txt"><b>${nmH(it.name)}</b><span class="pk-sub"><span>${esc(sub)}</span>${used ? `<span class="pk-used">${esc(used)}</span>` : ''}</span></span>
        </button>`;
      });
      if (!shown.length) html = `<p class="muted pad">找不到。${q.value.trim() ? `按右上「新增」建立「${esc(q.value.trim())}」。` : ''}</p>`;
      $$('.plist').innerHTML = html;
      $$('.azbar').innerHTML = az ? letters.map(l => `<button data-s="az" data-l="${l}">${l}</button>`).join('') : '';
    };
    q.addEventListener('input', draw);
    [fp, fc, fs].forEach(x => x.addEventListener('change', draw));
    // 右側字母：點或按住上下滑，滑到哪個字母就跳到那一區
    const az = $$('.azbar');
    const jump = e => {
      const r = az.getBoundingClientRect();
      const btn = document.elementFromPoint(r.left + r.width / 2, e.clientY)?.closest('.azbar button');
      if (btn && btn.dataset.l !== jump.cur) { jump.cur = btn.dataset.l; sh.el.querySelector(`[data-az="${btn.dataset.l}"]`)?.scrollIntoView({ block: 'start' }); }
    };
    az.addEventListener('pointerdown', e => {
      e.preventDefault();
      jump.cur = null; jump(e);
      const mv = ev2 => jump(ev2);
      const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); };
      addEventListener('pointermove', mv); addEventListener('pointerup', up); addEventListener('pointercancel', up);
    });
    draw();
  });
}

/** 新增動作：設定單位與類型。同名的 Strong 舊紀錄一起連上，「上次」和加重才有資料。 */
function newExerciseSheet(name, { unit = 'kg', kind = 'weighted' } = {}) {
  const n = normName(name);
  const matches = n ? S.sessions.filter(s => s.exercises.some(e => !e.exId && normName(e.name) === n)).length : 0;
  const opt = (v, cur, label) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${label}</option>`;
  return new Promise(resolve => {
    openSheet(`
      <div class="sh-head"><button class="link" data-s="close">取消</button><b>新動作</b><button class="link" data-s="ok">建立</button></div>
      <label class="field col">名稱<input class="nm" value="${esc(name)}" placeholder="例如 Incline Bench Press (Dumbbell)"></label>
      <label class="field col">單位<select class="un">${opt('kg', unit, 'kg')}${opt('lb', unit, 'lb')}</select></label>
      <label class="field col">記錄方式<select class="kd">
        ${opt('weighted', kind, '一般（記重量）')}
        ${opt('added', kind, '負重（引體這類，記 +kg）')}
        ${opt('bodyweight', kind, '自重（只記次數）')}
      </select></label>
      ${matches ? `<p class="muted small">Strong 紀錄裡有 ${matches} 場做過「${esc(name)}」，建立後會一起連上。CSV 沒記單位，請選當時在 Strong 用的單位；選錯之後可以在設定改。</p>` : ''}`, {
      full: true,
      onAct: async (a, b, close) => {
        if (a === 'dismiss' || a === 'close') { close(); resolve(null); return; }
        if (a !== 'ok') return;
        const sh = b.closest('.sheet');
        const nm = sh.querySelector('.nm').value.trim();
        if (!nm) { toast('要有名稱'); return; }
        close();
        resolve(await createExercise(nm, sh.querySelector('.un').value, sh.querySelector('.kd').value));
      },
    });
  });
}

async function createExercise(name, unit, kind) {
  const existing = findExercise(name, S.program);
  if (existing) return existing;
  const id = `u${Date.now().toString(36)}`;
  S.program.exercises[id] = { name, short: name.replace(/\s*\(.*\)\s*$/, ''), unit, step: null, kind, rest: 90, aliases: [], custom: true };
  await saveProgram();
  // 舊紀錄裡同名、還沒對到的動作連上這個新動作，容量重算
  const n = normName(name);
  const changed = [];
  for (const s of S.sessions) {
    let hit = false;
    for (const e of s.exercises) if (!e.exId && normName(e.name) === n) { e.exId = id; e.unit = unit; hit = true; }
    if (hit) {
      const v = volume(s, S.program.exercises);
      s.stats = { ...(s.stats || {}), volumeKg: v.kg, volumePartial: v.partial };
      changed.push(s);
    }
  }
  if (changed.length) { await store.putSessions(changed); toast(`已建立，連上 ${changed.length} 場舊紀錄`); }
  else toast('已建立');
  S.prIdx = null;
  return id;
}

// ---------------- 完成摘要 ----------------

function statsRow(s, prCount) {
  const dur = s.stats?.durationMin ?? durationMin(s.start, s.end);
  const vol = s.stats?.volumeKg ?? volume(s, S.program.exercises).kg;
  return `<div class="hstats">
    ${dur ? `<span>${ICON.clock}${fmtDur(dur)}</span>` : ''}
    <span>${ICON.weight}${(Number(vol) || 0).toLocaleString()} kg</span>
    <span>${ICON.trophy}${prCount} PR</span></div>`;
}

function detailBody(s) {
  const pr = getPrIdx().get(s.id);
  return s.exercises.map((e, ei) => {
    const ex = exOf(e);
    const show1rm = ex.kind === 'weighted' && ex.unit;
    return `
      <div class="dex">
        <div class="dex-h"><b class="tr-link" data-act="trend" data-key="${esc(e.exId || `n:${e.name}`)}">${nmH(ex.name)}</b><span>${show1rm ? '1RM' : ''}</span></div>
        ${(e.extra || []).map(st => `<div class="dset extra"><span class="idx t-${esc(st.t)}">${st.t === 'w' ? 'W' : 'D'}</span><span>${esc(setLabel(st, ex))}</span><span class="d1"></span></div>`).join('')}
        ${e.sets.map((st, si) => {
          const tags = pr?.marks?.[ei]?.[si];
          return `<div class="dset"><span class="idx">${si + 1}</span><span>${esc(setLabel(st, ex))}</span><span class="d1">${show1rm ? Math.round(e1rm(Number(st.w) || 0, st.r)) : ''}</span></div>
            ${tags ? `<div class="dtags">${tags.map(t => `<span class="prtag">${ICON.trophy}${PR_LABEL[t]}</span>`).join('')}</div>` : ''}`;
        }).join('')}
      </div>`;
  }).join('');
}

function renderSummary(id) {
  const s = S.sessions.find(x => x.id === id);
  if (!s) { location.hash = '#/'; return; }
  const r = s.routineId && routineById(s.routineId);
  const plan = r ? planFor(s.routineId) : [];
  view().innerHTML = `
    ${bigTitle('做得好！')}
    <div class="hcard static">
      <div class="hc-title">${esc(s.title)}</div>
      <div class="hc-date">${fmtLong(s.start)} 開始</div>
      ${statsRow(s, getPrIdx().get(s.id)?.count || 0)}
      ${detailBody(s)}
    </div>
    ${compareCard(s)}
    ${r && suggestionsFor(r.id).length ? `<div class="card"><h3>建議</h3><p class="muted small">按「套用」才會改課表；略過的話，下次練完會再看一次。</p>${sgCards(suggestionsFor(r.id))}</div>` : ''}
    ${r ? `
    <div class="card">
      <div class="sec-row0"><h3>下次練 ${esc(r.base)}</h3><button class="ibtn" data-act="taginfo" aria-label="標籤說明">i</button></div>
      <ul class="plan">
        ${plan.map(p => {
          const { res, ex } = p;
          let line;
          if (res.capped) line = '做滿上限，可以改負重或換較難的變化式';
          else if (res.needsStep) line = `↑ ${fmtW(res.lastTop)} ${ex.unit} 再加一格（這台一格多重還不知道，下次開始時會問一次）`;
          else if (res.increase) line = `↑ ${ex.kind === 'added' ? '+' : ''}${fmtW(res.lastTop)} → ${ex.kind === 'added' ? '+' : ''}${fmtW(res.nextWeight)} ${ex.unit}`;
          else line = targetText(p);
          return `<li><div class="pname"><span>${nmH(ex.name)}</span>${badge(res)}</div><div class="ptarget">${esc(line)}</div></li>`;
        }).join('')}
      </ul>
    </div>` : ''}
    <div class="pad"><button class="btn primary big" data-act="home">回首頁</button></div>`;
}

// ---------------- 歷程 ----------------

const HIST_PAGE = 40;

function histCard(s, prCount) {
  const r = s.routineId && routineById(s.routineId);
  const title = r ? r.base : (s.origTitle || s.title);
  return `
    <div class="hcard" data-act="detail" data-id="${esc(s.id)}">
      <div class="hc-title">${esc(title)}</div>
      <div class="hc-date">${fmtDay(s.start)}</div>
      ${statsRow(s, prCount)}
      <div class="hc-grid">
        <div class="hc-h">運動</div><div class="hc-h">最佳訓練組</div>
        ${s.exercises.map(e => {
          const ex = exOf(e);
          const b = bestSet(e.sets, ex);
          return `<div class="hc-ex">${e.sets.length} × ${esc(nm(ex.name))}</div><div class="hc-best">${b ? esc(setLabel(b, ex)) : ''}</div>`;
        }).join('')}
      </div>
    </div>`;
}

function renderHistory() {
  const all = [...S.sessions].reverse();
  const list = all.slice(0, S.histLimit || HIST_PAGE);
  const idx = getPrIdx();
  let body = '', month = '';
  for (const s of list) {
    const m = monthLabel(s.start);
    if (m !== month) { body += `<div class="month">${m}</div>`; month = m; }
    body += histCard(s, idx.get(s.id)?.count || 0);
  }
  view().innerHTML = `
    ${bigTitle('歷程')}
    ${all.length ? `<div class="muted small pad">共 ${all.length} 場</div>` : '<div class="card">還沒有紀錄。到「設定」選 Strong 匯出的 CSV，就會把全部歷史匯進來。</div>'}
    ${body}
    ${all.length > list.length ? `<div class="pad"><button class="btn big" data-act="morehist">再顯示 ${Math.min(HIST_PAGE, all.length - list.length)} 場（還有 ${all.length - list.length} 場）</button></div>` : ''}
  `;
}

function openDetail(id) {
  const s = S.sessions.find(x => x.id === id);
  if (!s) return;
  const r = s.routineId && routineById(s.routineId);
  openSheet(`
    <div class="sh-head"><button class="xbtn" data-s="close" aria-label="關閉">✕</button><b>${esc(r ? r.base : (s.origTitle || s.title))}</b><span class="hd-acts"><button class="link" data-s="edit">編輯</button><button class="link danger-text" data-s="del">刪除</button></span></div>
    <div class="sh-body">
      <div class="muted">${fmtLong(s.start)}</div>
      ${statsRow(s, getPrIdx().get(s.id)?.count || 0)}
      ${detailBody(s)}
      ${s.warnings?.length ? `<div class="muted small">匯入時的提醒：${esc(s.warnings.join('；'))}</div>` : ''}
      <div class="muted small">${s.source === 'import' ? '文字匯入' : s.source === 'csv' ? 'CSV 匯入' : '這個 App 記的'}${s.edited ? ' · 改過' : ''}${s.routineId ? '' : ' · 不在現在的課表'}</div>
      ${reviewOf(s.id) ? `<div class="ai-detail">${aiReviewHtml(reviewOf(s.id), { attr: 'data-s', title: false })}</div>` : ''}
    </div>`, {
    full: true,
    onAct: async (a, b, close) => {
      if (a === 'close') close();
      else if (a === 'aiapply' || a === 'aiskip') { await actAi(b.dataset.rv, b.dataset.i, a); close(); openDetail(id); }
      else if (a === 'edit') openSessionEditor(id, () => { close(); render(); openDetail(id); });
      else if (a === 'del') {
        if (!(await ask('刪除這場紀錄？刪錯的話，下次練完之前可以到設定頁還原「本機快照」。', '刪除', true))) return;
        await saveSnapshot();
        await store.deleteSession(id);
        S.sessions = S.sessions.filter(x => x.id !== id);
        S.prIdx = null;
        close();
        renderHistory();
      }
    },
  });
}

/**
 * 編輯一場紀錄（歷程詳細頁的「編輯」）：日期時間、時長、每組重量／次數／類型，加刪組、加刪動作。
 * 存檔時跟練完一樣拆：熱身、遞減放 extra，正式組（含力竭）放 sets；容量重算，PR 標記與下一場目標都是即時算的，會自動跟著變。
 * 改過的場次標 edited：之後再匯入 Strong CSV 時不會被換回原檔的數字（見 previewImport）。
 */
function openSessionEditor(id, after) {
  const s = S.sessions.find(x => x.id === id);
  if (!s) return;
  const w = {
    start: s.start,
    dur: s.stats?.durationMin ?? durationMin(s.start, s.end) ?? '',
    exercises: s.exercises.map(e => ({
      orig: e, exId: e.exId, name: e.name, unit: e.unit,
      // 顯示順序：熱身 → 正式組 → 遞減（存檔時本來就分開放，原本穿插的位置已經不知道）
      rows: [...(e.extra || []).filter(x => x.t === 'w'), ...e.sets, ...(e.extra || []).filter(x => x.t !== 'w')].map(x => ({ ...x })),
    })),
  };
  const exBlock = (e, ei) => {
    const ex = exOf(e);
    let n = 0;
    return `
      <div class="he-ex" data-ei="${ei}">
        <div class="ex-head">
          <h3 class="exname">${nmH(ex.name)}</h3>
          <button class="pill danger" data-s="delex" aria-label="移除動作">✕</button>
        </div>
        <div class="sets">
          <div class="set head he"><span>訓練組</span><span>${ex.kind === 'bodyweight' ? '' : esc(kindLabel(ex))}</span><span>次</span></div>
          ${e.rows.map((st, si) => {
            const label = st.t === 'w' ? 'W' : st.t === 'd' ? 'D' : st.t === 'f' ? (n++, 'F') : String(++n);
            return `
            <div class="set he ${st.t ? `t-${esc(st.t)}` : ''}" data-si="${si}">
              <button class="idx" data-s="setmenu" aria-label="第 ${si + 1} 組：類型或刪除">${label}</button>
              ${ex.kind === 'bodyweight' ? '<span class="bw">自重</span>' : `<input class="w" inputmode="decimal" value="${fmtW(st.w)}" aria-label="重量">`}
              <input class="r" inputmode="numeric" value="${esc(st.r)}" aria-label="次數">
            </div>`;
          }).join('')}
        </div>
        <button class="btn addset" data-s="addset">＋ 新增組</button>
      </div>`;
  };
  const body = () => `
    <div class="he-top">
      <label class="field col">日期時間<input type="datetime-local" class="he-start" value="${esc(w.start)}"></label>
      <label class="field col">時長（分）<input class="he-dur" inputmode="numeric" value="${esc(w.dur)}" placeholder="—"></label>
    </div>
    ${w.exercises.map(exBlock).join('') || '<p class="muted small">沒有動作了，按下面「新增動作」。</p>'}
    <div class="row"><button class="btn tint wide" data-s="addex">＋ 新增動作</button></div>
    <p class="muted small">點組號可以改成熱身／遞減／力竭，或刪掉那組。次數空白或 0 的組存檔時會拿掉。</p>`;
  let sheet = null;
  const redraw = () => { const sc = sheet.el.querySelector('.sheet'); const y = sc.scrollTop; sheet.el.querySelector('.sh-body').innerHTML = body(); sc.scrollTop = y; };
  const setMenu = (e, si) => {
    const st = e.rows[si];
    const opt = (t, letter, label, note) => `<button data-s="type" data-t="${t}" class="${st.t === t || (!st.t && !t) ? 'on' : ''}"><b class="tl t-${t || 'n'}">${letter}</b>${label}<small>${note}</small></button>`;
    openSheet(`
      <div class="sh-head"><span></span><b>${esc(nm(e.name))}</b><span></span></div>
      <div class="menu settype">
        ${opt('w', 'W', '熱身組', '不算進加重與容量')}
        ${opt('d', 'D', '遞減組', '不算進加重與容量')}
        ${opt('f', 'F', '力竭組', '照一般組算')}
        ${opt('', '#', '一般組', '')}
        <button data-s="del" class="danger-text">刪除這組</button>
        <button data-s="close" class="muted">取消</button>
      </div>`, {
      onAct: (a, b, close) => {
        close();
        if (a === 'type') { if (b.dataset.t) st.t = b.dataset.t; else delete st.t; }
        else if (a === 'del') e.rows.splice(si, 1);
        else return;
        redraw();
      },
    });
  };
  const save = async () => {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(w.start || '')) { toast('日期時間沒填好'); return; }
    if (w.start !== s.start && S.sessions.some(x => x !== s && x.start === w.start)) { toast('那個時間已經有另一場紀錄'); return; }
    const blank = w.exercises.find(e => exOf(e).kind !== 'bodyweight' && e.rows.some(x => Math.round(numOf(x.r)) > 0 && !(numOf(x.w) >= 0)));
    if (blank) { toast(`${nm(blank.name)}：有一組的重量還沒填好`); return; }
    let dropped = 0;
    const exercises = w.exercises.map(e => {
      const rows = e.rows.filter(x => Math.round(numOf(x.r)) > 0)
        .map(x => ({ w: numOf(x.w) || 0, r: Math.round(numOf(x.r)), ...(x.t ? { t: x.t } : {}) }));
      const extra = rows.filter(x => x.t === 'w' || x.t === 'd');
      const { sets: _s, extra: _x, ...rest } = e.orig || {};
      return { ...rest, exId: e.exId, name: e.name, unit: e.unit, sets: rows.filter(x => x.t !== 'w' && x.t !== 'd'), ...(extra.length ? { extra } : {}) };
    }).filter(e => e.sets.length || (dropped++, false));   // 只剩熱身組的動作不存（跟練完存檔一樣）
    if (!exercises.length) { toast('至少要留一組正式組；整場不要的話按詳細頁的「刪除」'); return; }
    if (dropped && !(await ask(`有 ${dropped} 個動作沒有正式組（次數都空白或只剩熱身），存檔時會拿掉。確定？`, '存'))) return;
    const dur = Math.round(Number(w.dur));
    await saveSnapshot();   // 改之前的樣子，改錯了可以還原
    // 改了時間：減組、固定重量的標記是用「那場的開始時間」記的，要跟著改，不然會被當成新的一場
    if (w.start !== s.start) {
      let hit = false;
      for (const it of routineById(s.routineId)?.items || []) {
        if (it.reducedAt === s.start) { it.reducedAt = w.start; hit = true; }
        if (it.setsFrom?.at === s.start) { it.setsFrom = { ...it.setsFrom, at: w.start }; hit = true; }
        if (it.pin?.at === s.start) { it.pin = { ...it.pin, at: w.start }; hit = true; }
      }
      if (hit) await saveProgram();
    }
    s.start = w.start;
    if (dur > 0) s.end = localIso(new Date(new Date(w.start).getTime() + dur * 60000));
    else delete s.end;
    s.exercises = exercises;
    const v = volume(s, S.program.exercises);
    s.stats = { ...(s.stats || {}), durationMin: dur > 0 ? dur : null, volumeKg: v.kg, volumePartial: v.partial };
    s.edited = localIso();
    await store.putSessions([s]);
    sortSessions();
    S.prIdx = null;
    sheet.close();
    toast('已存');
    after?.();
  };
  sheet = openSheet(`
    <div class="sh-head"><button class="link" data-s="cancel">取消</button><b>編輯紀錄</b><button class="link" data-s="save">儲存</button></div>
    <div class="sh-body">${body()}</div>`, {
    full: true, keep: true,
    onAct: async (a, b, close) => {
      const blk = b?.closest('.he-ex');
      const e = blk ? w.exercises[Number(blk.dataset.ei)] : null;
      if (a === 'cancel') close();
      else if (a === 'save') await save();
      else if (a === 'setmenu') setMenu(e, Number(b.closest('.set').dataset.si));
      else if (a === 'addset') {
        const last = e.rows.filter(x => x.t !== 'w' && x.t !== 'd').pop() || e.rows[e.rows.length - 1];
        e.rows.push({ w: last?.w ?? '', r: last?.r ?? '' });
        redraw();
      } else if (a === 'delex') {
        if (!(await ask(`從這場拿掉「${nm(e.name)}」？按「儲存」才會真的改。`, '拿掉', true))) return;
        w.exercises.splice(w.exercises.indexOf(e), 1);
        redraw();
      } else if (a === 'addex') {
        const exId = await pickExercise('新增動作');
        if (!exId) return;
        const ex = S.program.exercises[exId];
        w.exercises.push({ orig: null, exId, name: ex.name, unit: ex.unit, rows: [{ w: '', r: '' }] });
        redraw();
      }
    },
  });
  // 輸入直接改工作副本，不重畫（避免失焦）
  sheet.el.addEventListener('input', ev => {
    const t = ev.target;
    if (t.matches('.he-start')) { w.start = t.value; return; }
    if (t.matches('.he-dur')) { w.dur = t.value; return; }
    const row = t.closest('.set.he');
    if (!row) return;
    const st = w.exercises[Number(t.closest('.he-ex').dataset.ei)].rows[Number(row.dataset.si)];
    if (t.classList.contains('w')) st.w = t.value;
    else if (t.classList.contains('r')) st.r = t.value;
  });
}

// ---------------- 統計 ----------------

const md = iso => { const d = new Date(iso); return `${d.getMonth() + 1}/${d.getDate()}`; };

function renderStats() {
  const ids = S.program.routines.map(r => r.id);
  const total = roundCount(S.sessions, ids);
  const k = Math.min(S.statRound, Math.max(0, total - 1));
  S.statRound = k;
  const { sessions, missing } = roundSessions(S.sessions, ids, k);
  const { totals, detail, unknown } = partSets(sessions, e => exOf(e).name);
  const top = Math.max(20, ...PART_LIST.map(p => totals[p.id]));
  const pct = n => `${Math.min(100, (n / top) * 100).toFixed(1)}%`;
  const rows = PART_LIST.filter(p => p.target != null || totals[p.id] > 0).map(p => {
    const n = totals[p.id];
    const st = partStatus(p, n) || 'none';
    const open = S.statOpen.has(p.id);
    return `
      <div class="pt-row" data-act="ptoggle" data-pid="${p.id}">
        <div class="pt-label">${p.label}</div>
        <div class="pt-bar"><i class="pt-fill ${st}" style="width:${pct(n)}"></i>${p.target != null ? `<b class="pt-target" style="left:${pct(p.target)}"></b>` : ''}</div>
        <div class="pt-num ${st}">${fmtW(n)}</div>
      </div>
      ${open ? `<div class="pt-detail">${detail[p.id].length ? detail[p.id].map(d => `${esc(nm(d.name))} ${fmtW(d.sets)}`).join('<br>') : '這一輪沒有'}${p.id === 'other' ? '<br><span class="muted">內收、下背、小腿不在目標內</span>' : ''}</div>` : ''}`;
  }).join('');
  view().innerHTML = `
    ${bigTitle('統計')}
    ${aiCard()}
    <div class="card">
      <div class="sec-row0"><h3>部位組數</h3><span class="muted small">${sessions.length ? `${md(sessions[0].start)}～${md(sessions[sessions.length - 1].start)}` : ''}</span></div>
      ${total ? `
      <div class="pt-nav">
        <button class="btn chip" data-act="pround" data-d="1" ${k + 1 >= total ? 'disabled' : ''}>‹ 前一輪</button>
        <b>${k === 0 ? '最近一輪' : `往前第 ${k} 輪`}</b>
        <button class="btn chip" data-act="pround" data-d="-1" ${k === 0 ? 'disabled' : ''}>後一輪 ›</button>
      </div>
      <div class="muted small">一輪＝每個課表各取一場（共 ${ids.length} 場）。直線是目標 10 組；紅＝不到 10，橘＝超過上限（手臂 16、其他 20）。點一列看是哪些動作算的。</div>
      ${missing.length ? `<div class="warn-text small">這一輪沒有：${missing.map(id => esc(routineById(id)?.base || id)).join('、')}</div>` : ''}
      <div class="pt-list">${rows}</div>
      ${unknown.length ? `<div class="muted small">認不出部位、沒算進去：${unknown.map(n => esc(nm(n))).join('、')}</div>` : ''}` : '<p class="muted">還沒有紀錄。</p>'}
    </div>
    ${trendListCard()}`;
}

/** 統計頁下半：動作清單（現在課表裡的照課表順序，其他舊動作收起來），點了開趨勢圖。 */
function trendListCard() {
  const idx = exerciseIndex(S.sessions);
  if (!idx.length) return '';
  const byKey = new Map(idx.map(x => [x.key, x]));
  const inProg = [];
  for (const r of S.program.routines) for (const it of r.items) if (byKey.has(it.ex) && !inProg.includes(it.ex)) inProg.push(it.ex);
  const others = idx.filter(x => !inProg.includes(x.key));
  const row = x => {
    const ex = x.exId ? exOf({ exId: x.exId, name: x.name }) : { name: x.name, kind: 'weighted', unit: '' };
    const pts = trendOf(S.sessions, x.key);
    const last = pts[pts.length - 1];
    const val = ex.kind === 'bodyweight' ? `${last.reps} 下` : `${ex.kind === 'added' ? '+' : ''}${fmtW(last.top)}${ex.unit ? ` ${ex.unit}` : ''}`;
    return `<li class="tr-row" data-act="trend" data-key="${esc(x.key)}"><div class="pname"><span>${esc(nm(ex.name))}</span><span class="muted small">${val}</span></div><div class="ptarget">${x.count} 場 · 最近 ${md(x.last)}</div></li>`;
  };
  return `
    <div class="card">
      <h3>動作趨勢</h3>
      <p class="muted small">點一個動作看重量變化（跨課表都算）。右邊是最近一場的最重組。</p>
      <ul class="plan">${inProg.map(k => row(byKey.get(k))).join('')}</ul>
      ${others.length ? `<button class="btn ghost chip" data-act="trold">${S.statOld ? '收起' : `其他動作（舊紀錄）${others.length} 個`}</button>
        ${S.statOld ? `<ul class="plan">${others.map(row).join('')}</ul>` : ''}` : ''}
    </div>`;
}

/** 趨勢圖：每場一點，單一折線（一個 y 軸）；點圖上任一處看最近的那場。 */
function openTrend(key) {
  const pts = trendOf(S.sessions, key);
  if (!pts.length) return;
  const e0 = S.sessions.flatMap(s => s.exercises).find(e => (e.exId || `n:${e.name}`) === key);
  const ex = e0.exId ? exOf(e0) : { name: e0.name, kind: 'weighted', unit: e0.unit || '' };
  const metrics = ex.kind === 'bodyweight' ? [['reps', '最多次數']] : ex.kind === 'added' ? [['top', '最重組（負重）']] : [['e1rm', '估計 1RM'], ['top', '最重組']];
  const sheet = openSheet('<div class="tr-wrap"></div>', {
    full: true,
    onAct: (a, b, close) => {
      if (a === 'close') close();
      else if (a === 'rng') { S.trendRange = b.dataset.v === 'all' ? null : Number(b.dataset.v); draw(); }
      else if (a === 'met') { S.trendMetric = b.dataset.v; draw(); }
    },
  });
  const wrap = sheet.el.querySelector('.tr-wrap');
  let sel = null;
  function draw() {
    const metric = metrics.some(m => m[0] === S.trendMetric) ? S.trendMetric : metrics[0][0];
    const unit = metric === 'reps' ? '下' : ex.unit || '';
    const fmtV = v => (metric === 'reps' ? `${v} 下` : `${ex.kind === 'added' ? '+' : ''}${fmtW(v)}${unit ? ` ${unit}` : ''}`);
    let P = lastMonths(pts, S.trendRange);
    if (!P.length) P = pts.slice(-1);
    if (sel == null || sel >= P.length) sel = P.length - 1;
    const W = 340, H = 190, L = 40, R = 12, T = 12, B = 24;
    const vals = P.map(p => p[metric]);
    const { lo, hi, ticks } = niceTicks(Math.min(...vals), Math.max(...vals));
    const t0 = new Date(P[0].start).getTime(), t1 = new Date(P[P.length - 1].start).getTime();
    const X = p => (t1 === t0 ? (L + W - R) / 2 : L + ((new Date(p.start).getTime() - t0) / (t1 - t0)) * (W - L - R));
    const Y = v => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
    const span = (t1 - t0) / 86400000;
    const xl = iso => { const d = new Date(iso); return span > 400 ? `${String(d.getFullYear()).slice(2)}/${d.getMonth() + 1}` : `${d.getMonth() + 1}/${d.getDate()}`; };
    const xIdx = P.length > 1 ? [0, Math.round((P.length - 1) / 3), Math.round((P.length - 1) * 2 / 3), P.length - 1].filter((v, i, a) => a.indexOf(v) === i) : [0];
    const path = P.map((p, i) => `${i ? 'L' : 'M'}${X(p).toFixed(1)},${Y(p[metric]).toFixed(1)}`).join('');
    const sp = P[sel];
    const first = P[0][metric], last = P[P.length - 1][metric], dlt = Math.round((last - first) * 100) / 100;
    const rb = sp.routineId && routineById(sp.routineId);
    wrap.innerHTML = `
      <div class="sh-head"><button class="xbtn" data-s="close" aria-label="關閉">✕</button><b>${esc(nm(ex.name))}</b><span></span></div>
      <div class="tr-ctl">
        <div class="seg" role="group" aria-label="期間">${[[3, '3 個月'], [12, '1 年'], ['all', '全部']].map(([v, l]) => `<button data-s="rng" data-v="${v}" class="${(S.trendRange ?? 'all') === v ? 'on' : ''}">${l}</button>`).join('')}</div>
        ${metrics.length > 1 ? `<div class="seg" role="group" aria-label="指標">${metrics.map(([v, l]) => `<button data-s="met" data-v="${v}" class="${metric === v ? 'on' : ''}">${l}</button>`).join('')}</div>` : ''}
      </div>
      <div class="tr-read"><b>${fmtV(sp[metric])}</b> <span class="muted">${md(sp.start)}${rb ? ` · ${esc(rb.base)}` : ''}</span><div class="muted small">${esc(fmtSets(sp.sets, ex))}</div></div>
      <svg class="tr-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(nm(ex.name))} ${metrics.find(m => m[0] === metric)[1]}趨勢">
        ${ticks.map(v => `<line x1="${L}" x2="${W - R}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" class="tr-grid"/><text x="${L - 6}" y="${(Y(v) + 4).toFixed(1)}" class="tr-ytx">${fmtW(v)}</text>`).join('')}
        ${xIdx.map(i => `<text x="${X(P[i]).toFixed(1)}" y="${H - 6}" class="tr-xtx" text-anchor="${i === 0 ? 'start' : i === P.length - 1 ? 'end' : 'middle'}">${xl(P[i].start)}</text>`).join('')}
        <line x1="${X(sp).toFixed(1)}" x2="${X(sp).toFixed(1)}" y1="${T}" y2="${H - B}" class="tr-cross"/>
        <path d="${path}" class="tr-line"/>
        ${P.length <= 40 ? P.map(p => `<circle cx="${X(p).toFixed(1)}" cy="${Y(p[metric]).toFixed(1)}" r="2.5" class="tr-dot"/>`).join('') : ''}
        <circle cx="${X(sp).toFixed(1)}" cy="${Y(sp[metric]).toFixed(1)}" r="5" class="tr-sel"/>
      </svg>
      <p class="muted small">這段期間 ${P.length} 場：${fmtV(first)} → ${fmtV(last)}${dlt ? `（${dlt > 0 ? '+' : ''}${fmtW(dlt)}${unit ? ` ${unit}` : ''}）` : '（沒變）'}。${metric === 'e1rm' ? '估計 1RM 用 Epley 公式從每組重量×次數推算，只適合看趨勢。' : ''}</p>
      <h3>最近的場次</h3>
      <ul class="plan">${P.slice(-10).reverse().map(p => { const r = p.routineId && routineById(p.routineId); return `<li><div class="pname"><span>${md(p.start)}${r ? ` · ${esc(r.base)}` : ''}</span><b>${fmtV(p[metric])}</b></div><div class="ptarget">${esc(fmtSets(p.sets, ex))}</div></li>`; }).join('')}</ul>`;
    const svg = wrap.querySelector('.tr-svg');
    const pick = ev => {
      const rc = svg.getBoundingClientRect();
      const x = ((ev.clientX - rc.left) / rc.width) * W;
      let best = 0;
      P.forEach((p, i) => { if (Math.abs(X(p) - x) < Math.abs(X(P[best]) - x)) best = i; });
      if (best !== sel) { sel = best; draw(); }
    };
    svg.addEventListener('pointerdown', pick);
    svg.addEventListener('pointermove', ev => { if (ev.buttons || ev.pointerType === 'mouse') pick(ev); });
  }
  draw();
}

// ---------------- 設定 ----------------

/** 課表名稱用到的動作被換掉或刪掉時，titleEx 跟著調整。 */
function fixTitleEx(r) {
  if (!r.titleEx) return;
  r.titleEx = r.titleEx.filter(id => r.items.some(i => i.ex === id));
  if (!r.titleEx.length) delete r.titleEx;
}

function renderSettings() {
  const P = S.program;
  const ip = S.importPreview;
  view().innerHTML = `
    ${bigTitle('設定')}
    <div class="card">
      <h3>匯入 Strong 訓練</h3>
      <p class="muted small"><b>全部歷史：</b>Strong →「設定」→「匯出 Strong 資料」存成 CSV 檔，在這裡選檔。<br>
        <b>單場：</b>Strong 的訓練紀錄按「分享」→ 複製文字，貼在下面。<br>已經有的場次會自動略過；之前貼文字匯入的場次會換成 CSV 版（多了時長）。</p>
      <div class="row"><label class="btn primary">選 CSV 檔<input type="file" id="impcsv" accept=".csv,text/csv,text/comma-separated-values" hidden></label></div>
      ${ip?.source === 'csv' ? '' : `
        <textarea id="imptext" rows="4" placeholder="貼上 Strong 分享的文字">${esc(ip?.text || '')}</textarea>
        <div class="row"><button class="btn" data-act="parse">解析</button></div>`}
      ${ip ? renderImportPreview(ip) : ''}
    </div>

    <div class="card">
      <h3>文字大小</h3>
      <div class="seg" role="group" aria-label="文字大小">
        ${SCALES.map(v => `<button class="${scale() === v ? 'on' : ''}" data-act="scale" data-v="${v}">${Math.round(v * 100)}%</button>`).join('')}
      </div>
    </div>

    <div class="card">
      <h3>動作名稱</h3>
      <div class="seg" role="group" aria-label="動作名稱語系">
        ${[['zh', '中文'], ['en', 'English'], ['both', '中英雙語']].map(([v, t]) => `<button class="${lang() === v ? 'on' : ''}" data-act="lang" data-v="${v}">${t}</button>`).join('')}
      </div>
    </div>

    <div class="card" id="syncbox">${syncBox()}</div>

    <div class="card">
      <h3>備份</h3>
      <p class="muted small">雲端同步之外，不定期匯出一份到檔案 App 或雲端硬碟比較保險。</p>
      <div class="row">
        <button class="btn" data-act="export">匯出備份（JSON）</button>
        <label class="btn">從備份還原<input type="file" id="restore" accept="application/json,.json" hidden></label>
      </div>
      <div id="snapbox">${snapBox()}</div>
      <div class="muted small">永久儲存：${{ granted: '已取得', denied: '系統沒有給（從主畫面圖示開比較容易拿到）', unsupported: '這個瀏覽器不支援', '…': '…' }[S.persist]}</div>
    </div>
    <p class="muted small center">workout-pwa v${VERSION}</p>
  `;
  if (S.snap === undefined) loadSnapInfo();
}

// ---- 本機快照與還原 ----

/** 快照＝手機裡的一份完整備份：練完存一份；改紀錄、刪紀錄、還原之前先存一份（存的是動手前的樣子）。只留最近一份。 */
async function saveSnapshot() {
  const data = await store.exportAll();
  await store.kvSet('snapshot', data);
  S.snap = { at: data.exportedAt, n: data.sessions.length };
}
async function loadSnapInfo() {
  const s = await store.kvGet('snapshot');
  S.snap = s ? { at: s.exportedAt, n: s.sessions?.length || 0 } : null;
  const box = document.getElementById('snapbox');
  if (box) box.innerHTML = snapBox();
}
const snapBox = () => (S.snap ? `
  <p class="muted small">本機快照：${fmtDate(localIso(new Date(S.snap.at)))}，${S.snap.n} 場。練完、改紀錄、刪紀錄、還原之前會自動存，只留最近一份。</p>
  <div class="row"><button class="btn" data-act="snaprestore">還原到這份快照</button></div>` : '<p class="muted small">還沒有本機快照（練完一場會自動存）。</p>');

/** 還原備份檔或快照：先檢查、說清楚會變什麼，按了才寫。現在的樣子會存成快照，還原錯了可以再還原回去。 */
async function restoreFrom(data) {
  if (S.draft) { toast('有一場正在進行，先完成或放棄才能還原', 4000); return; }
  const now = await store.exportAll();
  const plan = planRestore(data, now);
  const parts = [
    `${plan.exportedAt ? `${fmtDate(localIso(new Date(plan.exportedAt)))} 的備份` : '備份檔'}，共 ${plan.sessions.length} 場`,
    `會補上 ${plan.fresh} 場、蓋掉內容不同的 ${plan.replaced} 場；手機上多出來的場次會留著`,
    plan.program ? '課表換成備份裡的' : '備份裡的課表不能用，保留現在的課表',
  ];
  if (plan.bad) parts.push(`有 ${plan.bad} 場格式壞掉，會略過`);
  if (!(await ask(`${parts.join('。')}。確定還原？`, '還原', true))) return;
  try { await store.importAll(plan, now); } catch (e) { throw new Error(`資料沒有變（${e.message}）`); }
  await load();
  S.snap = { at: now.exportedAt, n: now.sessions.length };
  applyScale();
  toast(`還原好了（${plan.sessions.length} 場）`);
  render();
}


function renderImportPreview(ip) {
  const fresh = ip.items.filter(s => !s.dup && !s.replace);
  const repl = ip.items.filter(s => s.replace);
  const dups = ip.items.filter(s => s.dup);
  const todo = fresh.length + repl.length;
  const matched = ip.items.filter(s => s.routineId).length;
  const sk = ip.skipped;
  const range = ip.items.length ? `${ip.items[0].start.slice(0, 10)}～${ip.items[ip.items.length - 1].start.slice(0, 10)}` : '';
  const big = ip.items.length > 20;
  const shown = big ? [...fresh, ...repl].sort((a, b) => a.start.localeCompare(b.start)).slice(-10).reverse() : ip.items;
  return `
    ${ip.items.length ? `
      <p class="small">共 ${ip.items.length} 場（${range}）：新增 ${fresh.length}${repl.length ? `、換成 CSV 版 ${repl.length}` : ''}${dups.length ? `、已有 ${dups.length}` : ''}。
        對得上現在課表的 ${matched} 場${ip.items.length - matched ? `；其餘 ${ip.items.length - matched} 場是舊課表，只當歷史紀錄，不影響輪替和加重` : ''}。
        ${sk ? `略過：熱身組 ${sk.warmup}、遞減組 ${sk.drop}、休息計時 ${sk.rest}${sk.other ? `、其他 ${sk.other}` : ''}。` : ''}</p>` : ''}
    ${ip.noDate ? `<p class="warn-text small">有 ${ip.noDate} 場看不出日期，沒有列入。複製時要連同標題下面的日期那一行。</p>` : ''}
    <ul class="plan">
      ${big && shown.length ? '<li class="muted small">最近 10 場：</li>' : ''}
      ${shown.map(s => `<li>
        <div class="pname">${s.dup ? '<span class="tag">已有</span>' : s.replace ? '<span class="tag up">換成 CSV 版</span>' : ''}${s.routineId ? '' : '<span class="tag warn">舊課表</span>'} ${esc(s.title)} · ${fmtDate(s.start)}${s.durationMin ? ` · ${s.durationMin} 分` : ''}</div>
        <div class="ptarget">${s.exercises.length} 個動作、${s.exercises.reduce((a, e) => a + e.sets.length, 0)} 組${!big && s.warnings.length ? `<br><span class="warn-text">${esc(s.warnings.join('；'))}</span>` : ''}</div>
      </li>`).join('') || '<li>看不出任何訓練。</li>'}
    </ul>
    <div class="row">
      ${todo ? `<button class="btn primary" data-act="doimport">匯入 ${todo} 場</button>` : ''}
      <button class="btn ghost" data-act="cancelimport">取消</button>
    </div>`;
}

/**
 * 解析要匯入的內容並標出重複。重複以開始時間（到分鐘）判斷：
 *   已有 App 自己記的或 CSV 匯入的 → 略過
 *   已有「貼文字匯入」的、這次是 CSV → 換成 CSV 版（多了時長，重量次數已驗證一致）
 */
function previewImport(text, source) {
  let parsed, skipped = null;
  if (source === 'csv' || looksLikeStrongCsv(text)) {
    source = 'csv';
    const r = parseStrongCsv(text);
    parsed = mapToProgram(r.sessions, S.program, 'csv');
    skipped = r.skipped;
  } else {
    source = 'import';
    parsed = mapToProgram(parseWorkouts(text), S.program, 'import');
  }
  // 看不出日期的沒辦法排序也沒辦法判斷重複：不收，在預覽說明
  const all = parsed.length;
  parsed = parsed.filter(s => s.start);
  const noDate = all - parsed.length;
  parsed.sort((a, b) => a.start.localeCompare(b.start));
  const byStart = new Map(S.sessions.map(s => [s.start, s]));
  const seen = new Set();
  const items = parsed.map(s => {
    const old = byStart.get(s.start);
    let dup = seen.has(s.start), replace = null;
    if (!dup && old) {
      if (source === 'csv' && old.source === 'import' && !old.edited) replace = old.id;   // 手動改過的不換回原檔
      else dup = true;
    }
    seen.add(s.start);
    return { ...s, dup, replace };
  });
  S.importPreview = { source, text: source === 'csv' ? '' : text, items, skipped, noDate };
}

async function doImport() {
  const ip = S.importPreview;
  const items = ip.items.filter(s => !s.dup).map(({ dup, replace, ...s }) => {
    const v = volume(s, S.program.exercises);
    const r = s.routineId && routineById(s.routineId);
    return {
      ...s,
      title: r ? routineTitle(r, S.program.exercises) : s.title,   // 統一成新名稱，原名留在 origTitle
      origTitle: s.title,
      stats: { durationMin: s.durationMin ?? null, volumeKg: v.kg, volumePartial: v.partial, prs: [] },
    };
  });
  const replaced = new Set(ip.items.filter(s => s.replace).map(s => s.replace));
  await store.putSessions(items, [...replaced]);
  S.sessions = S.sessions.filter(s => !replaced.has(s.id)).concat(items);
  sortSessions();
  S.prIdx = null;
  S.importPreview = null;
  toast(`匯入 ${items.length} 場${replaced.size ? `（其中 ${replaced.size} 場換成 CSV 版）` : ''}`);
  renderSettings();
}

async function exportBackup() {
  const data = await store.exportAll();
  const name = `workout-backup-${localIso().slice(0, 10)}.json`;
  const blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
  const file = new File([blob], name, { type: 'application/json' });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// ---------------- 雲端同步（設定頁） ----------------

function syncBox() {
  const st = syncState();
  const when = st.last ? `${fmtDate(localIso(new Date(st.last)))}` : '';
  const line = {
    idle: '準備中…',
    syncing: '上傳中…',
    ok: st.pending ? `待上傳 ${st.pending} 筆` : `已同步${when ? ` · ${when}` : ''}`,
    offline: `沒有網路，${st.pending ? `${st.pending} 筆` : '變動'}等連上會自動傳`,
    error: `上傳失敗（${esc(st.error || '')}），一分鐘後自動再試`,
  }[st.status] || st.status;
  return `
    <h3>雲端同步</h3>
    <div class="sync-line ${st.status}">${line}</div>
    <p class="muted small">訓練、課表與設定會自動備份到雲端（Firestore），之後的 AI 檢討會讀這份資料。這支手機上的資料還是主體，沒網路照常記。</p>
    <p class="muted small">帳號是這個 App 自動建立的匿名帳號${st.uid ? `（代碼 ${esc(st.uid.slice(0, 8))}）` : ''}：刪掉主畫面的 App 或清掉 Safari 資料會換成新帳號，舊的雲端資料就接不回來，所以下面的匯出備份還是要留。</p>
    <div class="row"><button class="btn" data-act="syncnow" ${st.status === 'syncing' ? 'disabled' : ''}>立即同步</button></div>`;
}
onSyncChange(() => { const box = document.getElementById('syncbox'); if (box) box.innerHTML = syncBox(); });
// AI 檢討下載好了：在統計頁就重畫（不捲動）
onReviews(list => { S.reviews = list; if (location.hash === '#/stats') renderStats(); });

// ---------------- 路由與事件 ----------------

function render() {
  dropFocus(view());
  const h = location.hash || '#/';
  const tab = h.startsWith('#/history') ? '#/history' : h.startsWith('#/stats') ? '#/stats' : h.startsWith('#/settings') ? '#/settings' : '#/';
  document.querySelectorAll('nav a').forEach(a => a.classList.toggle('on', a.getAttribute('href') === tab));
  if (h === '#/workout') { renderWorkout(); keepAwake(true); }
  else if (h.startsWith('#/summary/')) renderSummary(decodeURIComponent(h.slice(10)));
  else if (h === '#/history') renderHistory();
  else if (h === '#/stats') renderStats();
  else if (h === '#/settings') renderSettings();
  else renderStart();
  tick();
  window.scrollTo(0, 0);
  settleViewport();
}

document.addEventListener('click', async ev => {
  if (audio && audio.state !== 'running') unlockAudio();
  const b = ev.target.closest('[data-act]');
  if (!b || b.disabled) return;
  const act = b.dataset.act;
  const exEl = b.closest('.ex');
  const ei = exEl ? Number(exEl.dataset.ei) : null;

  if (act === 'preview') openPreview(b.dataset.rid);
  else if (act === 'sgapply' || act === 'sgskip') { await actSuggestion(b.dataset.rid, b.dataset.ex, act); render(); }
  else if (act === 'aiapply' || act === 'aiskip') { await actAi(b.dataset.rv, b.dataset.i, act); render(); }
  else if (act === 'aiold') { S.aiOld = !S.aiOld; renderStats(); }
  else if (act === 'trend') openTrend(b.dataset.key);
  else if (act === 'trold') { S.statOld = !S.statOld; renderStats(); }
  else if (act === 'ptoggle') { const id = b.dataset.pid; S.statOpen.has(id) ? S.statOpen.delete(id) : S.statOpen.add(id); renderStats(); }
  else if (act === 'pround') { S.statRound = Math.max(0, S.statRound + Number(b.dataset.d)); renderStats(); }
  else if (act === 'redit') openRoutineEditor(b.dataset.rid);
  else if (act === 'radd') openRoutineEditor(null);
  else if (act === 'taginfo') openTagInfo();
  else if (act === 'unit') openKindSheet(S.draft.exercises[ei].exId, renderWorkout);
  else if (act === 'swdel') { const si = Number(b.closest('.swipe').querySelector('.set').dataset.si); S.draft.exercises[ei].sets.splice(si, 1); saveDraft(); renderWorkout(); }
  else if (act === 'addwarm') {
    const e = S.draft.exercises[ei];
    const ex = S.program.exercises[e.exId] || e;
    const wu = warmupSets(e.sets.find(x => !x.t)?.w === '' ? null : Number(e.sets.find(x => !x.t)?.w), ex, e.warmup);
    e.sets.unshift(...wu.map(x => ({ w: x.w, r: typeof x.r === 'number' ? x.r : 3, target: null, done: false, t: 'w' })));
    saveDraft(); renderWorkout();
  }
  else if (act === 'setmenu') openSetMenu(ei, Number(b.closest('.set').dataset.si));
  else if (act === 'useprev') {
    const row = b.closest('.set'), si = Number(row.dataset.si);
    const e = S.draft.exercises[ei], p = e.prev?.[Number(b.dataset.pi)];
    if (!p) return;
    const st = e.sets[si];
    if (e.kind !== 'bodyweight') { st.w = p.w; const wi = row.querySelector('.w'); if (wi) wi.value = fmtW(p.w); }
    st.r = p.r; row.querySelector('.r').value = p.r;
    saveDraft();
  }
  else if (act === 'scale') { S.settings.scale = Number(b.dataset.v); await store.kvSet('settings', S.settings); applyScale(); renderSettings(); }
  else if (act === 'lang') { S.settings.lang = b.dataset.v; await store.kvSet('settings', S.settings); renderSettings(); }
  else if (act === 'tsort') { S.settings.startSort = b.dataset.v; await store.kvSet('settings', S.settings); renderStart(); }
  else if (act === 'empty') await startWorkout(null);
  else if (act === 'resume') { unlockAudio(); location.hash = '#/workout'; }
  else if (act === 'discard') { if (await ask('放棄進行中的訓練？已打勾的組也不會存。', '放棄這場', true)) await discardDraft(); }
  else if (act === 'finish') await finishWorkout();
  else if (act === 'home') location.hash = '#/';
  else if (act === 'check') {
    unlockAudio();
    const row = b.closest('.set');
    const si = Number(row.dataset.si);
    const e = S.draft.exercises[ei];
    const s = e.sets[si];
    if (!s.done) {
      const why = badSet(e, s);
      if (why) { toast(why, 4000); return; }
      s.r = numOf(s.r);
      if (e.kind !== 'bodyweight') s.w = numOf(s.w);
    }
    s.done = !s.done;
    row.classList.toggle('done', s.done);
    if (s.done) startRest(restOf(e));
    await saveDraftNow();   // 打完勾常常馬上鎖螢幕或切走，不等
  } else if (act === 'addset') {
    const e = S.draft.exercises[ei];
    const lastSet = e.sets[e.sets.length - 1] || { w: e.kind === 'bodyweight' ? 0 : (e.prev?.[0]?.w ?? ''), r: e.prev?.[0]?.r ?? '' };
    e.sets.push({ w: lastSet.w, r: lastSet.r, target: null, done: false });
    saveDraft(); renderWorkout();
  } else if (act === 'rest') openRestSheet(ei);
  else if (act === 'timer') openTimerSheet();
  else if (act === 'exmenu') openExMenu(ei);
  else if (act === 'addex') await addExerciseToDraft();
  else if (act === 'step') await setStep(ei, Number(b.dataset.step));
  else if (act === 'step-custom') await setStep(ei, numOf(exEl.querySelector('.stepin').value));
  else if (act === 'rest-plus' || act === 'rest-minus') {
    if (S.draft?.restEnd) {
      S.draft.restEnd += act === 'rest-plus' ? 5000 : -5000;
      if (S.draft.restEnd > Date.now()) S.draft.restAlerted = false;
      saveDraft(); tick();
    }
  } else if (act === 'rest-skip') { if (S.draft) { S.draft.restEnd = null; saveDraft(); tick(); } }
  else if (act === 'detail') openDetail(b.dataset.id);
  else if (act === 'parse') {
    try { previewImport($('#imptext').value); } catch (e) { console.warn(e); toast('這段文字解析不了'); return; }
    renderSettings();
  }
  else if (act === 'snaprestore') {
    try { await restoreFrom(await store.kvGet('snapshot')); } catch (e) { toast(`還原失敗：${e.message}`, 5000); }
  }
  else if (act === 'reload') location.reload();
  else if (act === 'cancelimport') { S.importPreview = null; renderSettings(); }
  else if (act === 'morehist') { S.histLimit = (S.histLimit || HIST_PAGE) + HIST_PAGE; const y = window.scrollY; renderHistory(); window.scrollTo(0, y); }
  else if (act === 'doimport') await doImport();
  else if (act === 'export') await exportBackup();
  else if (act === 'syncnow') await syncNow(true);
});


document.addEventListener('change', async ev => {
  const t = ev.target;
  if (t.id === 'impcsv' && t.files?.[0]) {
    try {
      previewImport(await t.files[0].text(), 'csv');
    } catch (e) { toast(`讀不了這個檔：${e.message}`); S.importPreview = null; }
    renderSettings();
    return;
  }
  if (t.id === 'restore' && t.files?.[0]) {
    try {
      const text = await t.files[0].text();
      t.value = '';   // 同一個檔可以再選一次
      let data;
      try { data = JSON.parse(text); } catch { throw new Error('不是這個 App 的備份檔'); }
      await restoreFrom(data);
    } catch (e) { toast(`還原失敗：${e.message}`, 5000); }
    return;
  }

});

// 訓練中改重量／次數：直接改 draft，不重畫（避免輸入框失焦）。
// 改了某組重量時，後面還沒打勾的「同類」組跟著改（通常整個動作同一個重量）；熱身、遞減、正式組互不影響。
document.addEventListener('input', ev => {
  const t = ev.target;
  const row = t.closest('.set');
  if (!row || !S.draft || !t.closest('.ex')) return;   // 彈出框（課表編輯、編輯紀錄）裡的輸入框各自處理
  const e = S.draft.exercises[Number(t.closest('.ex').dataset.ei)];
  const si = Number(row.dataset.si);
  if (t.classList.contains('w')) {
    const kindOf = s => (isWork(s) ? '' : s.t);
    const v = t.value.replace(',', '.');
    e.sets[si].w = v;
    e.sets.forEach((s, i) => {
      if (i > si && !s.done && kindOf(s) === kindOf(e.sets[si])) {
        s.w = v;
        const inp = t.closest('.sets').querySelector(`.set[data-si="${i}"] .w`);
        if (inp) inp.value = t.value;
      }
    });
  } else if (t.classList.contains('r')) e.sets[si].r = t.value;
  saveDraft();
});

document.addEventListener('focusin', ev => { if (ev.target.matches?.('.set input')) ev.target.select(); });

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && location.hash === '#/workout') { keepAwake(true); tick(); }
  if (document.visibilityState === 'hidden' && saveTimer) saveDraftNow();   // 還沒寫的馬上寫，App 可能就此被關掉
});
window.addEventListener('pagehide', () => { if (saveTimer) saveDraftNow(); });

window.addEventListener('hashchange', render);

async function load() {
  S.program = (await store.kvGet('program')) || defaultProgram();
  // 一次性：胸 A 提膝上限 15 → 10（2026-12-22 使用者定；手機上已存的課表也要跟著改，使用者自己改過的不動）
  if (!S.program.mig?.kneeRaise10) {
    for (const it of S.program.routines.find(r => r.id === 'chestA')?.items || []) if (it.ex === 'kneeRaise' && it.repMax === 15) it.repMax = 10;
    (S.program.mig ||= {}).kneeRaise10 = true;
    await store.kvSet('program', S.program);
  }
  S.settings = (await store.kvGet('settings')) || {};
  S.sessions = await store.allSessions();
  sortSessions();
  S.prIdx = null;
  S.draft = (await store.kvGet('draft')) || null;
  S.reviews = (await store.kvGet('reviews')) || [];
}

async function main() {
  await load();
  applyScale();
  if (!(await store.kvGet('program'))) await saveProgram();
  if (location.hash === '#/workout' && !S.draft) location.hash = '#/';
  render();
  setInterval(tick, 250);
  initSync().catch(e => console.warn('sync', e));   // 不擋畫面；失敗會排下次再試
  S.persist = await store.persist();
  // 本機開發不註冊：先回快取的策略會讓改完的檔案要重新整理兩次才看得到
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    // 新版 SW 接手時自動重新載入，不用關掉重開兩次；訓練中不打斷，只提示
    const hadController = !!navigator.serviceWorker.controller;
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || reloading) return;
      if (S.draft || document.querySelector('.sheet-bg')) { toast('有新版本，重開 App 就會更新'); return; }   // 訓練中、編輯中不打斷
      reloading = true;
      location.reload();
    });
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

main().catch(e => {
  console.error(e);
  view().innerHTML = `
    ${bigTitle('打不開資料')}
    <div class="card">手機裡的紀錄讀不出來（${esc(e.message || e)}）。資料通常還在，先按重新載入；還是不行就把 App 完全關掉再開。<b>不要刪掉主畫面的 App</b>，刪了紀錄就真的沒了。
      <div class="row"><button class="btn primary" data-act="reload">重新載入</button></div></div>`;
});
