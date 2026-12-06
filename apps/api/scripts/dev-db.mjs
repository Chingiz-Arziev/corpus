// @ts-check
/**
 * `npm run db:start -w @corpus/api` — starts the local development database and
 * keeps it running until Ctrl+C. Data persists between runs.
 */
import { startPostgres } from './embedded-pg.mjs';

const db = await startPostgres({ name: 'dev', port: 54329, database: 'corpus' });

if (db.reused) {
  console.log(`[dev-db] already running: ${db.url}`);
  process.exit(0);
}

console.log(`[dev-db] ready: ${db.url}`);
console.log(`[dev-db] data: ${db.dataDir}`);
console.log('[dev-db] Ctrl+C to stop');

let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  console.log('\n[dev-db] stopping…');
  await db.stop();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.on('SIGBREAK', shutdown);

// Keep the process alive while PostgreSQL runs as a child.
setInterval(() => {}, 1 << 30);
