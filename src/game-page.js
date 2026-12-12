import { createEpicClient } from './epic.js';
import { createSteamClient } from './steam.js';

const EXTERNAL_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"/></svg>`;

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function htmlToText(html) {
  return String(html ?? '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/__(.*?)__/g, '$1')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function truncate(value, length) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (text.length <= length) return text;
  return `${text.slice(0, length - 1).replace(/[\s,.;:!?-]+$/, '')}…`;
}

function formatDate(value) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  }).format(date);
}

function formatPrice(price) {
  if (!price) return null;
  if (price.final === 0) return 'Free';
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: price.currency || 'USD',
    }).format(price.final);
  } catch {
    return `${price.final.toFixed(2)} ${price.currency || 'USD'}`;
  }
}

function cloudSummary(game, steam) {
  if (game.cloudSave === true) {
    return {
      kind: 'yes',
      label: 'Cloud saves on Epic',
      answer: `${game.title} advertises Cloud Saves on the Epic Games Store.`,
    };
  }
  if (steam?.found && steam.cloudSave === true) {
    return {
      kind: 'steam',
      label: 'Cloud saves on Steam',
      answer: `${game.title} does not advertise cloud saves on Epic, but Steam Cloud is supported on Steam.`,
    };
  }
  if (game.cloudSave === false) {
    return {
      kind: 'no',
      label: 'No cloud saves advertised',
      answer: `${game.title} does not advertise cloud saves on Epic, and no Steam Cloud support was found.`,
    };
  }
  return {
    kind: 'unknown',
    label: 'Cloud saves unknown',
    answer: `Cloud save support for ${game.title} could not be confirmed from the store data.`,
  };
}

async function withTimeout(promise, ms) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(null), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function originFrom(req) {
  const proto = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost')
    .split(',')[0]
    .trim();
  const prefix = String(req.headers['x-forwarded-prefix'] || '').replace(/\/+$/, '');
  return `${proto}://${host}${prefix}`;
}

function countryFrom(req) {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const value = (url.searchParams.get('country') || 'US').toUpperCase();
  return /^[A-Z]{2}$/.test(value) ? value : 'US';
}

function jsonLdScript(value) {
  return JSON.stringify(value).replaceAll('<', '\\u003c');
}

