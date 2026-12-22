// 預設課表與動作設定。來源：fitness/增重計畫.md（雙重漸進）＋企劃「規則試算」那張表。
// 這裡只是「第一次開 App 的預設值」；使用者在 App 裡改過的值存在 IndexedDB，不回寫這個檔。
//
// 動作欄位
//   name     App 裡顯示的名稱（沿用 Strong 的英文名，匯入時好對應）
//   short    課表名稱「｜」後面用的短名
//   aliases  匯入 Strong 文字時可對到這個動作的其他寫法（不分大小寫、忽略空白）
//   unit     'kg' | 'lb'
//   step     最小加重級距（同單位）。null＝還不知道，App 第一次要加重時問一次再記住
//   kind     'weighted'（一般）| 'added'（負重，如引體記 +10）| 'bodyweight'（自重）
//   rest     組間休息秒數預設
//
// 課表裡每個動作再帶 sets（組數）與 repMax（次數上限），以及 warmup：
//   'full'   每場第一個動作：50%×8、70%×5、85%×3
//   'single' 同場換到還沒練到的部位：選配一組 50%×8
//   省略     不提示

export const EXERCISES = {
  bench:         { name: 'Bench Press (Barbell)',            short: 'Bench',        unit: 'kg', step: 2.5,  kind: 'weighted', rest: 180, aliases: ['Bench Press'] },
  inclineCP:     { name: 'Incline Chest Press (Machine)',    short: 'Incline CP',   unit: 'lb', step: null, kind: 'weighted', rest: 120 },
  chestPress:    { name: 'Chest Press (Machine)',            short: 'Chest Press',  unit: 'lb', step: 5,    kind: 'weighted', rest: 120 },
  lateralRaise:  { name: 'Lateral Raise (Cable)',            short: 'Lateral Raise',unit: 'kg', step: null, kind: 'weighted', rest: 90 },
  tricepsExt:    { name: 'Triceps Extension (Cable)',        short: 'Triceps Ext',  unit: 'kg', step: null, kind: 'weighted', rest: 90 },
  kneeRaise:     { name: "Knee Raise (Captain's Chair)",     short: 'Knee Raise',   unit: 'kg', step: null, kind: 'bodyweight', rest: 90, aliases: ['Knee Raise'] },

  pullUp:        { name: 'Pull Up',                          short: 'Pull Up',      unit: 'kg', step: 2,    kind: 'added',    rest: 150, aliases: ['Pull Up (Weighted)', 'Weighted Pull Up'] },
  seatedRow:     { name: 'Seated Row (Cable)',               short: 'Seated Row',   unit: 'kg', step: null, kind: 'weighted', rest: 120 },
  latPulldown:   { name: 'Lat Pulldown (Machine)',           short: 'Lat Pulldown', unit: 'lb', step: 5,    kind: 'weighted', rest: 120 },
  curl:          { name: 'Bicep Curl (Barbell)',             short: 'Curl',         unit: 'lb', step: null, kind: 'weighted', rest: 90 },
  reverseFly:    { name: 'Reverse Fly (Dumbbell)',           short: 'Reverse Fly',  unit: 'lb', step: 5,    kind: 'weighted', rest: 90 },

  rdl:           { name: 'Romanian Deadlift (Barbell)',      short: 'RDL',          unit: 'kg', step: 2.5,  kind: 'weighted', rest: 180, aliases: ['Romanian Deadlift'] },
  hackSquat:     { name: 'Hack Squat',                       short: 'Hack Squat',   unit: 'kg', step: 2.5,  kind: 'weighted', rest: 150, aliases: ['Hack Squat (Machine)'] },
  hipThrust:     { name: 'Hip Thrust (Barbell)',             short: 'Hip Thrust',   unit: 'kg', step: 2.5,  kind: 'weighted', rest: 150, aliases: ['Hip Thrust'] },
  legExt:        { name: 'Leg Extension (Machine)',          short: 'Leg Ext',      unit: 'kg', step: null, kind: 'weighted', rest: 90 },
  hipAdductor:   { name: 'Hip Adductor (Machine)',           short: 'Hip Adductor', unit: 'kg', step: null, kind: 'weighted', rest: 90 },

  ohp:           { name: 'Overhead Press (Barbell)',         short: 'OHP',          unit: 'kg', step: 2.5,  kind: 'weighted', rest: 180, aliases: ['Overhead Press'] },
  shoulderPress: { name: 'Shoulder Press (Machine)',         short: 'Shoulder Press', unit: 'lb', step: 5,  kind: 'weighted', rest: 120 },
  pushdown:      { name: 'Triceps Pushdown (Cable - Straight Bar)', short: 'Pushdown', unit: 'kg', step: null, kind: 'weighted', rest: 90, aliases: ['Triceps Pushdown'] },
  cableCrunch:   { name: 'Cable Crunch',                     short: 'Cable Crunch', unit: 'kg', step: null, kind: 'weighted', rest: 90 },

  pendlay:       { name: 'Pendlay Row (Barbell)',            short: 'Pendlay Row',  unit: 'kg', step: 2.5,  kind: 'weighted', rest: 180, aliases: ['Pendlay Row'] },
  facePull:      { name: 'Face Pull (Cable)',                short: 'Face Pull',    unit: 'kg', step: null, kind: 'weighted', rest: 90 },

  bulgarian:     { name: 'Bulgarian Split Squat',            short: 'Bulgarian',    unit: 'lb', step: 5,    kind: 'weighted', rest: 120, aliases: ['Bulgarian Split Squat (Dumbbell)'] },
  romanChair:    { name: '羅馬椅挺身',                        short: '羅馬椅',        unit: 'lb', step: null, kind: 'weighted', rest: 90, aliases: ['Back Extension', 'Back Extension (Weighted)'] },
  lyingLegCurl:  { name: 'Lying Leg Curl (Machine)',         short: 'Leg Curl',     unit: 'kg', step: null, kind: 'weighted', rest: 90 },
  hipAbductor:   { name: 'Hip Abductor (Machine)',           short: 'Hip Abductor', unit: 'kg', step: null, kind: 'weighted', rest: 90 },
};

