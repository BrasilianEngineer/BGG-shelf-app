# Game Shelf

A small installable web app (PWA) that shows a BoardGameGeek collection on your phone.

- Two-column grid of box art with weight and BGG rank on each card
- Sort by name, weight or rank; filter by primary theme, primary mechanic and player count
  (best / recommended from the BGG community poll, or the box's supported range)
- Detail view per game; tap a theme or mechanic to make it that game's "primary" one
- Everything is cached on the device (IndexedDB + service worker) and works offline;
  the Sync screen re-downloads or refreshes it

No build step and no server code: it's static files.

## Each user needs their own BGG API token

BoardGameGeek's XML API requires an application token. Each person who uses the app:

1. Registers an application on BoardGameGeek (see https://boardgamegeek.com/using_the_xml_api)
   and creates a token for it.
2. Opens Game Shelf → sync button (top right) → enters their BGG username and token → **Download collection**.

The username and token are stored in the browser's localStorage on that device only and are sent
only to `boardgamegeek.com` as `Authorization: Bearer <token>`. "Remove account details" on the
Sync screen deletes them.

## No token yet? Import your BGG export

On your BGG collection page choose **Download board games › owned**, then on the Sync screen tap
**Import BGG export (CSV)**. This needs no token and gives name, year, weight, rank, ratings, player
range, play time, age and the community's best / recommended player counts. The export has no box
art, themes, mechanics or description; those fill in on the next API sync, which upgrades the
imported games in place. An import replaces the local collection with the file's games and respects
the "Owned games only" and "Include expansions" switches.

## Expansions

With "Include expansions" on (the default), expansions don't get their own card in the grid. They're
listed on their base game's detail page, and the base game's card shows how many you have (`+2 exp`).
Searching for an expansion's name finds its base game. An expansion whose base game isn't in your
collection keeps its own card so it isn't lost. After an API sync the link comes from BGG; after a CSV
import it's guessed from the name (`7 Wonders: Leaders` → `7 Wonders`), since the export doesn't say.

## How sync works

1. `GET /xmlapi2/collection?username=…&own=1&stats=1&excludesubtype=boardgameexpansion`, then the same
   with `subtype=boardgameexpansion` for expansions (BGG answers `202` while it prepares the list; the
   app retries with backoff).
2. `GET /xmlapi2/thing?id=…&stats=1` in batches of 20, about 2.5 s apart, for weight, ranks,
   categories, mechanics and the `suggested_numplayers` poll.
3. Box art is downloaded once, shrunk to 600 px WebP and stored in IndexedDB. If the image host
   refuses cross-origin reads, the original images are cached by the service worker instead.

"Primary" theme / mechanic = the first one BGG lists for the game, unless you pick another on its
detail page (stored per device).

## Running locally

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000. Service workers need `localhost` or HTTPS.

## Putting it on your phone

Host the folder on any static HTTPS host, e.g. GitHub Pages:

1. Push this folder to a GitHub repository.
2. Repository → Settings → Pages → Deploy from a branch → `main` / root.
3. Open the Pages URL in Chrome on Android → menu → **Add to Home screen** (or the Install button
   on the Sync screen).

After changing app files, bump `VERSION` in `sw.js` so installed copies pick up the update.

## Files

| Path | Purpose |
| --- | --- |
| `index.html`, `css/app.css` | App shell and styles |
| `js/app.js` | Views (grid, filter sheet, detail, sync), routing, sorting and filtering |
| `js/bgg.js` | BGG XML API2 client and parsing |
| `js/sync.js` | Sync orchestration and box-art caching |
| `js/csv.js` | Import of BGG's collection CSV export |
| `js/store.js` | IndexedDB and localStorage helpers |
| `sw.js`, `manifest.webmanifest`, `icons/` | PWA plumbing |
| `fonts/` | Inter and Space Grotesk (SIL Open Font License), self-hosted for offline use |

Data and images come from BoardGameGeek; see BGG's XML API terms of use.