function renderGamePage({ game, steam = null, origin }) {
  const title = game.title;
  const descriptionText = htmlToText(game.longDescription || game.description);
  const metaDescription = truncate(
    descriptionText || `Cloud save status, store links, and details for ${title} on the Epic Games Store.`,
    158,
  );
  const canonical = `${origin}/game/${encodeURIComponent(game.id)}`;
  const image = game.imageWide || game.imageLarge || game.image;
  const status = cloudSummary(game, steam);
  const price = formatPrice(game.price);
  const released = formatDate(game.releaseDate);
  const tags = [...(game.tags || []), ...(game.epicFeatures || []).map((name) => ({ name }))];
  const uniqueTags = [];
  const seenTags = new Set();
  for (const tag of tags) {
    const name = String(tag?.name || '').trim();
    const key = name.toLowerCase();
    if (!name || seenTags.has(key)) continue;
    seenTags.add(key);
    uniqueTags.push(name);
  }

  const storeSlug = game.storeUrl || `https://store.epicgames.com/en-US/browse?q=${encodeURIComponent(title)}`;
  const steamCloud = steam?.found && steam.cloudSave === true;
  const steamUrl = steam?.url || (steam?.appId ? `https://store.steampowered.com/app/${steam.appId}/` : null);
  const answer = status.answer;
  const studio = [...new Set([game.developer, game.publisher].filter(Boolean))].join(' · ');

  const videoGame = {
    '@context': 'https://schema.org',
    '@type': 'VideoGame',
    name: title,
    url: canonical,
    ...(image ? { image } : {}),
    ...(metaDescription ? { description: metaDescription } : {}),
    ...(game.developer ? { author: { '@type': 'Organization', name: game.developer } } : {}),
    ...(game.publisher ? { publisher: { '@type': 'Organization', name: game.publisher } } : {}),
    ...(game.releaseDate ? { datePublished: game.releaseDate } : {}),
    applicationCategory: 'Game',
    operatingSystem: 'Windows',
    ...(price
      ? {
          offers: {
            '@type': 'Offer',
            price: game.price.final,
            priceCurrency: game.price.currency || 'USD',
            url: storeSlug,
            availability: 'https://schema.org/InStock',
          },
        }
      : {}),
  };

  const faq = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: [
      {
        '@type': 'Question',
        name: `Does ${title} have cloud saves?`,
        acceptedAnswer: {
          '@type': 'Answer',
          text: answer,
        },
      },
    ],
  };

  const breadcrumb = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Cloud Save Finder', item: `${origin}/` },
      { '@type': 'ListItem', position: 2, name: title, item: canonical },
    ],
  };

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="theme-color" content="#070a10" />
    <title>${escapeHtml(title)} cloud saves — Epic Games Store | Cloud Save Finder</title>
    <meta name="description" content="${escapeHtml(metaDescription)}" />
    <meta name="robots" content="index, follow, max-image-preview:large" />
    <link rel="canonical" href="${escapeHtml(canonical)}" />
    <link rel="icon" href="../favicon.svg" type="image/svg+xml" />
    <link rel="stylesheet" href="../game.css" />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="Cloud Save Finder" />
    <meta property="og:title" content="${escapeHtml(title)} — cloud saves on Epic &amp; Steam" />
    <meta property="og:description" content="${escapeHtml(metaDescription)}" />
    <meta property="og:url" content="${escapeHtml(canonical)}" />
    ${image ? `<meta property="og:image" content="${escapeHtml(image)}" />` : ''}
    <meta name="twitter:card" content="${image ? 'summary_large_image' : 'summary'}" />
    <meta name="twitter:title" content="${escapeHtml(title)} — cloud saves on Epic &amp; Steam" />
    <meta name="twitter:description" content="${escapeHtml(metaDescription)}" />
    ${image ? `<meta name="twitter:image" content="${escapeHtml(image)}" />` : ''}
    <script type="application/ld+json">${jsonLdScript(videoGame)}</script>
    <script type="application/ld+json">${jsonLdScript(faq)}</script>
    <script type="application/ld+json">${jsonLdScript(breadcrumb)}</script>
  </head>
  <body>
    <header class="topbar">
      <a class="brand" href="../" aria-label="Cloud Save Finder home">
        <span class="brand-mark" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
            <path d="M7 18a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 10.5a3.75 3.75 0 0 1-.5 7.5H7Z" />
            <path d="m9.5 14 2 2 3.5-4" />
          </svg>
        </span>
        <span>Cloud Save <strong>Finder</strong></span>
      </a>
      <a class="back-link" href="../">Back to search</a>
    </header>

    <main class="page">
      <nav class="breadcrumb" aria-label="Breadcrumb">
        <a href="../">Home</a>
        <span aria-hidden="true">/</span>
        <span>${escapeHtml(title)}</span>
      </nav>

      <section class="hero">
        <div class="hero-media">
          ${
            game.image
              ? `<img src="${escapeHtml(game.image)}" alt="${escapeHtml(title)} cover art" width="300" height="400" />`
              : ''
          }
        </div>
        <div class="hero-copy">
          <p class="eyebrow">Epic Games Store game page</p>
          <h1>${escapeHtml(title)}</h1>
          <p class="studio">${escapeHtml(studio)}</p>
          <span class="cloud-status ${status.kind}">${escapeHtml(status.label)}</span>
          <p class="lede">${escapeHtml(answer)}</p>

          <div class="actions">
            <a class="button primary" href="${escapeHtml(storeSlug)}" target="_blank" rel="noopener noreferrer">
              View on Epic Games Store ${EXTERNAL_ICON}
            </a>
            ${
              steamCloud && steamUrl
                ? `<a class="button steam" href="${escapeHtml(steamUrl)}" target="_blank" rel="noopener noreferrer">
                    <img src="../steam.svg" alt="" width="18" height="18" />
                    Steam better as this, buy on Steam
                  </a>`
                : ''
            }
            <button class="button ghost" type="button" data-share-url="${escapeHtml(canonical)}">
              Share this page
            </button>
          </div>
        </div>
      </section>

      <section class="section answer-section" aria-labelledby="cloud-answer">
        <div>
          <p class="section-kicker">Cloud save check</p>
          <h2 id="cloud-answer">Does ${escapeHtml(title)} have cloud saves?</h2>
          <p>${escapeHtml(answer)}</p>
          <p class="muted">
            Cloud save status comes from Epic’s “Cloud Saves” store feature and Steam’s
            “Steam Cloud” category. A missing tag means the feature is not advertised by the
            store page, not that saves never sync.
          </p>
        </div>
        <div class="status-grid">
          <div class="status-card ${game.cloudSave === true ? 'yes' : game.cloudSave === false ? 'no' : 'unknown'}">
            <span class="status-label">Epic Games Store</span>
            <strong>${game.cloudSave === true ? 'Cloud saves' : game.cloudSave === false ? 'No cloud saves' : 'Unknown'}</strong>
          </div>
          <div class="status-card ${steamCloud ? 'steam-yes' : steam?.found && steam.cloudSave === false ? 'no' : 'unknown'}">
            <span class="status-label">Steam</span>
            <strong>${steamCloud ? 'Steam Cloud' : steam?.found && steam.cloudSave === false ? 'No Steam Cloud' : 'Steam status unknown'}</strong>
          </div>
        </div>
      </section>

      <section class="section" aria-labelledby="details-heading">
        <p class="section-kicker">Game details</p>
        <h2 id="details-heading">${escapeHtml(title)} at a glance</h2>
        <dl class="details-grid">
          <div><dt>Developer</dt><dd>${escapeHtml(game.developer || 'Unknown')}</dd></div>
          <div><dt>Publisher</dt><dd>${escapeHtml(game.publisher || 'Unknown')}</dd></div>
          <div><dt>Released</dt><dd>${escapeHtml(released || 'Unknown')}</dd></div>
          <div><dt>Price</dt><dd>${escapeHtml(price || 'Not listed')}</dd></div>
          <div><dt>Store</dt><dd>Epic Games Store</dd></div>
          <div><dt>Cloud saves</dt><dd>${escapeHtml(status.label)}</dd></div>
        </dl>
        ${
          uniqueTags.length
            ? `<div class="tag-list">${uniqueTags
                .map((tag) => `<span class="tag">${escapeHtml(tag)}</span>`)
                .join('')}</div>`
            : ''
        }
      </section>

      ${
        descriptionText
          ? `<section class="section" aria-labelledby="about-heading">
              <p class="section-kicker">About the game</p>
              <h2 id="about-heading">About ${escapeHtml(title)}</h2>
              <p class="description">${escapeHtml(descriptionText)}</p>
            </section>`
          : ''
      }

      <section class="section" aria-labelledby="buy-heading">
        <p class="section-kicker">Where to buy</p>
        <h2 id="buy-heading">Buy ${escapeHtml(title)}</h2>
        <p class="muted">
          Prices and availability can vary by region. Check the store page for the current offer.
        </p>
        <div class="actions">
          <a class="button primary" href="${escapeHtml(storeSlug)}" target="_blank" rel="noopener noreferrer">
            Epic Games Store ${EXTERNAL_ICON}
          </a>
          ${
            steamCloud && steamUrl
              ? `<a class="button steam" href="${escapeHtml(steamUrl)}" target="_blank" rel="noopener noreferrer">
                  <img src="../steam.svg" alt="" width="18" height="18" />
                  Buy on Steam
                </a>`
              : ''
          }
        </div>
      </section>
    </main>

    <footer class="footer">
      <p>Cloud Save Finder is not affiliated with Epic Games or Valve. Store availability and cloud support can change.</p>
      <p><a href="../">Search more Epic Games Store cloud saves</a></p>
    </footer>

    <script type="module" src="../game.js"></script>
  </body>
