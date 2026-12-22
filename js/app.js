import { VERSION } from './version.js';
import { defaultProgram, routineTitle } from './program.js';
import * as store from './store.js';
import { parseWorkouts, mapToProgram } from './engine/parse.js';
import { parseStrongCsv, looksLikeStrongCsv } from './engine/csv.js';
import { nextTarget, historyFor, applyStep } from './engine/progression.js';
import { volume, prs, durationMin, warmupSets, nextRoutineId, lastDateOf } from './engine/stats.js';

// ---------------- 狀態 ----------------

const S = {
  program: null,
  settings: { bodyweightKg: null },
  sessions: [],        // 舊→新
  draft: null,         // 進行中的訓練
  pickRoutine: null,   // 首頁手動換的課表
  importPreview: null,
  persist: '…',
};

const $ = sel => document.querySelector(sel);
const view = () => $('#view');

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtW = w => (w == null || w === '' ? '' : String(Math.round(Number(w) * 100) / 100));
const pad = n => String(n).padStart(2, '0');
const WD = '日一二三四五六';

function localIso(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function fmtDate(iso, withTime = true) {
  if (!iso) return '';
  const d = new Date(iso);
  return `${d.getMonth() + 1}/${d.getDate()}（${WD[d.getDay()]}）` + (withTime ? ` ${pad(d.getHours())}:${pad(d.getMinutes())}` : '');
}
function daysAgo(iso) {
  const a = new Date(iso); a.setHours(0, 0, 0, 0);
  const b = new Date(); b.setHours(0, 0, 0, 0);
  const n = Math.round((b - a) / 86400000);
  return n === 0 ? '今天' : n === 1 ? '昨天' : `${n} 天前`;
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
// App 內的確認框。不用 window.confirm：iOS 上系統對話框可能被擋或沒跳出來，按了像沒反應。
function ask(message, okLabel = '確定', danger = false) {
  return new Promise(resolve => {
    const el = document.createElement('div');
    el.className = 'sheet-bg';
    el.innerHTML = `
      <div class="sheet" role="dialog" aria-modal="true">
        <p>${esc(message)}</p>
        <div class="row end">
          <button class="btn ghost" data-ans="0">取消</button>
          <button class="btn ${danger ? 'danger-fill' : 'primary'}" data-ans="1">${esc(okLabel)}</button>
        </div>
      </div>`;
    el.addEventListener('click', ev => {
      const b = ev.target.closest('[data-ans]');
      if (!b && ev.target !== el) return;
      ev.stopPropagation();
      el.remove();
      resolve(b?.dataset.ans === '1');
    });
    document.body.appendChild(el);
  });
}

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove('show'), 2600);
}

const routineById = id => S.program.routines.find(r => r.id === id);
const sortSessions = () => S.sessions.sort((a, b) => String(a.start).localeCompare(String(b.start)));

// ---------------- 規則 ----------------

function planFor(routineId) {
  const r = routineById(routineId);
  return r.items.map(item => {
    const ex = S.program.exercises[item.ex];
    const hist = historyFor(S.sessions, routineId, item.ex);
    return { item, ex, res: nextTarget(item, ex, hist), last: hist[hist.length - 1] || null };
  });
}

function badge(res) {
  if (res.capped) return '<span class="tag gold">做滿上限</span>';
  if (res.increase) return '<span class="tag up">↑ 加重</span>';
  if (res.stalled) return `<span class="tag warn">停滯 ${res.stallSessions} 場</span>`;
  return '';
}

function targetText(p) {
  const { res, ex } = p;
  if (!res.hasHistory) return '沒有紀錄，第一次自己填';
  const unit = ex.kind === 'bodyweight' ? '' : ` ${ex.unit}`;
  const w = ex.kind === 'bodyweight' ? '自重' : `${ex.kind === 'added' ? '+' : ''}${fmtW(res.nextWeight ?? res.lastTop)}${unit}`;
  const reps = res.targets.every(t => t === res.targets[0]) ? `${res.targets[0]}×${res.targets.length}` : res.targets.join(',');
  if (res.needsStep) return `${fmtW(res.lastTop)}${unit} ＋ 最小一格 × ${reps}`;
  return `${w} × ${reps}`;
}

// ---------------- 首頁 ----------------

