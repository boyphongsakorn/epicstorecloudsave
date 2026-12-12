const CLOUD_TAG_ID = '21894';

// Resolve API calls against the URL this module was loaded from so the app
// keeps working behind a reverse proxy at a subpath (e.g. /proxy/3000/).
const APP_BASE = new URL('./', import.meta.url);
const apiUrl = (path) => new URL(path, APP_BASE);
const steamLogoUrl = new URL('steam.svg', APP_BASE).href;
const gamePageUrl = (game) => new URL(`game/${encodeURIComponent(game.id)}`, APP_BASE).href;

const ICONS = {
  cloud: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 18a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 10.5a3.75 3.75 0 0 1-.5 7.5H7Z"/><path d="m9.5 14 2 2 3.5-4"/></svg>`,
  noCloud: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 18a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 10.5a3.75 3.75 0 0 1-.5 7.5H7Z"/><path d="m9 12 6 6M15 12l-6 6"/></svg>`,
  unknown: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 18a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 10.5a3.75 3.75 0 0 1-.5 7.5H7Z"/><path d="M12 12.4v.2M12 15.5v.1"/></svg>`,
  arrow: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>`,
  empty: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.2-3.2"/></svg>`,
  error: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9 2.6 17.2A2 2 0 0 0 4.3 20h15.4a2 2 0 0 0 1.7-2.8L13.7 3.9a2 2 0 0 0-3.4 0Z"/></svg>`,
  external: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"/></svg>`,
};

const els = {
  form: document.querySelector('#search-form'),
  input: document.querySelector('#search-input'),
  clear: document.querySelector('#clear-search'),
  cloudOnly: document.querySelector('#cloud-only'),
  region: document.querySelector('#region'),
  results: document.querySelector('#results'),
  resultsScroll: document.querySelector('#results-scroll'),
  meta: document.querySelector('#results-meta'),
  heading: document.querySelector('#results-heading'),
  state: document.querySelector('#state'),
  searchNote: document.querySelector('#search-note'),
  suggestPopover: document.querySelector('#suggest-popover'),
  loadMoreWrap: document.querySelector('#load-more-wrap'),
  loadMore: document.querySelector('#load-more'),
  dialog: document.querySelector('#game-dialog'),
  dialogBody: document.querySelector('#dialog-body'),
  dialogClose: document.querySelector('#dialog-close'),
  suggestions: document.querySelector('.suggestions'),
};

const state = {
  query: '',
  page: 1,
  total: 0,
  offers: [],
  hasMore: false,
  cloudOnly: true,
  country: 'US',
  browse: true,
  loading: false,
  controller: null,
  correctedFrom: '',
  correctedQuery: '',
};

