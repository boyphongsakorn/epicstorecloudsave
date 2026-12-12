# AGENTS.md

## Run

- Node.js >= 20, zero npm dependencies, no build step. Do not add a bundler/framework without a strong reason.
- `npm start` → http://localhost:3000. `npm run dev` uses `node --watch`.
- `npm test` (offline, mocked fetch). `npm run check` syntax-checks server and browser JS.
- Single file / single test: `node --test test/epic.test.js`, `node --test --test-name-pattern="cloud" test/epic.test.js`.

## Architecture

- `dev-server.js` — local zero-dependency HTTP server; exports `createServer({ epic, steam, publicDir })` for tests; serves `public/` and `/api/*`.
- `src/api.js` — shared API router used by both `dev-server.js` and the Vercel Functions in `api/`. Put route logic here, not in each entrypoint.
- `api/` — Vercel Functions (`search.js`, `suggest.js`, `steam.js`, `health.js`, `games/[id].js`, `game/[id].js`, `sitemap.js`, `robots.js`). Vercel serves `public/**` statically.
- `src/game-page.js` — server-rendered `/game/:id` pages (SEO metadata, Open Graph, JSON-LD, share) plus sitemap/robots. `vercel.json` rewrites the clean URLs.
- `src/epic.js` — EGData client, response normalization, cloud-save detection, in-memory LRU/TTL cache.
- `src/steam.js` — Steam Store search + appdetails Cloud check (`category id 23`), title matching, 1-hour cache.
- `public/` — vanilla HTML/CSS/ES modules; no client framework or build. Browser calls only same-origin `/api/*`.
- Env: `PORT` (3000), `HOST` (0.0.0.0), `EGDATA_API_BASE`.

## Theme / UI

- `public/styles.css` is a one-screen “catalog console”: deep graphite, electric blue `#2563EB`, mint cloud status, amber unknown; self-hosted Space Grotesk display + DM Sans body (`public/fonts/*.woff2`). No violet. Tokens live in `:root`.
- Layout contract: `body` never scrolls; `.app` is `100dvh`; `.workspace` is a fixed sidebar + results grid; only `.results-scroll` (and the sidebar on short screens) scrolls. Do not reintroduce a page-level hero or page scroll.
- Initial state is a live browse (`/api/search?browse=1`) of recently updated cloud-save games, so the first screen is useful without typing.
- Result rows are `.game-row` (not cards). They stagger via the `--i` custom property set in `app.js`; keep `animation-fill-mode: backwards`.
- Cover art is normalized in `src/epic.js`: `thumbnail` is a 160×200 Epic CDN resize, `imageLarge` is 600×750, and both are wrapped in `https://img.gs/fhcphvsghs/quality=low/<encoded source>` for image caching. Keep the source URL encoded; never double-prefix an already-proxied URL.
- Status colors are semantic: mint = cloud saves, slate = no cloud saves, amber = unknown. Do not reuse them as decoration.
- Keep visible keyboard focus, dark-mode text contrast, >=44px touch targets where possible, and `prefers-reduced-motion` handling.

## Data source / cloud saves

