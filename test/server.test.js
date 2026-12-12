import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from '../dev-server.js';

const STEAM = {
  found: true,
  appId: '1145360',
  name: 'Hades',
  cloudSave: true,
  url: 'https://store.steampowered.com/app/1145360/',
};

const GAME = {
  id: 'a7364ebfa54147f1b90f78a81c8093f7',
  title: 'Alan Wake 2',
  developer: 'Remedy Entertainment',
  cloudSave: true,
  cloudSaveSource: 'tag',
  tags: [{ id: '21894', name: 'Cloud Saves' }],
  price: { original: 49.99, final: 37.49, currency: 'USD', discountPercent: 25 },
  image: null,
  storeUrl: 'https://store.epicgames.com/en-US/p/alan-wake-2',
};

async function withServer(run) {
  const calls = [];
  const epic = {
    async searchGames(params) {
      calls.push(params);
      return {
        offers: [GAME],
        total: 1,
        page: params.page ?? 1,
        limit: 24,
        hasMore: false,
      };
    },
    async browseGames(params) {
      calls.push({ ...params, browse: true });
      return {
        offers: [GAME],
        total: 1,
        page: params.page ?? 1,
        limit: 24,
        hasMore: false,
      };
    },
    async autocompleteGames(params) {
      calls.push({ ...params, suggest: true });
      return { suggestions: [GAME] };
    },
    async getGame(id) {
      calls.push({ id });
      return GAME;
    },
  };
  const steam = {
    async lookupGame(params) {
      calls.push({ ...params, steam: true });
      return STEAM;
    },
  };

  const server = createServer({ epic, steam });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();

  try {
    await run({ base: `http://127.0.0.1:${port}`, calls });
  } finally {
    server.close();
    await once(server, 'close');
  }
}

test('GET /api/search proxies and shapes results', async () => {
  await withServer(async ({ base, calls }) => {
    const response = await fetch(`${base}/api/search?q=Alan%20Wake%202&country=GB&cloudOnly=1`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('cache-control'), /s-maxage=300/);

    const data = await response.json();
    assert.equal(data.offers.length, 1);
    assert.equal(data.cloudSaveTag, '21894');
    assert.equal(data.query, 'Alan Wake 2');
    assert.equal(calls[0].country, 'GB');
    assert.equal(calls[0].cloudOnly, true);
  });
});

test('GET /api/search?browse=1 returns recent catalog results', async () => {
  await withServer(async ({ base, calls }) => {
    const response = await fetch(`${base}/api/search?browse=1&cloudOnly=1`);
    assert.equal(response.status, 200);

    const data = await response.json();
    assert.equal(data.browse, true);
    assert.equal(data.query, '');
    assert.equal(data.offers.length, 1);
    assert.equal(calls[0].browse, true);
    assert.equal(calls[0].cloudOnly, true);
  });
});

test('GET /api/suggest proxies typo-tolerant suggestions', async () => {
  await withServer(async ({ base, calls }) => {
    const response = await fetch(`${base}/api/suggest?q=Hadse&country=US`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('cache-control'), /s-maxage=300/);

    const data = await response.json();
    assert.equal(data.suggestions.length, 1);
    assert.equal(calls[0].suggest, true);
    assert.equal(calls[0].query, 'Hadse');
  });
});

test('GET /api/steam returns Steam Cloud status', async () => {
  await withServer(async ({ base, calls }) => {
    const response = await fetch(`${base}/api/steam?title=Hades&country=US`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('cache-control'), /s-maxage=3600/);

    const data = await response.json();
    assert.deepEqual(data.steam, STEAM);
    assert.equal(calls[0].steam, true);
    assert.equal(calls[0].title, 'Hades');
  });
});

