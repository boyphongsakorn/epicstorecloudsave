import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CLOUD_SAVE_TAG_ID,
  UpstreamError,
  ValidationError,
  createEpicClient,
  detectCloudSave,
  normalizeOffer,
  normalizePrice,
} from '../src/epic.js';

const GAME_ID = 'a7364ebfa54147f1b90f78a81c8093f7';

function jsonResponse(body, { status = 200, headers = {} } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(headers),
    text: async () => JSON.stringify(body),
  };
}

function sampleOffer(overrides = {}) {
  return {
    id: GAME_ID,
    title: 'Alan Wake 2',
    developerDisplayName: 'Remedy Entertainment',
    publisherDisplayName: 'Epic Games Publishing',
    offerType: 'BASE_GAME',
    releaseDate: '2023-10-27T00:00:00.000Z',
    productSlug: 'alan-wake-2',
    price: {
      originalPrice: 4999,
      discountPrice: 3749,
      discountPercent: 25,
      precision: 2,
      currencyCode: 'USD',
    },
    keyImages: [
      { type: 'OfferImageWide', url: 'https://cdn.example/wide.jpg' },
      { type: 'OfferImageTall', url: 'https://cdn.example/tall.jpg' },
    ],
    tags: [
      { id: '1218', name: 'Horror' },
      { id: CLOUD_SAVE_TAG_ID, name: 'Cloud Saves' },
    ],
    ...overrides,
  };
}

test('detectCloudSave prefers the stable Epic tag id', () => {
  assert.equal(detectCloudSave([{ id: CLOUD_SAVE_TAG_ID, name: 'Anything' }]), true);
  assert.equal(detectCloudSave([{ id: '1', name: 'cloud saves' }]), true);
  assert.equal(detectCloudSave([{ id: '1', name: 'Achievements' }]), false);
  assert.equal(detectCloudSave([]), null);
  assert.equal(detectCloudSave(undefined), null);
});

test('normalizePrice converts minor units and keeps discounts', () => {
  assert.deepEqual(
    normalizePrice({
      originalPrice: 4999,
      discountPrice: 3749,
      discountPercent: 25,
      precision: 2,
      currencyCode: 'USD',
    }),
    { original: 49.99, final: 37.49, currency: 'USD', discountPercent: 25 },
  );
  assert.equal(normalizePrice(null), null);
  assert.equal(normalizePrice({ originalPrice: null }), null);
});

test('normalizeOffer extracts store details and cloud save status', () => {
  const game = normalizeOffer(sampleOffer());

  assert.equal(game.id, GAME_ID);
  assert.equal(game.title, 'Alan Wake 2');
  assert.equal(game.developer, 'Remedy Entertainment');
  assert.equal(game.cloudSave, true);
  assert.equal(game.cloudSaveSource, 'tag');
  assert.equal(game.image, 'https://cdn.example/tall.jpg');
  assert.equal(game.thumbnail, 'https://cdn.example/tall.jpg');
  assert.equal(game.imageLarge, 'https://cdn.example/tall.jpg');
  assert.equal(game.storeUrl, 'https://store.epicgames.com/en-US/p/alan-wake-2');
  assert.equal(game.price.final, 37.49);
});

test('normalizeOffer adds small Epic CDN thumbnails', () => {
  const game = normalizeOffer(
    sampleOffer({
      keyImages: [
        {
          type: 'OfferImageTall',
          url: 'https://cdn1.epicgames.com/offer/game/cover.jpg',
        },
      ],
    }),
  );

  const thumbnail = new URL(game.thumbnail);
  const large = new URL(game.imageLarge);
  assert.equal(thumbnail.searchParams.get('resize'), '1');
  assert.equal(thumbnail.searchParams.get('w'), '160');
  assert.equal(thumbnail.searchParams.get('h'), '200');
  assert.equal(large.searchParams.get('w'), '600');
  assert.equal(large.searchParams.get('h'), '750');
});

test('normalizeOffer reports unknown when tags are absent', () => {
  const game = normalizeOffer(sampleOffer({ tags: undefined, productSlug: null }));

  assert.equal(game.cloudSave, null);
  assert.match(game.storeUrl, /^https:\/\/store\.epicgames\.com\/en-US\/browse\?q=Alan%20Wake%202$/);
});

test('searchGames builds the EGData query, normalizes results, and caches', async () => {
  const calls = [];
  const client = createEpicClient({
    fetchImpl: async (url) => {
      calls.push(url);
      return jsonResponse({
        total: 1,
        page: 1,
        limit: 24,
        offers: [sampleOffer()],
      });
    },
  });

  const result = await client.searchGames({ query: 'Alan Wake 2', country: 'gb', cloudOnly: true });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].searchParams.get('title'), 'Alan Wake 2');
  assert.equal(calls[0].searchParams.get('country'), 'GB');
  assert.equal(calls[0].searchParams.get('offerType'), 'BASE_GAME');
  assert.equal(calls[0].searchParams.get('tags'), CLOUD_SAVE_TAG_ID);
  assert.equal(result.offers.length, 1);
  assert.equal(result.offers[0].cloudSave, true);
  assert.equal(result.total, 1);
  assert.equal(result.hasMore, false);

  const cached = await client.searchGames({ query: 'Alan Wake 2', country: 'gb', cloudOnly: true });
  assert.equal(calls.length, 1);
  assert.equal(cached.cached, true);
});

