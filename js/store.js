// IndexedDB：兩個 store
//   kv        program（課表與動作設定）、settings、draft（進行中的訓練）、
//             snapshot（本機快照：練完、改紀錄、刪紀錄、還原之前各存一份，設定頁可以還原回去）
//   sessions  每場訓練，keyPath id
// 資料一開始就按「一位使用者一份」：雲端（Firestore）放在 users/{uid}/ 底下，結構相同（見 sync.js）。
//
// iPhone 把 App 放到背景一陣子後，資料庫連線可能被系統切斷（之後每次存取都丟錯誤）：
// 失敗時丟掉舊連線、重開再試一次；還是不行就丟 StorageError，由 app.js 顯示提示。

const DB_NAME = 'workout-pwa';
const DB_VER = 1;
let dbp = null;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
      if (!db.objectStoreNames.contains('sessions')) db.createObjectStore('sessions', { keyPath: 'id' });
    };
    const mine = () => dbp === p;
    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => { if (mine()) dbp = null; };                       // 被系統切斷：下次重開
      db.onversionchange = () => { db.close(); if (mine()) dbp = null; };   // 讓別的分頁可以升級或刪除
      resolve(db);
    };
    req.onerror = () => reject(req.error);
  });
  const p = dbp;
  p.catch(() => { if (dbp === p) dbp = null; });   // 開不起來不要把失敗記住
  return dbp;
}

export class StorageError extends Error {
  constructor(cause) { super(cause?.message || String(cause || '')); this.name = 'StorageError'; this.cause = cause; }
}

/** 用連線做一件事；失敗就重開連線再試一次（讀、put、delete 重做都不會有副作用）。 */
async function withDb(fn) {
  try { return await fn(await open()); } catch (e) {
    if (e?.name === 'DataCloneError') throw new StorageError(e);   // 資料本身存不進去，重試沒用
    console.warn('IndexedDB 重開連線再試', e);
    const old = dbp;
    dbp = null;
    old?.then(db => db.close()).catch(() => {});
    try { return await fn(await open()); } catch (e2) { throw new StorageError(e2); }
  }
}

/** 一個交易寫完（可以跨 store）；中途失敗整個不算。fn 收 t.objectStore。 */
const write = (stores, fn) => withDb(db => new Promise((resolve, reject) => {
  const t = db.transaction(stores, 'readwrite');
  t.oncomplete = () => resolve();
  t.onerror = () => reject(t.error);
  t.onabort = () => reject(t.error || new Error('交易中斷'));
  try { fn(name => t.objectStore(name)); } catch (e) { try { t.abort(); } catch { /* 已經結束 */ } reject(e); }
}));
const read = (store, fn) => withDb(db => new Promise((resolve, reject) => {
  const r = fn(db.transaction(store).objectStore(store));
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error);
}));

export const kvGet = key => read('kv', s => s.get(key));
// 雲端同步的掛鉤（sync.js 註冊）：場次、課表、設定有變動就通知，由它排進上傳佇列。draft、snapshot 不上傳。
let changeHook = null;
export const onChange = fn => { changeHook = fn; };
const SYNC_KV = new Set(['program', 'settings']);
const notify = ch => { try { changeHook?.(ch); } catch (e) { console.warn('sync hook', e); } };

export const kvSet = (key, val) => write(['kv'], st => { st('kv').put(val, key); }).then(() => { if (SYNC_KV.has(key)) notify({ kv: key }); });
export const kvDel = key => write(['kv'], st => { st('kv').delete(key); });

export const allSessions = () => read('sessions', s => s.getAll());
export const getSession = id => read('sessions', s => s.get(id));
/** 寫入場次；del 是同時要刪掉的場次 id（CSV 版換掉文字版），同一個交易。 */
export const putSessions = (list, del = []) => write(['sessions'], st => {
  for (const id of del) st('sessions').delete(id);
  for (const x of list) st('sessions').put(x);
}).then(() => { notify({ del, put: list.map(x => x.id) }); });
export const deleteSession = id => write(['sessions'], st => { st('sessions').delete(id); }).then(() => { notify({ del: [id] }); });

/** 整包匯出（備份用）。 */
export async function exportAll() {
  const [program, settings, sessions] = await Promise.all([kvGet('program'), kvGet('settings'), allSessions()]);
  return { app: 'workout-pwa', exportedAt: new Date().toISOString(), program, settings, sessions };
}

/**
 * 從備份還原：場次以 id 合併（同 id 覆蓋），課表與設定整個換掉。一個交易寫完，中途失敗什麼都不變。
 * @param plan   engine/backup.js planRestore 檢查過的內容
 * @param before 還原前的整包資料，存成本機快照（還原錯了可以再還原回去）
 */
export async function importAll(plan, before) {
  await write(['kv', 'sessions'], st => {
    if (before) st('kv').put(before, 'snapshot');
    if (plan.program) st('kv').put(plan.program, 'program');
    if (plan.settings) st('kv').put(plan.settings, 'settings');
    for (const s of plan.sessions) st('sessions').put(s);
  });
  notify({ full: true });   // 還原後整包對一次雲端（多的刪、少的補）
}

/** 請求永久儲存，降低 iOS 清掉本機資料的機會。回傳目前狀態。 */
export async function persist() {
  if (!navigator.storage?.persist) return 'unsupported';
  if (await navigator.storage.persisted()) return 'granted';
  return (await navigator.storage.persist()) ? 'granted' : 'denied';
}
