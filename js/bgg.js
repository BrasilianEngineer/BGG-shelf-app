// BoardGameGeek XML API2 client.
// Requests are authenticated with the user's own application token
// ("Authorization: Bearer <token>"), entered on the Sync screen.

const API = 'https://boardgamegeek.com/xmlapi2';
const THING_BATCH = 20;          // BGG caps /thing at 20 ids per request
const THING_SPACING_MS = 2500;   // pause between /thing requests
const MAX_ATTEMPTS = 8;

export class BggError extends Error {
  constructor(message, kind) { super(message); this.kind = kind; }
}

const sleep = (ms, signal) => new Promise((resolve, reject) => {
  const t = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); reject(new DOMException('Aborted', 'AbortError')); }, { once: true });
});

async function request(path, { token, signal, onWait }) {
  let delay = 3000;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    let res;
    try {
      res = await fetch(API + path, {
        headers: { Authorization: 'Bearer ' + token },
        signal,
      });
    } catch (e) {
      if (e.name === 'AbortError') throw e;
      // Error responses (such as 401) may come back without CORS headers,
      // which the browser reports as a plain network failure.
      if (!navigator.onLine) throw new BggError('You appear to be offline.', 'offline');
      throw new BggError('Could not reach BoardGameGeek, or it rejected the request. Check your API token and connection, then try again.', 'network');
    }
    if (res.status === 200) return parseXml(await res.text());
    if (res.status === 202) {           // collection request queued on BGG's side
      onWait?.('BGG is preparing your collection…');
      await sleep(delay, signal); delay = Math.min(delay * 1.5, 15000);
      continue;
    }
    if (res.status === 429 || res.status >= 500) {
      onWait?.('BGG is busy, retrying…');
      await sleep(delay * 2, signal); delay = Math.min(delay * 2, 30000);
      continue;
    }
    if (res.status === 401 || res.status === 403) {
      throw new BggError('BoardGameGeek rejected the API token. Check your username and token, then try again.', 'auth');
    }
    throw new BggError(`BoardGameGeek answered with an error (${res.status}).`, 'http');
  }
  throw new BggError('BoardGameGeek did not respond in time. Try again in a few minutes.', 'timeout');
}

function parseXml(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.querySelector('parsererror')) throw new BggError('BoardGameGeek sent data the app could not read.', 'parse');
  const err = doc.querySelector('errors > error > message, error > message');
  if (err && !doc.querySelector('item')) throw new BggError(err.textContent.trim(), 'api');
  return doc;
}

// ---------- helpers ----------
const attr = (el, sel, name = 'value') => el.querySelector(sel)?.getAttribute(name) ?? null;
const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : null; };
const int = (v) => { const n = parseInt(v, 10); return Number.isFinite(n) ? n : null; };
const text = (el, sel) => el.querySelector(sel)?.textContent?.trim() ?? null;

// BGG descriptions are entity-encoded twice in places (&amp;#10; etc).
function decodeEntities(s) {
  if (!s) return '';
  const doc = new DOMParser().parseFromString('<!doctype html><body>' + s.replace(/</g, '&lt;'), 'text/html');
  return doc.body.textContent;
}

// ---------- collection ----------
// BGG's collection labels expansions as subtype "boardgame" unless they're
// asked for on their own, so base games and expansions are two requests.
export async function fetchCollection({ username, token, ownedOnly = true, includeExpansions = false, signal, onWait }) {
  const ask = async (subtype) => {
    const params = new URLSearchParams({ username, stats: '1' });
    if (ownedOnly) params.set('own', '1');
    if (subtype === 'boardgame') params.set('excludesubtype', 'boardgameexpansion');
    else params.set('subtype', subtype);
    return parseCollection(await request('/collection?' + params, { token, signal, onWait }), subtype);
  };
  const games = await ask('boardgame');
  if (!includeExpansions) return games;
  const ids = new Set(games.map((g) => g.id));
  return [...games, ...(await ask('boardgameexpansion')).filter((g) => !ids.has(g.id))];
}

function parseCollection(doc, subtype) {
  const seen = new Map();
  for (const item of doc.querySelectorAll('items > item')) {
    const id = int(item.getAttribute('objectid'));
    if (!id || seen.has(id)) continue;   // a game owned twice appears twice
    const nameEl = item.querySelector('name');
    const name = nameEl?.textContent?.trim() ?? `#${id}`;
    const sortIndex = int(nameEl?.getAttribute('sortindex')) || 1;
    const rating = num(attr(item, 'stats > rating'));
    seen.set(id, {
      id,
      subtype,
      collName: name,
      sortName: name.slice(sortIndex - 1),
      year: int(text(item, 'yearpublished')),
      image: text(item, 'image'),
      thumbnail: text(item, 'thumbnail'),
      numPlays: int(text(item, 'numplays')) ?? 0,
      myRating: rating,
      status: statusOf(item.querySelector('status')),
    });
  }
  return [...seen.values()];
}

