/**
 * Epic tags every store offer. "Cloud Saves" has kept the same id for years,
 * so prefer the id and fall back to the localized name.
 */
export const CLOUD_SAVE_TAG_ID = '21894';
export const CLOUD_SAVE_TAG_NAME = 'cloud saves';

const DEFAULT_BASE_URL = 'https://api.egdata.app';
const DEFAULT_TTL_MS = 5 * 60 * 1000;
// Keep below Vercel's default 10s function limit so timeouts map to a clean 504.
const DEFAULT_TIMEOUT_MS = 8_000;
const MAX_CACHE_ENTRIES = 500;

export class UpstreamError extends Error {
  constructor(message, { status = 502, code = 'UPSTREAM_ERROR', retryAfter = null } = {}) {
    super(message);
    this.name = 'UpstreamError';
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

export class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ValidationError';
    this.status = 400;
    this.code = 'INVALID_REQUEST';
  }
}

function createCache({ ttlMs, maxEntries, now }) {
  const entries = new Map();

  return {
    get(key) {
      const hit = entries.get(key);
      if (!hit) return undefined;
      if (hit.expiresAt <= now()) {
        entries.delete(key);
        return undefined;
      }
      // Refresh recency for the simple LRU eviction below.
      entries.delete(key);
      entries.set(key, hit);
      return hit.value;
    },
    set(key, value) {
      entries.delete(key);
      if (entries.size >= maxEntries) {
        const oldest = entries.keys().next().value;
        if (oldest !== undefined) entries.delete(oldest);
      }
      entries.set(key, { value, expiresAt: now() + ttlMs });
    },
    clear() {
      entries.clear();
    },
    get size() {
      return entries.size;
    },
  };
}

function parseRetryAfter(value) {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds);
  const date = Date.parse(value);
  return Number.isNaN(date) ? null : Math.max(0, Math.ceil((date - Date.now()) / 1000));
}

