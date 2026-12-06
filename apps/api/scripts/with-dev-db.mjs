// @ts-check
/**
 * Runs a command with DATABASE_URL pointing at the local development database,
 * starting the database for the duration of the command if it is not running.
 *
 *   node scripts/with-dev-db.mjs npx prisma migrate dev --name add_reviews
 */
import { spawn } from 'node:child_process';
import { startPostgres } from './embedded-pg.mjs';

const commandLine = process.argv.slice(2).join(' ');
if (!commandLine) {
  console.error('Usage: node scripts/with-dev-db.mjs <command> [...args]');
  process.exit(2);
}

const db = await startPostgres({ name: 'dev', port: 54329, database: 'corpus' });
const child = spawn(commandLine, {
  stdio: 'inherit',
  shell: true,
  env: { ...process.env, DATABASE_URL: db.url },
});
child.once('exit', async (code) => {
  await db.stop();
  process.exit(code ?? 1);
});
