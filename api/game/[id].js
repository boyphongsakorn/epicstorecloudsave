import { createGamePageHandler } from '../../src/game-page.js';

const handler = createGamePageHandler();

export default async function gamePage(req, res) {
  let id = req.query?.id;
  if (Array.isArray(id)) id = id[0];

  if (!id) {
    const url = new URL(req.url ?? '/', 'http://localhost');
    id = url.pathname.split('/').filter(Boolean).pop() ?? '';
  }

  await handler(req, res, id);
}