class HttpError extends Error {
  constructor(message, status, retryAfter = null) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

function make(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function validImage(url) {
  return typeof url === 'string' && /^https:\/\//.test(url) ? url : null;
}

function cloudLabel(cloudSave) {
  if (cloudSave === true) return 'Cloud saves';
  if (cloudSave === false) return 'No cloud saves';
  return 'Cloud saves unknown';
}

function shortCloudLabel(cloudSave) {
  if (cloudSave === true) return 'Cloud';
  if (cloudSave === false) return 'No cloud';
  return 'Unknown';
}

function createCloudBadge(cloudSave) {
  const kind = cloudSave === true ? 'yes' : cloudSave === false ? 'no' : 'unknown';
  const badge = make('span', `cloud-badge ${kind}`);
  badge.innerHTML = ICONS[kind === 'yes' ? 'cloud' : kind === 'no' ? 'noCloud' : 'unknown'];

  const long = make('span', 'badge-long', cloudLabel(cloudSave));
  const short = make('span', 'badge-short', shortCloudLabel(cloudSave));
  badge.append(long, short);
  badge.setAttribute('title', cloudLabel(cloudSave));
  return badge;
}

function createSteamCloudBadge() {
  const badge = make('span', 'cloud-badge yes steam-dialog-badge');
  const logo = make('img');
  logo.src = steamLogoUrl;
  logo.alt = '';
  logo.width = 14;
  logo.height = 14;
  badge.append(
    logo,
    make('span', 'badge-long', 'Cloud saves on Steam'),
    make('span', 'badge-short', 'Steam Cloud'),
  );
  badge.title = 'Cloud saves on Steam';
  return badge;
}

function formatCurrency(value, currency) {
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(value);
  } catch {
    return `${value.toFixed(2)} ${currency}`;
  }
}

function formatPrice(price) {
  if (!price) return null;
  if (price.final === 0) return { text: 'Free' };

  return {
    text: formatCurrency(price.final, price.currency),
    original:
      price.discountPercent > 0 && price.original > price.final
        ? formatCurrency(price.original, price.currency)
        : null,
    discount: price.discountPercent > 0 ? price.discountPercent : null,
  };
}

function createPrice(price) {
  const formatted = formatPrice(price);
  if (!formatted) return null;

  const wrap = make('span', 'price', formatted.text);
  if (formatted.original) {
    wrap.append(make('span', 'original', formatted.original));
    wrap.append(make('span', 'discount', `-${Math.round(formatted.discount)}%`));
  }
  return wrap;
}

function humanizeOfferType(type) {
  if (!type || type === 'BASE_GAME') return null;
  return type
    .toLowerCase()
    .split('_')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

/* ==========================================================================
   Steam alternatives (rows without Epic cloud saves)
   ========================================================================== */

const steamInfoCache = new Map();
const rowGames = new WeakMap();
const rowSteamQueue = [];
const ROW_STEAM_CONCURRENCY = 2;
let rowSteamActive = 0;

function getSteamInfo(game) {
  const key = `${state.country}:${game.title.trim().toLowerCase()}`;
  const cached = steamInfoCache.get(key);
  if (cached) return cached;

  const promise = (async () => {
    try {
      const params = new URLSearchParams({ title: game.title, country: state.country });
      const response = await fetch(apiUrl(`api/steam?${params}`));
      if (!response.ok) return null;
      const data = await response.json().catch(() => ({}));
      return data.steam || null;
    } catch {
      return null;
    }
  })();

  steamInfoCache.set(key, promise);
  if (steamInfoCache.size > 120) {
    const oldest = steamInfoCache.keys().next().value;
    if (oldest) steamInfoCache.delete(oldest);
  }
  return promise;
}

function addRowSteamButton(row, game, steam) {
  const side = row.querySelector('.row-side');
  if (!side || side.querySelector('.row-steam')) return;

  const link = make('a', 'row-steam row-steam-cloud');
  link.href = steam.url || `https://store.steampowered.com/app/${steam.appId}/`;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.title = 'Cloud saves on Steam — Steam better as this, buy on Steam';
  link.setAttribute(
    'aria-label',
    `Cloud saves on Steam for ${game.title}. Steam better as this, buy on Steam.`,
  );

  const logo = make('img');
  logo.src = steamLogoUrl;
  logo.alt = '';
  logo.width = 10;
  logo.height = 10;

  link.append(logo, make('span', '', 'Cloud saves on Steam'));
  link.addEventListener('click', (event) => event.stopPropagation());

  const badge = side.querySelector('.cloud-badge');
  if (badge) side.replaceChild(link, badge);
  else side.prepend(link);

  const openButton = row.querySelector('.row-open');
  if (openButton) {
    openButton.setAttribute(
      'aria-label',
      `View details for ${game.title}. Cloud saves on Steam.`,
    );
  }
}

async function pumpRowSteam() {
  if (rowSteamActive >= ROW_STEAM_CONCURRENCY) return;
  const job = rowSteamQueue.shift();
  if (!job) return;

  rowSteamActive += 1;
  try {
    const steam = await getSteamInfo(job.game);
    if (
      job.row.isConnected &&
      job.game.cloudSave !== true &&
      steam?.found &&
      steam.cloudSave === true
    ) {
      addRowSteamButton(job.row, job.game, steam);
    }
  } finally {
    rowSteamActive -= 1;
    pumpRowSteam();
  }
}

function queueRowSteam(row, game) {
  rowSteamQueue.push({ row, game });
  pumpRowSteam();
}

const steamObserver =
  typeof IntersectionObserver === 'function'
    ? new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            steamObserver.unobserve(entry.target);
            const game = rowGames.get(entry.target);
            if (game) queueRowSteam(entry.target, game);
          }
        },
        { root: els.resultsScroll, rootMargin: '140px 0px' },
      )
    : null;

function resetRowSteamQueue() {
  steamObserver?.disconnect();
  rowSteamQueue.length = 0;
}

