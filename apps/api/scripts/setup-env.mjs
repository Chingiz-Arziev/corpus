// @ts-check
/**
 * Creates apps/api/.env for local development if it does not exist: copies
 * .env.example and fills in random secrets and a stand-in bot token.
 * An existing .env is never touched.
 */
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const apiDir = path.resolve(import.meta.dirname, '..');
const target = path.join(apiDir, '.env');

if (existsSync(target)) {
  console.log('[setup] apps/api/.env already exists, left unchanged');
} else {
  const secret = () => randomBytes(48).toString('base64url');
  const values = {
    JWT_SECRET: secret(),
    STORAGE_SIGNING_SECRET: secret(),
    // Not a real token: sign-in works with locally signed launch data, the Bot API is off.
    TELEGRAM_BOT_TOKEN: `local-dev-${randomBytes(18).toString('base64url')}`,
    TELEGRAM_WEBHOOK_SECRET: randomBytes(24).toString('base64url'),
    // The development link generator signs in as this Telegram id.
    ADMIN_TELEGRAM_IDS: '1000001',
  };
  const example = readFileSync(path.join(apiDir, '.env.example'), 'utf8');
  const filled = example.replace(/^([A-Z_]+)=$/gm, (line, key) =>
    key in values ? `${key}=${values[/** @type {keyof typeof values} */ (key)]}` : line,
  );
  writeFileSync(target, filled);
  console.log('[setup] created apps/api/.env with generated development secrets');
}
