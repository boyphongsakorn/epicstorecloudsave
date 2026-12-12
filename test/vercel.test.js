import test from 'node:test';
import assert from 'node:assert/strict';

const GAME_ID = 'a7364ebfa54147f1b90f78a81c8093f7';

const searchOffer = {
  id: GAME_ID,
  title: 'Alan Wake 2',
  developerDisplayName: 'Remedy Entertainment',
  offerType: 'BASE_GAME',
  productSlug: 'alan-wake-2',
  keyImages: [{ type: 'OfferImageTall', url: 'https://cdn.example/tall.jpg' }],
  tags: [{ id: '21894', name: 'Cloud Saves' }],
  price: { originalPrice: 4999, discountPrice: 4999, precision: 2, currencyCode: 'USD' },
};

const detailOffer = {
  ...searchOffer,
  description: 'A survival horror game.',
  longDescription: '<p>A survival horror game.</p>',
};

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(),
    text: async () => JSON.stringify(body),
    json: async () => body,
  };
}

function makeRes() {
  return {
    statusCode: null,
    headers: null,
    body: '',
    writeHead(status, headers) {
      this.statusCode = status;
      this.headers = headers;
    },
    end(chunk) {
      if (chunk !== undefined) this.body += chunk;
    },
  };
}

function installFetch() {
  const calls = [];
  globalThis.fetch = async (url) => {
    const value = String(url);
    calls.push(value);
    if (value.endsWith('/features')) {
      return jsonResponse({ features: ['Single Player'], epicFeatures: ['Cloud Saves'] });
    }
    if (value.includes('/offers/')) return jsonResponse(detailOffer);
    if (value.includes('/autocomplete')) return jsonResponse({ elements: [searchOffer] });
    if (value.includes('/api/storesearch/')) {
      return jsonResponse({ items: [{ id: 1145360, name: searchOffer.title, type: 'app' }] });
    }
    if (value.includes('/api/appdetails/')) {
      return jsonResponse({
        1145360: {
          success: true,
          data: { categories: [{ id: 23, description: 'Steam Cloud' }] },
        },
      });
    }
    return jsonResponse({ total: 1, page: 1, limit: 24, offers: [searchOffer] });
  };
  return calls;
}

async function withMockFetch(run) {
  const original = globalThis.fetch;
  const calls = installFetch();
  try {
    await run(calls);
  } finally {
    globalThis.fetch = original;
  }
}

test('Vercel search function returns the API payload', async () => {
  await withMockFetch(async (calls) => {
    const { default: handler } = await import('../api/search.js?vercel-search=1');
    const res = makeRes();
    await handler(
      { method: 'GET', url: '/api/search?q=Alan%20Wake%202&country=US', headers: {}, query: {} },
      res,
    );

    assert.equal(res.statusCode, 200);
    const data = JSON.parse(res.body);
    assert.equal(data.offers.length, 1);
    assert.equal(data.offers[0].cloudSave, true);
    assert.equal(data.cloudSaveTag, '21894');
    assert.match(res.headers['cache-control'], /s-maxage=300/);
    assert.ok(calls.some((url) => url.includes('/search/v2/search')));
  });
});

test('Vercel search function supports browse mode', async () => {
  await withMockFetch(async () => {
    const { default: handler } = await import('../api/search.js?vercel-browse=1');
    const res = makeRes();
    await handler(
      { method: 'GET', url: '/api/search?browse=1&cloudOnly=1', headers: {}, query: {} },
      res,
    );

    assert.equal(res.statusCode, 200);
    const data = JSON.parse(res.body);
    assert.equal(data.browse, true);
    assert.equal(data.query, '');
    assert.equal(data.offers.length, 1);
  });
});

test('Vercel suggest function returns typo-tolerant suggestions', async () => {
  await withMockFetch(async () => {
    const { default: handler } = await import('../api/suggest.js?vercel-suggest=1');
    const res = makeRes();
    await handler(
      { method: 'GET', url: '/api/suggest?q=Hadse&country=US', headers: {}, query: {} },
      res,
    );

    assert.equal(res.statusCode, 200);
    const data = JSON.parse(res.body);
    assert.equal(data.suggestions[0].title, 'Alan Wake 2');
  });
});

test('Vercel steam function returns Steam Cloud status', async () => {
  await withMockFetch(async () => {
    const { default: handler } = await import('../api/steam.js?vercel-steam=1');
    const res = makeRes();
    await handler(
      { method: 'GET', url: '/api/steam?title=Alan%20Wake%202&country=US', headers: {}, query: {} },
      res,
    );

    assert.equal(res.statusCode, 200);
    const data = JSON.parse(res.body);
    assert.equal(data.steam.found, true);
    assert.equal(data.steam.cloudSave, true);
    assert.equal(data.steam.appId, '1145360');
  });
});

test('Vercel game page renders HTML with SEO metadata', async () => {
  await withMockFetch(async () => {
    const { default: handler } = await import('../api/game/[id].js?vercel-page=1');
    const res = makeRes();
    await handler(
      {
        method: 'GET',
        url: `/game/${GAME_ID}`,
        headers: { host: 'example.test', 'x-forwarded-proto': 'https' },
        query: { id: GAME_ID },
      },
      res,
    );

    assert.equal(res.statusCode, 200);
    assert.match(res.headers['content-type'], /text\/html/);
    assert.match(res.body, /"@type":"VideoGame"/);
    assert.match(res.body, /https:\/\/example\.test\/game\//);
  });
});

test('Vercel game function reads the dynamic id', async () => {
  await withMockFetch(async () => {
    const { default: handler } = await import('../api/games/[id].js?vercel-game=1');
    const res = makeRes();
    // Simulate runtimes where the dynamic query param is not populated.
    await handler({ method: 'GET', url: `/api/games/${GAME_ID}`, headers: {}, query: {} }, res);

    assert.equal(res.statusCode, 200);
    const data = JSON.parse(res.body);
    assert.equal(data.game.title, 'Alan Wake 2');
    assert.equal(data.game.cloudSave, true);
  });
});

test('Vercel health function works without upstream calls', async () => {
  await withMockFetch(async (calls) => {
    const { default: handler } = await import('../api/health.js?vercel-health=1');
    const res = makeRes();
    await handler({ method: 'GET', url: '/api/health', headers: {}, query: {} }, res);

    assert.equal(res.statusCode, 200);
    assert.deepEqual(JSON.parse(res.body), { ok: true, cloudSaveTag: '21894' });
    assert.equal(calls.length, 0);
  });
});

test('Vercel handlers reject non-GET requests', async () => {
  await withMockFetch(async () => {
    const { default: handler } = await import('../api/search.js?vercel-method=1');
    const res = makeRes();
    await handler({ method: 'POST', url: '/api/search', headers: {}, query: {} }, res);

    assert.equal(res.statusCode, 405);
    assert.equal(res.headers.allow, 'GET, HEAD');
  });
});

test('Vercel game function validates malformed ids', async () => {
  await withMockFetch(async () => {
    const { default: handler } = await import('../api/games/[id].js?vercel-bad-id=1');
    const res = makeRes();
    await handler(
      { method: 'GET', url: '/api/games/nope', headers: {}, query: { id: 'nope' } },
      res,
    );

    assert.equal(res.statusCode, 400);
    assert.equal(JSON.parse(res.body).error.code, 'INVALID_REQUEST');
  });
});
