// 資料儲存：文字資料放 localStorage，照片放 IndexedDB

const P = 'tk.'; // localStorage 前綴，所有功能共用

export const ls = {
  get(key, fallback) {
    try {
      const v = localStorage.getItem(P + key);
      return v == null ? fallback : JSON.parse(v);
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(P + key, JSON.stringify(value));
      return true;
    } catch (e) {
      console.warn('localStorage 寫入失敗', e);
      return false;
    }
  },
  del(key) {
    localStorage.removeItem(P + key);
  },
};

let seq = 0;
export const uid = (prefix = '') => prefix + Date.now().toString(36) + (seq++).toString(36) + Math.random().toString(36).slice(2, 6);

// ---- IndexedDB（照片） ----
let dbp;
function db() {
  dbp ||= new Promise((resolve, reject) => {
    const req = indexedDB.open('travel-kit', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('photos');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

async function tx(mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction('photos', mode);
    const req = fn(t.objectStore('photos'));
    t.oncomplete = () => resolve(req?.result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

export const photos = {
  async get(key) {
    try {
      return (await tx('readonly', (s) => s.get(key))) || [];
    } catch {
      return [];
    }
  },
  set: (key, blobs) => tx('readwrite', (s) => s.put(blobs, key)).catch((e) => console.warn(e)),
  del: (key) => tx('readwrite', (s) => s.delete(key)).catch(() => {}),
  clear: () => tx('readwrite', (s) => s.clear()).catch(() => {}),
};
