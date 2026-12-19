import { db, settings, prefs as prefStore, overrides, storageEstimate } from './store.js';
import { runSync, cancelSync, syncStatus, onSyncChange } from './sync.js';
import { importCsv } from './csv.js';

const $app = document.getElementById('app');
const state = {
  games: [],               // everything stored, expansions included
  shelf: [],               // what the grid shows: base games, plus expansions whose base isn't in the collection
  expansionsOf: new Map(), // base game id -> its expansions in the collection
  imageUrls: new Map(),     // game id -> object URL of the cached, downsized box art
  prefs: prefStore.get(),
  lastSync: null,
  gridScroll: 0,
  descOpen: false,
  installPrompt: null,
  navDepth: 0,
  importMsg: null,         // { ok, text } after a CSV import
};

// ---------- utilities ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icon = {
  sync: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 0 1-15.5 6.2L3 16"/><path d="M3 21v-5h5"/><path d="M3 12a9 9 0 0 1 15.5-6.2L21 8"/><path d="M21 3v5h-5"/></svg>',
  search: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
  sort: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M7 4v16M7 20l-3-3M7 20l3-3"/><path d="M17 20V4M17 4l-3 3M17 4l3 3"/></svg>',
  filter: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M4 6h16M7 12h10M10 18h4"/></svg>',
  x: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  back: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>',
  ext: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6"/><path d="M20 4 10 14"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>',
  up: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"/></svg>',
  down: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14M5 12l7 7 7-7"/></svg>',
  eye: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>',
};

function weightBand(w) {
  if (w == null) return { label: 'Unrated', color: '#3A3F4B' };
  if (w < 2) return { label: 'Light', color: 'var(--w-light)' };
  if (w < 3) return { label: 'Medium-light', color: 'var(--w-medlight)' };
  if (w < 4) return { label: 'Medium-heavy', color: 'var(--w-medheavy)' };
  return { label: 'Heavy', color: 'var(--w-heavy)' };
}
const fmtW = (w) => (w == null ? '—' : w.toFixed(2));
function playerRange(g) {
  const { minPlayers: a, maxPlayers: b } = g;
  if (!a && !b) return '';
  return a === b || !b ? `${a}` : `${a}–${b}`;
}
function rangeText(list) {
  if (!list.length) return '';
  const s = [...list].sort((x, y) => x - y), parts = [];
  for (let i = 0; i < s.length; i++) {
    let j = i; while (j + 1 < s.length && s[j + 1] === s[j] + 1) j++;
    parts.push(i === j ? `${s[i]}` : `${s[i]}–${s[j]}`); i = j;
  }
  return parts.join(', ');
}
function timeText(g) {
  const a = g.minPlayTime, b = g.maxPlayTime;
  if (a && b && a !== b) return `${a}–${b} min`;
  return g.playTime ? `${g.playTime} min` : '—';
}
function ago(ts) {
  if (!ts) return 'never';
  const m = Math.round((Date.now() - ts) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60); if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24); return d === 1 ? 'yesterday' : `${d} days ago`;
}
function bytes(n) {
  if (n == null) return '—';
  if (n < 1e6) return `${Math.max(1, Math.round(n / 1e3))} KB`;
  return `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)} MB`;
}

// ---------- derived data ----------
const isExpansion = (g) => g.subtype === 'boardgameexpansion' || g.type === 'boardgameexpansion';

// Expansions sit under their base game instead of in the grid. One whose
// base game isn't in the collection stays in the grid so it isn't lost.
function indexGames(games) {
  const ids = new Set(games.filter((g) => !isExpansion(g)).map((g) => g.id));
  const byBase = new Map();
  const shelf = [];
  for (const g of games) {
    const bases = isExpansion(g) ? (g.baseIds || []).filter((id) => ids.has(id)) : [];
    if (!bases.length) { shelf.push(g); continue; }
    for (const id of bases) { if (!byBase.has(id)) byBase.set(id, []); byBase.get(id).push(g); }
  }
  const order = (a, b) => (a.year || 9999) - (b.year || 9999) || (a.name || '').localeCompare(b.name || '');
  byBase.forEach((list) => list.sort(order));
  state.games = games;
  state.shelf = shelf;
  state.expansionsOf = byBase;
}
const expansionsOf = (g) => state.expansionsOf.get(g.id) || [];
function primaryOf(g, field, overrideKey) {
  const list = g[field] || [];
  const o = overrides.all()[g.id]?.[overrideKey];
  return list.find((x) => x.name === o)?.name ?? list[0]?.name ?? null;
}
const primaryTheme = (g) => primaryOf(g, 'categories', 'theme');
const primaryMech = (g) => primaryOf(g, 'mechanics', 'mech');