function createRow(game, index = 0) {
  const row = make('article', 'game-row');
  row.style.setProperty('--i', String(index % 12));

  const media = make('div', 'row-media');
  const imageUrl = validImage(game.thumbnail || game.image);
  if (imageUrl) {
    const img = make('img');
    img.src = imageUrl;
    img.alt = '';
    img.loading = 'lazy';
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    img.addEventListener('error', () => img.remove());
    media.append(img);
  }

  const main = make('div', 'row-main');
  const nameLine = make('div', 'row-name-line');
  const title = make('h3', 'row-title');
  const titleLink = make('a', 'row-title-link', game.title);
  titleLink.href = gamePageUrl(game);
  title.append(titleLink);
  nameLine.append(title);
  const offerKind = humanizeOfferType(game.offerType);
  if (offerKind) nameLine.append(make('span', 'row-kind', offerKind));
  main.append(nameLine);

  const studio = game.developer || game.publisher;
  if (studio) main.append(make('p', 'row-studio', studio));

  const tags = game.tags
    .filter((tag) => tag.id !== CLOUD_TAG_ID && tag.name.toLowerCase() !== 'cloud saves')
    .slice(0, 2);
  if (tags.length) {
    const tagRow = make('div', 'row-tags');
    for (const tag of tags) tagRow.append(make('span', 'tag', tag.name));
    main.append(tagRow);
  }

  const side = make('div', 'row-side');
  side.append(createCloudBadge(game.cloudSave));
  const price = createPrice(game.price);
  if (price) side.append(price);

  const arrow = make('span', 'row-arrow');
  arrow.innerHTML = ICONS.arrow;

  row.append(media, main, side, arrow);

  const openButton = make('button', 'row-open');
  openButton.type = 'button';
  openButton.setAttribute(
    'aria-label',
    `View details for ${game.title}. ${cloudLabel(game.cloudSave)}.`,
  );
  openButton.addEventListener('click', () => openGame(game));
  row.append(openButton);

  if (game.cloudSave !== true) {
    rowGames.set(row, game);
    if (steamObserver) steamObserver.observe(row);
    else queueRowSteam(row, game);
  }

  return row;
}

function showSkeletons(count = 8) {
  const fragment = document.createDocumentFragment();
  for (let i = 0; i < count; i += 1) {
    const row = make('div', 'skeleton-row');
    row.append(make('div', 'skeleton-thumb'));
    const main = make('div', 'skeleton-main');
    main.append(make('div', 'skeleton-line title'), make('div', 'skeleton-line short'));
    row.append(main, make('div', 'skeleton-pill'));
    fragment.append(row);
  }
  els.results.replaceChildren(fragment);
  els.state.hidden = true;
  els.loadMoreWrap.hidden = true;
}

function clearState() {
  els.state.hidden = true;
  els.state.replaceChildren();
}

function showState({ icon = 'empty', title, message, actionLabel, onAction }) {
  els.state.replaceChildren();
  const iconEl = make('div', 'state-icon');
  iconEl.innerHTML = ICONS[icon] || ICONS.empty;

  const heading = make('h3', '', title);
  const copy = make('p', '', message);
  els.state.append(iconEl, heading, copy);

  if (actionLabel && onAction) {
    const action = make('button', 'state-action', actionLabel);
    action.type = 'button';
    action.addEventListener('click', onAction);
    els.state.append(action);
  }

  els.state.hidden = false;
}

function updateHeading() {
  if (state.browse) {
    els.heading.textContent = state.cloudOnly ? 'Recent cloud-save games' : 'Recently updated games';
    return;
  }

  const headingQuery = state.correctedQuery || state.query;
  els.heading.textContent = `Results for “${headingQuery}”`;
}

function updateSearchNote() {
  if (!state.correctedFrom || !state.correctedQuery) {
    els.searchNote.hidden = true;
    els.searchNote.textContent = '';
    return;
  }

  els.searchNote.textContent = `No exact matches for “${state.correctedFrom}” — showing fuzzy matches for “${state.correctedQuery}”.`;
  els.searchNote.hidden = false;
}

function updateMeta() {
  const noun = state.total === 1 ? 'game' : 'games';
  const count = state.total.toLocaleString();

  if (state.browse) {
    let text = `${count} ${state.cloudOnly ? 'cloud-save ' : ''}${noun} · recently updated`;
    if (state.offers.length > 0 && state.offers.length < state.total) {
      text += ` · ${state.offers.length} shown`;
    }
    els.meta.textContent = text;
    return;
  }

  let text = `${count} ${noun} found`;
  if (state.offers.length > 0 && state.offers.length < state.total) {
    text += ` · showing ${state.offers.length}`;
  }
  if (state.cloudOnly) text += ' · cloud saves only';
  els.meta.textContent = text;
}

