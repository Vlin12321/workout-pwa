// IndexedDB：兩個 store
//   kv        program（課表與動作設定）、settings、draft（進行中的訓練）、snapshot（最近一次完成時的 JSON 備份）
//   sessions  每場訓練，keyPath id
// 資料一開始就按「一位使用者一份」：之後接 Firestore 時整包放在 users/{uid}/ 底下，不必改結構。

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
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

function tx(store, mode, fn) {
  return open().then(db => new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let result;
    Promise.resolve(fn(s)).then(r => { result = r; });
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  }));
}

const req2p = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export const kvGet = key => open().then(db => req2p(db.transaction('kv').objectStore('kv').get(key)));
export const kvSet = (key, val) => tx('kv', 'readwrite', s => { s.put(val, key); });
export const kvDel = key => tx('kv', 'readwrite', s => { s.delete(key); });

export const allSessions = () => open().then(db => req2p(db.transaction('sessions').objectStore('sessions').getAll()));
export const putSessions = list => tx('sessions', 'readwrite', s => { for (const x of list) s.put(x); });
export const deleteSession = id => tx('sessions', 'readwrite', s => { s.delete(id); });

/** 整包匯出（備份用）。 */
export async function exportAll() {
  const [program, settings, sessions] = await Promise.all([kvGet('program'), kvGet('settings'), allSessions()]);
  return { app: 'workout-pwa', exportedAt: new Date().toISOString(), program, settings, sessions };
}

/** 從備份還原：場次以 id 合併（同 id 覆蓋），課表與設定整個換掉。 */
export async function importAll(data) {
  if (!data || data.app !== 'workout-pwa' || !Array.isArray(data.sessions)) throw new Error('不是這個 App 的備份檔');
  if (data.program) await kvSet('program', data.program);
  if (data.settings) await kvSet('settings', data.settings);
  await putSessions(data.sessions);
  return data.sessions.length;
}

/** 請求永久儲存，降低 iOS 清掉本機資料的機會。回傳目前狀態。 */
export async function persist() {
  if (!navigator.storage?.persist) return 'unsupported';
  if (await navigator.storage.persisted()) return 'granted';
  return (await navigator.storage.persist()) ? 'granted' : 'denied';
}