- Official `store.epicgames.com/graphql` is Cloudflare-blocked for server requests. Do not switch back to it; use EGData (`https://api.egdata.app`): `/search/v2/search`, `/offers/:id`, `/offers/:id/features`.
- Browse mode (`epic.browseGames`, `GET /api/search?browse=1`) is the same search endpoint with `tags=21894`, `offerType=BASE_GAME`, and `sortBy=lastModifiedDate&sortDir=desc`; it deliberately has no title requirement.
- Epic store links must prefer `offerMappings[].pageSlug` (`productHome` first), then `productSlug`, then `urlSlug`. Some offers put a 32-char offer id in `urlSlug`, which produces a 404; `storeSlugFrom` rejects id-like slugs and falls back to the store browse/search URL.
- Typo tolerance: `epic.autocompleteGames` calls EGData `/autocomplete` for the search dropdown and for zero-result corrections. `isLikelyTitleMatch` (Levenshtein guard) prevents wild corrections; successful corrections return `correctedFrom`/`correctedQuery` and the UI shows a fuzzy-match note.
- `/api/suggest` always enriches no-Epic-cloud suggestions through Steam (`enrichSteamSuggestions`). Steam-only suggestions get `cloudSaveOnSteam: true` and render the green “Cloud saves on Steam” badge in both filter modes. With `cloudOnly=1`, suggestions with no cloud on either service are removed; with `cloudOnly=0`, they stay with their normal Epic badge. Do not remove this annotation or the Steam lookup cache.
- The search input does not auto-run full searches on every keystroke; typing fetches suggestions, and Enter/click runs the search. Keep the 220ms suggestion debounce and client cache to respect the catalog rate limit.
- Steam CTA: detail calls `/api/steam?title=…` and inserts a compact “Buy on Steam” button inline with the Epic and Open game page actions (full phrase stays in `title`/`aria-label`) only when `steam.found && steam.cloudSave === true`. When Epic has no cloud but Steam does, replace the dialog’s “No cloud saves” badge with the green Steam “Cloud saves on Steam” badge. Rows without Epic cloud (`cloudSave !== true`) are lazily enriched through an IntersectionObserver with concurrency 2; when Steam Cloud is true, replace the row’s Epic badge with a green “Cloud saves on Steam” Steam link. Never enrich Epic-cloud rows, never block rendering, and stay silent on Steam failure/absence. Steam results cache for 1 hour. Row details use a full-row `.row-open` button and the Steam link sits above it (z-index 2) — keep that structure to avoid nested interactive controls.
- Cloud save source of truth is Epic's feature tag id `21894` (`Cloud Saves`); fall back to the tag name, then `epicFeatures` from the features endpoint. Search results already include tags, so no per-game request is needed for the list.
- Default search is `offerType=BASE_GAME` to exclude DLC/editions/demos. Cloud filter is the `tags=21894` query param.
- Anonymous EGData search is limited (~28 req/min). Keep the 5-minute cache; handle 429 + `Retry-After`; do not add request loops or retry storms.
- Prices are integer minor units plus `precision` (usually 2); `src/epic.js#normalizePrice` converts them.

## Conventions

- ESM (`"type": "module"`), Node built-ins only, `node:test` + `node:assert/strict`.
- Keep dynamic catalog text out of `innerHTML`; use `textContent`/`createElement`. `htmlToText` uses `DOMParser` for Epic's HTML descriptions.
- Static serving must keep the path-traversal guard in `serveStatic`; tests pass a `publicDir`.
- SEO pages: keep `/game/:id` server-rendered, canonical/OG/JSON-LD intact, all catalog text HTML-escaped, and the sitemap/robots rewrites working. Result titles link to game pages; don’t turn those into button-only interactions. Game-page Steam lookups are capped at 3s so the page still renders if Steam is slow.
- Validate offer ids (`32` hex chars) and search length (2–100) before upstream calls.
- Subpath deployments: never add root-absolute browser URLs (`/api/...`, `/styles.css`, `/?q=`). `public/app.js` derives `APP_BASE` from `import.meta.url` and uses it for fetches/history; HTML assets stay relative. `dev-server.js#resolveRoutePath` strips `X-Forwarded-Prefix` or a forwarded `/proxy/<port>/` prefix.
- Vercel: keep the root entry named `dev-server.js`, not `server.js` — Vercel auto-detects `server.js` as a Node backend and would conflict with `api/` + `public/`. The Vercel deploy needs no build step.

## Testing

- Tests must stay offline: inject `fetchImpl` into `createEpicClient` or a fake `epic` into `createServer`.
- `test/epic.test.js` covers normalization, cache, rate limits, fuzzy matching/corrections, and malformed responses. `test/server.test.js` covers API routing, suggestions, browse, static serving, 404/405, and traversal. `test/vercel.test.js` exercises the Vercel entrypoints.
