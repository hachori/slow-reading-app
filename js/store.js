// 모든 기록은 이 기기의 IndexedDB에만 저장한다.
const DB = 'slow-reading';
let db;

export function open() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore('kv');
    req.onsuccess = () => { db = req.result; resolve(); };
    req.onerror = () => reject(req.error);
  });
}

function run(mode, fn) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('kv', mode);
    const req = fn(tx.objectStore('kv'));
    tx.oncomplete = () => resolve(req?.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

export const get = (key) => run('readonly', (s) => s.get(key));
export const put = (key, value) => run('readwrite', (s) => { s.put(value, key); });
export const del = (key) => run('readwrite', (s) => { s.delete(key); });
export const list = (prefix) => run('readonly', (s) => s.getAll(IDBKeyRange.bound(prefix, prefix + '\uffff')));
export const putAll = (entries) => run('readwrite', (s) => { for (const [k, v] of entries) s.put(v, k); });