function renderHome() {
  const routines = S.program.routines;
  const rid = S.pickRoutine || nextRoutineId(routines, S.sessions);
  const r = routineById(rid);
  const idx = routines.indexOf(r) + 1;
  const last = lastDateOf(rid, S.sessions);
  const plan = planFor(rid);
  const nInc = plan.filter(p => p.res.increase).length;

  view().innerHTML = `
    ${S.draft ? `
      <div class="card resume">
        <div><b>進行中：</b>${esc(S.draft.title)}（${fmtDate(S.draft.start)} 開始）</div>
        <div class="row">
          <button class="btn primary" data-act="resume">繼續</button>
          <button class="btn ghost" data-act="discard">放棄這場</button>
        </div>
      </div>` : ''}
    <div class="card today">
      <div class="muted">今天練</div>
      <h2>${esc(routineTitle(r, S.program.exercises))}</h2>
      <div class="muted">第 ${idx} 場／${routines.length}${last ? ` · 上次練這個：${fmtDate(last, false)}，${daysAgo(last)}` : ' · 還沒練過'}${nInc ? ` · <b class="up-text">${nInc} 個動作要加重</b>` : ''}</div>
      <ul class="plan">
        ${plan.map(p => `
          <li>
            <div class="pname">${esc(p.ex.name)} ${badge(p.res)}</div>
            <div class="ptarget">${esc(targetText(p))}</div>
          </li>`).join('')}
      </ul>
      ${S.draft ? '' : '<button class="btn primary big" data-act="start">開始訓練</button>'}
      <label class="switch">換課表
        <select data-act="pick">
          ${routines.map(x => `<option value="${x.id}" ${x.id === rid ? 'selected' : ''}>${esc(routineTitle(x, S.program.exercises))}</option>`).join('')}
        </select>
      </label>
    </div>
    ${S.sessions.length ? '' : `
      <div class="card">
        還沒有任何紀錄。到「設定」把 Strong 的「分享訓練」文字貼進「匯入」，下一場的重量就會自動算好。
      </div>`}
  `;
}

// ---------------- 訓練中 ----------------

function newDraft(routineId) {
  const r = routineById(routineId);
  return {
    routineId,
    title: routineTitle(r, S.program.exercises),
    start: localIso(),
    startMs: Date.now(),
    restEnd: null,
    restAlerted: true,
    exercises: planFor(routineId).map(p => {
      const w = p.ex.kind === 'bodyweight' ? 0 : (p.res.nextWeight ?? p.res.lastTop ?? '');
      return {
        exId: p.item.ex,
        name: p.ex.name,
        unit: p.ex.unit,
        kind: p.ex.kind,
        warmup: p.item.warmup || null,
        needsStep: p.res.needsStep,
        lastTop: p.res.lastTop,
        note: p.last ? `上次 ${fmtSets(p.last.sets, p.ex)} · 上限 ${p.item.sets}×${p.item.repMax}` : `上限 ${p.item.sets}×${p.item.repMax}`,
        flag: p.res.capped ? 'capped' : p.res.stalled ? `stalled:${p.res.stallSessions}` : p.res.increase ? 'up' : '',
        sets: p.res.targets.map(t => ({ w, r: t, target: t, done: false })),
      };
    }),
  };
}

let saveTimer = null;
function saveDraft() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => store.kvSet('draft', S.draft), 300);
}

const STEP_CHOICES = { kg: [1, 1.25, 2.5, 5], lb: [2.5, 5, 10] };

