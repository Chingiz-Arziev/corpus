// @ts-check
/**
 * Runs a real PostgreSQL server from the `embedded-postgres` binaries, so local
 * development and tests need neither Docker nor a system-wide install.
 *
 * Development only. Production connects to a managed or self-hosted PostgreSQL
 * through DATABASE_URL and never touches this file.
 */
import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import pg from 'pg';

const run = promisify(execFile);

const PLATFORM_PACKAGES = /** @type {Record<string, string>} */ ({
  'win32-x64': '@embedded-postgres/windows-x64',
  'darwin-arm64': '@embedded-postgres/darwin-arm64',
  'darwin-x64': '@embedded-postgres/darwin-x64',
  'linux-x64': '@embedded-postgres/linux-x64',
  'linux-arm64': '@embedded-postgres/linux-arm64',
});

const USER = 'corpus';
const PASSWORD = 'corpus';

/** @param {string} value */
const isAscii = (value) => /^[\x20-\x7e]*$/.test(value);

/** Where dev databases and the relocated runtime live. Override with CORPUS_DEV_HOME. */
export function devHome() {
  if (process.env.CORPUS_DEV_HOME) return path.resolve(process.env.CORPUS_DEV_HOME);
  const base =
    process.platform === 'win32'
      ? (process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local'))
      : (process.env.XDG_CACHE_HOME ?? path.join(os.homedir(), '.cache'));
  return path.join(base, 'corpus-dev');
}

/**
 * On Windows, PostgreSQL cannot start from a path containing non-ASCII
 * characters (for example a "Документы" folder): initdb fails to re-execute
 * itself. In that case the binaries are copied once to an ASCII location.
 */
async function resolveBinaries() {
  const key = `${process.platform}-${process.arch}`;
  const packageName = PLATFORM_PACKAGES[key];
  if (!packageName) throw new Error(`No embedded PostgreSQL build for ${key}`);

  /** @type {{ postgres: string, initdb: string, pg_ctl: string }} */
  const shipped = await import(packageName);
  const nativeDir = path.resolve(path.dirname(shipped.postgres), '..');
  if (process.platform !== 'win32' || isAscii(nativeDir)) return shipped;

  const manifest = JSON.parse(await readFile(path.join(nativeDir, '..', 'package.json'), 'utf8'));
  const target = path.join(devHome(), 'pg-runtime', manifest.version);
  assertAscii(target);
  const marker = path.join(target, '.complete');
  if (!existsSync(marker)) {
    console.log(`[dev-db] copying PostgreSQL runtime to ${target} (one time)`);
    await rm(target, { recursive: true, force: true });
    await mkdir(target, { recursive: true });
    await cp(nativeDir, target, { recursive: true });
    await writeFile(marker, '');
  }
  return {
    postgres: path.join(target, 'bin', 'postgres.exe'),
    initdb: path.join(target, 'bin', 'initdb.exe'),
    pg_ctl: path.join(target, 'bin', 'pg_ctl.exe'),
  };
}

/** @param {string} value */
function assertAscii(value) {
  if (process.platform === 'win32' && !isAscii(value)) {
    throw new Error(
      `PostgreSQL needs an ASCII-only path on Windows, got "${value}". ` +
        'Set CORPUS_DEV_HOME to a folder such as C:\\corpus-dev.',
    );
  }
}

/** @param {number} port */
function isPortOpen(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port });
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => resolve(false));
  });
}

/**
 * @param {object} [options]
 * @param {string} [options.name] Data directory name under the dev home.
 * @param {number} [options.port]
 * @param {string} [options.database]
 * @param {boolean} [options.fresh] Delete existing data first.
 * @param {boolean} [options.fast] Trade durability for speed; for tests only.
 */
export async function startPostgres({
  name = 'dev',
  port = 54329,
  database = 'corpus',
  fresh = false,
  fast = false,
} = {}) {
  const url = `postgresql://${USER}:${PASSWORD}@127.0.0.1:${port}/${database}`;
  const dataDir = path.join(devHome(), 'pg-data', name);
  assertAscii(dataDir);

  if (await isPortOpen(port)) {
    if (fresh) throw new Error(`Port ${port} is busy; stop the other PostgreSQL first.`);
    await ensureDatabase(port, database);
    return { url, port, dataDir, reused: true, stop: async () => {} };
  }

  const bin = await resolveBinaries();
  if (fresh) await rm(dataDir, { recursive: true, force: true });
  // Nothing listens on the port, so a lock file here is left over from a server
  // that was killed. PostgreSQL may refuse to start if the old process id has
  // since been given to another program.
  await rm(path.join(dataDir, 'postmaster.pid'), { force: true });

  if (!existsSync(path.join(dataDir, 'PG_VERSION'))) {
    await mkdir(dataDir, { recursive: true });
    const passwordFile = path.join(devHome(), `pwfile-${process.pid}-${Date.now()}`);
    await writeFile(passwordFile, PASSWORD);
    try {
      await run(bin.initdb, [
        `--pgdata=${dataDir}`,
        '--auth=password',
        `--username=${USER}`,
        `--pwfile=${passwordFile}`,
        '--encoding=UTF8',
        '--locale=C',
      ]);
    } finally {
      await rm(passwordFile, { force: true });
    }
  }

  const args = ['-D', dataDir, '-p', String(port), '-c', 'listen_addresses=127.0.0.1'];
  if (fast) {
    args.push('-c', 'fsync=off', '-c', 'synchronous_commit=off', '-c', 'full_page_writes=off');
  }
  const child = spawn(bin.postgres, args, { stdio: ['ignore', 'ignore', 'pipe'] });

  await new Promise((resolve, reject) => {
    let log = '';
    const timer = setTimeout(
      () => reject(new Error(`PostgreSQL did not start in 30 s:\n${log}`)),
      30_000,
    );
    child.stderr.on('data', (chunk) => {
      log += String(chunk);
      if (log.includes('ready to accept connections')) {
        clearTimeout(timer);
        resolve(undefined);
      }
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`PostgreSQL exited with code ${code}:\n${log}`));
    });
  });

  await ensureDatabase(port, database);

  let stopped = false;
  async function stop() {
    if (stopped) return;
    stopped = true;
    try {
      await run(bin.pg_ctl, ['stop', '-D', dataDir, '-m', 'fast', '-w']);
    } catch {
      child.kill();
    }
  }

  return { url, port, dataDir, reused: false, stop };
}

/**
 * @param {number} port
 * @param {string} database
 */
async function ensureDatabase(port, database) {
  if (!/^[a-z_][a-z0-9_]*$/.test(database)) throw new Error(`Bad database name: ${database}`);
  const client = new pg.Client({
    host: '127.0.0.1',
    port,
    user: USER,
    password: PASSWORD,
    database: 'postgres',
  });
  await client.connect();
  try {
    const found = await client.query('select 1 from pg_database where datname = $1', [database]);
    if (found.rowCount === 0) await client.query(`create database "${database}"`);
  } finally {
    await client.end();
  }
}