function renderFirstPage() {
  els.results.replaceChildren(...state.offers.map((game, index) => createRow(game, index)));
  updateHeading();
  updateMeta();
  updateSearchNote();

  if (state.offers.length === 0) {
    showState({
      title: state.browse ? 'No games in this view' : 'No games matched',
      message: state.browse
        ? 'Try another region, or turn off the cloud filter to browse the full recent catalog.'
        : 'Try a shorter title or a different spelling. The store search matches game names.',
      actionLabel: state.cloudOnly ? 'Show all games' : null,
      onAction: state.cloudOnly
        ? () => {
            els.cloudOnly.checked = false;
            state.cloudOnly = false;
            persistPreferences();
            loadCatalog({ browse: state.browse, query: state.query });
          }
        : null,
    });
  } else {
    clearState();
  }

  els.loadMoreWrap.hidden = !state.hasMore;
}

function renderAppended(previousCount) {
  const fragment = document.createDocumentFragment();
  state.offers.slice(previousCount).forEach((game, index) => {
    fragment.append(createRow(game, index));
  });
  els.results.append(fragment);
  updateMeta();
  els.loadMoreWrap.hidden = !state.hasMore;
  clearState();
}

function updateUrl() {
  const url = new URL(APP_BASE);
  if (state.query) url.searchParams.set('q', state.query);
  if (state.country !== 'US') url.searchParams.set('region', state.country);
  if (!state.cloudOnly) url.searchParams.set('cloud', '0');
  const next = `${url.pathname}${url.search}`;
  if (next !== `${location.pathname}${location.search}`) {
    history.replaceState(null, '', next);
  }
}

function persistPreferences() {
  try {
    localStorage.setItem('ecsf-region', state.country);
    localStorage.setItem('ecsf-cloud-only', state.cloudOnly ? '1' : '0');
  } catch {
    // Storage can be unavailable in private contexts; preferences are optional.
  }
}

/* ==========================================================================
   Typo-tolerant suggestions
   ========================================================================== */

const suggestCache = new Map();
let suggestItems = [];
let suggestActive = -1;
let suggestTimer = null;
let suggestController = null;

function hideSuggestions() {
  suggestItems = [];
  suggestActive = -1;
  suggestController?.abort();
  suggestController = null;
  els.suggestPopover.hidden = true;
  els.suggestPopover.replaceChildren();
  els.input.setAttribute('aria-expanded', 'false');
  els.input.removeAttribute('aria-activedescendant');
}

function setActiveSuggestion(index) {
  const options = [...els.suggestPopover.querySelectorAll('.suggest-item')];
  if (!options.length) return;
  suggestActive = ((index % options.length) + options.length) % options.length;

  options.forEach((option, optionIndex) => {
    const active = optionIndex === suggestActive;
    option.classList.toggle('is-active', active);
    option.setAttribute('aria-selected', String(active));
    if (active) {
      els.input.setAttribute('aria-activedescendant', option.id);
      option.scrollIntoView({ block: 'nearest' });
    }
  });
}

function renderSuggestions(items) {
  hideSuggestions();
  if (!items.length) return;

  suggestItems = items;
  const fragment = document.createDocumentFragment();

  items.forEach((game, index) => {
    const option = make('button', 'suggest-item');
    option.type = 'button';
    option.id = `suggest-option-${index}`;
    option.setAttribute('role', 'option');
    option.setAttribute('aria-selected', 'false');

    const thumb = make('span', 'suggest-thumb');
    const imageUrl = validImage(game.thumbnail || game.image);
    if (imageUrl) {
      const img = make('img');
      img.src = imageUrl;
      img.alt = '';
      img.loading = 'lazy';
      img.referrerPolicy = 'no-referrer';
      thumb.append(img);
    }

    const main = make('span', 'suggest-main');
    main.append(make('strong', '', game.title));
    const studio = game.developer || game.publisher;
    if (studio) main.append(make('small', '', studio));

    let badge;
    if (game.cloudSaveOnSteam) {
      badge = make('span', 'cloud-badge yes suggest-badge steam-suggest');
      const logo = make('img');
      logo.src = steamLogoUrl;
      logo.alt = '';
      badge.append(
        logo,
        make('span', 'badge-long', 'Cloud saves on Steam'),
        make('span', 'badge-short', 'Steam Cloud'),
      );
      badge.title = 'Cloud saves on Steam';
    } else {
      badge = createCloudBadge(game.cloudSave);
      badge.classList.add('suggest-badge');
    }

    option.append(thumb, main, badge);
    option.addEventListener('mousedown', (event) => event.preventDefault());
    option.addEventListener('click', () => selectSuggestion(game));
    option.addEventListener('mouseenter', () => setActiveSuggestion(index));
    fragment.append(option);
  });

  els.suggestPopover.replaceChildren(fragment);
  els.suggestPopover.hidden = false;
  els.input.setAttribute('aria-expanded', 'true');
  suggestActive = -1;
}