function statusOf(el) {
  if (!el) return [];
  const map = { own: 'Owned', prevowned: 'Previously owned', fortrade: 'For trade', want: 'Want', wanttoplay: 'Want to play', wanttobuy: 'Want to buy', wishlist: 'Wishlist', preordered: 'Pre-ordered' };
  return Object.keys(map).filter((k) => el.getAttribute(k) === '1').map((k) => map[k]);
}

// ---------- things ----------
export async function fetchThings(ids, { token, signal, onWait, onBatch }) {
  const out = [];
  for (let i = 0; i < ids.length; i += THING_BATCH) {
    if (i > 0) await sleep(THING_SPACING_MS, signal);
    const batch = ids.slice(i, i + THING_BATCH);
    const doc = await request('/thing?' + new URLSearchParams({ id: batch.join(','), stats: '1' }), { token, signal, onWait });
    const games = [...doc.querySelectorAll('items > item')].map(parseThing);
    out.push(...games);
    await onBatch?.(games, Math.min(i + THING_BATCH, ids.length), ids.length);
  }
  return out;
}

export function parseThing(item) {
  const links = (type) => [...item.querySelectorAll(`link[type="${type}"]`)]
    .filter((l) => l.getAttribute('inbound') !== 'true')
    .map((l) => ({ id: int(l.getAttribute('id')), name: l.getAttribute('value') }));
  const ranks = [...item.querySelectorAll('statistics ratings ranks rank')].map((r) => ({
    name: r.getAttribute('name'),
    label: (r.getAttribute('friendlyname') || r.getAttribute('name') || '').replace(/ Rank$/, '').replace(/^Board Game$/, 'Overall'),
    type: r.getAttribute('type'),
    value: int(r.getAttribute('value')),   // "Not Ranked" -> null
  }));
  // An expansion's inbound "boardgameexpansion" links name the games it expands.
  const isExpansion = item.getAttribute('type') === 'boardgameexpansion';
  const baseIds = isExpansion
    ? [...item.querySelectorAll('link[type="boardgameexpansion"][inbound="true"]')].map((l) => int(l.getAttribute('id'))).filter(Boolean)
    : [];
  const overall = ranks.find((r) => r.type === 'subtype' && r.value)?.value ?? null;
  const weight = num(attr(item, 'statistics ratings averageweight'));
  const min = int(attr(item, 'minplayers')), max = int(attr(item, 'maxplayers'));
  return {
    id: int(item.getAttribute('id')),
    type: item.getAttribute('type'),
    subtype: isExpansion ? 'boardgameexpansion' : 'boardgame',
    baseIds,
    name: attr(item, 'name[type="primary"]') ?? attr(item, 'name'),
    year: int(attr(item, 'yearpublished')) || null,
    image: text(item, 'image'),
    thumbnail: text(item, 'thumbnail'),
    description: decodeEntities(text(item, 'description')),
    minPlayers: min, maxPlayers: max,
    playTime: int(attr(item, 'playingtime')), minPlayTime: int(attr(item, 'minplaytime')), maxPlayTime: int(attr(item, 'maxplaytime')),
    minAge: int(attr(item, 'minage')),
    categories: links('boardgamecategory'),
    mechanics: links('boardgamemechanic'),
    designers: links('boardgamedesigner').map((l) => l.name),
    publishers: links('boardgamepublisher').map((l) => l.name),
    avgRating: num(attr(item, 'statistics ratings average')),
    geekRating: num(attr(item, 'statistics ratings bayesaverage')) || null,
    usersRated: int(attr(item, 'statistics ratings usersrated')),
    weight: weight || null,                // 0 means "no votes"
    rank: overall,
    ranks: ranks.filter((r) => r.value),
    playerPoll: parsePlayerPoll(item, min, max),
  };
}

// Turn the "suggested_numplayers" community poll into best / recommended lists.
export function parsePlayerPoll(item, min, max) {
  const poll = item.querySelector('poll[name="suggested_numplayers"]');
  const counts = [];
  let totalVotes = 0;
  for (const res of poll?.querySelectorAll('results') ?? []) {
    const label = res.getAttribute('numplayers') || '';
    if (label.endsWith('+')) continue;     // "N+" means more than the box supports
    const n = int(label); if (!n) continue;
    const v = (name) => int(res.querySelector(`result[value="${name}"]`)?.getAttribute('numvotes')) ?? 0;
    const best = v('Best'), rec = v('Recommended'), not = v('Not Recommended');
    totalVotes += best + rec + not;
    counts.push({ n, best, rec, not });
  }
  const result = { votes: totalVotes, best: [], rec: [], notRec: [] };
  if (!totalVotes) return result;
  for (const c of counts) {
    const total = c.best + c.rec + c.not;
    if (!total) continue;
    if (c.best + c.rec <= c.not) result.notRec.push(c.n);
    else if (c.best >= c.rec) result.best.push(c.n);
    else result.rec.push(c.n);
  }
  // Every game has at least one "best" count: the one with the most Best votes.
  if (!result.best.length && counts.length) {
    const top = counts.reduce((a, b) => (b.best > a.best ? b : a));
    if (top.best > 0 && !result.notRec.includes(top.n)) {
      result.best.push(top.n);
      result.rec = result.rec.filter((n) => n !== top.n);
    }
  }
  return result;
}
