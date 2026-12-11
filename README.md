# Epic Cloud Save Finder

Search the Epic Games Store catalog and see whether a game advertises **Cloud Saves**.

![Node.js](https://img.shields.io/badge/Node.js-%3E%3D20-3c873a) ![No dependencies](https://img.shields.io/badge/dependencies-0-8b6cff)

## Run it

Requires Node.js 20 or newer. There are no npm dependencies and no build step.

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

- Game title, cover, developer/publisher, price, and store tags.
- A clear **Cloud saves / No cloud saves / Unknown** badge.
- A cloud-saves-only filter and region selector for pricing.
- A detail dialog with description, features, release date, and a link to the Epic Store page.

## How cloud save support is detected

Epic tags store offers with a `Cloud Saves` feature. The tag's id (`21894`) is stable, so the server checks that id first and falls back to the localized tag name. If tags are missing, the game detail endpoint uses Epic's feature list (`epicFeatures`) as a fallback.

A missing tag means the feature is **not advertised on the store page**. A game may still sync saves through its own service (Steam Cloud, Ubisoft Connect, etc.), so the UI calls this out.

## Data source

The official `store.epicgames.com/graphql` endpoint is protected by Cloudflare challenges for server-side requests. This app uses the public [EGData](https://egdata.app) catalog API instead:

- `GET /search/v2/search?title=…&offerType=BASE_GAME&country=…`
- `GET /offers/:id`
- `GET /offers/:id/features`

Anonymous EGData search is limited (roughly 28 requests/minute). The server caches responses for 5 minutes and surfaces `429` responses with a `Retry-After` hint.

## API

| Endpoint | Description |
| --- | --- |
| `GET /api/search?q=hades&page=1&country=US&cloudOnly=1` | Search base games, optionally cloud-save only. |
| `GET /api/games/:id` | Full details plus tags and Epic features for one offer. |
| `GET /api/health` | Health check and the cloud-save tag id. |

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
server.js          HTTP server, static files, /api routes, error mapping
src/epic.js        EGData client, normalization, cloud-save detection, cache
public/index.html  UI shell
public/app.js      search, filtering, rendering, detail dialog
public/styles.css  responsive dark theme
test/              node:test suites using mocked fetch
```

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port |
| `HOST` | `0.0.0.0` | Bind address |
| `EGDATA_API_BASE` | `https://api.egdata.app` | Override the catalog API base URL |

Prices are shown in the selected region's currency. Data and availability come from Epic's public catalog and may lag behind the store.