// 課表順序＝輪替順序（練 3 休 1，六個課表一輪）。
// title 由 App 自動產生：`${base}｜${前 mainCount 個動作的 short 用＋連起來}`；
// titleEx 可直接指定用哪幾個動作（腿 B 照企劃是 Bulgarian＋Hip Thrust，不是前兩個）。
// aliases：匯入時對得上的舊名／Strong 上的名稱。
export const ROUTINES = [
  { id: 'chestA', base: '胸 A', mainCount: 1, aliases: ['胸A', '110 胸 A 5x5', '110 胸 A'], items: [
    { ex: 'bench',        sets: 5, repMax: 10, warmup: 'full' },
    { ex: 'inclineCP',    sets: 4, repMax: 12 },
    { ex: 'chestPress',   sets: 4, repMax: 10 },
    { ex: 'lateralRaise', sets: 4, repMax: 12 },
    { ex: 'tricepsExt',   sets: 4, repMax: 12 },
    { ex: 'kneeRaise',    sets: 4, repMax: 10 },   // 自重動作上限 4×10（2026-12-22 使用者定：本來就做 10 下）
  ]},
  { id: 'backA', base: '背 A', mainCount: 1, aliases: ['背A', '137.5 硬舉 A 5x5', '137.5 硬舉 A'], items: [
    { ex: 'pullUp',       sets: 4, repMax: 10, warmup: 'full' },
    { ex: 'seatedRow',    sets: 4, repMax: 12 },
    { ex: 'latPulldown',  sets: 4, repMax: 10 },
    { ex: 'curl',         sets: 4, repMax: 12 },
    { ex: 'reverseFly',   sets: 4, repMax: 12 },
  ]},
  { id: 'legA', base: '腿 A', mainCount: 2, aliases: ['腿A', '腿 A 4/4/4'], items: [
    { ex: 'rdl',          sets: 4, repMax: 10, warmup: 'full' },
    { ex: 'hackSquat',    sets: 4, repMax: 10, warmup: 'single' },
    { ex: 'hipThrust',    sets: 4, repMax: 10 },
    { ex: 'legExt',       sets: 4, repMax: 12 },
    { ex: 'hipAdductor',  sets: 4, repMax: 12 },
  ]},
  { id: 'chestB', base: '胸 B', mainCount: 1, aliases: ['胸B', '胸 8x5', '胸（肩）', '胸(肩)'], items: [
    { ex: 'ohp',          sets: 5, repMax: 10, warmup: 'full' },
    { ex: 'chestPress',   sets: 4, repMax: 10 },
    { ex: 'shoulderPress',sets: 4, repMax: 10 },
    { ex: 'lateralRaise', sets: 4, repMax: 12 },
    { ex: 'pushdown',     sets: 4, repMax: 12 },
    { ex: 'cableCrunch',  sets: 4, repMax: 12 },
  ]},
  { id: 'backB', base: '背 B', mainCount: 1, aliases: ['背B', '背 8x5', '背'], items: [
    { ex: 'pendlay',      sets: 5, repMax: 10, warmup: 'full' },
    { ex: 'pullUp',       sets: 4, repMax: 10 },
    { ex: 'seatedRow',    sets: 4, repMax: 12 },
    { ex: 'facePull',     sets: 4, repMax: 12 },
    { ex: 'curl',         sets: 4, repMax: 12 },
  ]},
  { id: 'legB', base: '腿 B', mainCount: 2, titleEx: ['bulgarian', 'hipThrust'], aliases: ['腿B', '腿 8x5'], items: [
    { ex: 'bulgarian',    sets: 4, repMax: 12, warmup: 'full' },
    { ex: 'romanChair',   sets: 4, repMax: 12 },
    { ex: 'hipThrust',    sets: 4, repMax: 12 },   // 腿 B 的 Hip Thrust 上限 4×12（企劃標「待確認」）
    { ex: 'legExt',       sets: 4, repMax: 12 },
    { ex: 'lyingLegCurl', sets: 4, repMax: 12 },
    { ex: 'hipAbductor',  sets: 4, repMax: 12 },
  ]},
];

export function routineTitle(routine, exercises = EXERCISES) {
  const ids = routine.titleEx || routine.items.slice(0, routine.mainCount).map(i => i.ex);
  return `${routine.base}｜${ids.map(id => exercises[id]?.short || id).join('＋')}`;
}

export function defaultProgram() {
  return JSON.parse(JSON.stringify({ exercises: EXERCISES, routines: ROUTINES }));
}