</html>`;
}

function renderNotFoundPage({ origin }) {
  const canonical = `${origin}/game/not-found`;
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="robots" content="noindex" />
    <title>Game not found | Cloud Save Finder</title>
    <link rel="canonical" href="${escapeHtml(canonical)}" />
    <link rel="icon" href="../favicon.svg" type="image/svg+xml" />
    <link rel="stylesheet" href="../game.css" />
  </head>
  <body>
    <main class="standalone-state">
      <p class="eyebrow">404</p>
      <h1>Game not found</h1>
      <p>We could not find that game in the Epic Games Store catalog.</p>
      <a class="button primary" href="../">Back to search</a>
    </main>
  </body>
</html>`;
}

export function createGamePageHandler({
  epic = createEpicClient(),
  steam = createSteamClient(),
} = {}) {
  return async function handleGamePage(req, res, id) {
    const origin = originFrom(req);
    if (!/^[a-f0-9]{32}$/i.test(String(id ?? ''))) {
      const body = renderNotFoundPage({ origin });
      res.writeHead(404, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end(req.method === 'HEAD' ? undefined : body);
      return;
    }

    let game;
    try {
      game = await epic.getGame(id);
    } catch (error) {
      const notFound = error?.status === 404;
      const body = notFound
        ? renderNotFoundPage({ origin })
        : renderNotFoundPage({ origin }).replace('Game not found', 'Game page unavailable');
      res.writeHead(notFound ? 404 : 502, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
      });
      res.end(req.method === 'HEAD' ? undefined : body);
      return;
    }

    let steamInfo = null;
    try {
      steamInfo = await withTimeout(
        steam.lookupGame({ title: game.title, country: countryFrom(req) }),
        3000,
      );
    } catch {
      // Steam data is supplementary; keep the Epic page available.
    }

    const html = renderGamePage({ game, steam: steamInfo, origin });
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400',
      'x-content-type-options': 'nosniff',
    });
    res.end(req.method === 'HEAD' ? undefined : html);
  };
}

