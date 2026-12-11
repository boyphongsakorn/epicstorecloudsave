import test from 'node:test';
import assert from 'node:assert/strict';
import { chooseSteamApp, createSteamClient } from '../src/steam.js';

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(),
    json: async () => body,
  };
}

test('chooseSteamApp prefers the exact game over a sequel', () => {
  const app = chooseSteamApp(
    [
      { id: 1145350, name: 'Hades II', type: 'app' },
      { id: 1145360, name: 'Hades', type: 'app' },
    ],
    'Hades',
  );

  assert.equal(app.id, 1145360);
});

test('chooseSteamApp matches common edition suffixes', () => {
  assert.equal(
    chooseSteamApp(
      [
        { id: 870780, name: 'CONTROL Ultimate Edition', type: 'app' },
        { id: 3669870, name: 'CONTROL Resonant', type: 'app' },
      ],
      'Control',
    ).id,
    870780,
  );

  assert.equal(
    chooseSteamApp(
      [
        { id: 1850570, name: "DEATH STRANDING DIRECTOR'S CUT", type: 'app' },
        { id: 3280350, name: 'DEATH STRANDING 2: ON THE BEACH', type: 'app' },
      ],
      'Death Stranding',
    ).id,
    1850570,
  );
});

test('chooseSteamApp ignores soundtracks and unrelated apps', () => {
  const app = chooseSteamApp(
    [
      { id: 1, name: 'Hades II Original Soundtrack', type: 'app' },
      { id: 2, name: 'Hades', type: 'app' },
    ],
    'Hades',
  );

  assert.equal(app.id, 2);
  assert.equal(chooseSteamApp([{ id: 3, name: 'Supraland', type: 'app' }], 'Zelda'), null);
});

test('lookupGame checks the Steam Cloud category', async () => {
  const calls = [];
  const client = createSteamClient({
    fetchImpl: async (url) => {
      calls.push(url);
      if (url.pathname === '/api/storesearch/') {
        return jsonResponse({
          items: [
            { id: 1145350, name: 'Hades II', type: 'app' },
            { id: 1145360, name: 'Hades', type: 'app' },
          ],
        });
      }
      return jsonResponse({
        1145360: {
          success: true,
          data: { categories: [{ id: 23, description: 'Steam Cloud' }] },
        },
      });
    },
  });

  const result = await client.lookupGame({ title: 'Hades', country: 'US' });

  assert.equal(calls.length, 2);
  assert.equal(calls[0].searchParams.get('term'), 'Hades');
  assert.equal(calls[1].searchParams.get('appids'), '1145360');
  assert.deepEqual(result, {
    found: true,
    appId: '1145360',
    name: 'Hades',
    cloudSave: true,
    url: 'https://store.steampowered.com/app/1145360/',
  });
});

test('lookupGame reports no Steam Cloud and caches the answer', async () => {
  let calls = 0;
  const client = createSteamClient({
    fetchImpl: async (url) => {
      calls += 1;
      if (url.pathname === '/api/storesearch/') {
        return jsonResponse({ items: [{ id: 10, name: 'Hades', type: 'app' }] });
      }
      return jsonResponse({
        10: { success: true, data: { categories: [{ id: 2, description: 'Single-player' }] } },
      });
    },
  });

  const first = await client.lookupGame({ title: 'Hades' });
  const second = await client.lookupGame({ title: 'Hades' });

  assert.equal(first.cloudSave, false);
  assert.equal(second.cached, true);
  assert.equal(calls, 2);
});

test('lookupGame returns found:false when Steam has no match', async () => {
  let calls = 0;
  const client = createSteamClient({
    fetchImpl: async () => {
      calls += 1;
      return jsonResponse({ items: [{ id: 3, name: 'Supraland', type: 'app' }] });
    },
  });

  const result = await client.lookupGame({ title: 'Zelda' });

  assert.equal(result.found, false);
  assert.equal(calls, 1);
});
