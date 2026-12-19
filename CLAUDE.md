# Game Shelf (BGG-shelf-app)

Installable web app (PWA) that shows a BoardGameGeek collection on a phone, cached on the device.
Hosted on GitHub Pages from `main` / root: https://brasilianengineer.github.io/BGG-shelf-app/

The README covers what the app does for users. This file is for working on the code.

## Ground rules

- **No build step, no runtime dependencies.** Plain ES modules, served as static files. Keep it that way
  unless there's a strong reason; `package.json` exists only for the tests.
- **Bump `VERSION` in `sw.js` on every release** and add any new file to `SHELL_FILES`. Installed copies
  otherwise keep serving the old cached shell (they update on the second load after a release).
- Each user supplies **their own** BGG username and API token on the Sync screen. Never hard-code a token
  or ship one in the repo. They live in `localStorage` on the device and are only sent to boardgamegeek.com.
- Don't use BGG's undocumented website endpoints (`/api/geekitems`, `api.geekdo.com`, ...) to get around the
  token requirement. Use XML API2 with the user's token, or the CSV export.
- Dark UI. Tokens are CSS variables at the top of `css/app.css`; accent `#F2B544`. Fonts (Inter, Space
  Grotesk, OFL) are self-hosted in `fonts/` so the app works offline.

## Files

| Path | What it does |
| --- | --- |
| `index.html` | Shell; loads `css/app.css` and `js/app.js` (module) |
| `js/app.js` | All views and routing (hash routes: `#/`, `#/filters`, `#/game/<id>`, `#/sync`), sorting, filtering, event handling (one delegated click handler keyed on `data-*` attributes) |
| `js/bgg.js` | XML API2 client: `fetchCollection`, `fetchThings`, `parseThing`, `parsePlayerPoll`; retry/backoff |
| `js/sync.js` | Sync orchestration (collection → details in batches → box art) and progress status for the UI |
| `js/csv.js` | Import of BGG's collection CSV export (the no-token path) |
| `js/store.js` | IndexedDB (`games`, `images`, `meta` stores) and localStorage (`gs.settings`, `gs.prefs`, `gs.overrides`) |
| `sw.js` | Service worker: shell stale-while-revalidate, box art cache-first, API never cached |
| `manifest.webmanifest`, `icons/` | PWA install metadata; PNG icons are rendered from `icons/icon.svg` |
| `tests/` | End-to-end tests (see below) |

## Data model

One record per game in IndexedDB `games` (keyPath `id` = BGG object id). Fields come from three sources
and are merged so each later source fills in more:

- **Collection** (`/collection` or CSV): `name`, `sortName`, `year`, `myRating`, `numPlays`, `status[]`, `image`, `thumbnail`
- **Details** (`/thing`): `categories[]`, `mechanics[]` (each `{id, name}`), `designers`, `publishers`,
  `description`, `minPlayers`/`maxPlayers`, play times, `minAge`, `weight`, `rank`, `ranks[]`,
  `avgRating`, `geekRating`, `playerPoll`, `detailsAt`
