# AGENTS.md

## Run

- Node.js >= 20, zero npm dependencies, no build step. Do not add a bundler/framework without a strong reason.
- `npm start` → http://localhost:3000. `npm run dev` uses `node --watch`.
- `npm test` (offline, mocked fetch). `npm run check` syntax-checks server and browser JS.
- Single file / single test: `node --test test/epic.test.js`, `node --test --test-name-pattern="cloud" test/epic.test.js`.

## Architecture

- `dev-server.js` — local zero-dependency HTTP server; exports `createServer({ epic, publicDir })` for tests; serves `public/` and `/api/*`.
- `src/api.js` — shared API router used by both `dev-server.js` and the Vercel Functions in `api/`. Put route logic here, not in each entrypoint.
- `api/` — Vercel Functions (`search.js`, `health.js`, `games/[id].js`). Vercel serves `public/**` statically.
- `src/epic.js` — EGData client, response normalization, cloud-save detection, in-memory LRU/TTL cache.
- `public/` — vanilla HTML/CSS/ES modules; no client framework or build. Browser calls only same-origin `/api/*`.
- Env: `PORT` (3000), `HOST` (0.0.0.0), `EGDATA_API_BASE`.

## Theme / UI

- `public/styles.css` is a dark “Neon HUD” system: deep navy, violet `#7C3AED`, rose `#F43F5E`, Russo One display + Chakra Petch body (Google Fonts). Tokens live in `:root`.
- Status colors are semantic: mint = cloud saves, slate = no cloud saves, amber = unknown. Do not reuse them as decoration.
- Result cards stagger via the `--i` custom property set in `app.js`; keep `animation-fill-mode: backwards` so the hover transform is not overridden.
- Keep visible keyboard focus (inset rings on clipped buttons), dark-mode text contrast, and `prefers-reduced-motion` handling.

## Data source / cloud saves

- Official `store.epicgames.com/graphql` is Cloudflare-blocked for server requests. Do not switch back to it; use EGData (`https://api.egdata.app`): `/search/v2/search`, `/offers/:id`, `/offers/:id/features`.
- Cloud save source of truth is Epic's feature tag id `21894` (`Cloud Saves`); fall back to the tag name, then `epicFeatures` from the features endpoint. Search results already include tags, so no per-game request is needed for the list.
- Default search is `offerType=BASE_GAME` to exclude DLC/editions/demos. Cloud filter is the `tags=21894` query param.
- Anonymous EGData search is limited (~28 req/min). Keep the 5-minute cache; handle 429 + `Retry-After`; do not add request loops or retry storms.
- Prices are integer minor units plus `precision` (usually 2); `src/epic.js#normalizePrice` converts them.

## Conventions

- ESM (`"type": "module"`), Node built-ins only, `node:test` + `node:assert/strict`.
- Keep dynamic catalog text out of `innerHTML`; use `textContent`/`createElement`. `htmlToText` uses `DOMParser` for Epic's HTML descriptions.
- Static serving must keep the path-traversal guard in `serveStatic`; tests pass a `publicDir`.
- Validate offer ids (`32` hex chars) and search length (2–100) before upstream calls.
- Subpath deployments: never add root-absolute browser URLs (`/api/...`, `/styles.css`, `/?q=`). `public/app.js` derives `APP_BASE` from `import.meta.url` and uses it for fetches/history; HTML assets stay relative. `dev-server.js#resolveRoutePath` strips `X-Forwarded-Prefix` or a forwarded `/proxy/<port>/` prefix.
- Vercel: keep the root entry named `dev-server.js`, not `server.js` — Vercel auto-detects `server.js` as a Node backend and would conflict with `api/` + `public/`. The Vercel deploy needs no build step.

## Testing

- Tests must stay offline: inject `fetchImpl` into `createEpicClient` or a fake `epic` into `createServer`.
- `test/epic.test.js` covers normalization, cache, rate limits, malformed responses. `test/server.test.js` covers API routing, static serving, 404/405, and traversal.