test('browseGames returns recent games without requiring a title', async () => {
  const calls = [];
  const client = createEpicClient({
    fetchImpl: async (url) => {
      calls.push(url);
      return jsonResponse({ total: 40, page: 1, limit: 24, offers: [sampleOffer()] });
    },
  });

  const result = await client.browseGames({ cloudOnly: true, country: 'gb' });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].searchParams.get('title'), null);
  assert.equal(calls[0].searchParams.get('tags'), CLOUD_SAVE_TAG_ID);
  assert.equal(calls[0].searchParams.get('sortBy'), 'lastModifiedDate');
  assert.equal(calls[0].searchParams.get('sortDir'), 'desc');
  assert.equal(calls[0].searchParams.get('offerType'), 'BASE_GAME');
  assert.equal(calls[0].searchParams.get('country'), 'GB');
  assert.equal(result.offers.length, 1);
  assert.equal(result.hasMore, true);
});

test('browseGames can include non-cloud games', async () => {
  const calls = [];
  const client = createEpicClient({
    fetchImpl: async (url) => {
      calls.push(url);
      return jsonResponse({ total: 1, page: 1, limit: 24, offers: [sampleOffer({ tags: [] })] });
    },
  });

  const result = await client.browseGames({ cloudOnly: false });

  assert.equal(calls[0].searchParams.get('tags'), null);
  assert.equal(result.offers[0].cloudSave, null);
});

test('searchGames validates short queries and caps pagination', async () => {
  const client = createEpicClient({
    fetchImpl: async () => jsonResponse({ offers: [], total: 0 }),
  });

  await assert.rejects(() => client.searchGames({ query: 'a' }), ValidationError);

  const result = await client.searchGames({ query: 'ab', page: 99, limit: 99 });
  assert.equal(result.page, 10);
  assert.equal(result.limit, 28);
});

test('getGame merges the features endpoint when tags are missing', async () => {
  const client = createEpicClient({
    fetchImpl: async (url) => {
      if (url.pathname.endsWith('/features')) {
        return jsonResponse({
          features: ['Single Player'],
          epicFeatures: ['Achievements', 'Cloud Saves'],
        });
      }
      return jsonResponse(
        sampleOffer({
          tags: [],
          description: 'A survival horror game.',
          longDescription: '<p>A survival horror game.</p>',
        }),
      );
    },
  });

  const game = await client.getGame(GAME_ID);

  assert.equal(game.cloudSave, true);
  assert.equal(game.cloudSaveSource, 'features');
  assert.equal(game.description, 'A survival horror game.');
  assert.deepEqual(game.epicFeatures, ['Achievements', 'Cloud Saves']);
});

test('getGame trusts a positive feature signal over a stale tag', async () => {
  const client = createEpicClient({
    fetchImpl: async (url) => {
      if (url.pathname.endsWith('/features')) {
        return jsonResponse({ features: [], epicFeatures: ['Cloud Saves'] });
      }
      return jsonResponse(sampleOffer({ tags: [{ id: '1', name: 'Achievements' }] }));
    },
  });

  const game = await client.getGame(GAME_ID);

  assert.equal(game.cloudSave, true);
  assert.equal(game.cloudSaveSource, 'features');
});

test('getGame reports unknown when neither source has data', async () => {
  const client = createEpicClient({
    fetchImpl: async (url) => {
      if (url.pathname.endsWith('/features')) {
        return jsonResponse({ features: [], epicFeatures: [] });
      }
      return jsonResponse(sampleOffer({ tags: [] }));
    },
  });

  const game = await client.getGame(GAME_ID);

  assert.equal(game.cloudSave, null);
  assert.equal(game.cloudSaveSource, null);
});

test('getGame rejects malformed ids without calling upstream', async () => {
  let called = false;
  const client = createEpicClient({
    fetchImpl: async () => {
      called = true;
      return jsonResponse({});
    },
  });

  await assert.rejects(() => client.getGame('../../etc/passwd'), ValidationError);
  assert.equal(called, false);
});

test('rate limits surface a retry-after value', async () => {
  const client = createEpicClient({
    fetchImpl: async () =>
      jsonResponse({ error: 'rate limited' }, { status: 429, headers: { 'retry-after': '12' } }),
  });

  await assert.rejects(
    () => client.searchGames({ query: 'hades' }),
    (error) => {
      assert.ok(error instanceof UpstreamError);
      assert.equal(error.status, 429);
      assert.equal(error.retryAfter, 12);
      return true;
    },
  );
});

test('unreadable upstream payloads become a 502', async () => {
  const client = createEpicClient({
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      headers: new Headers(),
      text: async () => '<html>not json</html>',
    }),
  });

  await assert.rejects(
    () => client.searchGames({ query: 'hades' }),
    (error) => error instanceof UpstreamError && error.status === 502,
  );
});