function fitsPlayers(g, mode, sel) {
  const poll = g.playerPoll || { best: [], rec: [], votes: 0 };
  const supports = (n) => (g.minPlayers || 0) <= n && n <= (g.maxPlayers || 0);
  const has = (n) => {
    const test = (k) => {
      if (mode === 'supports') return supports(k);
      if (mode === 'best') return poll.best.includes(k);
      if (!poll.votes) return supports(k);           // no poll yet: fall back to the box
      return poll.best.includes(k) || poll.rec.includes(k);
    };
    if (n === '7+') { for (let k = 7; k <= Math.max(7, g.maxPlayers || 0); k++) if (test(k)) return true; return false; }
    return test(+n);
  };
  return sel.some(has);
}

function visibleGames() {
  const p = state.prefs;
  const q = p.search.trim().toLowerCase();
  const named = (g) => (g.name || '').toLowerCase().includes(q);
  let list = state.shelf.filter((g) => {
    // Searching for an expansion finds its base game.
    if (q && !named(g) && !expansionsOf(g).some(named)) return false;
    if (p.themes.length && !p.themes.includes(primaryTheme(g))) return false;
    if (p.mechs.length && !p.mechs.includes(primaryMech(g))) return false;
    if (p.players.length && !fitsPlayers(g, p.mode, p.players)) return false;
    return true;
  });
  const dir = p.asc ? 1 : -1;
  const byName = (a, b) => (a.sortName || a.name || '').localeCompare(b.sortName || b.name || '', undefined, { numeric: true, sensitivity: 'base' });
  const nullsLast = (key) => (a, b) => {
    const x = a[key], y = b[key];
    if (x == null && y == null) return byName(a, b);
    if (x == null) return 1; if (y == null) return -1;
    return (x - y) * dir || byName(a, b);
  };
  if (p.sort === 'weight') list.sort(nullsLast('weight'));
  else if (p.sort === 'rank') list.sort(nullsLast('rank'));
  else list.sort((a, b) => byName(a, b) * dir);
  return list;
}

