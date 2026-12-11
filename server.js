import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  CLOUD_SAVE_TAG_ID,
  UpstreamError,
  ValidationError,
  createEpicClient,
} from './src/epic.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(ROOT, 'public');

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
};

function sendJson(res, status, payload, extraHeaders = {}) {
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

function parseBoolean(value) {
  return ['1', 'true', 'yes', 'on'].includes(String(value ?? '').toLowerCase());
}

const KNOWN_STATIC = new Set(['/styles.css', '/app.js', '/favicon.svg']);

function isAppPath(pathname) {
  return pathname === '/' || pathname.startsWith('/api/') || KNOWN_STATIC.has(pathname);
}

/**
 * Support deployments under a reverse-proxy subpath (e.g. /proxy/3000/).
 * Prefer X-Forwarded-Prefix; otherwise strip leading segments until the
 * remainder matches one of this app's small set of routes.
 */
function resolveRoutePath(req, pathname) {
  const forwarded = req.headers['x-forwarded-prefix'];
  if (typeof forwarded === 'string' && forwarded.startsWith('/')) {
    const prefix = forwarded.replace(/\/+$/, '');
    if (prefix && pathname === prefix) return '/';
    if (prefix && pathname.startsWith(prefix + '/')) {
      const stripped = pathname.slice(prefix.length);
      if (isAppPath(stripped)) return stripped;
    }
  }

  if (isAppPath(pathname)) return pathname;

  for (let i = 1; i < pathname.length; i += 1) {
    if (pathname[i] !== '/') continue;
    const candidate = pathname.slice(i);
    if (isAppPath(candidate)) return candidate;
  }

  return pathname;
}

async function serveStatic(req, res, pathname, publicDir = PUBLIC_DIR) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    sendJson(res, 400, { error: { code: 'BAD_PATH', message: 'Invalid path' } });
    return;
  }

  if (decoded.includes('\0')) {
    sendJson(res, 400, { error: { code: 'BAD_PATH', message: 'Invalid path' } });
    return;
  }

  const relative = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
  const filePath = path.resolve(publicDir, relative);
  if (filePath !== publicDir && !filePath.startsWith(publicDir + path.sep)) {
    sendJson(res, 403, { error: { code: 'FORBIDDEN', message: 'Forbidden' } });
    return;
  }

  let info;
  try {
    info = await stat(filePath);
  } catch {
    sendJson(res, 404, { error: { code: 'NOT_FOUND', message: 'Not found' } });
    return;
  }

  if (!info.isFile()) {
    sendJson(res, 404, { error: { code: 'NOT_FOUND', message: 'Not found' } });
    return;
  }

  const extension = path.extname(filePath).toLowerCase();
  const body = req.method === 'HEAD' ? null : await readFile(filePath);
  const headers = {
    'content-type': CONTENT_TYPES[extension] || 'application/octet-stream',
    'content-length': info.size,
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'strict-origin-when-cross-origin',
    'cache-control':
      extension === '.html' ? 'no-cache' : 'public, max-age=300, must-revalidate',
  };

  res.writeHead(200, headers);
  res.end(body ?? undefined);
}

export function createServer({ epic = createEpicClient(), publicDir = PUBLIC_DIR } = {}) {
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      const { searchParams } = url;
      const pathname = resolveRoutePath(req, url.pathname);

      if (req.method === 'GET' || req.method === 'HEAD') {
        if (pathname === '/api/health') {
          sendJson(res, 200, { ok: true, cloudSaveTag: CLOUD_SAVE_TAG_ID });
          return;
        }

        if (pathname === '/api/search') {
          const query = searchParams.get('q') ?? searchParams.get('query') ?? '';
          const page = Number.parseInt(searchParams.get('page') ?? '1', 10) || 1;
          const country = searchParams.get('country') ?? 'US';
          const locale = searchParams.get('locale') ?? 'en-US';
          const cloudOnly = parseBoolean(searchParams.get('cloudOnly'));

          const result = await epic.searchGames({ query, page, country, locale, cloudOnly });
          sendJson(res, 200, {
            ...result,
            query: query.trim(),
            cloudSaveTag: CLOUD_SAVE_TAG_ID,
            source: 'EGData / Epic Games Store catalog',
          });
          return;
        }

        const gameMatch = pathname.match(/^\/api\/games\/([a-f0-9]{32})$/i);
        if (gameMatch) {
          const game = await epic.getGame(gameMatch[1]);
          sendJson(res, 200, { game, cloudSaveTag: CLOUD_SAVE_TAG_ID });
          return;
        }

        if (pathname.startsWith('/api/')) {
          sendJson(res, 404, {
            error: { code: 'NOT_FOUND', message: 'Unknown API endpoint' },
          });
          return;
        }

        await serveStatic(req, res, pathname, publicDir);
        return;
      }

      sendJson(
        res,
        405,
        { error: { code: 'METHOD_NOT_ALLOWED', message: 'Method not allowed' } },
        { allow: 'GET, HEAD' },
      );
    } catch (error) {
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
  });
}

function start() {
  const port = Number.parseInt(process.env.PORT ?? '3000', 10);
  const host = process.env.HOST ?? '0.0.0.0';
  const server = createServer();

  server.listen(port, host, () => {
    const displayHost = host === '0.0.0.0' ? 'localhost' : host;
    console.log(`Epic Cloud Save Finder running at http://${displayHost}:${port}`);
  });

  server.on('error', (error) => {
    if (error.code === 'EADDRINUSE') {
      console.error(`Port ${port} is already in use. Set PORT to another value.`);
      process.exitCode = 1;
      return;
    }
    throw error;
  });

  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => {
      server.close(() => process.exit(0));
    });
  }
}

const isMain =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) start();
