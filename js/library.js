// 內建動作庫：換動作、新增動作時可以選。只有名稱、部位、類別（自己整理的常見動作，不含圖片）。
// 名稱沿用 Strong 的英文命名習慣「動作 (器材)」，匯入 Strong 紀錄時才對得上。
// 有氧、計時類（跑步、平板支撐）不收：App 只記重量×次數。
// 輔助類（Assisted，重量越輕越難）也不收：雙重漸進的「加重」方向會相反。
//
// 每行：名稱|部位|類別
//   部位 core arms back chest legs shoulders full
//   類別 barbell dumbbell machine cable wbw（負重自體，記 +kg）bw（自身體重，只記次數）other（壺鈴、槓片等）

export const PARTS = { core: '核心', arms: '手臂', back: '背', chest: '胸', legs: '腿', shoulders: '肩', full: '全身', other: '其他' };
export const CATS = { barbell: '槓鈴', dumbbell: '啞鈴', machine: '機械', cable: '繩索', wbw: '負重自體', bw: '自身體重', other: '其他' };

/** 類別 → 新增動作時預設的記錄方式 */
export const kindOfCat = cat => (cat === 'wbw' ? 'added' : cat === 'bw' ? 'bodyweight' : 'weighted');

const RAW = `
Ab Wheel|core|bw
Cable Crunch|core|cable
Crunch|core|bw
Crunch (Machine)|core|machine
Decline Crunch|core|bw
Dead Bug|core|bw
Hanging Knee Raise|core|bw
Hanging Leg Raise|core|bw
Knee Raise (Captain's Chair)|core|bw
Leg Raise|core|bw
Mountain Climber|core|bw
Russian Twist|core|bw
Sit Up|core|bw
Torso Rotation (Machine)|core|machine
Wood Chop (Cable)|core|cable
Bench Dip|arms|bw
Bicep Curl (Barbell)|arms|barbell
Bicep Curl (Cable)|arms|cable
Bicep Curl (Dumbbell)|arms|dumbbell
Bicep Curl (Machine)|arms|machine
Close Grip Bench Press (Barbell)|arms|barbell
Concentration Curl (Dumbbell)|arms|dumbbell
EZ Bar Curl|arms|barbell
Hammer Curl (Cable)|arms|cable
Hammer Curl (Dumbbell)|arms|dumbbell
Incline Curl (Dumbbell)|arms|dumbbell
Overhead Triceps Extension (Cable)|arms|cable
Preacher Curl (Barbell)|arms|barbell
Preacher Curl (Dumbbell)|arms|dumbbell
Preacher Curl (Machine)|arms|machine
Reverse Curl (Barbell)|arms|barbell
Skullcrusher (Barbell)|arms|barbell
Skullcrusher (Dumbbell)|arms|dumbbell
Triceps Dip|arms|wbw
Triceps Extension (Cable)|arms|cable
Triceps Extension (Dumbbell)|arms|dumbbell
Triceps Extension (Machine)|arms|machine
Triceps Kickback (Dumbbell)|arms|dumbbell
Triceps Pushdown (Cable - Rope)|arms|cable
Triceps Pushdown (Cable - Straight Bar)|arms|cable
Wrist Curl (Barbell)|arms|barbell
Back Extension|back|bw
Back Extension (Machine)|back|machine
Back Extension (Weighted)|back|other
Bent Over One Arm Row (Dumbbell)|back|dumbbell
Bent Over Row (Barbell)|back|barbell
Bent Over Row (Dumbbell)|back|dumbbell
Chest Supported Row (Dumbbell)|back|dumbbell
Chin Up|back|wbw
Deadlift (Barbell)|back|barbell
Deadlift (Dumbbell)|back|dumbbell
Deadlift (Trap Bar)|back|barbell
Good Morning (Barbell)|back|barbell
Inverted Row|back|bw
Iso-Lateral Row (Machine)|back|machine
Lat Pulldown (Cable)|back|cable
Lat Pulldown (Machine)|back|machine
Lat Pulldown - Close Grip (Cable)|back|cable
Pendlay Row (Barbell)|back|barbell
Pull Up|back|wbw
Rack Pull (Barbell)|back|barbell
Seated Row (Cable)|back|cable
Seated Row (Machine)|back|machine
Shrug (Barbell)|back|barbell
Shrug (Dumbbell)|back|dumbbell
Shrug (Machine)|back|machine
Straight Arm Pulldown (Cable)|back|cable
Superman|back|bw
T Bar Row|back|barbell
Around the World|chest|dumbbell
Bench Press (Barbell)|chest|barbell
Bench Press (Dumbbell)|chest|dumbbell
Bench Press (Smith Machine)|chest|machine
Cable Crossover|chest|cable
Chest Dip|chest|wbw
Chest Fly (Dumbbell)|chest|dumbbell
Chest Fly (Machine)|chest|machine
Chest Press (Machine)|chest|machine
Decline Bench Press (Barbell)|chest|barbell
Decline Bench Press (Dumbbell)|chest|dumbbell
Decline Chest Press (Machine)|chest|machine
Floor Press (Barbell)|chest|barbell
Incline Bench Press (Barbell)|chest|barbell
Incline Bench Press (Dumbbell)|chest|dumbbell
Incline Bench Press (Smith Machine)|chest|machine
Incline Chest Fly (Dumbbell)|chest|dumbbell
Incline Chest Press (Machine)|chest|machine
Low Cable Fly|chest|cable
Pullover (Dumbbell)|chest|dumbbell
Push Up|chest|bw
Decline Push Up|chest|bw
Incline Push Up|chest|bw
Belt Squat (Machine)|legs|machine
Box Jump|legs|bw
Bulgarian Split Squat|legs|dumbbell
Cable Pull Through|legs|cable
Calf Press on Leg Press|legs|machine
Calf Raise (Dumbbell)|legs|dumbbell
Front Squat (Barbell)|legs|barbell
Glute Bridge|legs|bw
Glute Kickback (Cable)|legs|cable
Glute Kickback (Machine)|legs|machine
Goblet Squat|legs|dumbbell
Hack Squat|legs|machine
Hip Abductor (Machine)|legs|machine
Hip Adductor (Machine)|legs|machine
Hip Thrust (Barbell)|legs|barbell
Hip Thrust (Machine)|legs|machine
Jump Squat|legs|bw
Leg Extension (Machine)|legs|machine
Leg Press|legs|machine
Lunge (Barbell)|legs|barbell
Lunge (Dumbbell)|legs|dumbbell
Lying Leg Curl (Machine)|legs|machine
Nordic Hamstring Curl|legs|bw
Pendulum Squat (Machine)|legs|machine
Pistol Squat|legs|bw
Reverse Lunge (Dumbbell)|legs|dumbbell
Romanian Deadlift (Barbell)|legs|barbell
Romanian Deadlift (Dumbbell)|legs|dumbbell
Seated Calf Raise (Machine)|legs|machine
Seated Leg Curl (Machine)|legs|machine
Sissy Squat|legs|bw
Squat (Barbell)|legs|barbell
Squat (Smith Machine)|legs|machine
Standing Calf Raise (Machine)|legs|machine
Standing Leg Curl (Machine)|legs|machine
Step-up (Dumbbell)|legs|dumbbell
Stiff Leg Deadlift (Barbell)|legs|barbell
Sumo Deadlift (Barbell)|legs|barbell
Walking Lunge (Dumbbell)|legs|dumbbell
Arnold Press (Dumbbell)|shoulders|dumbbell
Face Pull (Cable)|shoulders|cable
Front Raise (Cable)|shoulders|cable
Front Raise (Dumbbell)|shoulders|dumbbell
Front Raise (Plate)|shoulders|other
Handstand Push Up|shoulders|bw
Landmine Press|shoulders|barbell
Lateral Raise (Cable)|shoulders|cable
Lateral Raise (Dumbbell)|shoulders|dumbbell
Lateral Raise (Machine)|shoulders|machine
Overhead Press (Barbell)|shoulders|barbell
Overhead Press (Dumbbell)|shoulders|dumbbell
Overhead Press (Smith Machine)|shoulders|machine
Push Press|shoulders|barbell
Reverse Fly (Cable)|shoulders|cable
Reverse Fly (Dumbbell)|shoulders|dumbbell
Reverse Fly (Machine)|shoulders|machine
Shoulder Press (Machine)|shoulders|machine
Upright Row (Barbell)|shoulders|barbell
Upright Row (Cable)|shoulders|cable
Burpee|full|bw
Clean and Jerk|full|barbell
Farmers Walk|full|dumbbell
Hang Clean|full|barbell
Kettlebell Swing|full|other
Power Clean|full|barbell
Snatch|full|barbell
Thruster (Barbell)|full|barbell
`;

export const LIBRARY = RAW.trim().split('\n').map(l => {
  const [name, part, cat] = l.split('|');
  return { name, part, cat };
});
