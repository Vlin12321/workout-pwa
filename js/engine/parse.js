// 把貼上的訓練文字解析成場次。純函式，不碰畫面。
//
// 支援三種寫法（都有實例，見 tests/fixtures/）：
//   1. Strong「分享訓練」原文：標題行 → 日期行 → 動作名一行 → 「訓練組 1: 50 kg × 10」… → link.strong.app
//   2. 簡寫：「1/5(一)20:00 背B」＋「- Row: 60kg×10, 55kg×10×4」
//   3. 單行全形冒號：「腿B　2027/1/5（二）20:00」＋「Leg Press：100 kg × 12, 10, 10, 10」
//
// 輸出（不依賴課表設定，對應課表在 mapToProgram 做）：
//   [{ date: 'YYYY-MM-DDTHH:mm', title, link, exercises: [{ name, sets: [{ w, r, unit, mode }] }], warnings: [] }]
//   mode: 'weighted' | 'added'（+10 kg 這種負重）| 'bodyweight'（自重）

const UNIT_RE = '(kg|kgs|lb|lbs|公斤|磅)';
const NUM = '(\\d+(?:\\.\\d+)?)';

function normUnit(u) {
  if (!u) return null;
  u = u.toLowerCase();
  if (u === 'lb' || u === 'lbs' || u === '磅') return 'lb';
  return 'kg';
}

// 一個「組群」：50kg×10 / 50kg×10×4 / 自重×10×4 / +10 kg × 10 / 單獨的 10（沿用前一個重量）
const GROUP_RE = new RegExp(
  `^(?:(自重|bw|bodyweight)|([+\\-]?)\\s*${NUM}\\s*${UNIT_RE}?)\\s*[×xX*]\\s*(\\d+)(?:\\s*[×xX*]\\s*(\\d+))?$`, 'i');

/** 解析「重量×次數」串。回傳 sets 陣列；有看不懂的片段就回 null。 */
export function parseSetGroups(str, defaultUnit = 'kg') {
  const cleaned = str.replace(/@\s*[\d.]+/g, '').replace(/\[[^\]]*\]/g, '').trim();
  if (!cleaned) return null;
  const tokens = cleaned.split(/[,，；;、]/).map(t => t.trim()).filter(Boolean);
  const sets = [];
  let cur = null; // { w, unit, mode }
  for (const tok of tokens) {
    const m = tok.match(GROUP_RE);
    if (m) {
      const [, bw, sign, num, unit, reps, times] = m;
      if (bw) cur = { w: 0, unit: cur?.unit || defaultUnit, mode: 'bodyweight' };
      else cur = {
        w: Number(num) * (sign === '-' ? -1 : 1),
        unit: normUnit(unit) || cur?.unit || defaultUnit,
        mode: sign === '+' ? 'added' : (cur?.mode === 'added' && !unit ? 'added' : 'weighted'),
      };
      const n = times ? Number(times) : 1;
      for (let i = 0; i < n; i++) sets.push({ ...cur, r: Number(reps) });
      continue;
    }
    // 只有次數：沿用前一個重量；沒有前一個重量就當自重
    const onlyReps = tok.match(/^(?:[×xX*]\s*)?(\d+)\s*(?:次|reps?)?$/i);
    if (onlyReps) {
      const base = cur || { w: 0, unit: defaultUnit, mode: 'bodyweight' };
      sets.push({ ...base, r: Number(onlyReps[1]) });
      continue;
    }
    return null;
  }
  return sets.length ? sets : null;
}

const SET_LABEL_RE = /^(訓練組|熱身組|遞減組|失敗組|組|set|warm[- ]?up|drop ?set|failure|[wdf])\s*\d*\s*[:：]\s*(.*)$/i;
const WARMUP_LABEL_RE = /^(熱身組|warm[- ]?up|w)$/i;

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function pad(n) { return String(n).padStart(2, '0'); }

