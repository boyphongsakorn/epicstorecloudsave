const STEAM_CLOUD_CATEGORY = 23;
const DEFAULT_BASE_URL = 'https://store.steampowered.com';
const DEFAULT_TTL_MS = 60 * 60 * 1000;
const DEFAULT_TIMEOUT_MS = 4_500;
const MAX_CACHE_ENTRIES = 400;

const NOISE_WORDS = /(soundtrack|artbook|art book|demo|dlc|season pass|expansion|upgrade|bundle|beta|playtest|supporter pack|cosmetic pack)/i;

const EDITION_SUFFIXES = [
  'ultimate edition',
  'deluxe edition',
  'digital deluxe edition',
  'digital deluxe',
  'definitive edition',
  'directors cut',
  'director cut',
  'enhanced edition',
  'remastered',
  'goty edition',
  'game of the year edition',
  'complete edition',
  'standard edition',
  'gold edition',
  'premium edition',
  'collectors edition',
  'collector edition',
  'special edition',
  'anniversary edition',
  'legendary edition',
  'native version',
];

export class SteamError extends Error {
  constructor(message, { status = 502 } = {}) {
    super(message);
    this.name = 'SteamError';
    this.status = status;
  }
}

function normalizeTitle(value) {
  return String(value ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function stripEditionSuffix(value) {
  for (const suffix of EDITION_SUFFIXES) {
    if (value.endsWith(` ${suffix}`)) {
      return value.slice(0, -(suffix.length + 1)).trim();
    }
  }
  return value;
}

function editDistance(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  const row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    let diagonal = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const previous = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1));
      diagonal = previous;
    }
  }
  return row[b.length];
}

function isSequelOf(query, candidate) {
  if (!candidate.startsWith(`${query} `)) return false;
  const rest = candidate.slice(query.length + 1);
  return /^(ii|iii|iv|vi|vii|v|2|3|4|5|6|7)\b/.test(rest);
}

function scoreAppName(query, candidate) {
  const q = normalizeTitle(query);
  const name = normalizeTitle(candidate);
  if (!q || !name) return 0;
  if (name !== q && isSequelOf(q, name)) return 0;

  if (name === q) return 100;
  const strippedName = stripEditionSuffix(name);
  const strippedQuery = stripEditionSuffix(q);
  if (strippedName === q) return 92;
  if (strippedName === strippedQuery) return 90;

  const distance = editDistance(q, name);
  const threshold = Math.max(2, Math.floor(Math.max(q.length, name.length) * 0.24));
  if (distance <= threshold) return 75 - distance;
  return 0;
}

export function chooseSteamApp(items, title) {
  if (!Array.isArray(items) || !title) return null;
  const query = normalizeTitle(title);
  const seen = new Set();

  return (
    items
      .filter((item) => item?.type === 'app' && item.id && item.name)
      .filter((item) => {
        const key = String(item.id);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .filter((item) => {
        if (NOISE_WORDS.test(query)) return true;
        return !NOISE_WORDS.test(item.name);
      })
      .map((item) => ({ item, score: scoreAppName(title, item.name) }))
      .filter(({ score }) => score >= 60)
      .sort((a, b) => b.score - a.score || a.item.name.length - b.item.name.length)[0]?.item ?? null
  );
}

function createCache({ ttlMs, now }) {
  const entries = new Map();

  return {
    get(key) {
      const hit = entries.get(key);
      if (!hit) return undefined;
      if (hit.expiresAt <= now()) {
        entries.delete(key);
        return undefined;
      }
      return hit.value;
    },
    set(key, value) {
      entries.delete(key);
      if (entries.size >= MAX_CACHE_ENTRIES) {
        const oldest = entries.keys().next().value;
        if (oldest !== undefined) entries.delete(oldest);
      }
      entries.set(key, { value, expiresAt: now() + ttlMs });
    },
    clear() {
      entries.clear();
    },
  };
}

export function createSteamClient({
  fetchImpl = globalThis.fetch,
  baseUrl = DEFAULT_BASE_URL,
  ttlMs = DEFAULT_TTL_MS,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  now = Date.now,
  userAgent = 'epic-cloud-save-finder/1.0',
} = {}) {
  if (typeof fetchImpl !== 'function') {
    throw new TypeError('A fetch implementation is required');
  }

  const cache = createCache({ ttlMs, now });
  const root = baseUrl.replace(/\/+$/, '');

  async function request(path, params) {
    const url = new URL(path, root);
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null && value !== '') {
        url.searchParams.set(key, String(value));
      }
    }

    let response;
    try {
      response = await fetchImpl(url, {
        headers: { accept: 'application/json', 'user-agent': userAgent },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new SteamError('Steam took too long to respond', { status: 504 });
    }

    if (!response.ok) {
      throw new SteamError('Steam is temporarily unavailable', {
        status: response.status === 429 ? 429 : 502,
      });
    }

    try {
      return await response.json();
    } catch {
      throw new SteamError('Steam returned an unreadable response');
    }
  }

  async function lookupGame({ title, country = 'US' } = {}) {
    const query = String(title ?? '').trim();
    if (query.length < 2) throw new SteamError('Enter at least 2 characters to search Steam', { status: 400 });
    if (query.length > 100) throw new SteamError('Game title is too long', { status: 400 });

    const cc = /^[A-Za-z]{2}$/.test(country) ? country.toLowerCase() : 'us';
    const cacheKey = `steam:${normalizeTitle(query)}:${cc}`;
    const cached = cache.get(cacheKey);
    if (cached) return { ...cached, cached: true };

    const search = await request('/api/storesearch/', { term: query, l: 'en', cc });
    const match = chooseSteamApp(search?.items, query);

    if (!match) {
      const result = { found: false };
      cache.set(cacheKey, result);
      return result;
    }

    const appId = String(match.id);
    const details = await request('/api/appdetails/', {
      appids: appId,
      filters: 'categories',
      l: 'en',
      cc,
    });
    const entry = details?.[appId];
    const categories = entry?.success && Array.isArray(entry.data?.categories) ? entry.data.categories : null;
    const cloudSave = categories
      ? categories.some(
          (category) =>
            category?.id === STEAM_CLOUD_CATEGORY ||
            String(category?.description ?? '').toLowerCase() === 'steam cloud',
        )
      : null;

    const result = {
      found: true,
      appId,
      name: match.name,
      cloudSave,
      url: `https://store.steampowered.com/app/${appId}/`,
    };
    cache.set(cacheKey, result);
    return result;
  }

  return { lookupGame, clearCache: cache.clear };
}