function selectSuggestion(game) {
  hideSuggestions();
  els.input.value = game.title;
  els.clear.hidden = false;
  loadCatalog({ query: game.title });
  els.input.focus();
}

async function fetchSuggestions(query, { focusFirst = false } = {}) {
  const q = String(query ?? '').trim();
  if (q.length < 2) {
    hideSuggestions();
    return;
  }

  const cacheKey = `${state.country}:${state.cloudOnly ? 'cloud' : 'all'}:${q.toLowerCase()}`;
  if (suggestCache.has(cacheKey)) {
    renderSuggestions(suggestCache.get(cacheKey));
    if (focusFirst && suggestItems.length) setActiveSuggestion(0);
    return;
  }

  suggestController?.abort();
  const controller = new AbortController();
  suggestController = controller;

  try {
    const params = new URLSearchParams({
      q,
      country: state.country,
      cloudOnly: state.cloudOnly ? '1' : '0',
    });
    const response = await fetch(apiUrl(`api/suggest?${params}`), { signal: controller.signal });
    if (!response.ok) return;
    const data = await response.json().catch(() => ({}));
    if (controller.signal.aborted) return;

    const suggestions = Array.isArray(data.suggestions) ? data.suggestions : [];
    if (suggestCache.size >= 60) {
      const oldest = suggestCache.keys().next().value;
      if (oldest) suggestCache.delete(oldest);
    }
    suggestCache.set(cacheKey, suggestions);

    if (
      els.input.value.trim().toLowerCase() === q.toLowerCase() &&
      document.activeElement === els.input
    ) {
      renderSuggestions(suggestions);
      if (focusFirst && suggestItems.length) setActiveSuggestion(0);
    }
  } catch (error) {
    if (error.name !== 'AbortError') hideSuggestions();
  }
}

async function loadCatalog({ query = state.query, page = 1, append = false, browse = false } = {}) {
  const q = String(query ?? '').trim();
  hideSuggestions();

  if (!browse && q.length < 2) {
    if (!q) return loadCatalog({ browse: true, page: 1 });
    showState({
      title: 'Keep typing',
      message: 'Enter at least two characters to search, or clear the field to browse recent games.',
    });
    return;
  }

  state.controller?.abort();
  const controller = new AbortController();
  state.controller = controller;
  state.loading = true;
  state.browse = browse;
  state.query = browse ? '' : q;
  els.input.value = browse ? '' : q;
  els.clear.hidden = !els.input.value;
  els.results.setAttribute('aria-busy', 'true');

  if (append) {
    els.loadMore.disabled = true;
    els.loadMore.textContent = 'Loading…';
  } else {
    state.page = 1;
    state.offers = [];
    state.total = 0;
    state.hasMore = false;
    state.correctedFrom = '';
    state.correctedQuery = '';
    resetRowSteamQueue();
    els.loadMoreWrap.hidden = true;
    els.resultsScroll.scrollTop = 0;
    els.meta.textContent = '';
    updateSearchNote();
    showSkeletons();
    updateHeading();
  }

  const params = new URLSearchParams({
    page: String(page),
    country: state.country,
    cloudOnly: state.cloudOnly ? '1' : '0',
  });
  if (browse) params.set('browse', '1');
  else params.set('q', q);

  try {
    const response = await fetch(apiUrl(`api/search?${params}`), { signal: controller.signal });
    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      throw new HttpError(
        data.error?.message || 'The search could not be completed.',
        response.status,
        data.error?.retryAfter ?? null,
      );
    }

    if (controller.signal.aborted) return;

    const previousCount = state.offers.length;
    state.page = data.page ?? page;
    state.total = data.total ?? 0;
    state.hasMore = Boolean(data.hasMore);
    state.correctedFrom = data.correctedFrom || '';
    state.correctedQuery = data.correctedQuery || '';
    state.offers = append ? state.offers.concat(data.offers ?? []) : (data.offers ?? []);

    if (append) renderAppended(previousCount);
    else renderFirstPage();

    updateUrl();
  } catch (error) {
    if (error.name === 'AbortError') return;

    clearState();
    if (!append) {
      els.results.replaceChildren();
      els.meta.textContent = '';
    }

    const retryMessage =
      error instanceof HttpError && error.retryAfter
        ? ` Try again in ${error.retryAfter} seconds.`
        : '';

    showState({
      icon: 'error',
      title: error.status === 429 ? 'Slow down a moment' : 'Something went wrong',
      message: `${error.message || 'The search could not be completed.'}${retryMessage}`,
      actionLabel: 'Try again',
      onAction: () =>
        loadCatalog({
          query: q,
          page,
          browse,
          append: append && state.offers.length > 0,
        }),
    });
  } finally {
    if (state.controller === controller) {
      state.loading = false;
      state.controller = null;
      els.results.setAttribute('aria-busy', 'false');
      els.loadMore.disabled = false;
      els.loadMore.textContent = 'Load more games';
    }
  }
}