function facetCounts(fn) {
  const m = new Map();
  for (const g of state.shelf) { const v = fn(g); if (v) m.set(v, (m.get(v) || 0) + 1); }
  return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

const sortLabel = () => {
  const p = state.prefs;
  if (p.sort === 'weight') return p.asc ? 'Lightest first' : 'Heaviest first';
  if (p.sort === 'rank') return p.asc ? 'Best rank first' : 'Lowest rank first';
  return p.asc ? 'Name A–Z' : 'Name Z–A';
};

function savePrefs(patch) {
  state.prefs = { ...state.prefs, ...patch };
  prefStore.set(state.prefs);
}

// ---------- routing ----------
function route() {
  const h = location.hash.replace(/^#\/?/, '');
  const [view, arg] = h.split('/');
  return { view: view || 'grid', arg };
}
function go(hash) { state.navDepth++; location.hash = hash; }
function back(fallback = '#/') {
  if (state.navDepth > 0) { state.navDepth--; history.back(); } else location.replace(fallback);
}

let currentView = null;
function render() {
  const { view, arg } = route();
  const leaving = currentView;
  if (leaving === 'grid' || leaving === 'filters') state.gridScroll = window.scrollY;
  document.body.classList.toggle('locked', view === 'filters');

  if (view === 'game') renderDetail(+arg);
  else if (view === 'sync') renderSync();
  else {
    if (leaving !== 'grid' && leaving !== 'filters') { renderGrid(); requestAnimationFrame(() => window.scrollTo(0, state.gridScroll)); }
    else updateGrid();
    renderSheet(view === 'filters');
  }
  if (view !== 'grid' && view !== 'filters') window.scrollTo(0, 0);
  currentView = view;
}

// ---------- grid ----------
function renderGrid() {
  $app.innerHTML = `
  <div class="wrap">
    <header class="top">
      <div class="title-row">
        <div>
          <h1>Game Shelf</h1>
          <p class="sub" id="sub"></p>
        </div>
        <a class="icon-btn accent" href="#/sync" data-nav aria-label="Sync and settings">${icon.sync}</a>
      </div>
      <label class="search">${icon.search}<span class="sr-only">Search your collection</span>
        <input id="search" type="search" placeholder="Search your shelf" autocomplete="off" value="${esc(state.prefs.search)}">
      </label>
      <div class="tool-row" id="tools"></div>
    </header>
    <main class="grid" id="grid" aria-live="polite"></main>
    <div id="sheet"></div>
  </div>`;
  document.getElementById('search').addEventListener('input', (e) => { savePrefs({ search: e.target.value }); updateGrid(); });
  updateGrid();
}

function updateGrid() {
  const grid = document.getElementById('grid');
  if (!grid) return renderGrid();
  const list = visibleGames();
  updateSub();
  const p = state.prefs;
  const active = [
    ...p.players.map((n) => ({ k: 'players', v: n, label: `${p.mode === 'best' ? 'Best' : p.mode === 'rec' ? 'Good' : 'Plays'} at ${n}` })),
    ...p.themes.map((v) => ({ k: 'themes', v, label: v })),
    ...p.mechs.map((v) => ({ k: 'mechs', v, label: v })),
  ];
  document.getElementById('tools').innerHTML = `
    <a class="pill-btn" href="#/filters" data-nav>${icon.sort}${esc(sortLabel())}</a>
    <a class="pill-btn ${active.length ? 'on' : ''}" href="#/filters" data-nav>${icon.filter}Filters${active.length ? ` · ${active.length}` : ''}</a>
    ${active.map((a) => `<button class="active-chip" data-remove="${esc(a.k)}" data-value="${esc(a.v)}" aria-label="Remove filter ${esc(a.label)}">${esc(a.label)}${icon.x}</button>`).join('')}
    <span class="count">${list.length} shown</span>`;

  if (!state.games.length) {
    const s = settings.get();
    grid.innerHTML = `<div class="empty" style="grid-column: 1 / -1">
      <h2>${syncStatus().running ? 'Syncing your collection…' : 'Your shelf is empty'}</h2>
      <p>${s.username && s.token ? 'Run a sync to download your BoardGameGeek collection to this device.' : 'Add your BoardGameGeek username and API token, then sync. No token yet? Import your collection export from BGG instead.'}</p>
      <a class="primary-btn" href="#/sync" data-nav>${syncStatus().running ? 'View progress' : 'Set up sync'}</a></div>`;
    return;
  }
  if (!list.length) {
    grid.innerHTML = `<div class="empty" style="grid-column: 1 / -1"><h2>No games match</h2><p>Try removing a filter or clearing the search.</p><button class="primary-btn" data-reset>Clear filters</button></div>`;
    return;
  }
  grid.innerHTML = list.map(cardHtml).join('');
}

// A steady, muted colour per game for cards without box art.
function tint(id) { return `hsl(${(id * 47) % 360} 28% 24%)`; }

function imgSrc(g) { return state.imageUrls.get(g.id) || g.image || g.thumbnail || ''; }

function cardHtml(g) {
  const band = weightBand(g.weight);
  const src = imgSrc(g);
  const exp = expansionsOf(g).length;
  const sub = [g.year, playerRange(g) && `${playerRange(g)} players`, exp && `+${exp} exp`, isExpansion(g) && 'Expansion'].filter(Boolean).join(' · ');
  return `<a class="card" href="#/game/${g.id}" data-nav aria-label="${esc(g.name)}">
    ${src ? `<img src="${esc(src)}" alt="" loading="lazy" decoding="async">` : `<div class="ph" style="background:${tint(g.id)}"></div>`}
    <div class="scrim"></div>
    ${g.weight != null ? `<span class="badge wt" style="background:${band.color}"><small>Wt</small>${fmtW(g.weight)}</span>` : ''}
    ${g.rank ? `<span class="badge rk">#${g.rank}</span>` : ''}
    <div class="meta"><div class="ttl">${esc(g.name)}</div><div class="yr">${esc(sub)}</div></div>
  </a>`;
}

function updateSub() {
  const el = document.getElementById('sub'); if (!el) return;
  const s = syncStatus();
  if (s.running) {
    const pct = s.total ? ` ${s.done}/${s.total}` : '';
    el.innerHTML = `<span class="busy">Syncing…${pct}</span>`;
  } else {
    const how = state.lastSync?.source === 'csv' ? 'imported' : 'synced';
    el.textContent = state.games.length ? `${state.shelf.length} games · ${how} ${ago(state.lastSync?.at)}` : 'Not synced yet';
  }
}

// ---------- filter sheet ----------
function renderSheet(open) {
  const host = document.getElementById('sheet'); if (!host) return;
  if (!open) { host.innerHTML = ''; return; }
  const p = state.prefs;
  const seg = (key, opts) => opts.map(([v, label]) => `<button data-set="${key}" data-value="${v}" aria-pressed="${p[key] === v}">${label}</button>`).join('');
  const chip = (key, v, n) => `<button class="chip" data-toggle="${key}" data-value="${esc(v)}" aria-pressed="${p[key].includes(v)}">${esc(v)}${n != null ? `<span class="n">${n}</span>` : ''}</button>`;
  const themes = facetCounts(primaryTheme), mechs = facetCounts(primaryMech);
  // Keep selected values visible even if no game has them any more.
  const withSelected = (list, sel) => [...list, ...sel.filter((v) => !list.some(([k]) => k === v)).map((v) => [v, 0])];
  const hints = {
    best: 'Games the BGG community voted best at the selected player count.',
    rec: 'Best or recommended in the BGG community poll.',
    supports: 'Within the player range printed on the box.',
  };
  const count = visibleGames().length;
  const body = `
      <section>
        <h2 class="h2">Sort by</h2>
        <div class="seg-row">
          <div class="seg">${seg('sort', [['name', 'Name'], ['weight', 'Weight'], ['rank', 'Rank']])}</div>
          <button class="dir-btn" data-flip aria-label="${p.asc ? 'Ascending, tap for descending' : 'Descending, tap for ascending'}">${p.asc ? icon.up : icon.down}</button>
        </div>
        <p class="hint">${esc(sortLabel())}</p>
      </section>
      <section>
        <h2 class="h2">Player count</h2>
        <div class="seg">${seg('mode', [['best', 'Best'], ['rec', 'Recommended'], ['supports', 'Supports']])}</div>
        <div class="players">${['1', '2', '3', '4', '5', '6', '7+'].map((n) => chip('players', n)).join('')}</div>
        <p class="hint">${hints[p.mode]} Several counts match any of them.</p>
      </section>
      <section>
        <h2 class="h2">Primary theme</h2>
        <div class="chips">${withSelected(themes, p.themes).map(([v, n]) => chip('themes', v, n)).join('') || '<p class="hint">Sync to see themes.</p>'}</div>
      </section>
      <section>
        <h2 class="h2">Primary mechanic</h2>
        <div class="chips">${withSelected(mechs, p.mechs).map(([v, n]) => chip('mechs', v, n)).join('') || '<p class="hint">Sync to see mechanics.</p>'}</div>
      </section>`;
  const cta = count === state.shelf.length ? `Show all ${count} games` : `Show ${count} game${count === 1 ? '' : 's'}`;

  // Already open: update the contents in place so the sheet doesn't re-animate.
  const existing = document.getElementById('sheet-body');
  if (existing) {
    const top = existing.scrollTop;
    existing.innerHTML = body;
    existing.scrollTop = top;
    document.getElementById('sheet-cta').textContent = cta;
    return;
  }
  host.innerHTML = `
  <div class="backdrop" data-close></div>
  <section class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title">
    <div class="handle"></div>
    <div class="sheet-head"><h1 id="sheet-title">Sort &amp; filter</h1><button class="link-btn" data-reset>Reset</button></div>
    <div class="sheet-body" id="sheet-body">${body}</div>
    <div class="sheet-foot"><button class="primary-btn" id="sheet-cta" data-close>${cta}</button></div>
  </section>`;
}

function refreshSheet() {
  renderSheet(true);
  updateGrid();
}

// ---------- detail ----------
async function renderDetail(id) {
  const g = state.games.find((x) => x.id === id);
  if (!g) {
    $app.innerHTML = `<div class="wrap"><div class="page-head"><a class="icon-btn" href="#/" aria-label="Back to collection">${icon.back}</a><h1>Not found</h1></div>
      <div class="empty"><p>This game isn’t in your local collection. It may have been removed in the last sync.</p></div></div>`;
    return;
  }
  const band = weightBand(g.weight);
  const poll = g.playerPoll || { best: [], rec: [], notRec: [], votes: 0 };
  const counts = [];
  if (g.minPlayers) for (let n = g.minPlayers; n <= Math.min(g.maxPlayers || g.minPlayers, 12); n++) counts.push(n);
  const pcCell = (n) => {
    if (poll.best.includes(n)) return `<div class="best"><b class="sv">${n}</b><span>Best</span></div>`;
    if (poll.rec.includes(n)) return `<div class="rec"><b class="sv">${n}</b><span>Rec.</span></div>`;
    if (poll.notRec.includes(n)) return `<div><b class="sv">${n}</b><span>Not rec.</span></div>`;
    return `<div><b class="sv">${n}</b><span>—</span></div>`;
  };
  const pt = primaryTheme(g), pm = primaryMech(g);
  const tagList = (list, primary, key) => list.length
    ? list.map((t) => `<button class="tag ${t.name === primary ? 'primary' : ''}" data-primary="${key}" data-value="${esc(t.name)}" aria-pressed="${t.name === primary}">${esc(t.name)}${t.name === primary ? ' · primary' : ''}</button>`).join('')
    : '<span class="hint">None listed</span>';
  const credits = [g.year, g.designers?.[0], g.publishers?.[0]].filter(Boolean).join(' · ');
  const bggUrl = `https://boardgamegeek.com/boardgame/${g.id}`;
  const desc = g.description || '';
  const longDesc = desc.length > 420;
  const src = imgSrc(g);
  const expansions = expansionsOf(g);
  const bases = isExpansion(g) ? (g.baseIds || []).map((id) => state.games.find((x) => x.id === id)).filter(Boolean) : [];
  const gameRow = (x, meta) => `<a class="xrow" href="#/game/${x.id}" data-nav>
      ${imgSrc(x) ? `<img src="${esc(imgSrc(x))}" alt="" decoding="async">` : `<span class="ph" style="background:${tint(x.id)}"></span>`}
      <span class="xt"><span class="xn">${esc(x.name)}</span><span class="xm">${esc(meta(x))}</span></span>
    </a>`;
  const expMeta = (x) => [x.year, x.weight != null && `Wt ${fmtW(x.weight)}`, x.status?.join(', ')].filter(Boolean).join(' · ');

  $app.innerHTML = `
  <div class="wrap">
    <div class="hero" style="${src ? '' : `background:${tint(g.id)}`}">
      ${src ? `<img id="hero-img" src="${esc(src)}" alt="Box art for ${esc(g.name)}">` : ''}
      <div class="fade"></div>
      <div class="hero-bar">
        <button class="icon-btn glass" data-back aria-label="Back to collection">${icon.back}</button>
        <a class="icon-btn glass" href="${bggUrl}" target="_blank" rel="noopener" aria-label="Open on BoardGameGeek">${icon.ext}</a>
      </div>
      <div class="hero-title">
        ${g.avgRating ? `<div class="score"><b>${g.avgRating.toFixed(1)}</b><span>avg</span></div>` : ''}
        <div><h1>${esc(g.name)}</h1>${credits ? `<p>${esc(credits)}</p>` : ''}</div>
      </div>
    </div>
    <div class="detail">
      ${bases.length ? `<section><h2 class="h2">Expansion for</h2><div class="xlist">${bases.map((b) => gameRow(b, (x) => [x.year, playerRange(x) && `${playerRange(x)} players`].filter(Boolean).join(' · '))).join('')}</div></section>` : ''}
      <div class="stats">
        <div class="stat"><div class="sv">${esc(playerRange(g) || '—')}</div><div class="sl">Players${poll.best.length ? ` · best ${rangeText(poll.best)}` : ''}</div></div>
        <div class="stat"><div class="sv">${esc(timeText(g))}</div><div class="sl">Playing time</div></div>
        <div class="stat"><div class="sv">${g.minAge ? `${g.minAge}+` : '—'}</div><div class="sl">Age</div></div>
        <div class="stat"><div class="sv">${fmtW(g.weight)} <small>/ 5</small></div>
          <div class="meter"><i style="width:${g.weight ? (g.weight / 5) * 100 : 0}%;background:${band.color}"></i></div>
          <div class="sl">Weight · ${band.label.toLowerCase()}</div></div>
      </div>
      ${g.ranks?.length ? `<section><h2 class="h2">BGG rank</h2><div class="stats three">
        ${g.ranks.slice(0, 6).map((r) => `<div class="stat"><div class="sv">#${r.value}</div><div class="sl">${esc(r.label)}</div></div>`).join('')}
      </div></section>` : ''}
      ${counts.length ? `<section><h2 class="h2">Community player count</h2><div class="pc">${counts.map(pcCell).join('')}</div>
        ${poll.votes ? '' : '<p class="hint">No community votes yet.</p>'}</section>` : ''}
      <section><h2 class="h2">Themes</h2><div class="tags">${tagList(g.categories || [], pt, 'theme')}</div></section>
      <section><h2 class="h2">Mechanics</h2><div class="tags">${tagList(g.mechanics || [], pm, 'mech')}</div>
        <p class="hint">${g.categories?.length || g.mechanics?.length
          ? 'Tap a theme or mechanic to make it this game’s primary one for filtering.'
          : 'Imported from a BGG export, which doesn’t include themes, mechanics or box art. They fill in on your next API sync.'}</p></section>
      ${desc ? `<section><h2 class="h2">Description</h2>
        <p class="desc ${longDesc && !state.descOpen ? 'clamp' : ''}">${esc(desc)}</p>
        ${longDesc ? `<button class="link-btn" data-desc>${state.descOpen ? 'Show less' : 'Read more'}</button>` : ''}</section>` : ''}
      <section><h2 class="h2">In my collection</h2><div class="list">
        <div><span class="k">Status</span><span class="v">${esc(g.status?.join(', ') || '—')}</span></div>
        <div><span class="k">My rating</span><span class="v">${g.myRating ? g.myRating : 'Not rated'}</span></div>
        <div><span class="k">Logged plays</span><span class="v">${g.numPlays ?? 0}</span></div>
        ${g.geekRating ? `<div><span class="k">Geek rating</span><span class="v">${g.geekRating.toFixed(3)}</span></div>` : ''}
      </div></section>
      ${expansions.length ? `<section><div class="h2-row"><h2 class="h2">Expansions</h2><span class="sl">${expansions.length} in collection</span></div>
        <div class="xlist">${expansions.map((x) => gameRow(x, expMeta)).join('')}</div></section>` : ''}
      <a class="ghost-btn" href="${bggUrl}" target="_blank" rel="noopener">Open on BoardGameGeek ${icon.ext}</a>
    </div>
  </div>`;

  // Online: swap the downsized copy for the full-size image once it loads.
  if (navigator.onLine && g.image && src !== g.image) {
    const full = new Image();
    full.onload = () => { const el = document.getElementById('hero-img'); if (el && route().arg == id) el.src = g.image; };
    full.src = g.image;
  }
}

// ---------- sync screen ----------
async function renderSync() {
  const s = settings.get();
  $app.innerHTML = `
  <div class="wrap">
    <header class="page-head"><button class="icon-btn" data-back aria-label="Back to collection">${icon.back}</button><h1>Collection &amp; sync</h1></header>
    <div class="page">
      <section class="stack">
        <h2 class="h2" style="margin:0">BoardGameGeek account</h2>
        <div class="field">
          <label for="username">Username</label>
          <div class="input"><input id="username" autocomplete="username" autocapitalize="off" spellcheck="false" value="${esc(s.username)}" placeholder="Your BGG username"></div>
        </div>
        <div class="field">
          <label for="token">API token</label>
          <div class="input">
            <input id="token" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(s.token)}" placeholder="Paste your application token">
            <button class="icon-btn" id="show-token" aria-label="Show token" aria-pressed="false">${icon.eye}</button>
          </div>
          <p class="help">BoardGameGeek requires each app user to have their own token. Register an application on BGG (see <a href="https://boardgamegeek.com/using_the_xml_api" target="_blank" rel="noopener">Using the XML API</a>), create a token for it and paste it here. It’s stored only on this device and sent only to boardgamegeek.com.</p>
        </div>
        <div class="list">
          <div><span id="l-owned">Owned games only</span><button class="switch" role="switch" data-setting="ownedOnly" aria-checked="${s.ownedOnly}" aria-labelledby="l-owned"></button></div>
          <div><span id="l-exp">Include expansions<small class="sl" style="display:block;margin:2px 0 0">Listed on their base game’s page</small></span><button class="switch" role="switch" data-setting="includeExpansions" aria-checked="${s.includeExpansions}" aria-labelledby="l-exp"></button></div>
        </div>
      </section>
      <section>
        <h2 class="h2">Local cache</h2>
        <div class="cache" id="cache"></div>
      </section>
      <section>
        <h2 class="h2">App</h2>
        <div class="list" id="app-rows"></div>
        <p class="help">Clearing removes cached games and box art from this device. Run a sync to download them again. Your username and token stay until you remove them.</p>
      </section>
    </div>
  </div>`;

  const save = () => {
    const username = document.getElementById('username').value.trim();
    const token = document.getElementById('token').value.trim();
    settings.set({ username, token });
    const btn = document.querySelector('[data-sync]');
    if (btn) btn.disabled = !(username && token);
  };
  document.getElementById('username').addEventListener('input', save);
  document.getElementById('token').addEventListener('input', save);
  document.getElementById('show-token').addEventListener('click', (e) => {
    const input = document.getElementById('token');
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    e.currentTarget.setAttribute('aria-pressed', String(show));
    e.currentTarget.setAttribute('aria-label', show ? 'Hide token' : 'Show token');
  });
  await updateSyncPanel();
  updateAppRows();
}

async function updateSyncPanel() {
  const el = document.getElementById('cache'); if (!el) return;
  const st = syncStatus();
  const usage = await storageEstimate();
  const last = state.lastSync;
  const s = settings.get();
  const phaseText = { collection: 'Fetching your collection…', details: 'Fetching game details…', images: 'Saving box art for offline use…' };
  const pct = st.total ? Math.round((st.done / st.total) * 100) : 0;
  el.innerHTML = `
    <div class="cache-stats">
      <div><div class="sv">${state.shelf.length}</div><div class="sl">Games${state.games.length > state.shelf.length ? ` · +${state.games.length - state.shelf.length} exp.` : ''}</div></div>
      <div><div class="sv">${bytes(usage)}</div><div class="sl">Stored</div></div>
      <div><div class="sv">${last ? new Date(last.at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '—'}</div><div class="sl">Last sync</div></div>
    </div>
    ${st.running ? `<div>
      <div class="progress-top"><span>${esc(st.message || phaseText[st.phase] || 'Syncing…')}</span><span class="sl" style="margin:0">${st.total ? `${st.done} / ${st.total}` : ''}</span></div>
      <div class="bar ${st.total ? '' : 'indeterminate'}"><i style="${st.total ? `width:${pct}%` : ''}"></i></div>
      <p class="help">Requests are paced to respect BGG’s limits. You can keep browsing while this runs.</p>
    </div>` : ''}
    ${st.error ? `<div class="error" role="alert">${esc(st.error)}</div>` : ''}
    ${st.phase === 'done' && !st.running ? `<p class="help ok" style="margin:0">Sync complete.</p>` : ''}
    ${st.running
      ? '<button class="ghost-btn" data-cancel>Cancel sync</button>'
      : `<button class="primary-btn" data-sync ${s.username && s.token ? '' : 'disabled'}>${state.games.length ? 'Sync now' : 'Download collection'}</button>`}
    ${st.running ? '' : `
    <div>
      <label class="ghost-btn" for="csv-file" style="cursor:pointer">Import BGG export (CSV)</label>
      <input id="csv-file" type="file" accept=".csv,text/csv" class="sr-only">
      ${state.importMsg ? `<p class="${state.importMsg.ok ? 'help ok' : 'error'}" style="margin-top:10px" role="status">${esc(state.importMsg.text)}</p>` : ''}
      <p class="help">No API token yet? On your BGG collection page choose <b>Download board games › owned</b>, then import that file. You get weight, rank and player counts now; box art, themes and mechanics fill in on your next API sync.</p>
    </div>`}
  `;
  document.getElementById('csv-file')?.addEventListener('change', onCsvChosen);
}

async function onCsvChosen(e) {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const r = await importCsv(file);
    const parts = [`${r.total} games imported`];
    if (r.expansions) parts[0] = `${r.total} games and ${r.expansions} expansion${r.expansions === 1 ? '' : 's'} imported`;
    if (r.added && r.updated) parts.push(`${r.added} new, ${r.updated} updated`);
    if (r.removed) parts.push(`${r.removed} no longer in the export removed`);
    if (r.skippedExpansions) parts.push(`${r.skippedExpansions} expansion${r.skippedExpansions === 1 ? '' : 's'} skipped (turn on “Include expansions” to add them)`);
    state.importMsg = { ok: true, text: parts.join(' · ') + '.' };
  } catch (err) {
    state.importMsg = { ok: false, text: err.message || String(err) };
  }
  await loadGames();
  await updateSyncPanel();
}

function updateAppRows() {
  const el = document.getElementById('app-rows'); if (!el) return;
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const offline = !!navigator.serviceWorker?.controller;
  const s = settings.get();
  el.innerHTML = `
    <div><span>Install on home screen</span>${standalone ? '<span class="ok">Installed</span>'
      : state.installPrompt ? '<button class="small-btn" data-install>Install</button>'
      : '<span class="sl" style="margin:0;text-align:right">Browser menu › Add to Home screen</span>'}</div>
    <div><span>Works offline</span>${offline ? '<span class="ok">Ready</span>' : '<span class="sl" style="margin:0">After next reload</span>'}</div>
    <div><span>Clear local data</span><button class="small-btn danger" data-clear>Clear</button></div>
    ${s.token || s.username ? '<div><span>Remove account details</span><button class="small-btn danger" data-forget>Remove</button></div>' : ''}`;
}

// ---------- events ----------
document.addEventListener('click', async (e) => {
  const t = e.target.closest('button, a'); if (!t) return;
  const d = t.dataset;
  if (t.matches('a[data-nav]')) { e.preventDefault(); const h = t.getAttribute('href'); if (location.hash !== h) go(h); return; }
  if ('back' in d) return back('#/');
  if ('close' in d) return back('#/');
  if ('reset' in d) {
    // The sheet's Reset keeps the search text; "Clear filters" on the grid clears it too.
    const inSheet = route().view === 'filters';
    savePrefs({ ...prefStore.defaults(), search: inSheet ? state.prefs.search : '' });
    const s = document.getElementById('search'); if (s && !inSheet) s.value = '';
    return inSheet ? refreshSheet() : updateGrid();
  }
  if (d.set) { savePrefs({ [d.set]: d.value }); return refreshSheet(); }
  if ('flip' in d) { savePrefs({ asc: !state.prefs.asc }); return refreshSheet(); }
  if (d.toggle) {
    const cur = state.prefs[d.toggle];
    savePrefs({ [d.toggle]: cur.includes(d.value) ? cur.filter((x) => x !== d.value) : [...cur, d.value] });
    return refreshSheet();
  }
  if (d.remove) { savePrefs({ [d.remove]: state.prefs[d.remove].filter((x) => x !== d.value) }); return updateGrid(); }
  if (d.primary) {
    const id = +route().arg;
    overrides.set(id, { [d.primary]: d.value });
    const y = window.scrollY; renderDetail(id); window.scrollTo(0, y); return;
  }
  if ('desc' in d) { state.descOpen = !state.descOpen; const y = window.scrollY; renderDetail(+route().arg); window.scrollTo(0, y); return; }
  if ('setting' in d) {
    const on = t.getAttribute('aria-checked') !== 'true';
    t.setAttribute('aria-checked', String(on));
    settings.set({ [d.setting]: on });
    return;
  }
  if ('sync' in d) { runSync().then(loadGames); return; }
  if ('cancel' in d) { cancelSync(); return; }
  if ('install' in d && state.installPrompt) {
    state.installPrompt.prompt();
    await state.installPrompt.userChoice; state.installPrompt = null; updateAppRows(); return;
  }
  if ('clear' in d) {
    if (!confirm('Remove all cached games and box art from this device?')) return;
    cancelSync();
    await db.clear();
    await loadGames();
    await updateSyncPanel();
    return;
  }
  if ('forget' in d) {
    if (!confirm('Remove your BGG username and API token from this device?')) return;
    settings.forget();
    renderSync();
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && route().view === 'filters') back('#/');
});

// ---------- data loading ----------
async function loadGames() {
  const [games, images, lastSync] = await Promise.all([db.allGames(), db.allImages(), db.getMeta('lastSync')]);
  state.imageUrls.forEach((u) => URL.revokeObjectURL(u));
  state.imageUrls = new Map(images.filter((r) => r.blob).map((r) => [r.id, URL.createObjectURL(r.blob)]));
  indexGames(games);
  state.lastSync = lastSync;
  const v = route().view;
  if (v === 'grid' || v === 'filters') { updateGrid(); if (v === 'filters') refreshSheet(); }
}

let lastPhase = '';
onSyncChange((st) => {
  updateSub();
  updateSyncPanel();
  // Refresh the grid as batches land, without thrashing.
  if (st.phase !== lastPhase || (st.phase === 'details' && st.done % 20 === 0)) loadGames();
  lastPhase = st.phase;
});

window.addEventListener('hashchange', render);
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); state.installPrompt = e; updateAppRows(); });
window.addEventListener('appinstalled', () => { state.installPrompt = null; updateAppRows(); });

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch((err) => console.warn('Service worker failed to register', err));
  navigator.serviceWorker.addEventListener('controllerchange', updateAppRows);
}

(async function init() {
  render();
  await loadGames();
  if (route().view === 'game') render();
  if (route().view === 'sync') updateSyncPanel();
  navigator.storage?.persist?.();
})();
