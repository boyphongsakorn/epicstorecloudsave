import { createApiRouter } from '../../src/api.js';

const api = createApiRouter();

export default async function handler(req, res) {
  let id = req.query?.id;
  if (Array.isArray(id)) id = id[0];

  if (!id) {
    const url = new URL(req.url ?? '/', 'http://localhost');
    id = url.pathname.split('/').filter(Boolean).pop() ?? '';
  }

  await api.game(req, res, id);
}
