import {
  CLOUD_SAVE_TAG_ID,
  UpstreamError,
  ValidationError,
  createEpicClient,
} from './epic.js';

export function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...extraHeaders,
  });
  res.end(body);
}

export function sendError(res, error) {
  if (error instanceof ValidationError) {
    sendJson(res, error.status, {
      error: { code: error.code, message: error.message },
    });
    return;
  }

  if (error instanceof UpstreamError) {
    const headers = error.retryAfter !== null ? { 'retry-after': String(error.retryAfter) } : {};
    sendJson(
      res,
      error.status,
      {
        error: {
          code: error.code,
          message: error.message,
          ...(error.retryAfter !== null ? { retryAfter: error.retryAfter } : {}),
        },
      },
      headers,
    );
    return;
  }

  if (process.env.NODE_ENV !== 'test') {
    console.error('Unexpected error:', error);
  }
  sendJson(res, 500, {
    error: { code: 'INTERNAL_ERROR', message: 'Something went wrong' },
  });
}

function parseBoolean(value) {
  return ['1', 'true', 'yes', 'on'].includes(String(value ?? '').toLowerCase());
}

function allowGet(req, res) {
  if (req.method === 'GET' || req.method === 'HEAD') return true;
  sendJson(
    res,
    405,
    { error: { code: 'METHOD_NOT_ALLOWED', message: 'Method not allowed' } },
    { allow: 'GET, HEAD' },
  );
  return false;
}

function searchParamsFrom(req) {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const params = url.searchParams;
  const get = (name) => {
    const value = params.get(name) ?? req.query?.[name];
    return Array.isArray(value) ? value[0] : value;
  };
  return {
    query: get('q') ?? get('query') ?? '',
    page: Number.parseInt(get('page') ?? '1', 10) || 1,
    country: get('country') ?? 'US',
    locale: get('locale') ?? 'en-US',
    cloudOnly: parseBoolean(get('cloudOnly')),
    browse: parseBoolean(get('browse')),
  };
}

/**
 * Shared by the local HTTP server and Vercel Functions, so both deployments
 * expose identical routes, validation, caching, and errors.
 */
export function createApiRouter({ epic = createEpicClient() } = {}) {
  async function health(req, res) {
    if (!allowGet(req, res)) return;
    sendJson(res, 200, { ok: true, cloudSaveTag: CLOUD_SAVE_TAG_ID });
  }

  async function search(req, res) {
    if (!allowGet(req, res)) return;
    try {
      const { query, page, country, locale, cloudOnly, browse } = searchParamsFrom(req);
      const result = browse
        ? await epic.browseGames({ page, country, locale, cloudOnly })
        : await epic.searchGames({ query, page, country, locale, cloudOnly });
      sendJson(
        res,
        200,
        {
          ...result,
          query: browse ? '' : String(query).trim(),
          browse: Boolean(browse),
          cloudSaveTag: CLOUD_SAVE_TAG_ID,
          source: 'EGData / Epic Games Store catalog',
        },
        { 'cache-control': 'public, max-age=0, s-maxage=300, stale-while-revalidate=600' },
      );
    } catch (error) {
      sendError(res, error);
    }
  }

  async function game(req, res, id) {
    if (!allowGet(req, res)) return;
    try {
      const value = Array.isArray(id) ? id[0] : id;
      const gameData = await epic.getGame(String(value ?? ''));
      sendJson(
        res,
        200,
        { game: gameData, cloudSaveTag: CLOUD_SAVE_TAG_ID },
        { 'cache-control': 'public, max-age=0, s-maxage=300, stale-while-revalidate=600' },
      );
    } catch (error) {
      sendError(res, error);
    }
  }

  async function route(req, res, pathname) {
    if (pathname === '/api/health') return health(req, res);
    if (pathname === '/api/search') return search(req, res);

    const match = pathname.match(/^\/api\/games\/([^/]+)\/?$/);
    if (match) return game(req, res, decodeURIComponent(match[1]));

    if (!allowGet(req, res)) return;
    sendJson(res, 404, {
      error: { code: 'NOT_FOUND', message: 'Unknown API endpoint' },
    });
  }

  return { route, health, search, game };
}