test('GET /game/:id renders a crawlable SEO page', async () => {
  await withServer(async ({ base }) => {
    const response = await fetch(`${base}/game/${GAME.id}`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /text\/html/);

    const html = await response.text();
    assert.match(html, /<title>Alan Wake 2 cloud saves/);
    assert.match(html, /rel="canonical" href="http:\/\/127\.0\.0\.1:\d+\/game\//);
    assert.match(html, /"@type":"VideoGame"/);
    assert.match(html, /"@type":"FAQPage"/);
    assert.match(html, /Steam Cloud/);
    assert.match(html, /Steam better as this/);
    assert.match(html, /game\.css/);
  });
});

test('GET /game/:id returns an HTML 404 for invalid ids', async () => {
  await withServer(async ({ base }) => {
    const response = await fetch(`${base}/game/not-a-real-id`);
    assert.equal(response.status, 404);
    const html = await response.text();
    assert.match(html, /noindex/);
    assert.match(html, /Game not found/);
  });
});

test('GET /sitemap.xml and /robots.txt expose crawlable pages', async () => {
  await withServer(async ({ base }) => {
    const sitemap = await fetch(`${base}/sitemap.xml`);
    assert.equal(sitemap.status, 200);
    assert.match(sitemap.headers.get('content-type'), /application\/xml/);
    const xml = await sitemap.text();
    assert.match(xml, /<urlset/);
    assert.match(xml, new RegExp(`/game/${GAME.id}`));

    const robots = await fetch(`${base}/robots.txt`);
    assert.equal(robots.status, 200);
    const body = await robots.text();
    assert.match(body, /Sitemap: http:\/\/127\.0\.0\.1:\d+\/sitemap\.xml/);
  });
});

test('GET /api/games/:id returns the detail payload', async () => {
  await withServer(async ({ base }) => {
    const response = await fetch(`${base}/api/games/${GAME.id}`);
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.game.title, 'Alan Wake 2');
  });
});

test('unknown API routes return JSON 404', async () => {
  await withServer(async ({ base }) => {
    const response = await fetch(`${base}/api/unknown`);
    assert.equal(response.status, 404);
    const data = await response.json();
    assert.equal(data.error.code, 'NOT_FOUND');
  });
});

test('non-GET methods are rejected with 405', async () => {
  await withServer(async ({ base }) => {
    const response = await fetch(`${base}/api/search`, { method: 'POST' });
    assert.equal(response.status, 405);
    assert.equal(response.headers.get('allow'), 'GET, HEAD');
  });
});

test('the static homepage is served', async () => {
  await withServer(async ({ base }) => {
    const response = await fetch(base);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /text\/html/);
    const html = await response.text();
    assert.match(html, /Cloud Save Finder/);
    assert.doesNotMatch(html, /(?:href|src)="\//, 'assets must be proxy-relative');
  });
});

test('routes keep working under a proxy prefix', async () => {
  await withServer(async ({ base }) => {
    const page = await fetch(`${base}/proxy/3000/`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /Cloud Save Finder/);

    const css = await fetch(`${base}/proxy/3000/styles.css`);
    assert.equal(css.status, 200);
    assert.match(css.headers.get('content-type'), /text\/css/);

    const font = await fetch(`${base}/proxy/3000/fonts/dm-sans.woff2`);
    assert.equal(font.status, 200);
    assert.match(font.headers.get('content-type'), /font\/woff2/);

    const steamIcon = await fetch(`${base}/proxy/3000/steam.svg`);
    assert.equal(steamIcon.status, 200);
    assert.match(steamIcon.headers.get('content-type'), /image\/svg/);

    const search = await fetch(`${base}/proxy/3000/api/search?q=Alan`);
    assert.equal(search.status, 200);
    const data = await search.json();
    assert.equal(data.offers.length, 1);
  });
});

test('X-Forwarded-Prefix is honored when the prefix is forwarded', async () => {
  await withServer(async ({ base }) => {
    const response = await fetch(`${base}/proxy/3000/api/search?q=Alan`, {
      headers: { 'x-forwarded-prefix': '/proxy/3000' },
    });
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.offers.length, 1);
  });
});

test('Google site verification file is served at the root and via proxy', async () => {
  await withServer(async ({ base }) => {
    const response = await fetch(`${base}/googlee8dd1e58f2110d9d.html`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /text\/html/);
    assert.equal(
      (await response.text()).trim(),
      'google-site-verification: googlee8dd1e58f2110d9d.html',
    );

    const proxied = await fetch(`${base}/proxy/3000/googlee8dd1e58f2110d9d.html`);
    assert.equal(proxied.status, 200);
  });
});

test('static path traversal is rejected', async () => {
  await withServer(async ({ base }) => {
    const response = await fetch(`${base}/%2e%2e/package.json`);
    assert.ok([403, 404].includes(response.status));
    const body = await response.text();
    assert.doesNotMatch(body, /epic-cloud-save-finder/);
  });
});