function resetToBrowse() {
  els.input.value = '';
  els.clear.hidden = true;
  loadCatalog({ browse: true, page: 1 });
}

function htmlToText(html) {
  if (!html) return '';
  const spaced = String(html)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '\n');
  const doc = new DOMParser().parseFromString(spaced, 'text/html');
  return (doc.body.textContent || '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

function formatDate(value) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }).format(date);
}

function metaRow(label, value) {
  const wrap = make('div');
  wrap.append(make('dt', '', label), make('dd', '', value));
  return wrap;
}

function renderDialog(game) {
  const layout = make('div', 'dialog-layout');

  const media = make('div', 'dialog-media');
  const imageUrl = validImage(game.imageLarge || game.image);
  if (imageUrl) {
    const img = make('img');
    img.src = imageUrl;
    img.alt = `${game.title} cover art`;
    img.referrerPolicy = 'no-referrer';
    media.append(img);
  }
  layout.append(media);

  const content = make('div', 'dialog-content');
  const cloudBadge = createCloudBadge(game.cloudSave);
  content.append(cloudBadge);
  const dialogTitle = make('h2', 'dialog-title', game.title);
  dialogTitle.id = 'dialog-title';
  content.append(dialogTitle);

  const studio = [game.developer, game.publisher].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i);
  if (studio.length) content.append(make('p', 'dialog-studio', studio.join(' · ')));

  const descriptionText = htmlToText(game.longDescription || game.description);
  if (descriptionText) {
    const description = make('p', 'dialog-description', descriptionText);
    if (descriptionText.length > 700) {
      description.classList.add('clamped');
      const toggle = make('button', 'state-action', 'Read more');
      toggle.type = 'button';
      toggle.style.marginTop = '14px';
      toggle.addEventListener('click', () => {
        const clamped = description.classList.toggle('clamped');
        toggle.textContent = clamped ? 'Read more' : 'Show less';
      });
      content.append(description, toggle);
    } else {
      content.append(description);
    }
  }

  const meta = make('dl', 'dialog-meta');
  const released = formatDate(game.releaseDate);
  if (released) meta.append(metaRow('Released', released));

  const price = formatPrice(game.price);
  if (price) meta.append(metaRow('Price', price.text));

  if (game.developer) meta.append(metaRow('Developer', game.developer));
  if (game.publisher) meta.append(metaRow('Publisher', game.publisher));
  if (meta.childElementCount) content.append(meta);

  const tagNames = new Set();
  const tagRow = make('div', 'dialog-tags');
  const allTags = [
    ...(game.tags || []),
    ...(game.epicFeatures || []).map((name) => ({ name })),
    ...(game.features || []).map((name) => ({ name })),
  ];
  for (const tag of allTags) {
    const name = String(tag.name || '').trim();
    const key = name.toLowerCase();
    if (!name || tagNames.has(key)) continue;
    tagNames.add(key);
    const isCloud = tag.id === CLOUD_TAG_ID || key === 'cloud saves';
    tagRow.append(make('span', `tag${isCloud ? ' cloud' : ''}`, name));
  }
  if (tagRow.childElementCount) content.append(tagRow);

  const actions = make('div', 'dialog-actions');
  const link = make('a', 'epic-link');
  link.href = game.storeUrl || `https://store.epicgames.com/en-US/browse?q=${encodeURIComponent(game.title)}`;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.innerHTML = `${ICONS.external}<span>View on Epic Games Store</span>`;
  actions.append(link);

  const pageLink = make('a', 'page-link', 'Open game page');
  pageLink.href = gamePageUrl(game);
  actions.append(pageLink);

  const steamSlot = make('span', 'steam-slot');
  steamSlot.hidden = true;
  actions.append(steamSlot);
  content.append(actions);

  const sourceNote =
    game.cloudSaveSource === 'features'
      ? 'Cloud save status comes from Epic’s store feature list.'
      : 'Cloud save status comes from Epic’s “Cloud Saves” store tag.';
  content.append(
    make(
      'p',
      'dialog-note',
      `${sourceNote} A missing tag means the feature is not advertised on the store page — the game may still sync saves through its own service.`,
    ),
  );

  layout.append(content);
  els.dialogBody.replaceChildren(layout);
  loadSteamOffer(game, steamSlot, cloudBadge);
}

