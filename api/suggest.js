import { createApiRouter } from '../src/api.js';

const api = createApiRouter();

export default async function handler(req, res) {
  await api.suggest(req, res);
}