/** 從一行裡找日期時間。找到回傳 { y|null, m, d, hh, mm, rest }，rest 是拿掉日期時間後剩下的文字。 */
export function findDate(line) {
  let y = null, mo, d, rest = line, found = false;
  let m = line.match(/(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/);
  if (m) { [, y, mo, d] = m.map(Number); found = true; rest = rest.replace(m[0], ' '); }
  if (!found && (m = line.match(/(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})/))) {
    [, y, mo, d] = m.map(Number); found = true; rest = rest.replace(m[0], ' ');
  }
  if (!found && (m = line.match(/(?<![\d.])(\d{1,2})\/(\d{1,2})(?![\d\/])/))) {
    mo = Number(m[1]); d = Number(m[2]); found = mo >= 1 && mo <= 12 && d >= 1 && d <= 31;
    if (found) rest = rest.replace(m[0], ' ');
  }
  if (!found && (m = line.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})/i))) {
    mo = MONTHS.indexOf(m[1].toLowerCase()) + 1; d = Number(m[2]); y = Number(m[3]); found = true;
    rest = rest.replace(m[0], ' ');
  }
  if (!found) return null;

  let hh = 0, mm = 0;
  const t = rest.match(/(上午|早上|凌晨|中午|下午|晚上)?\s*(\d{1,2})[:：](\d{2})\s*(am|pm)?/i);
  if (t) {
    hh = Number(t[2]); mm = Number(t[3]);
    const pm = (t[1] && /下午|晚上/.test(t[1])) || (t[4] && t[4].toLowerCase() === 'pm');
    const am = (t[1] && /上午|早上|凌晨/.test(t[1])) || (t[4] && t[4].toLowerCase() === 'am');
    if (pm && hh < 12) hh += 12;
    if (am && hh === 12) hh = 0;
    rest = rest.replace(t[0], ' ');
  }
  rest = rest
    .replace(/[（(][^）)]*[）)]/g, ' ')                      // (日)、（二）、（備註）
    .replace(/星期[一二三四五六日天]|週[一二三四五六日]/g, ' ')
    .replace(/\b(mon|tue|wed|thu|fri|sat|sun)[a-z]*,?/gi, ' ')
    .replace(/\bat\b/gi, ' ')
    .replace(/[\s　·,，]+/g, ' ')
    .trim();
  return { y, m: mo, d, hh, mm, rest };
}

/** 沒寫年份時：取「不晚於 now 一天」的最近那一年。 */
function inferYear(m, d, now) {
  const y = now.getFullYear();
  const cand = new Date(y, m - 1, d);
  return cand.getTime() > now.getTime() + 86400000 ? y - 1 : y;
}

export function parseWorkouts(text, { now = new Date() } = {}) {
  const lines = text.replace(/\r/g, '').split('\n');
  const out = [];
  let ses = null;       // 目前場次
  let ex = null;        // 目前動作（Strong 原文格式用）
  let pending = null;   // 單獨一行、還不知道是標題還是動作名的文字

  const startSession = (dt, title) => {
    const y = dt.y ?? inferYear(dt.m, dt.d, now);
    ses = {
      date: `${y}-${pad(dt.m)}-${pad(dt.d)}T${pad(dt.hh)}:${pad(dt.mm)}`,
      title: title || '', link: null, exercises: [], warnings: [],
    };
    out.push(ses);
    ex = null;
  };
  const ensureSession = () => {
    if (!ses) {
      ses = { date: null, title: '', link: null, exercises: [], warnings: ['找不到日期'] };
      out.push(ses);
    }
  };

  for (const raw of lines) {
    const line = raw.replace(/　/g, ' ').trim();
    if (!line) continue;

    const link = line.match(/https?:\/\/\S*strong\.app\/\S*/i);
    if (link) { if (ses) ses.link = link[0]; pending = null; continue; }

    // 1. Strong 原文的組數行
    const lab = line.match(SET_LABEL_RE);
    if (lab) {
      const sets = parseSetGroups(lab[2]);
      if (sets) {
        ensureSession();
        if (pending) { ex = { name: pending, sets: [] }; ses.exercises.push(ex); pending = null; }
        if (!ex) { ses.warnings.push(`組數沒有對應的動作：${line}`); continue; }
        if (WARMUP_LABEL_RE.test(lab[1])) { ses.warnings.push(`略過熱身組：${ex.name} ${lab[2]}`); continue; }
        ex.sets.push(...sets);
        continue;
      }
    }

    // 2. 「名稱: 組群」一行（簡寫與全形冒號）。右邊要有「×」或「自重」才算，
    //    否則「晚上8:30」這種時間會被當成「名稱: 56 下」。
    const colon = line.replace(/^[-•*]\s*/, '').match(/^(.+?)\s*[:：]\s*(.+)$/);
    const addExerciseLine = () => {
      const sets = parseSetGroups(colon[2]);
      if (!sets) return false;
      ensureSession();
      if (pending) { ses.warnings.push(`略過無法判斷的行：${pending}`); pending = null; }
      ex = null;
      ses.exercises.push({ name: colon[1].trim(), sets });
      return true;
    };
    if (colon && /[×xX*]|自重/.test(colon[2]) && addExerciseLine()) continue;

    // 3. 日期行＝新場次
    const dt = findDate(line);
    if (dt) {
      startSession(dt, dt.rest || pending || '');
      pending = null;
      continue;
    }

    // 2b. 右邊只有次數的「名稱: 10, 10, 10」（自重動作可能這樣寫）
    if (colon && addExerciseLine()) continue;

    // 4. 單獨一行文字：可能是下一場的標題，也可能是 Strong 原文的動作名
    if (pending && ses) ses.warnings.push(`略過無法判斷的行：${pending}`);
    pending = line.replace(/^[-•*]\s*/, '');
    ex = null;
  }
  for (const s of out) {
    s.exercises = s.exercises.filter(e => e.sets.length);
  }
  return out.filter(s => s.exercises.length);
}

