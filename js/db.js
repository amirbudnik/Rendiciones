// Almacenamiento local en IndexedDB (las fotos se guardan como Blob).
const DB_NAME = 'rendiciones';
const DB_VERSION = 1;
let dbPromise;

function open() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('expenses')) db.createObjectStore('expenses', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('reports')) db.createObjectStore('reports', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('settings')) db.createObjectStore('settings');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

async function tx(store, mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let result;
    Promise.resolve(fn(s)).then(r => { result = r; });
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

const req2p = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

// Almacenamiento local (navegador). Misma interfaz que cloud.js.
export const localDb = {
  mode: 'local',
  all: store => tx(store, 'readonly', s => req2p(s.getAll())),
  get: (store, key) => tx(store, 'readonly', s => req2p(s.get(key))),
  put: (store, value, key) => tx(store, 'readwrite', s => { key === undefined ? s.put(value) : s.put(value, key); }).then(() => value),
  putMany: (store, values) => tx(store, 'readwrite', s => { values.forEach(v => s.put(v)); }).then(() => values),
  del: (store, key) => tx(store, 'readwrite', s => { s.delete(key); }),
  clear: store => tx(store, 'readwrite', s => { s.clear(); }),
  // Fotos: en local la foto es un Blob dentro del propio gasto.
  photoBlob: async e => e.photo || null,
  photoSrc: () => null,
  dropPhoto: async () => {},
};
