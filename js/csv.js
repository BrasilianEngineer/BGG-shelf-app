// Import a BoardGameGeek collection export (collection page ›
// "Download board games"). Works without an API token. The export has
// weight, rank, ratings, player counts and the community's best /
// recommended counts, but no box art, themes, mechanics or description:
// those arrive with the next API sync, which upgrades these games in place.
import { db, settings } from './store.js';

// RFC 4180: quoted fields, "" escapes, commas and newlines inside quotes.
export function parseCsv(text) {
  const rows = [];
  let row = [], field = '', quoted = false;
  text = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.length > 1 || row[0] !== '') rows.push(row);
  return rows;
}

const int = (v) => { const n = parseInt(v, 10); return Number.isFinite(n) ? n : null; };
const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : null; };
const positive = (n) => (n && n > 0 ? n : null);   // the export uses 0 for "none"
const list = (v) => (v || '').split(',').map((s) => int(s.trim())).filter((n) => n > 0);

export function gamesFromCsv(text, { ownedOnly = true, includeExpansions = false } = {}) {
  const rows = parseCsv(text);
  if (rows.length < 1) throw new Error('The file is empty.');
  const head = rows[0].map((h) => h.trim().toLowerCase());
  const col = Object.fromEntries(head.map((h, i) => [h, i]));
  if (!('objectid' in col) || !('objectname' in col)) {
    throw new Error('This doesn’t look like a BoardGameGeek collection export. On your BGG collection page, use “Download board games”.');
  }
  const get = (r, name) => (name in col ? (r[col[name]] ?? '').trim() : '');
  const statusMap = { own: 'Owned', prevowned: 'Previously owned', fortrade: 'For trade', want: 'Want', wanttoplay: 'Want to play', wanttobuy: 'Want to buy', wishlist: 'Wishlist', preordered: 'Pre-ordered' };

  const games = new Map();
  let skipped = 0, skippedExpansions = 0;
  for (const r of rows.slice(1)) {
    const id = int(get(r, 'objectid'));
    if (!id) continue;
    const isExpansion = get(r, 'itemtype') === 'expansion';
    if (ownedOnly && get(r, 'own') !== '1') { skipped++; continue; }
    if (isExpansion && !includeExpansions) { skipped++; skippedExpansions++; continue; }
    if (games.has(id)) continue;            // the same game owned twice

    const name = get(r, 'objectname') || get(r, 'originalname') || `#${id}`;
    const min = positive(int(get(r, 'minplayers'))), max = positive(int(get(r, 'maxplayers')));
    const best = list(get(r, 'bggbestplayers'));
    // The export's "recommended" list includes the best counts.
    const rec = list(get(r, 'bggrecplayers')).filter((n) => !best.includes(n));
    const voted = best.length + rec.length > 0;
    const notRec = [];
    if (voted && min && max) for (let n = min; n <= Math.min(max, 12); n++) if (!best.includes(n) && !rec.includes(n)) notRec.push(n);

    games.set(id, {
      id,
      name,
      collName: name,
      sortName: name.replace(/^(the|a|an)\s+/i, ''),
      subtype: isExpansion ? 'boardgameexpansion' : 'boardgame',
      year: positive(int(get(r, 'yearpublished'))),
      minPlayers: min, maxPlayers: max,
      playTime: positive(int(get(r, 'playingtime'))),
      minPlayTime: positive(int(get(r, 'minplaytime'))),
      maxPlayTime: positive(int(get(r, 'maxplaytime'))),
      minAge: positive(int(get(r, 'bggrecagerange'))),
      weight: positive(num(get(r, 'avgweight'))),
      rank: positive(int(get(r, 'rank'))),
      avgRating: positive(num(get(r, 'average'))),
      geekRating: positive(num(get(r, 'baverage'))),
      myRating: positive(num(get(r, 'rating'))),
      numPlays: int(get(r, 'numplays')) ?? 0,
      status: Object.keys(statusMap).filter((k) => get(r, k) === '1').map((k) => statusMap[k]),
      playerPoll: { votes: voted ? 1 : 0, best, rec, notRec },
      languageDependence: get(r, 'bgglanguagedependence') || null,
    });
  }
  const all = [...games.values()];
  linkExpansionsByName(all);
  return { games: all, skipped, skippedExpansions };
}

// The export doesn't say which game an expansion belongs to, so match names:
// "7 Wonders: Leaders" belongs to "7 Wonders" (the longest base name that
// starts the expansion's name and is followed by ":", "–", "-" or "(").
// The next API sync replaces this guess with BGG's own links.
export function linkExpansionsByName(games) {
  const norm = (s) => (s || '').toLowerCase().replace(/\s+/g, ' ').trim();
  const bases = games.filter((g) => g.subtype !== 'boardgameexpansion')
    .map((g) => ({ id: g.id, name: norm(g.name) }))
    .sort((a, b) => b.name.length - a.name.length);
  for (const g of games) {
    if (g.subtype !== 'boardgameexpansion') continue;
    const name = norm(g.name);
    const base = bases.find((b) => b.name && name.startsWith(b.name) && /^\s*[:–—\-(]/.test(name.slice(b.name.length)));
    g.baseIds = base ? [base.id] : [];
  }
  return games;
}

// Replace the local collection with the export's games. Games already
// fetched from the API keep their box art, themes, mechanics and description.
export async function importCsv(file) {
  const text = await file.text();
  const { games, skipped, skippedExpansions } = gamesFromCsv(text, settings.get());
  if (!games.length) {
    throw new Error(skipped
      ? 'No games matched your settings. If this export lists games you don’t own, turn off “Owned games only” and import again.'
      : 'No games found in this file.');
  }
  const existing = new Map((await db.allGames()).map((g) => [g.id, g]));
  const keep = new Set(games.map((g) => g.id));
  const removed = [...existing.keys()].filter((id) => !keep.has(id));
  if (removed.length) await db.deleteGames(removed);

  let added = 0, updated = 0;
  await db.putGames(games.map((g) => {
    const old = existing.get(g.id);
    if (!old) { added++; return { ...g, categories: [], mechanics: [], source: 'csv' }; }
    updated++;
    const fromApi = !!old.detailsAt;
    return {
      ...old, ...g,
      // The API's poll has the vote detail; keep it if we have it.
      playerPoll: fromApi ? old.playerPoll : g.playerPoll,
      name: fromApi ? old.name : g.name,
      sortName: fromApi ? old.sortName : g.sortName,
      // BGG's own expansion links beat the export's name match.
      baseIds: fromApi && old.baseIds?.length ? old.baseIds : g.baseIds,
      source: fromApi ? old.source : 'csv',
    };
  }));
  await db.setMeta('lastSync', { at: Date.now(), source: 'csv', count: games.length });
  const expansions = games.filter((g) => g.subtype === 'boardgameexpansion').length;
  return { added, updated, removed: removed.length, total: games.length - expansions, expansions, skippedExpansions };
}