let steamRequestToken = 0;

async function loadSteamOffer(game, slot, cloudBadge) {
  const token = ++steamRequestToken;
  const steam = await getSteamInfo(game);
  if (
    token !== steamRequestToken ||
    !slot.isConnected ||
    !steam?.found ||
    steam.cloudSave !== true
  ) {
    return;
  }

  if (game.cloudSave !== true && cloudBadge?.isConnected) {
    cloudBadge.replaceWith(createSteamCloudBadge());
  }

  const link = make('a', 'steam-link');
  link.href = steam.url || `https://store.steampowered.com/app/${steam.appId}/`;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';

  link.title = 'Steam better as this, buy on Steam';
  link.setAttribute('aria-label', `Buy ${game.title} on Steam. Steam Cloud saves supported.`);

  const logo = make('img');
  logo.src = steamLogoUrl;
  logo.alt = '';
  logo.width = 18;
  logo.height = 18;

  const copy = make('span', 'steam-copy');
  copy.append(make('strong', '', 'Buy on Steam'));

  link.append(logo, copy);
  slot.replaceChildren(link);
  slot.hidden = false;
}

function renderDialogError(message, game) {
  const wrap = make('div', 'dialog-error');
  const title = make('h2', 'dialog-title', 'Could not load details');
  title.id = 'dialog-title';
  wrap.append(title);
  wrap.append(make('p', '', message));
  const retry = make('button', 'state-action', 'Try again');
  retry.type = 'button';
  retry.addEventListener('click', () => openGame(game));
  wrap.append(retry);
  els.dialogBody.replaceChildren(wrap);
}

let dialogController = null;

async function openGame(game) {
  steamRequestToken += 1;
  els.dialogBody.replaceChildren();
  const loading = make('div', 'dialog-loading');
  loading.innerHTML = '<div class="spinner"></div><p>Checking Epic’s catalog…</p>';
  els.dialogBody.append(loading);

  if (!els.dialog.open) els.dialog.showModal();
  document.body.classList.add('dialog-open');

  dialogController?.abort();
  const controller = new AbortController();
  dialogController = controller;

  try {
    const response = await fetch(apiUrl(`api/games/${game.id}`), { signal: controller.signal });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new HttpError(data.error?.message || 'Details are unavailable.', response.status);
    }
    if (controller.signal.aborted) return;
    renderDialog(data.game);
  } catch (error) {
    if (error.name === 'AbortError') return;
    renderDialogError(error.message || 'Details are unavailable.', game);
  }
}

function closeDialog() {
  els.dialog.close();
}

let inputTimer;

els.form.addEventListener('submit', (event) => {
  event.preventDefault();
  clearTimeout(inputTimer);
  hideSuggestions();
  const q = els.input.value.trim();
  if (q.length >= 2) loadCatalog({ query: q });
  else if (!q) resetToBrowse();
  else {
    showState({
      title: 'Keep typing',
      message: 'Enter at least two characters to search, or clear the field to browse recent games.',
    });
  }
});

