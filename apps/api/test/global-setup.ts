import { execSync } from 'node:child_process';
import path from 'node:path';
import type { TestProject } from 'vitest/node';
import { startPostgres } from '../scripts/embedded-pg.mjs';

declare module 'vitest' {
  export interface ProvidedContext {
    databaseUrl: string;
  }
}

/**
 * Starts a throwaway PostgreSQL server, applies the migrations and hands its URL
 * to the tests. The same migrations run in production, so the tests exercise the
 * real schema.
 */
export default async function setup(project: TestProject) {
  const db = await startPostgres({
    name: 'test',
    port: 54330,
    database: 'corpus_test',
    fresh: true,
    fast: true,
  });
  execSync('npx prisma migrate deploy', {
    cwd: path.resolve(import.meta.dirname, '..'),
    env: { ...process.env, DATABASE_URL: db.url },
    stdio: 'pipe',
  });
  project.provide('databaseUrl', db.url);
  return async () => {
    await db.stop();
  };
}
