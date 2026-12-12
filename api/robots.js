import { createRobotsHandler } from '../src/game-page.js';

const handler = createRobotsHandler();

export default async function robots(req, res) {
  await handler(req, res);
}