function renderWorkout() {
  const d = S.draft;
  if (!d) { location.hash = '#/'; return; }
  view().innerHTML = `
    <div class="wbar">
      <div class="wtitle">${esc(d.title)}</div>
      <div class="elapsed" id="elapsed">0:00</div>
      <button class="btn ghost danger slim" data-act="discard">放棄</button>
      <button class="btn primary" data-act="finish">完成</button>
    </div>
    ${d.exercises.map((e, ei) => {
      const ex = S.program.exercises[e.exId] || e;
      const flag = e.flag === 'up' ? '<span class="tag up">↑ 加重</span>'
        : e.flag === 'capped' ? '<span class="tag gold">做滿上限：可改負重或換較難的變化式</span>'
        : e.flag.startsWith('stalled') ? `<span class="tag warn">停滯 ${e.flag.split(':')[1]} 場</span>` : '';
      const workW = e.sets[0]?.w;
      const wu = warmupSets(workW === '' ? null : Number(workW), { ...ex, step: ex.step }, e.warmup);
      return `
      <section class="ex" data-ei="${ei}">
        <div class="ex-head"><h3>${esc(e.name)}</h3>${flag}</div>
        <div class="muted small">${esc(e.note)}</div>
        ${e.needsStep ? `
          <div class="stepask">
            這台要加最小一格，一格是多少 ${e.unit}？（只問這一次）
            <div class="row">
              ${STEP_CHOICES[e.unit].map(s => `<button class="btn chip" data-act="step" data-step="${s}">${s}</button>`).join('')}
              <input class="stepin" inputmode="decimal" placeholder="其他">
              <button class="btn chip" data-act="step-custom">好</button>
            </div>
          </div>` : ''}
        ${wu.length ? `
          <div class="warm ${e.warmup}">
            ${e.warmup === 'single' ? '選配熱身' : '熱身'}（不記錄）：${wu.map(x => `${ex.kind === 'added' ? '+' : ''}${fmtW(x.w)}×${x.r}`).join(' · ')}
          </div>` : ''}
        <div class="sets">
          ${e.sets.map((s, si) => `
            <div class="set ${s.done ? 'done' : ''}" data-si="${si}">
              <span class="idx">${si + 1}</span>
              ${e.kind === 'bodyweight'
                ? '<span class="bw">自重</span>'
                : `<span class="pre">${e.kind === 'added' ? '+' : ''}</span><input class="w" inputmode="decimal" value="${fmtW(s.w)}" aria-label="重量"><span class="u">${e.unit}</span>`}
              <input class="r" inputmode="numeric" value="${s.r ?? ''}" aria-label="次數"><span class="u">下</span>
              <button class="chk" data-act="check" aria-label="完成這組">✓</button>
            </div>`).join('')}
        </div>
        <div class="row end">
          <button class="btn chip" data-act="addset">＋ 一組</button>
          <button class="btn chip" data-act="delset">－ 一組</button>
        </div>
      </section>`;
    }).join('')}
    <div class="spacer"></div>
  `;
  tick();
}

function startRest(seconds) {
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
  if (!d || !d.restEnd || location.hash !== '#/workout') { bar.classList.remove('show'); return; }
  const left = Math.ceil((d.restEnd - Date.now()) / 1000);
  bar.classList.add('show');
  bar.classList.toggle('over', left <= 0);
  $('#rest-time').textContent = left > 0 ? `${Math.floor(left / 60)}:${pad(left % 60)}` : '休息結束';
  if (left <= 0 && !d.restAlerted) {
    d.restAlerted = true;
    saveDraft();
    beep();
  }
}

let audio = null;
function unlockAudio() {
  if (audio) return;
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
  await store.kvSet('program', S.program);
  const w = applyStep({ needsStep: true, lastTop: e.lastTop }, step).nextWeight;
  e.needsStep = false;
  for (const s of e.sets) if (!s.done) s.w = w;
  // 同一場其他課表位置也用這個動作的話一起更新（例如 Leg Extension 在腿 A、腿 B 都有）
  for (const o of S.draft.exercises) {
    if (o !== e && o.exId === e.exId && o.needsStep) {
      o.needsStep = false;
      for (const s of o.sets) if (!s.done) s.w = applyStep({ needsStep: true, lastTop: o.lastTop }, step).nextWeight;
    }
  }
  saveDraft();
  renderWorkout();
  toast(`記住了：${e.name} 一格 ${step} ${e.unit}`);
}

