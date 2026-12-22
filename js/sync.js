// 雲端同步（Firestore，匿名登入）。手機上的 IndexedDB 仍是主體：沒網路照樣記，連上再補傳。
//
// 雲端結構（一位使用者一份）：
//   users/{uid}                 { program, settings, appVersion, updatedAt }
//   users/{uid}/sessions/{id}   一場訓練，欄位跟本機 sessions 一樣（另加 updatedAt）
//   users/{uid}/reviews/{id}    電腦端排程的 AI 檢討（tools/ai_review.py 寫；id＝場次 id）。App 只下載，
//                               存在 kv 'reviews'（不上傳）；加組、減組卡的套用／略過記在 program.aiAdd，跟著 program 上傳
// 安全規則見 firestore.rules：只有自己的 uid 讀寫得到。電腦上的排程用服務帳戶金鑰讀（不受規則限制）。
//
// 上傳佇列存在 kv 'syncQueue'：{ s: { 場次id: 1 上傳｜0 刪除 }, kv: { program: 1, settings: 1 }, full }
//   full＝整包對一次（第一次同步、換了帳號、從備份還原）：本機全部上傳，雲端多出來的刪掉。
//   上傳中的那批（inflight）傳成功才從磁碟拿掉：訊號差時會卡很久，這時 App 被關掉，下次開還要補傳。
// Firebase SDK 用到才從 CDN 載（不進 Service Worker 快取）；載不到（離線）就等下次。
// 唯一的下載是 reviews：開 App、回到前景時抓（最多 5 分鐘一次），抓到就通知畫面（onReviews）。

import { FIREBASE_CONFIG } from './firebase-config.js';
import { VERSION } from './version.js';
import * as store from './store.js';

const CDN = 'https://www.gstatic.com/firebasejs/13.5.1';
const BATCH = 400;   // Firestore 一批最多 500 筆寫入

const state = { status: 'idle', uid: null, pending: 0, last: null, error: null };
const listeners = [];
const revListeners = [];
let revAt = 0;
let fb = null;            // { db, F（firestore 函式）, uid }
let queue = { s: {}, kv: {}, full: false };
let inflight = null;      // 正在上傳的那批
let loadP = null, flushing = false, again = false, timer = null, starting = null;

export const syncState = () => ({ ...state });
export const onSyncChange = fn => listeners.push(fn);
export const onReviews = fn => revListeners.push(fn);

const countPending = q => Object.keys(q.s).length + Object.keys(q.kv).length;
// 上傳中＋新排進來的（同一筆以新的為準）
const allQueued = () => (inflight
  ? { s: { ...inflight.s, ...queue.s }, kv: { ...inflight.kv, ...queue.kv }, full: inflight.full || queue.full }
  : queue);
function emit(patch) {
  const q = allQueued();
  Object.assign(state, patch, { pending: q.full ? Math.max(1, countPending(q)) : countPending(q) });
  for (const f of listeners) { try { f(syncState()); } catch (e) { console.warn(e); } }
}

// 先讀回上次沒傳完的佇列，之後才改佇列（否則開 App 時的變動會把舊佇列蓋掉）
const loadQueue = () => (loadP ||= store.kvGet('syncQueue').then(q => {
  if (q) queue = { s: { ...(q.s || {}) }, kv: { ...(q.kv || {}) }, full: !!q.full };
}));
const saveQueue = () => store.kvSet('syncQueue', allQueued());

/** 本機有變動（store.js 呼叫）：排進佇列，稍等一下再上傳（連續改動合併成一次）。 */
async function mark(ch) {
  await loadQueue();
  if (ch.del) for (const id of ch.del) queue.s[id] = 0;
  if (ch.put) for (const id of ch.put) queue.s[id] = 1;
  if (ch.kv) queue.kv[ch.kv] = 1;
  if (ch.full) queue.full = true;
  await saveQueue();
  emit({});
  schedule(1500);
}
store.onChange(mark);

function schedule(ms) {
  clearTimeout(timer);
  timer = setTimeout(() => flush(), ms);
}

// Firestore 不收 undefined；JSON 來回一次順便去掉函式、NaN 之類
const clean = x => JSON.parse(JSON.stringify(x ?? null));
const docId = id => String(id).replace(/\//g, '%2F');

async function start() {
  if (fb) return fb;
  if (!navigator.onLine) throw new Error('offline');
  const [A, Au, F] = await Promise.all([
    import(`${CDN}/firebase-app.js`), import(`${CDN}/firebase-auth.js`), import(`${CDN}/firebase-firestore.js`),
  ]);
  const app = A.initializeApp(FIREBASE_CONFIG);
  const auth = Au.getAuth(app);
  await auth.authStateReady();
  if (!auth.currentUser) await Au.signInAnonymously(auth);
  const uid = auth.currentUser.uid;
  const db = F.getFirestore(app);
  // 換了帳號（第一次同步，或本機資料被清過重新登入）→ 這次整包對一次；成功後才記下 uid
  const meta = (await store.kvGet('syncMeta')) || {};
  fb = { db, F, uid, fresh: meta.uid !== uid };
  emit({ uid, last: meta.uid === uid ? meta.last || null : null });
  return fb;
}

/** 開 App 時呼叫：登入並把佇列傳完。失敗不擋 App。 */
export async function initSync() {
  await loadQueue();
  emit({});
  window.addEventListener('online', () => schedule(500));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && countPending(queue)) flush();
    if (document.visibilityState === 'visible') fetchReviews();
  });
  await flush();
  return fetchReviews();
}

