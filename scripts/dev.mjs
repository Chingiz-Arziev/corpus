// @ts-check
/**
 * `npm run dev` — everything needed to work on Corpus locally, in one terminal:
 *
 *   1. creates apps/api/.env with generated secrets if it is missing;
 *   2. starts the bundled PostgreSQL (no Docker needed) and applies migrations;
 *   3. runs the shared package, the API and the Mini App in watch mode.
 *
 * Ctrl+C stops all of it.
 */
import { execSync, spawn } from 'node:child_process';
import path from 'node:path';
import { startPostgres } from '../apps/api/scripts/embedded-pg.mjs';

const root = path.resolve(import.meta.dirname, '..');
const apiDir = path.join(root, 'apps', 'api');

/** @param {string} command @param {string} cwd @param {NodeJS.ProcessEnv} [env] */
const run = (command, cwd, env) =>
  execSync(command, { cwd, stdio: 'inherit', env: { ...process.env, ...env } });

run('node scripts/setup-env.mjs', apiDir);

const db = await startPostgres({ name: 'dev', port: 54329, database: 'corpus' });
console.log(`[dev] PostgreSQL ${db.reused ? 'already running' : 'started'}: ${db.url}`);

try {
  run('npx prisma migrate deploy', apiDir, { DATABASE_URL: db.url });
  run('npx prisma generate', apiDir);
  // The API and the Mini App import the compiled shared package.
  run('npm run build -w @corpus/shared', root);
} catch (error) {
  await db.stop();
  throw error;
}

console.log('\n[dev] API       http://localhost:3000/api/v1/health');
console.log('[dev] Mini App  http://localhost:5173');
console.log('[dev] Sign-in link for a browser:  npm run dev:link');
console.log('[dev] Demo listings:               npm run seed  (while this is running)\n');

const child = spawn(
  [
    'npx concurrently --kill-others --names shared,api,app --prefix-colors gray,blue,green',
    '"npm run dev -w @corpus/shared"',
    '"npm run dev -w @corpus/api"',
    '"npm run dev -w @corpus/mini-app"',
  ].join(' '),
  // On POSIX the watchers get their own process group, so they can be stopped together.
  { cwd: root, stdio: 'inherit', shell: true, detached: process.platform !== 'win32' },
);

/** Stops the shell and everything it started; `child.kill()` alone would leave the watchers running. */
function stopWatchers() {
  if (child.exitCode !== null || child.pid === undefined) return;
  try {
    if (process.platform === 'win32') {
      execSync(`taskkill /pid ${child.pid} /T /F`, { stdio: 'ignore' });
    } else {
      process.kill(-child.pid, 'SIGTERM');
    }
  } catch {
    // Already gone.
  }
}

let stopping = false;
async function shutdown(/** @type {number} */ code) {
  if (stopping) return;
  stopping = true;
  stopWatchers();
  await db.stop();
  process.exit(code);
}
child.once('exit', (code) => void shutdown(code ?? 0));
process.on('SIGINT', () => void shutdown(0));
process.on('SIGTERM', () => void shutdown(0));
process.on('SIGBREAK', () => void shutdown(0));