async function finishWorkout() {
  const d = S.draft;
  const undone = d.exercises.reduce((a, e) => a + e.sets.filter(s => !s.done).length, 0);
  const doneCount = d.exercises.reduce((a, e) => a + e.sets.filter(s => s.done).length, 0);
  if (!doneCount) {
    if (await ask('一組都還沒打勾。要放棄這場嗎？', '放棄這場', true)) await discardDraft();
    return;
  }
  if (undone && !(await ask(`還有 ${undone} 組沒打勾，沒打勾的不會存。確定完成？`, '完成'))) return;

  const end = localIso();
  const session = {
    id: `app-${d.start}`,
    routineId: d.routineId,
    title: d.title,
    start: d.start,
    end,
    source: 'app',
    exercises: d.exercises
      .map(e => ({ exId: e.exId, name: e.name, unit: e.unit, sets: e.sets.filter(s => s.done).map(s => ({ w: Number(s.w) || 0, r: Number(s.r) || 0 })) }))
      .filter(e => e.sets.length),
  };
  const before = S.sessions.filter(s => s.start < session.start);
  const v = volume(session, S.program.exercises, S.settings.bodyweightKg);
  session.stats = {
    durationMin: Math.max(1, Math.round((Date.now() - d.startMs) / 60000)),
    volumeKg: v.kg, volumePartial: v.partial,
    prs: prs(session, before, S.program.exercises, S.settings.bodyweightKg),
  };
  await store.putSessions([session]);
  S.sessions.push(session);
  sortSessions();
  S.draft = null;
  S.pickRoutine = null;
  await store.kvDel('draft');
  await store.kvSet('snapshot', await store.exportAll());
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

// ---------------- 完成摘要 ----------------

function renderSummary(id) {
  const s = S.sessions.find(x => x.id === id);
  if (!s) { location.hash = '#/'; return; }
  const plan = planFor(s.routineId);
  const st = s.stats || {};
  const name = exId => S.program.exercises[exId]?.name || exId;
  view().innerHTML = `
    <div class="card">
      <div class="muted">${fmtDate(s.start)} 開始</div>
      <h2>${esc(s.title)}</h2>
      <div class="kpis">
        <div><b>${st.durationMin ?? '—'}</b><span>分鐘</span></div>
        <div><b>${st.volumeKg != null ? st.volumeKg.toLocaleString() : '—'}</b><span>容量 kg${st.volumePartial ? '＊' : ''}</span></div>
        <div><b>${st.prs?.length ?? 0}</b><span>PR</span></div>
      </div>
      ${st.volumePartial ? '<div class="muted small">＊引體沒算進容量：到設定填體重就會算。</div>' : ''}
      ${st.prs?.length ? `<ul class="prs">${st.prs.map(p => `<li>🏆 ${esc(name(p.exId))}：${p.kind === 'reps' ? `${p.value} 下` : `估計 1RM ${p.value} kg（之前 ${p.prev}）`}</li>`).join('')}</ul>` : ''}
    </div>
    <div class="card">
      <h3>下次練 ${esc(s.title)}</h3>
      <ul class="plan">
        ${plan.map(p => {
          const { res, ex } = p;
          let line;
          if (res.capped) line = `做滿上限，可以改負重或換較難的變化式`;
          else if (res.needsStep) line = `↑ ${fmtW(res.lastTop)} ${ex.unit} → 加最小一格（下次開始時設定這台的級距）`;
          else if (res.increase) line = `↑ ${ex.kind === 'added' ? '+' : ''}${fmtW(res.lastTop)} → ${ex.kind === 'added' ? '+' : ''}${fmtW(res.nextWeight)} ${ex.unit}`;
          else line = targetText(p);
          return `<li><div class="pname">${esc(ex.name)} ${badge(res)}</div><div class="ptarget">${esc(line)}</div></li>`;
        }).join('')}
      </ul>
      <button class="btn primary big" data-act="home">回首頁</button>
    </div>`;
}

// ---------------- 紀錄 ----------------

const HIST_PAGE = 40;
function renderHistory() {
  const all = [...S.sessions].reverse();
  const list = all.slice(0, S.histLimit || HIST_PAGE);
  view().innerHTML = `
    <h2 class="pad">紀錄（${all.length} 場）</h2>
    ${list.map(s => `
      <details class="card hist">
        <summary>
          <div><b>${esc(s.title)}</b> <span class="muted">${fmtDate(s.start)}</span></div>
          <div class="muted small">
            ${s.stats?.durationMin ? `${s.stats.durationMin} 分 · ` : ''}容量 ${(s.stats?.volumeKg ?? volume(s, S.program.exercises, S.settings.bodyweightKg).kg).toLocaleString()} kg${s.stats?.volumePartial ? '＊' : ''}${s.stats?.prs?.length ? ` · PR ${s.stats.prs.length}` : ''}${s.source === 'import' ? ' · 文字匯入' : s.source === 'csv' ? ' · CSV 匯入' : ''}${s.routineId ? '' : ' · 舊課表'}
          </div>
        </summary>
        <ul class="plan">
          ${s.exercises.map(e => `<li><div class="pname">${esc(e.name)}</div><div class="ptarget">${esc(fmtSets(e.sets, S.program.exercises[e.exId] || { unit: e.unit }))}</div></li>`).join('')}
        </ul>
        ${s.warnings?.length ? `<div class="muted small">匯入時的提醒：${esc(s.warnings.join('；'))}</div>` : ''}
        <div class="row end"><button class="btn ghost danger" data-act="delsession" data-id="${esc(s.id)}">刪除這場</button></div>
      </details>`).join('')}
    ${all.length > list.length ? `<div class="pad"><button class="btn big" data-act="morehist">再顯示 ${Math.min(HIST_PAGE, all.length - list.length)} 場（還有 ${all.length - list.length} 場）</button></div>` : ''}
    ${all.some(s => s.stats?.volumePartial) ? '<p class="muted small pad">＊容量沒算完整：引體要在設定填體重；舊課表裡現在沒用的動作不知道單位，沒算進去。</p>' : ''}
  `;
}

// ---------------- 設定 ----------------

function renderSettings() {
  const P = S.program;
  const ip = S.importPreview;
  view().innerHTML = `
    <div class="card">
      <h3>匯入 Strong 訓練</h3>
      <p class="muted small"><b>全部歷史：</b>Strong →「設定」→「匯出 Strong 資料」存成 CSV 檔，在這裡選檔。<br>
        <b>單場：</b>Strong 的訓練紀錄按「分享」→ 複製文字，貼在下面。<br>已經有的場次會自動略過；之前貼文字匯入的場次會換成 CSV 版（多了時長）。</p>
      <div class="row"><label class="btn">選 CSV 檔<input type="file" id="impcsv" accept=".csv,text/csv,text/comma-separated-values" hidden></label></div>
      ${ip?.source === 'csv' ? '' : `
        <textarea id="imptext" rows="5" placeholder="貼上 Strong 分享的文字">${esc(ip?.text || '')}</textarea>
        <div class="row"><button class="btn" data-act="parse">解析</button></div>`}
      ${ip ? renderImportPreview(ip) : ''}
    </div>

    <div class="card">
      <h3>體重</h3>
      <p class="muted small">只用來把引體的容量算進去（負重＋體重）。</p>
      <label class="field">早上空腹體重 <input id="bw" inputmode="decimal" value="${fmtW(S.settings.bodyweightKg)}"> kg</label>
    </div>

    <div class="card">
      <h3>備份</h3>
      <p class="muted small">資料目前只存在這支手機。每次按「完成」會自動留一份本機快照；不定期匯出一份到檔案 App 或雲端硬碟比較保險。</p>
      <div class="row">
        <button class="btn" data-act="export">匯出備份（JSON）</button>
        <label class="btn">從備份還原<input type="file" id="restore" accept="application/json,.json" hidden></label>
      </div>
      <div class="muted small">永久儲存：${{ granted: '已取得', denied: '系統沒有給（從主畫面圖示開比較容易拿到）', unsupported: '這個瀏覽器不支援', '…': '…' }[S.persist]}</div>
    </div>

    <div class="card">
      <h3>課表</h3>
      <p class="muted small">組數、次數上限改了，下一場的目標就照新的算。</p>
      ${P.routines.map((r, ri) => `
        <details class="sub">
          <summary>${esc(routineTitle(r, P.exercises))}</summary>
          <table class="cfg">
            <tr><th>動作</th><th>組</th><th>上限</th></tr>
            ${r.items.map((it, ii) => `
              <tr><td>${esc(P.exercises[it.ex].name)}</td>
                <td><input data-cfg="sets" data-ri="${ri}" data-ii="${ii}" inputmode="numeric" value="${it.sets}"></td>
                <td><input data-cfg="repMax" data-ri="${ri}" data-ii="${ii}" inputmode="numeric" value="${it.repMax}"></td></tr>`).join('')}
          </table>
        </details>`).join('')}
      <details class="sub">
        <summary>動作：單位、最小級距、休息秒數</summary>
        <table class="cfg">
          <tr><th>動作</th><th>單位</th><th>一格</th><th>休息</th></tr>
          ${Object.entries(P.exercises).map(([id, e]) => `
            <tr><td>${esc(e.name)}</td>
              <td><select data-ex="${id}" data-f="unit"><option ${e.unit === 'kg' ? 'selected' : ''}>kg</option><option ${e.unit === 'lb' ? 'selected' : ''}>lb</option></select></td>
              <td><input data-ex="${id}" data-f="step" inputmode="decimal" value="${fmtW(e.step)}" placeholder="?"></td>
              <td><input data-ex="${id}" data-f="rest" inputmode="numeric" value="${e.rest}"></td></tr>`).join('')}
        </table>
      </details>
    </div>
    <p class="muted small center">workout-pwa v${VERSION}</p>
  `;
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
  parsed.sort((a, b) => a.start.localeCompare(b.start));
  const byStart = new Map(S.sessions.map(s => [s.start, s]));
  const seen = new Set();
  const items = parsed.map(s => {
    const old = byStart.get(s.start);
    let dup = seen.has(s.start), replace = null;
    if (!dup && old) {
      if (source === 'csv' && old.source === 'import') replace = old.id;
      else dup = true;
    }
    seen.add(s.start);
    return { ...s, dup, replace };
  });
  S.importPreview = { source, text: source === 'csv' ? '' : text, items, skipped };
}

async function doImport() {
  const ip = S.importPreview;
  const items = ip.items.filter(s => !s.dup).map(({ dup, replace, ...s }) => {
    const v = volume(s, S.program.exercises, S.settings.bodyweightKg);
    const r = s.routineId && routineById(s.routineId);
    return {
      ...s,
      title: r ? routineTitle(r, S.program.exercises) : s.title,   // 統一成新名稱，原名留在 origTitle
      origTitle: s.title,
      stats: { durationMin: s.durationMin ?? null, volumeKg: v.kg, volumePartial: v.partial, prs: [] },
    };
  });
  const replaced = new Set(ip.items.filter(s => s.replace).map(s => s.replace));
  for (const id of replaced) await store.deleteSession(id);
  await store.putSessions(items);
  S.sessions = S.sessions.filter(s => !replaced.has(s.id)).concat(items);
  sortSessions();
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

// ---------------- 路由與事件 ----------------

function render() {
  const h = location.hash || '#/';
  document.querySelectorAll('nav a').forEach(a => a.classList.toggle('on', h === a.getAttribute('href') || (a.getAttribute('href') === '#/' && (h.startsWith('#/workout') || h.startsWith('#/summary')))));
  if (h === '#/workout') { renderWorkout(); keepAwake(true); }
  else if (h.startsWith('#/summary/')) renderSummary(decodeURIComponent(h.slice(10)));
  else if (h === '#/history') renderHistory();
  else if (h === '#/settings') renderSettings();
  else renderHome();
  tick();
  window.scrollTo(0, 0);
}

document.addEventListener('click', async ev => {
  const b = ev.target.closest('[data-act]');
  if (!b) return;
  const act = b.dataset.act;
  const exEl = b.closest('.ex');
  const ei = exEl ? Number(exEl.dataset.ei) : null;

  if (act === 'start') {
    unlockAudio();
    const rid = S.pickRoutine || nextRoutineId(S.program.routines, S.sessions);
    S.draft = newDraft(rid);
    await store.kvSet('draft', S.draft);
    location.hash = '#/workout';
  } else if (act === 'resume') { unlockAudio(); location.hash = '#/workout'; }
  else if (act === 'discard') { if (await ask('放棄進行中的訓練？已打勾的組也不會存。', '放棄這場', true)) await discardDraft(); }
  else if (act === 'finish') await finishWorkout();
  else if (act === 'home') location.hash = '#/';
  else if (act === 'check') {
    unlockAudio();
    const row = b.closest('.set');
    const si = Number(row.dataset.si);
    const e = S.draft.exercises[ei];
    const s = e.sets[si];
    s.done = !s.done;
    row.classList.toggle('done', s.done);
    if (s.done) startRest(S.program.exercises[e.exId]?.rest || 120);
    saveDraft();
  } else if (act === 'addset') {
    const e = S.draft.exercises[ei];
    const lastSet = e.sets[e.sets.length - 1] || { w: '', r: '' };
    e.sets.push({ w: lastSet.w, r: lastSet.r, target: null, done: false });
    saveDraft(); renderWorkout();
  } else if (act === 'delset') {
    const e = S.draft.exercises[ei];
    if (e.sets.length && !e.sets[e.sets.length - 1].done) { e.sets.pop(); saveDraft(); renderWorkout(); }
    else toast('最後一組已打勾，先取消打勾再刪');
  } else if (act === 'step') await setStep(ei, Number(b.dataset.step));
  else if (act === 'step-custom') await setStep(ei, Number(exEl.querySelector('.stepin').value));
  else if (act === 'rest-plus') { if (S.draft?.restEnd) { S.draft.restEnd += 30000; S.draft.restAlerted = false; saveDraft(); tick(); } }
  else if (act === 'rest-skip') { if (S.draft) { S.draft.restEnd = null; saveDraft(); tick(); } }
  else if (act === 'parse') { previewImport($('#imptext').value); renderSettings(); }
  else if (act === 'cancelimport') { S.importPreview = null; renderSettings(); }
  else if (act === 'morehist') { S.histLimit = (S.histLimit || HIST_PAGE) + HIST_PAGE; const y = window.scrollY; renderHistory(); window.scrollTo(0, y); }
  else if (act === 'doimport') await doImport();
  else if (act === 'export') await exportBackup();
  else if (act === 'delsession') {
    const id = b.dataset.id;
    if (!(await ask('刪除這場紀錄？刪了就沒了（除非有備份）。', '刪除', true))) return;
    await store.deleteSession(id);
    S.sessions = S.sessions.filter(s => s.id !== id);
    renderHistory();
  }
});

document.addEventListener('change', async ev => {
  const t = ev.target;
  if (t.dataset.act === 'pick') { S.pickRoutine = t.value; renderHome(); return; }
  if (t.id === 'bw') {
    const v = Number(t.value);
    S.settings.bodyweightKg = v > 0 ? v : null;
    await store.kvSet('settings', S.settings);
    toast('已存');
    return;
  }
  if (t.id === 'impcsv' && t.files?.[0]) {
    try {
      previewImport(await t.files[0].text(), 'csv');
    } catch (e) { toast(`讀不了這個檔：${e.message}`); S.importPreview = null; }
    renderSettings();
    return;
  }
  if (t.id === 'restore' && t.files?.[0]) {
    try {
      const n = await store.importAll(JSON.parse(await t.files[0].text()));
      await load();
      toast(`還原 ${n} 場`);
      renderSettings();
    } catch (e) { toast(`還原失敗：${e.message}`); }
    return;
  }
  if (t.dataset.cfg) {
    const v = Math.round(Number(t.value));
    if (!(v > 0)) { toast('要填正整數'); return; }
    S.program.routines[t.dataset.ri].items[t.dataset.ii][t.dataset.cfg] = v;
    await store.kvSet('program', S.program);
    toast('已存');
    return;
  }
  if (t.dataset.ex) {
    const e = S.program.exercises[t.dataset.ex];
    const f = t.dataset.f;
    if (f === 'unit') e.unit = t.value;
    else if (f === 'step') e.step = Number(t.value) > 0 ? Number(t.value) : null;
    else if (f === 'rest') e.rest = Math.max(0, Math.round(Number(t.value)) || 0);
    await store.kvSet('program', S.program);
    toast('已存');
  }
});

// 訓練中改重量／次數：直接改 draft，不重畫（避免輸入框失焦）。
// 改了某組重量時，後面還沒打勾的組跟著改（通常整個動作同一個重量）。
document.addEventListener('input', ev => {
  const t = ev.target;
  const row = t.closest('.set');
  if (!row || !S.draft) return;
  const e = S.draft.exercises[Number(t.closest('.ex').dataset.ei)];
  const si = Number(row.dataset.si);
  if (t.classList.contains('w')) {
    e.sets[si].w = t.value;
    e.sets.forEach((s, i) => {
      if (i > si && !s.done) {
        s.w = t.value;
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
});

window.addEventListener('hashchange', render);

async function load() {
  S.program = (await store.kvGet('program')) || defaultProgram();
  S.settings = (await store.kvGet('settings')) || { bodyweightKg: null };
  S.sessions = await store.allSessions();
  sortSessions();
  S.draft = (await store.kvGet('draft')) || null;
}

async function main() {
  $('#ver').textContent = `v${VERSION}`;
  await load();
  if (!(await store.kvGet('program'))) await store.kvSet('program', S.program);
  if (location.hash === '#/workout' && !S.draft) location.hash = '#/';
  render();
  setInterval(tick, 250);
  S.persist = await store.persist();
  // 本機開發不註冊：先回快取的策略會讓改完的檔案要重新整理兩次才看得到
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    // 新版 SW 接手時自動重新載入，不用關掉重開兩次；訓練中不打斷，只提示
    const hadController = !!navigator.serviceWorker.controller;
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || reloading) return;
      if (S.draft) { toast('有新版本，練完重開 App 就會更新'); return; }
      reloading = true;
      location.reload();
    });
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

main();