/** 下載 AI 檢討（最近 30 場的）。force＝不管 5 分鐘間隔。失敗不擋 App。 */
export async function fetchReviews(force = false) {
  if (!force && Date.now() - revAt < 5 * 60000) return;
  if (!navigator.onLine) return;
  revAt = Date.now();
  try {
    starting ||= start().finally(() => { starting = null; });
    const { db, F, uid } = fb || await starting;
    const snap = await F.getDocs(F.query(F.collection(db, 'users', uid, 'reviews'), F.orderBy('sessionStart', 'desc'), F.limit(30)));
    const list = [];
    snap.forEach(d => {
      const x = d.data();
      list.push({ ...clean({ ...x, createdAt: null }), id: d.id, createdAt: x.createdAt?.toDate?.().toISOString() || null });
    });
    await store.kvSet('reviews', list);
    for (const f of revListeners) { try { f(list); } catch (e) { console.warn(e); } }
  } catch (e) {
    revAt = 0;
    console.warn('reviews', e);
  }
}

/** 立即同步（設定頁按鈕）；force＝整包對一次。 */
export async function syncNow(force = false) {
  await loadQueue();
  if (force) { queue.full = true; await saveQueue(); }
  return flush();
}

async function commitOps(ops) {
  const { db, F } = fb;
  for (let i = 0; i < ops.length; i += BATCH) {
    const b = F.writeBatch(db);
    for (const op of ops.slice(i, i + BATCH)) op.del ? b.delete(op.ref) : b.set(op.ref, op.data);
    await b.commit();
  }
}

async function flush() {
  if (flushing) { again = true; return; }
  await loadQueue();
  if (fb && !fb.fresh && !queue.full && !countPending(queue)) { emit({ status: 'ok' }); return; }   // 還沒登入過的話照樣登入一次，才知道要不要整包對
  if (!navigator.onLine) { emit({ status: 'offline' }); return; }
  flushing = true;
  const taken = inflight = queue;
  queue = { s: {}, kv: {}, full: false };
  try {
    emit({ status: 'syncing', error: null });
    starting ||= start().finally(() => { starting = null; });
    await starting;
    if (fb.fresh) taken.full = true;
    const { db, F, uid } = fb;
    const user = F.doc(db, 'users', uid);
    const sref = id => F.doc(db, 'users', uid, 'sessions', docId(id));
    const now = F.serverTimestamp();
    const ops = [];
    const userDoc = async () => ({ ref: user, data: { program: clean(await store.kvGet('program')), settings: clean(await store.kvGet('settings')), appVersion: VERSION, updatedAt: now } });
    if (taken.full) {
      const [local, remote] = await Promise.all([store.allSessions(), F.getDocs(F.collection(db, 'users', uid, 'sessions'))]);
      const keep = new Set(local.map(s => docId(s.id)));
      ops.push(await userDoc());
      for (const s of local) ops.push({ ref: sref(s.id), data: { ...clean(s), updatedAt: now } });
      remote.forEach(d => { if (!keep.has(d.id)) ops.push({ ref: d.ref, del: true }); });
    } else {
      if (Object.keys(taken.kv).length) ops.push(await userDoc());
      for (const [id, put] of Object.entries(taken.s)) {
        const s = put ? await store.getSession(id) : null;
        ops.push(s ? { ref: sref(id), data: { ...clean(s), updatedAt: now } } : { ref: sref(id), del: true });
      }
    }
    await commitOps(ops);
    const last = new Date().toISOString();
    await store.kvSet('syncMeta', { uid, last });
    fb.fresh = false;
    inflight = null;
    await saveQueue();
    emit({ status: 'ok', last });
  } catch (e) {
    // 傳失敗：拿出來的放回佇列（期間新排進來的優先）
    if (inflight) { queue = allQueued(); inflight = null; }
    await saveQueue().catch(err => console.warn('sync queue', err));
    const offline = e.message === 'offline' || !navigator.onLine;
    emit({ status: offline ? 'offline' : 'error', error: offline ? null : (e.code || e.message || String(e)) });
    if (!offline) schedule(60000);   // 其他錯誤一分鐘後再試
  } finally {
    flushing = false;
    if (again) { again = false; schedule(300); }
  }
}