- **Expansions**: `subtype` is `'boardgame'` or `'boardgameexpansion'`; an expansion's `baseIds[]` are the
  games it expands (from `/thing`'s inbound `boardgameexpansion` links, or guessed from the name on CSV
  import by `linkExpansionsByName`). `indexGames` in `app.js` builds `state.shelf` (what the grid,
  counts and filter facets use) and `state.expansionsOf` (shown on the base game's detail page). An
  expansion none of whose bases is stored stays on the shelf.
- **CSV import** sets everything it can (weight, rank, players, poll, ratings) but leaves
  `categories`/`mechanics` empty and has no `image`; `source: 'csv'`. A later API sync overwrites these
  records in place.

`playerPoll` = `{ votes, best: [n], rec: [n], notRec: [n] }`. `rec` excludes the `best` counts.
`votes: 0` means no poll data, and the "Recommended" filter then falls back to the box's player range.

"Primary" theme/mechanic = the first category/mechanic BGG lists (often alphabetical), unless the user
picked another on the detail page (`gs.overrides[id].theme` / `.mech`). Filters match on the primary only.

Box art: during sync each image is fetched with CORS, shrunk to 600 px WebP and stored in `images`
(blob + source URL). If that fails, the original is fetched `no-cors` so the service worker caches it,
and cards fall back to the original URL.

## BoardGameGeek API facts (as of Dec 2026)

- XML API2 at `https://boardgamegeek.com/xmlapi2`. Requests without a token get **401**. Send
  `Authorization: Bearer <token>`. BGG's CORS preflight allows that header from any origin, so the
  browser calls the API directly; there's no proxy.
- Error responses (e.g. 401) may lack CORS headers, so the browser reports a network error. The app's
  message mentions both the token and the connection for that reason.
- `/collection?username=…&own=1&stats=1&excludesubtype=boardgameexpansion` answers **202** while BGG
  prepares the list; retry with backoff. A game owned twice appears twice; it's de-duplicated.
- The collection labels expansions `subtype="boardgame"` unless asked for with `subtype=boardgameexpansion`,
  so with "Include expansions" on the app makes a second collection request for them.
- In `/thing`, an expansion (`type="boardgameexpansion"`) has `<link type="boardgameexpansion" inbound="true">`
  for each game it expands; a base game lists its expansions with the same link type, not inbound.
- `/thing?id=a,b,c&stats=1`: at most 20 ids per request; the app waits 2.5 s between requests and backs
  off on 429/5xx.
- Poll: `<poll name="suggested_numplayers">` with `<results numplayers="N">` → `Best` / `Recommended` /
  `Not Recommended` vote counts. `N+` entries mean "more than the box max" and are ignored.
- Ranks: `<rank type="subtype" name="boardgame" value="118|Not Ranked">` is the overall rank; family ranks
  (Strategy, Family, ...) are listed too.
- `averageweight` 0 means no votes; the app stores `null`.
- Descriptions contain double-encoded entities (`&amp;#10;`); `decodeEntities` handles them.
- The docs pages (boardgamegeek.com/wiki/page/BGG_XML_API2, /using_the_xml_api) sit behind a Cloudflare
  challenge and can't be fetched by scripts.

### CSV export (collection page › "Download board games")

Columns used: `objectid`, `objectname`, `rating`, `numplays`, `own` (and other status flags), `average`,
`baverage`, `avgweight`, `rank`, `minplayers`, `maxplayers`, `playingtime`, `minplaytime`,
`maxplaytime`, `yearpublished`, `bggrecplayers`, `bggbestplayers`, `bggrecagerange`, `itemtype`,
`bgglanguagedependence`. Quirks: `0` means none for rank, rating and weight; `bggrecplayers` includes
the best counts; the age range can be `14+` or `8–14`; `itemtype` is `standalone` or `expansion`; no
image, category, mechanic or description columns. An import replaces the local game list and respects
the "Owned games only" and "Include expansions" switches.

## Testing

```bash
npm install
npx playwright install chromium
npm test
```

`tests/e2e.js` runs the real app in headless Chromium against mocked BGG responses (`tests/fixtures/bgg.js`,
made-up game data in the real XML format, with a 202 on the first collection call) and a sample of the
owner's real CSV export (`tests/fixtures/collection-sample.csv`). It covers sync, the 202 retry, the auth
header, the grid, detail, expansions under their base game, filters and overrides, search, offline reload, a rejected token, CSV parsing and
import, and the CSV → API upgrade. Screenshots of each step go to `tests/output/` (git-ignored); look at
them after UI changes. `npm run serve` serves the app at http://localhost:8000.

To try the real API, open the app locally or on Pages, enter a username and token on the Sync screen, and
watch the browser's network tab.

## Open items

- **Real API sync is untested.** The owner is waiting on BGG to approve an API token. Until then only the
  mocked tests and the CSV import have exercised the code. When a token arrives, check:
  - the collection sync
  - whether `cf.geekdo-images.com` allows CORS reads (if not, box art falls back to originals cached by the service worker)
  - the error shown for a bad token
- If the token never comes, CSV import is the fallback. Box art, themes and mechanics need the API.
- Design mockups (canvas artifact on claude.ai): https://claude.ai/artifact/JC3UcUmTk2mVk3wBHwY8Z4