els.input.addEventListener('input', () => {
  const q = els.input.value.trim();
  els.clear.hidden = !els.input.value;

  clearTimeout(inputTimer);
  clearTimeout(suggestTimer);
  hideSuggestions();

  if (q.length >= 2) {
    suggestTimer = setTimeout(() => {
      if (els.input.value.trim() === q) fetchSuggestions(q);
    }, 220);
  } else if (!q && !state.browse) {
    inputTimer = setTimeout(resetToBrowse, 250);
  }
});

els.input.addEventListener('focus', () => {
  const q = els.input.value.trim();
  if (q.length >= 2) fetchSuggestions(q);
});

els.input.addEventListener('keydown', (event) => {
  const q = els.input.value.trim();

  if (event.key === 'ArrowDown') {
    if (q.length < 2) return;
    event.preventDefault();
    if (els.suggestPopover.hidden) fetchSuggestions(q, { focusFirst: true });
    else setActiveSuggestion(suggestActive + 1);
    return;
  }

  if (event.key === 'ArrowUp') {
    if (q.length < 2) return;
    event.preventDefault();
    if (els.suggestPopover.hidden) fetchSuggestions(q, { focusFirst: true });
    else setActiveSuggestion(suggestActive - 1);
    return;
  }

  if (event.key === 'Enter' && !els.suggestPopover.hidden) {
    if (suggestActive >= 0 && suggestItems[suggestActive]) {
      event.preventDefault();
      selectSuggestion(suggestItems[suggestActive]);
    }
    return;
  }

  if (event.key === 'Escape' && !els.suggestPopover.hidden) {
    event.preventDefault();
    hideSuggestions();
  }

  if (event.key === 'Tab') hideSuggestions();
});

els.clear.addEventListener('click', () => {
  clearTimeout(inputTimer);
  clearTimeout(suggestTimer);
  hideSuggestions();
  resetToBrowse();
  els.input.focus();
});

els.cloudOnly.addEventListener('change', () => {
  state.cloudOnly = els.cloudOnly.checked;
  persistPreferences();
  hideSuggestions();
  loadCatalog({ browse: state.browse, query: state.query });
});

els.region.addEventListener('change', () => {
  state.country = els.region.value;
  persistPreferences();
  hideSuggestions();
  loadCatalog({ browse: state.browse, query: state.query });
});

els.loadMore.addEventListener('click', () => {
  if (!state.loading && state.hasMore) {
    loadCatalog({
      query: state.query,
      page: state.page + 1,
      append: true,
      browse: state.browse,
    });
  }
});

els.suggestions.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-query]');
  if (!button) return;
  const q = button.dataset.query;
  els.input.value = q;
  els.clear.hidden = false;
  clearTimeout(inputTimer);
  clearTimeout(suggestTimer);
  hideSuggestions();
  loadCatalog({ query: q });
});

els.dialogClose.addEventListener('click', closeDialog);
els.dialog.addEventListener('click', (event) => {
  if (event.target === els.dialog) closeDialog();
});
els.dialog.addEventListener('close', () => {
  document.body.classList.remove('dialog-open');
  dialogController?.abort();
  dialogController = null;
  steamRequestToken += 1;
});

document.addEventListener('pointerdown', (event) => {
  if (!els.form.contains(event.target)) hideSuggestions();
});

document.addEventListener('keydown', (event) => {
  if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return;
  if (els.dialog.open) return;
  const active = document.activeElement;
  const typing =
    active &&
    (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable);
  if (typing) return;
  event.preventDefault();
  els.input.focus();
  els.input.select();
});

function init() {
  const params = new URLSearchParams(location.search);
  let savedRegion = null;
  let savedCloud = null;
  try {
    savedRegion = localStorage.getItem('ecsf-region');
    savedCloud = localStorage.getItem('ecsf-cloud-only');
  } catch {
    // Ignore unavailable storage.
  }

  const region = (params.get('region') || savedRegion || 'US').toUpperCase();
  if ([...els.region.options].some((option) => option.value === region)) {
    state.country = region;
  }
  els.region.value = state.country;

  const cloudParam = params.get('cloud');
  state.cloudOnly =
    cloudParam === '1' ? true : cloudParam === '0' ? false : savedCloud === null ? true : savedCloud === '1';
  els.cloudOnly.checked = state.cloudOnly;

  const query = (params.get('q') || '').trim();
  if (query.length >= 2) {
    els.input.value = query;
    els.clear.hidden = false;
    loadCatalog({ query });
  } else {
    loadCatalog({ browse: true });
  }
}

init();
