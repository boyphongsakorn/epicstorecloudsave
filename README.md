# Epic Cloud Save Finder

Search the Epic Games Store catalog and see whether a game advertises **Cloud Saves**.

![Node.js](https://img.shields.io/badge/Node.js-%3E%3D20-3c873a) ![No dependencies](https://img.shields.io/badge/dependencies-0-2563eb)

## Run it

Requires Node.js 20 or newer locally. Vercel uses the pinned `24.x` runtime; there are no npm dependencies and no build step.

```bash
npm start
# open http://localhost:3000
```

The app also works behind a reverse proxy at a subpath (for example
`http://host/proxy/3000/`): browser assets and API calls are resolved relative
to the app directory, and the server understands `X-Forwarded-Prefix` as well
as forwarded `/proxy/<port>/...` paths.

For auto-restart while editing:

```bash
npm run dev
```

## What it shows

A one-screen catalog console: search and filters stay fixed, the result list scrolls
inside its own panel, and the page itself never scrolls.

- Opens on a live **recently updated** catalog, filtered to cloud-save games by default.
- Dense result rows with cover, title, studio, tags, price, and a clear
  **Cloud saves / No cloud saves / Unknown** badge.
- Cloud-saves-only filter and region selector for pricing.
- Typo-tolerant suggestions while typing, plus automatic correction when a query returns nothing
  (with a “showing fuzzy matches” note). Steam-only suggestions are always labelled green
  “Cloud saves on Steam”; with **Cloud only** active, games with no cloud saves on either service
  are also filtered out.
- A server-rendered, shareable game page at `/game/<offer-id>` with Open Graph,
  Twitter cards, canonical URL, JSON-LD, and a share button. Game titles in results link to it.
- A detail dialog with description, features, release date, and a link to the Epic Store page.
- When a game has no Epic cloud save but supports **Steam Cloud**, its result row shows a green
  **“Cloud saves on Steam”** indicator linking to Steam (replacing the “No cloud saves” badge).
  The detail dialog also swaps its badge to “Cloud saves on Steam” and shows the Steam CTA inline
  with the Epic and game-page actions. Rows are enriched lazily with limited concurrency, so
  normal cloud-filtered searches stay fast.
- `/` focuses search; clearing it returns to the browse view.
- Cover art is resized on Epic’s CDN and cached through `https://img.gs/fhcphvsghs/quality=low/`
  (`160×200` list thumbnails, `600×750` dialog art).

## Game pages & SEO

Each game has a crawlable page at `/game/<offer-id>` with:

- `<title>`, meta description, canonical URL, robots directives
- Open Graph and Twitter image/title/description
- JSON-LD `VideoGame`, `FAQPage`, and `BreadcrumbList`
- Server-rendered game details, cloud status, price, tags, and store links
- A native-share / copy-link button

`/sitemap.xml` lists the home page plus recent cloud-save game pages, and
`/robots.txt` points crawlers at the sitemap. On Vercel, `vercel.json` rewrites
`/game/:id`, `/sitemap.xml`, and `/robots.txt` to serverless functions so the
public URLs stay clean.

## How cloud save support is detected

Epic tags store offers with a `Cloud Saves` feature. The tag's id (`21894`) is stable, so the server checks that id first and falls back to the localized tag name. If tags are missing, the game detail endpoint uses Epic's feature list (`epicFeatures`) as a fallback.

A missing tag means the feature is **not advertised on the store page**. A game may still sync saves through its own service (Steam Cloud, Ubisoft Connect, etc.), so the UI calls this out.

## Deploy on Vercel

The project is Vercel-ready with no build step:

- `public/**` is served as static output.
- `api/search.js`, `api/suggest.js`, `api/steam.js`, `api/health.js`, `api/games/[id].js`,
  `api/game/[id].js`, `api/sitemap.js`, and `api/robots.js` become Vercel Functions.
- `vercel.json` rewrites the clean `/game/:id`, `/sitemap.xml`, and `/robots.txt` URLs to those functions.
- `src/api.js` is the shared router, so local and Vercel behavior stay identical.
- The local server is named `dev-server.js` on purpose; Vercel auto-detects a root `server.js` as a Node backend and would conflict with the `api/` + `public/` setup.

Deploy by importing the repository at [vercel.com/new](https://vercel.com/new), or with the CLI:

```bash
npx vercel
npx vercel --prod
```

No build command, output directory, or framework preset is required. If Vercel asks, use the **Other** preset and leave the build command empty.

Optional environment variables:

| Variable | Default | Purpose |
| --- | --- | --- |
| `EGDATA_API_BASE` | `https://api.egdata.app` | Override the catalog API base URL |
| `EGDATA_TIMEOUT_MS` | `8000` | Upstream timeout; kept below Vercel's 10s default |

Successful API responses use `s-maxage=300` so Vercel's CDN can cache them for five minutes. The in-memory cache is per function instance and is not shared across cold starts.

## Data source

The official `store.epicgames.com/graphql` endpoint is protected by Cloudflare challenges for server-side requests. This app uses the public [EGData](https://egdata.app) catalog API instead:

- `GET /search/v2/search?title=…&offerType=BASE_GAME&country=…`
- `GET /search/v2/search?tags=21894&sortBy=lastModifiedDate&sortDir=desc` for the browse view
- `GET /autocomplete?query=…` for typo-tolerant suggestions and zero-result corrections
- `GET /offers/:id`
- `GET /offers/:id/features`
- Steam `GET /api/storesearch/?term=…` + `GET /api/appdetails/?appids=…&filters=categories`
  for Steam Cloud detection (category id `23`)

Anonymous EGData search is limited (roughly 28 requests/minute). The server caches responses for 5 minutes and surfaces `429` responses with a `Retry-After` hint.

## API

| Endpoint | Description |
| --- | --- |
| `GET /api/search?q=hades&page=1&country=US&cloudOnly=1` | Search base games, optionally cloud-save only. |
| `GET /api/search?browse=1&cloudOnly=1&page=1` | Recently updated catalog with no query (initial view). |
| `GET /api/suggest?q=hadse&country=US&cloudOnly=1` | Typo-tolerant suggestions; with `cloudOnly`, keeps Epic or Steam Cloud games. |
| `GET /api/steam?title=Hades&country=US` | Steam match plus Steam Cloud status for the detail button. |
| `GET /api/games/:id` | Full details plus tags and Epic features for one offer. |
| `GET /api/health` | Health check and the cloud-save tag id. |
| `GET /game/:id` | Server-rendered, shareable game page with SEO metadata. |
| `GET /sitemap.xml` | Home + recent cloud-save game pages. |
| `GET /robots.txt` | Crawl rules and sitemap location. |

Errors use `{ "error": { "code": "…", "message": "…" } }` with appropriate HTTP status codes.

## Scripts

```bash
npm start        # start the server
npm run dev      # start with Node --watch
npm test         # run unit + HTTP tests (no network)
npm run check    # syntax-check server and browser JS
```

Run one test file or one test name:

```bash
node --test test/epic.test.js
node --test --test-name-pattern="cloud save" test/epic.test.js
```

## Layout

```
dev-server.js      local HTTP server, static files, and /api routes
src/api.js         shared API router (also used by Vercel Functions)
src/epic.js        EGData client, normalization, cloud-save detection, cache
src/steam.js       Steam Store match, Steam Cloud category check, cache
src/game-page.js   SSR game page, sitemap, robots, SEO/JSON-LD
api/               Vercel Functions: search, suggest, steam, games, game page, sitemap, robots, health
public/index.html  UI shell
public/app.js      browse/search, filters, row rendering, detail dialog
public/styles.css  one-screen console layout and theme
public/game.css    standalone game page theme
public/game.js     share-link handling
public/fonts/      self-hosted Space Grotesk + DM Sans woff2 files
test/              node:test suites using mocked fetch
```

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port |
| `HOST` | `0.0.0.0` | Bind address |
| `EGDATA_API_BASE` | `https://api.egdata.app` | Override the catalog API base URL |
| `EGDATA_TIMEOUT_MS` | `8000` | Upstream request timeout in milliseconds |

Prices are shown in the selected region's currency. Data and availability come from Epic's public catalog and may lag behind the store.
