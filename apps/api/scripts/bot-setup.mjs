// @ts-check
/**
 * `npm run bot:setup -w @corpus/api` — connects a real Telegram bot to this
 * server. Run it once after deploying, and again whenever the public URLs change.
 *
 * It reads apps/api/.env (or the process environment) and:
 *   1. points the bot's webhook at PUBLIC_API_URL with the secret token, asking
 *      only for the two update types the server handles;
 *   2. registers the commands Telegram requires of bots that accept payments;
 *   3. sets the menu button to open the Mini App.
 *
 * Add --dry-run to print the requests without sending them, and
 * `--env .env.production` to read the production settings file instead of .env.
 */
import { existsSync } from 'node:fs';
import path from 'node:path';

const dryRun = process.argv.includes('--dry-run');

// `--env .env.production` reads another settings file; the path is relative to apps/api.
const envFlag = process.argv.indexOf('--env');
const envName = envFlag === -1 ? '.env' : process.argv[envFlag + 1];
if (!envName) {
  console.error('--env needs a file name, for example: --env .env.production');
  process.exit(1);
}
const envFile = path.resolve(import.meta.dirname, '..', envName);
if (existsSync(envFile)) {
  process.loadEnvFile(envFile);
} else if (envFlag !== -1) {
  console.error(`Settings file not found: ${envFile}`);
  process.exit(1);
}

const token = process.env.TELEGRAM_BOT_TOKEN ?? '';
const secret = process.env.TELEGRAM_WEBHOOK_SECRET ?? '';
const apiUrl = (process.env.PUBLIC_API_URL ?? '').replace(/\/$/, '');
const miniAppUrl = (process.env.MINI_APP_URL ?? '').replace(/\/$/, '');

const problems = [];
if (!/^\d{5,}:[A-Za-z0-9_-]{30,}$/.test(token)) problems.push('TELEGRAM_BOT_TOKEN is not a token from @BotFather');
if (!/^[A-Za-z0-9_-]{16,256}$/.test(secret)) problems.push('TELEGRAM_WEBHOOK_SECRET must be 16–256 characters: A-Z a-z 0-9 _ -');
if (!apiUrl.startsWith('https://')) problems.push('PUBLIC_API_URL must be an https:// address reachable from the internet');
if (!miniAppUrl.startsWith('https://')) problems.push('MINI_APP_URL must be an https:// address');
if (problems.length > 0) {
  console.error(`Cannot set up the bot:\n${problems.map((line) => `  - ${line}`).join('\n')}`);
  process.exit(1);
}

/** @param {string} method @param {Record<string, unknown>} params */
async function telegram(method, params) {
  if (dryRun) {
    const shown = 'secret_token' in params ? { ...params, secret_token: '(hidden)' } : params;
    console.log(`${method} ${JSON.stringify(shown, null, 2)}`);
    return;
  }
  const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(params),
  });
  const reply = /** @type {{ ok: boolean, description?: string }} */ (await response.json());
  if (!reply.ok) throw new Error(`${method} failed: ${reply.description ?? response.status}`);
  console.log(`[bot] ${method} ok`);
}

const commands = {
  en: [
    { command: 'start', description: 'Open the marketplace' },
    { command: 'terms', description: 'Terms of purchase' },
    { command: 'support', description: 'Contact support' },
    { command: 'paysupport', description: 'Payment problems and refunds' },
  ],
  ru: [
    { command: 'start', description: 'Открыть маркетплейс' },
    { command: 'terms', description: 'Условия покупки' },
    { command: 'support', description: 'Связаться с поддержкой' },
    { command: 'paysupport', description: 'Проблемы с оплатой и возвраты' },
  ],
};

try {
  await telegram('setWebhook', {
    url: `${apiUrl}/api/v1/telegram/webhook`,
    secret_token: secret,
    allowed_updates: ['message', 'pre_checkout_query'],
  });
  await telegram('setMyCommands', { commands: commands.en });
  await telegram('setMyCommands', { commands: commands.ru, language_code: 'ru' });
  await telegram('setChatMenuButton', {
    menu_button: { type: 'web_app', text: 'Corpus', web_app: { url: miniAppUrl } },
  });
  console.log(dryRun ? '\nDry run: nothing was sent.' : '\nThe bot is connected. Send it /start to check.');
} catch (error) {
  console.error(String(error instanceof Error ? error.message : error));
  process.exit(1);
}
