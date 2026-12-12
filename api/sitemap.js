import { createSitemapHandler } from '../src/game-page.js';

const handler = createSitemapHandler();

export default async function sitemap(req, res) {
  await handler(req, res);
}