// ---- 對應到課表 ----

export function normName(s) {
  return String(s || '').toLowerCase().replace(/[\s　]+/g, '').replace(/[（]/g, '(').replace(/[）]/g, ')');
}

export function findRoutine(title, program) {
  const n = normName(title);
  if (!n) return null;
  for (const r of program.routines) {
    const names = [r.id, r.base, ...(r.aliases || [])].map(normName);
    if (names.includes(n)) return r;
  }
  // 「胸 A｜Bench」這種 App 自己的名稱：只比對「｜」前面
  const head = normName(String(title).split(/[｜|]/)[0]);
  return program.routines.find(r => normName(r.base) === head) || null;
}

export function findExercise(name, program) {
  const n = normName(name);
  for (const [id, e] of Object.entries(program.exercises)) {
    if ([id, e.name, e.short, ...(e.aliases || [])].map(normName).includes(n)) return id;
  }
  return null;
}

const LB = 0.45359237;
export function convert(w, from, to) {
  if (from === to || !w) return w;
  const kg = from === 'lb' ? w * LB : w;
  const v = to === 'lb' ? kg / LB : kg;
  return Math.round(v * 100) / 100;
}

/**
 * 把 parseWorkouts 的結果對應到課表，轉成 App 存的場次格式。
 * 對不上的課表或動作不丟掉：routineId 為 null、exId 為 null，並寫進 warnings 讓使用者確認。
 */
export function mapToProgram(parsed, program, source = 'import') {
  return parsed.map(p => {
    const routine = findRoutine(p.title, program);
    const warnings = [...p.warnings];
    if (!routine) warnings.push(`對不上課表：「${p.title.trim()}」`);
    const exercises = p.exercises.map(e => {
      const exId = findExercise(e.name, program);
      if (!exId) warnings.push(`對不上動作：「${e.name}」`);
      // CSV 沒有單位（unit: null）：對得上的動作用設定的單位，對不上的留 null＝單位未知
      const unit = exId ? program.exercises[exId].unit : (e.sets[0]?.unit || null);
      const sets = e.sets.map(s => {
        if (s.mode !== 'bodyweight' && s.unit && unit && s.unit !== unit) {
          warnings.push(`${e.name}：${s.w} ${s.unit} 換算成 ${unit}`);
          return { w: convert(s.w, s.unit, unit), r: s.r };
        }
        return { w: s.mode === 'bodyweight' ? 0 : s.w, r: s.r };
      });
      return { exId, name: e.name, unit, sets };
    });
    return {
      id: `imp-${p.date}-${routine?.id || normName(p.title)}`,
      routineId: routine?.id || null,
      title: p.title.trim(),
      start: p.date,
      end: null,
      durationMin: p.durationMin ?? null,
      source,
      link: p.link,
      exercises,
      warnings,
    };
  });
}
