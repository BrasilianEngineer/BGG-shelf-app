// Local persistence.
// - IndexedDB "game-shelf": games, downsized box-art blobs, sync metadata.
// - localStorage: account settings (username, token), view preferences and
//   per-game "primary" overrides. Settings live only on this device.

const DB_NAME = 'game-shelf';
const DB_VERSION = 1;
let dbPromise;

function openDb() {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('games')) db.createObjectStore('games', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('images')) db.createObjectStore('images', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'key' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function tx(storeNames, mode, fn) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction(storeNames, mode);
    const stores = [].concat(storeNames).map((n) => t.objectStore(n));
    let result;
    Promise.resolve(fn(...stores)).then((r) => { result = r; }, reject);
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

const reqP = (r) => new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });

export const db = {
  allGames: () => tx('games', 'readonly', (s) => reqP(s.getAll())),
  putGames: (games) => tx('games', 'readwrite', (s) => { games.forEach((g) => s.put(g)); }),
  deleteGames: (ids) => tx(['games', 'images'], 'readwrite', (g, i) => { ids.forEach((id) => { g.delete(id); i.delete(id); }); }),
  getImage: (id) => tx('images', 'readonly', (s) => reqP(s.get(id))),
  allImageKeys: () => tx('images', 'readonly', (s) => reqP(s.getAll())).then((rows) => new Map(rows.map((r) => [r.id, r.src]))),
  putImage: (row) => tx('images', 'readwrite', (s) => { s.put(row); }),
  allImages: () => tx('images', 'readonly', (s) => reqP(s.getAll())),
  getMeta: (key) => tx('meta', 'readonly', (s) => reqP(s.get(key))).then((r) => r?.value),
  setMeta: (key, value) => tx('meta', 'readwrite', (s) => { s.put({ key, value }); }),
  async clear() {
    await tx(['games', 'images', 'meta'], 'readwrite', (a, b, c) => { a.clear(); b.clear(); c.clear(); });
    if ('caches' in window) await caches.delete('game-shelf-images');
  },
};

// ---------- localStorage ----------
const LS = {
  get(key, fallback) {
    try { const v = localStorage.getItem('gs.' + key); return v == null ? fallback : JSON.parse(v); } catch { return fallback; }
  },
  set(key, value) { localStorage.setItem('gs.' + key, JSON.stringify(value)); },
  remove(key) { localStorage.removeItem('gs.' + key); },
};

export const settings = {
  get: () => ({ username: '', token: '', ownedOnly: true, includeExpansions: false, ...LS.get('settings', {}) }),
  set: (patch) => LS.set('settings', { ...settings.get(), ...patch }),
  forget: () => LS.remove('settings'),
};

export const prefs = {
  defaults: () => ({ sort: 'name', asc: true, mode: 'best', players: [], themes: [], mechs: [], search: '' }),
  get: () => ({ ...prefs.defaults(), ...LS.get('prefs', {}) }),
  set: (p) => LS.set('prefs', p),
};

// Per-game choice of which category / mechanic counts as "primary".
export const overrides = {
  all: () => LS.get('overrides', {}),
  set(id, patch) {
    const all = overrides.all();
    all[id] = { ...all[id], ...patch };
    LS.set('overrides', all);
  },
};

export async function storageEstimate() {
  if (!navigator.storage?.estimate) return null;
  const { usage } = await navigator.storage.estimate();
  return usage;
}
