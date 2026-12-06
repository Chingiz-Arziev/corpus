// @ts-check
/**
 * Build command for Netlify (see netlify.toml): builds the Mini App for the
 * address Netlify serves it from.
 *
 *   VITE_API_URL  required: https:// origin of the deployed API.
 *   VITE_APP_URL  optional: defaults to URL, which Netlify sets to the site address.
 *
 * It stops with a clear message when the API address is missing, because a
 * Mini App built without it would call an API that is not there.
 */
import { execSync } from 'node:child_process';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');

/** @param {string | undefined} value */
const origin = (value) => (value ?? '').trim().replace(/\/+$/, '');

const apiUrl = origin(process.env.VITE_API_URL);
const appUrl = origin(process.env.VITE_APP_URL) || origin(process.env.URL);

const problems = [];
if (!apiUrl.startsWith('https://')) {
  problems.push('VITE_API_URL must be the https:// address of the deployed API (Netlify: Site configuration → Environment variables)');
}
if (!appUrl.startsWith('https://')) {
  problems.push('VITE_APP_URL (or URL, which Netlify sets itself) must be the https:// address of this site');
}
if (apiUrl && apiUrl === appUrl) {
  problems.push('VITE_API_URL points at the Mini App itself; it must be the address of the API');
}
if (problems.length > 0) {
  console.error(`Cannot build the Mini App:\n${problems.map((line) => `  - ${line}`).join('\n')}`);
  process.exit(1);
}

console.log(`[build] Mini App at ${appUrl}, API at ${apiUrl}`);
const env = { ...process.env, VITE_API_URL: apiUrl, VITE_APP_URL: appUrl };
for (const command of ['npm run build -w @corpus/shared', 'npm run build -w @corpus/mini-app']) {
  execSync(command, { cwd: root, stdio: 'inherit', env });
}
