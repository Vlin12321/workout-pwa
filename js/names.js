// 動作中文名：英文名照 Strong 的「動作 (器材)」，中文＝器材＋動作，例如 Bench Press (Barbell) → 槓鈴臥推。
// 用拆開的對照表組出來，Strong 舊紀錄裡的動作只要動作名查得到也有中文。查不到就回 null（畫面顯示英文）。
// 名稱本來就是中文的（自己建的動作）也回 null。

const BASE = {
  'Ab Wheel': '健腹輪', 'Arnold Press': '阿諾肩推', 'Around the World': '環繞飛鳥', 'Back Extension': '背伸展',
  'Belt Squat': '腰帶深蹲', 'Bench Dip': '板凳撐體', 'Bench Press': '臥推', 'Bench Press - Close Grip': '窄握臥推',
  'Bent Over One Arm Row': '單臂俯身划船', 'Bent Over Row': '俯身划船', 'Bicep Curl': '二頭彎舉', 'Box Jump': '跳箱',
  'Bulgarian Split Squat': '保加利亞分腿蹲', 'Burpee': '波比跳', 'Cable Crossover': '繩索夾胸', 'Cable Crunch': '繩索捲腹',
  'Cable Pull Through': '繩索後拉髖伸', 'Calf Press on Leg Press': '腿推機提踵', 'Calf Raise': '提踵', 'Chest Dip': '雙槓撐體（胸）',
  'Chest Fly': '夾胸飛鳥', 'Chest Press': '胸推', 'Chest Supported Row': '胸托划船', 'Chin Up': '反手引體向上',
  'Clean and Jerk': '挺舉', 'Close Grip Bench Press': '窄握臥推', 'Concentration Curl': '集中彎舉', 'Crunch': '捲腹',
  'Dead Bug': '死蟲式', 'Deadlift': '硬舉', 'Decline Bench Press': '下斜臥推', 'Decline Chest Press': '下斜胸推',
  'Decline Crunch': '下斜捲腹', 'Decline Push Up': '下斜伏地挺身', 'EZ Bar Curl': 'EZ 槓彎舉', 'Face Pull': '面拉',
  'Farmers Walk': '農夫走路', 'Floor Press': '地板臥推', 'Front Raise': '前平舉', 'Front Squat': '前蹲舉',
  'Glute Bridge': '臀橋', 'Glute Kickback': '臀部後踢', 'Goblet Squat': '高腳杯深蹲', 'Good Morning': '早安式',
  'Hack Squat': '哈克深蹲', 'Hammer Curl': '錘式彎舉', 'Handstand Push Up': '倒立伏地挺身', 'Hang Clean': '懸垂上膊',
  'Hanging Knee Raise': '懸吊抬膝', 'Hanging Leg Raise': '懸吊抬腿', 'Hip Abductor': '髖外展', 'Hip Adductor': '髖內收',
  'Hip Thrust': '臀推', 'Incline Bench Press': '上斜臥推', 'Incline Chest Fly': '上斜飛鳥', 'Incline Chest Press': '上斜胸推',
  'Incline Curl': '上斜彎舉', 'Incline Push Up': '上斜伏地挺身', 'Incline Row': '上斜划船', 'Inverted Row': '反式划船',
  'Iso-Lateral Row': '分動式划船', 'Jump Squat': '跳躍深蹲', 'Kettlebell Swing': '壺鈴擺盪', 'Knee Raise': '抬膝',
  'Landmine Press': '地雷管推舉', 'Lat Pulldown': '滑輪下拉', 'Lat Pulldown - Close Grip': '窄握滑輪下拉', 'Lateral Raise': '側平舉',
  'Leg Extension': '腿伸展', 'Leg Press': '腿推', 'Leg Raise': '抬腿', 'Low Cable Fly': '低位繩索飛鳥', 'Lunge': '弓箭步',
  'Lying Leg Curl': '俯臥腿彎舉', 'Mountain Climber': '登山者', 'Nordic Hamstring Curl': '北歐腿彎舉', 'Overhead Press': '站姿肩推',
  'Overhead Triceps Extension': '過頭三頭伸展', 'Pendlay Row': '潘德雷划船', 'Pendulum Squat': '鐘擺深蹲', 'Pistol Squat': '單腳深蹲',
  'Power Clean': '爆發上膊', 'Preacher Curl': '牧師椅彎舉', 'Pull Up': '引體向上', 'Pullover': '仰臥拉舉', 'Push Press': '借力推舉',
  'Push Up': '伏地挺身', 'Rack Pull': '架上硬舉', 'Reverse Curl': '反握彎舉', 'Reverse Fly': '反向飛鳥', 'Reverse Lunge': '後跨弓箭步',
  'Romanian Deadlift': '羅馬尼亞硬舉', 'Russian Twist': '俄羅斯轉體', 'Seated Calf Raise': '坐姿提踵', 'Seated Leg Curl': '坐姿腿彎舉',
  'Seated Row': '坐姿划船', 'Shoulder Press': '肩推', 'Shrug': '聳肩', 'Sissy Squat': '西斯深蹲', 'Sit Up': '仰臥起坐',
  'Skullcrusher': '仰臥三頭伸展', 'Snatch': '抓舉', 'Spoto Press': '懸停臥推', 'Squat': '深蹲', 'Standing Calf Raise': '站姿提踵',
  'Standing Leg Curl': '站姿腿彎舉', 'Step-up': '登階', 'Stiff Leg Deadlift': '直腿硬舉', 'Straight Arm Pulldown': '直臂下壓',
  'Sumo Deadlift': '相撲硬舉', 'Superman': '超人式', 'T Bar Row': 'T 槓划船', 'Thruster': '火箭推', 'Torso Rotation': '轉體',
  'Triceps Dip': '三頭撐體', 'Triceps Extension': '三頭伸展', 'Triceps Kickback': '三頭後踢', 'Triceps Pushdown': '三頭下壓',
  'Upright Row': '直立划船', 'Walking Lunge': '行進弓箭步', 'Wood Chop': '伐木', 'Wrist Curl': '腕彎舉',
};

// 器材：[放前面, 放後面]
const EQ = {
  'Barbell': ['槓鈴', ''], 'Dumbbell': ['啞鈴', ''], 'Machine': ['機械', ''], 'Cable': ['繩索', ''],
  'Cable - Rope': ['繩索', '（繩把）'], 'Cable - Straight Bar': ['繩索', '（直槓）'], 'Kettlebell': ['壺鈴', ''],
  'Plate': ['槓片', ''], 'Smith Machine': ['史密斯', ''], 'Trap Bar': ['六角槓', ''], 'Weighted': ['負重', ''],
  "Captain's Chair": ['提膝架', ''],
};

const HAS_CJK = /[㐀-鿿]/;

/** @returns {string|null} */
export function zhName(name) {
  const n = String(name || '').trim();
  if (!n || HAS_CJK.test(n)) return null;
  const m = n.match(/^(.*?)\s*\((.*)\)$/);
  const base = BASE[m ? m[1] : n];
  if (!base) return null;
  if (!m) return base;
  const eq = EQ[m[2]];
  if (!eq) return `${base}（${m[2]}）`;
  // 動作名已經帶器材的（繩索捲腹）不重複
  return (base.startsWith(eq[0]) ? '' : eq[0]) + base + eq[1];
}