export function createSitemapHandler({ epic = createEpicClient() } = {}) {
  return async function handleSitemap(req, res) {
    const origin = originFrom(req);
    let games = [];
    try {
      const pages = await Promise.all(
        [1, 2, 3, 4].map((page) =>
          epic.browseGames({ page, limit: 28, cloudOnly: true }).catch(() => ({ offers: [] })),
        ),
      );
      const seen = new Set();
      for (const page of pages) {
        for (const game of page.offers || []) {
          if (!seen.has(game.id)) {
            seen.add(game.id);
            games.push(game);
          }
        }
      }
    } catch {
      games = [];
    }

    const urls = [
      `<url><loc>${escapeHtml(origin)}/</loc></url>`,
      ...games.map(
        (game) =>
          `<url><loc>${escapeHtml(`${origin}/game/${encodeURIComponent(game.id)}`)}</loc><changefreq>weekly</changefreq></url>`,
      ),
    ].join('');

    const xml = `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>`;
    res.writeHead(200, {
      'content-type': 'application/xml; charset=utf-8',
      'cache-control': 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400',
    });
    res.end(req.method === 'HEAD' ? undefined : xml);
  };
}

export function createRobotsHandler() {
  return async function handleRobots(req, res) {
    const body = `User-agent: *\nAllow: /\n\nSitemap: ${originFrom(req)}/sitemap.xml\n`;
    res.writeHead(200, {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'public, max-age=0, s-maxage=3600',
    });
    res.end(req.method === 'HEAD' ? undefined : body);
  };
}
