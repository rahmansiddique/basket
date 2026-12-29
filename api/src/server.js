import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { openStore } from './db.js';

const PORT = 3000;
// The API has no authentication, so it listens on loopback unless told otherwise.
const HOST = process.env.HOST ?? '127.0.0.1';
const DB_PATH = fileURLToPath(new URL('../basket.db', import.meta.url));

const store = openStore(DB_PATH);
const server = createApp(store);

server.listen(PORT, HOST, () => {
  console.log(`Basket API listening on http://${HOST}:${PORT}/v1`);
});
