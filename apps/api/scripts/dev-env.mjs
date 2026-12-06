// @ts-check
/**
 * Shared by the development scripts: reads apps/api/.env and signs Telegram
 * launch data with the local stand-in bot token.
 *
 * Signing launch data means signing in as anyone, so these helpers refuse to work
 * with a real bot token or in production. Real users sign in from Telegram.
 */
import { createHmac } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';

const apiDir = path.resolve(import.meta.dirname, '..');
const REAL_TOKEN = /^\d{5,}:[A-Za-z0-9_-]{30,}$/;

export function loadDevEnv() {
  const file = path.join(apiDir, '.env');
  if (!existsSync(file)) {
    throw new Error('apps/api/.env not found. Run `npm run setup` in the repository root first.');
  }
  process.loadEnvFile(file);

  const token = process.env.TELEGRAM_BOT_TOKEN ?? '';
  if (process.env.NODE_ENV === 'production' || REAL_TOKEN.test(token)) {
    throw new Error(
      'This script signs in as arbitrary users and only works with the local stand-in bot token.\n' +
        'With a real token, open the Mini App from Telegram instead.',
    );
  }
  const adminId = Number((process.env.ADMIN_TELEGRAM_IDS ?? '').split(',')[0]?.trim());
  return {
    token,
    apiUrl: (process.env.PUBLIC_API_URL ?? 'http://localhost:3000').replace(/\/$/, ''),
    miniAppUrl: (process.env.MINI_APP_URL ?? 'http://localhost:5173').replace(/\/$/, ''),
    adminId: Number.isSafeInteger(adminId) && adminId > 0 ? adminId : null,
  };
}

/**
 * Builds `Telegram.WebApp.initData` exactly as Telegram signs it:
 * https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
 *
 * @param {{ id: number, first_name: string, last_name?: string, username?: string, language_code?: string }} user
 * @param {string} token
 */
export function signLaunchData(user, token) {
  const fields = {
    auth_date: String(Math.floor(Date.now() / 1000)),
    user: JSON.stringify({ ...user, allows_write_to_pm: true }),
  };
  const dataCheckString = Object.keys(fields)
    .sort()
    .map((key) => `${key}=${fields[/** @type {keyof typeof fields} */ (key)]}`)
    .join('\n');
  const secretKey = createHmac('sha256', 'WebAppData').update(token).digest();
  const hash = createHmac('sha256', secretKey).update(dataCheckString).digest('hex');
  return new URLSearchParams({ ...fields, hash }).toString();
}

/** People the development scripts sign in as. They exist only in the local database. */
export const DEV_USERS = {
  seller: { id: 2000001, first_name: 'Aigul', last_name: 'Sadykova', username: 'aigul_data', language_code: 'en' },
  seller2: { id: 2000002, first_name: 'Daniyar', last_name: 'Kasymov', username: 'dkasymov', language_code: 'ru' },
  buyer: { id: 2000003, first_name: 'Timur', last_name: 'Bekov', username: 'timur_ml', language_code: 'ru' },
};
