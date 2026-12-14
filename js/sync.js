// Sync: collection list -> game details (batched) -> downsized box art.
import { fetchCollection, fetchThings, BggError } from './bgg.js';
import { db, settings } from './store.js';

const IMAGE_WIDTH = 600;
const listeners = new Set();
let status = { running: false, phase: '', done: 0, total: 0, message: '', error: '' };
let controller = null;

export const syncStatus = () => status;
export const onSyncChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
function update(patch) { status = { ...status, ...patch }; listeners.forEach((fn) => fn(status)); }

export function cancelSync() { controller?.abort(); }

export async function runSync() {
  if (status.running) return;
  const { username, token, ownedOnly, includeExpansions } = settings.get();
  if (!username || !token) { update({ error: 'Enter your BGG username and API token first.' }); return; }

  controller = new AbortController();
  const { signal } = controller;
  const onWait = (message) => update({ message });
  update({ running: true, phase: 'collection', done: 0, total: 0, message: 'Fetching your collection…', error: '' });

  try {
    const items = await fetchCollection({ username, token, ownedOnly, includeExpansions, signal, onWait });
    if (!items.length) throw new BggError(`No games found for “${username}”. Check the username and that the collection is public.`, 'empty');

    // Drop games that left the collection; keep existing data for the rest
    // so the grid stays usable while details refresh.
    const existing = new Map((await db.allGames()).map((g) => [g.id, g]));
    const keep = new Set(items.map((i) => i.id));
    const gone = [...existing.keys()].filter((id) => !keep.has(id));
    if (gone.length) await db.deleteGames(gone);
    await db.putGames(items.map((i) => ({ ...existing.get(i.id), ...i, name: existing.get(i.id)?.name ?? i.collName })));
    update({ phase: 'details', total: items.length, message: 'Fetching game details…' });

    const byId = new Map(items.map((i) => [i.id, i]));
    await fetchThings(items.map((i) => i.id), {
      token, signal, onWait,
      onBatch: async (things, done, total) => {
        const now = Date.now();
        await db.putGames(things.filter((t) => byId.has(t.id)).map((t) => {
          const c = byId.get(t.id);
          // The collection's image is the user's chosen version; prefer it.
          return { ...c, ...t, image: c.image || t.image, thumbnail: c.thumbnail || t.thumbnail, detailsAt: now };
        }));
        update({ done, total, message: 'Fetching game details…' });
      },
    });

    await db.setMeta('lastSync', { at: Date.now(), username, count: items.length });
    await cacheImages(signal);
    update({ running: false, phase: 'done', message: '', done: 0, total: 0 });
  } catch (e) {
    const aborted = e.name === 'AbortError';
    update({ running: false, phase: aborted ? 'cancelled' : 'error', message: '', error: aborted ? '' : (e.message || String(e)) });
  } finally {
    controller = null;
  }
}

// Store a downsized copy of each box image so the grid works offline and
// stays light. If the image host doesn't allow it, the service worker's
// runtime cache keeps the original images instead.
async function cacheImages(signal) {
  const games = await db.allGames();
  const have = await db.allImageKeys();
  const todo = games.filter((g) => g.image && have.get(g.id) !== g.image);
  if (!todo.length) return;
  update({ phase: 'images', done: 0, total: todo.length, message: 'Saving box art for offline use…' });
  let done = 0, failures = 0;
  const worker = async () => {
    while (todo.length) {
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
      const g = todo.shift();
      try {
        const blob = await downsize(g.image, signal);
        await db.putImage({ id: g.id, src: g.image, blob });
        // The downsized copy replaces any full-size original cached earlier.
        globalThis.caches?.open('game-shelf-images').then((c) => c.delete(g.image)).catch(() => {});
      } catch (e) {
        if (e.name === 'AbortError') throw e;
        failures++;
        warmCache(g.image);
      }
      update({ done: ++done });
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  if (failures) console.info(`Box art: ${failures} image(s) kept as originals in the browser cache.`);
}

async function downsize(url, signal) {
  const res = await fetch(url, { mode: 'cors', signal });
  if (!res.ok) throw new Error('image ' + res.status);
  const bitmap = await createImageBitmap(await res.blob());
  const scale = Math.min(1, IMAGE_WIDTH / bitmap.width);
  const w = Math.round(bitmap.width * scale), h = Math.round(bitmap.height * scale);
  const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
  canvas.getContext('2d').drawImage(bitmap, 0, 0, w, h);
  bitmap.close?.();
  return canvas.convertToBlob
    ? canvas.convertToBlob({ type: 'image/webp', quality: 0.8 })
    : new Promise((r) => canvas.toBlob(r, 'image/webp', 0.8));
}

function warmCache(url) {
  // An opaque request is enough for the service worker to cache it.
  fetch(url, { mode: 'no-cors' }).catch(() => {});
}