function firstImage(images, preferredTypes) {
  if (!Array.isArray(images)) return null;
  for (const type of preferredTypes) {
    const match = images.find((image) => image?.type === type && /^https?:\/\//.test(image.url ?? ''));
    if (match) return match.url;
  }
  const any = images.find((image) => /^https?:\/\//.test(image?.url ?? ''));
  return any?.url ?? null;
}

export function detectCloudSave(tags) {
  if (!Array.isArray(tags) || tags.length === 0) return null;
  return tags.some(
    (tag) =>
      String(tag?.id ?? '') === CLOUD_SAVE_TAG_ID ||
      String(tag?.name ?? '').trim().toLowerCase() === CLOUD_SAVE_TAG_NAME,
  );
}

export function normalizePrice(price) {
  if (!price || typeof price !== 'object') return null;
  const precision = Number.isInteger(price.precision) ? price.precision : 2;
  const divisor = 10 ** precision;
  const original = Number(price.originalPrice);
  const final = Number(price.discountPrice);

  if (!Number.isFinite(original) || !Number.isFinite(final)) return null;

  return {
    original: original / divisor,
    final: final / divisor,
    currency: price.currencyCode || 'USD',
    discountPercent: Number.isFinite(Number(price.discountPercent))
      ? Number(price.discountPercent)
      : 0,
  };
}

function sizedImage(url, width, height) {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (!/(^|\.)epicgames\.com$|(^|\.)unrealengine\.com$/.test(parsed.hostname)) return url;
    parsed.searchParams.set('resize', '1');
    parsed.searchParams.set('w', String(width));
    parsed.searchParams.set('h', String(height));
    return parsed.toString();
  } catch {
    return url;
  }
}

function tagsFrom(raw) {
  if (!Array.isArray(raw?.tags)) return [];
  return raw.tags
    .map((tag) => ({ id: String(tag?.id ?? ''), name: String(tag?.name ?? '') }))
    .filter((tag) => tag.id || tag.name);
}

export function normalizeOffer(raw, { locale = 'en-US' } = {}) {
  if (!raw || typeof raw !== 'object') {
    throw new UpstreamError('The catalog returned an invalid offer');
  }

  const tags = tagsFrom(raw);
  const cloudSave = detectCloudSave(tags);
  const fallbackTitle = raw.title ? String(raw.title) : 'Untitled game';
  const slug = raw.productSlug || raw.urlSlug || null;
  const storeUrl = slug
    ? `https://store.epicgames.com/${locale}/p/${encodeURIComponent(slug)}`
    : `https://store.epicgames.com/${locale}/browse?q=${encodeURIComponent(fallbackTitle)}`;
  const image = firstImage(raw.keyImages, [
    'OfferImageTall',
    'Thumbnail',
    'DieselStoreFrontTall',
    'OfferImageWide',
    'DieselStoreFrontWide',
    'featuredMedia',
  ]);

  return {
    id: String(raw.id ?? ''),
    namespace: raw.namespace ?? null,
    title: fallbackTitle,
    developer: raw.developerDisplayName || raw.developer || '',
    publisher: raw.publisherDisplayName || raw.publisher || '',
    offerType: raw.offerType || '',
    releaseDate: raw.releaseDate || raw.pcReleaseDate || null,
    price: normalizePrice(raw.price),
    image,
    // Small list thumbnails and a 2x dialog image keep the console fast.
    thumbnail: sizedImage(image, 160, 200),
    imageLarge: sizedImage(image, 600, 750),
    tags,
    cloudSave,
    cloudSaveSource: cloudSave === null ? null : 'tag',
    storeUrl,
  };
}

export function createEpicClient({
  fetchImpl = globalThis.fetch,
  baseUrl = process.env.EGDATA_API_BASE || DEFAULT_BASE_URL,
  ttlMs = DEFAULT_TTL_MS,
  now = Date.now,
  timeoutMs = Number(process.env.EGDATA_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS,
  userAgent = 'epic-cloud-save-finder/1.0',
} = {}) {
  if (typeof fetchImpl !== 'function') {
    throw new TypeError('A fetch implementation is required');
  }

  const cache = createCache({ ttlMs, maxEntries: MAX_CACHE_ENTRIES, now });
  const root = baseUrl.replace(/\/+$/, '');

  async function request(path, params = {}) {
    const url = new URL(path, root);
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null && value !== '') {
        url.searchParams.set(key, String(value));
      }
    }

    let response;
    try {
      response = await fetchImpl(url, {
        headers: {
          accept: 'application/json',
          'user-agent': userAgent,
        },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
        throw new UpstreamError('The game catalog took too long to respond', {
          status: 504,
          code: 'UPSTREAM_TIMEOUT',
        });
      }
      throw new UpstreamError('Could not reach the game catalog', {
        status: 502,
        code: 'UPSTREAM_UNREACHABLE',
      });
    }

    let body;
    try {
      body = await response.text();
    } catch {
      throw new UpstreamError('The game catalog closed the connection early', {
        status: 502,
        code: 'UPSTREAM_BAD_RESPONSE',
      });
    }

    let data;
    try {
      data = body ? JSON.parse(body) : null;
    } catch {
      throw new UpstreamError('The game catalog returned an unreadable response', {
        status: 502,
        code: 'UPSTREAM_BAD_RESPONSE',
      });
    }

    if (!response.ok) {
      const status = response.status === 404 ? 404 : response.status === 429 ? 429 : 502;
      const message =
        status === 404
          ? 'Game not found'
          : status === 429
            ? 'The catalog rate limit was reached. Please wait a moment and try again.'
            : 'The game catalog is temporarily unavailable';
      throw new UpstreamError(message, {
        status,
        code: status === 429 ? 'UPSTREAM_RATE_LIMITED' : 'UPSTREAM_ERROR',
        retryAfter: parseRetryAfter(response.headers.get('retry-after')),
      });
    }

    if (data?.code === 'SESSION_CHALLENGE_REQUIRED' || data?.error?.code === 'SESSION_CHALLENGE_REQUIRED') {
      throw new UpstreamError('The catalog asked for a verification challenge. Try again shortly.', {
        status: 503,
        code: 'UPSTREAM_CHALLENGE',
      });
    }

    return data;
  }

  function safePaging(page, limit, country) {
    return {
      page: Math.min(10, Math.max(1, Number.parseInt(page, 10) || 1)),
      limit: Math.min(28, Math.max(1, Number.parseInt(limit, 10) || 24)),
      country: /^[A-Za-z]{2}$/.test(country) ? country.toUpperCase() : 'US',
    };
  }

  async function queryCatalog(params, cacheKey) {
    const cached = cache.get(cacheKey);
    if (cached) return { ...cached, cached: true };

    const data = await request('/search/v2/search', params);
    const rawOffers = Array.isArray(data?.offers)
      ? data.offers
      : Array.isArray(data?.elements)
        ? data.elements
        : [];
    const total = Number(data?.total ?? data?.paging?.count ?? rawOffers.length) || 0;
    const offers = rawOffers.map((offer) =>
      normalizeOffer(offer, { locale: params.locale === 'en-US' ? 'en-US' : params.locale }),
    );

    const result = {
      offers,
      total,
      page: params.page,
      limit: params.limit,
      hasMore: params.page * params.limit < total && params.page < 10,
    };
    cache.set(cacheKey, result);
    return { ...result, cached: false };
  }

  async function searchGames({
    query,
    page = 1,
    limit = 24,
    country = 'US',
    locale = 'en-US',
    cloudOnly = false,
    offerType = 'BASE_GAME',
  } = {}) {
    const title = String(query ?? '').trim();
    if (title.length < 2) throw new ValidationError('Enter at least 2 characters to search');
    if (title.length > 100) throw new ValidationError('Search text must be 100 characters or fewer');

    const paging = safePaging(page, limit, country);
    const params = {
      title,
      page: paging.page,
      limit: paging.limit,
      country: paging.country,
      locale,
      ...(offerType ? { offerType } : {}),
      ...(cloudOnly ? { tags: CLOUD_SAVE_TAG_ID } : {}),
    };

    return queryCatalog(params, `search:${JSON.stringify(params)}`);
  }

  /**
   * Initial "no query" catalog for the one-screen app. Recent releases keep the
   * first paint useful instead of showing an empty state.
   */
  async function browseGames({
    page = 1,
    limit = 24,
    country = 'US',
    locale = 'en-US',
    cloudOnly = true,
  } = {}) {
    const paging = safePaging(page, limit, country);
    const params = {
      page: paging.page,
      limit: paging.limit,
      country: paging.country,
      locale,
      offerType: 'BASE_GAME',
      sortBy: 'lastModifiedDate',
      sortDir: 'desc',
      ...(cloudOnly ? { tags: CLOUD_SAVE_TAG_ID } : {}),
    };

    return queryCatalog(params, `browse:${JSON.stringify(params)}`);
  }

  async function getGame(id) {
    if (!/^[a-f0-9]{32}$/i.test(String(id ?? ''))) {
      throw new ValidationError('Invalid game id');
    }

    const cacheKey = `game:${id}`;
    const cached = cache.get(cacheKey);
    if (cached) return { ...cached, cached: true };

    const [offerResult, featuresResult] = await Promise.allSettled([
      request(`/offers/${id}`),
      request(`/offers/${id}/features`),
    ]);

    if (offerResult.status === 'rejected') throw offerResult.reason;

    const offer = offerResult.value;
    const features = featuresResult.status === 'fulfilled' ? featuresResult.value : null;
    const normalized = normalizeOffer(offer);

    const epicFeatures = Array.isArray(features?.epicFeatures) ? features.epicFeatures : [];
    const storeFeatures = Array.isArray(features?.features) ? features.features : [];
    const featureNames = [...epicFeatures, ...storeFeatures];
    const featureCloudSave =
      featureNames.length > 0
        ? featureNames.some((name) => String(name).trim().toLowerCase() === CLOUD_SAVE_TAG_NAME)
        : null;

    // Prefer a positive signal from either source; only call it false when both
    // known sources say no. A tag that predates the feature list can be stale.
    const cloudSave =
      normalized.cloudSave === true || featureCloudSave === true
        ? true
        : normalized.cloudSave === false || featureCloudSave === false
          ? false
          : null;
    const cloudSaveSource =
      normalized.cloudSave === true
        ? 'tag'
        : featureCloudSave === true
          ? 'features'
          : normalized.cloudSave === false
            ? 'tag'
            : featureCloudSave === false
              ? 'features'
              : null;

    const result = {
      ...normalized,
      cloudSave,
      cloudSaveSource,
      description: offer.description || '',
      longDescription: offer.longDescription || '',
      seller: offer.seller?.name || offer.seller || '',
      features: storeFeatures,
      epicFeatures,
    };

    cache.set(cacheKey, result);
    return { ...result, cached: false };
  }

  return { searchGames, browseGames, getGame, clearCache: cache.clear };
}
