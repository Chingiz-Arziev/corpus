import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

/**
 * Verification of Mini App launch data, exactly as specified in
 * https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
 *
 *   secret_key = HMAC_SHA256(key = "WebAppData", message = bot_token)
 *   hash       = hex(HMAC_SHA256(key = secret_key, message = data_check_string))
 *
 * where data_check_string is every received field except `hash`, sorted by key
 * and joined as `key=value` with line feeds.
 */

const telegramUserSchema = z.object({
  id: z.number().int().positive(),
  is_bot: z.boolean().optional(),
  first_name: z.string().min(1).max(256),
  last_name: z.string().max(256).optional(),
  username: z.string().max(64).optional(),
  language_code: z.string().max(16).optional(),
  photo_url: z.string().max(2048).optional(),
});

export type TelegramUser = z.infer<typeof telegramUserSchema>;

export interface VerifiedInitData {
  user: TelegramUser;
  authDate: Date;
  /** Value of the `startapp` link parameter, when the app was opened through one. */
  startParam: string | null;
}

export type InitDataFailure =
  | 'malformed'
  | 'missing_hash'
  | 'bad_signature'
  | 'missing_auth_date'
  | 'expired'
  | 'from_the_future'
  | 'missing_user'
  | 'bot_user';

export class InitDataError extends Error {
  constructor(readonly reason: InitDataFailure) {
    super(`Telegram init data rejected: ${reason}`);
    this.name = 'InitDataError';
  }
}

/** Clock difference tolerated between Telegram's servers and ours. */
const FUTURE_SKEW_SECONDS = 300;

export function computeInitDataHash(dataCheckString: string, botToken: string): Buffer {
  const secretKey = createHmac('sha256', 'WebAppData').update(botToken).digest();
  return createHmac('sha256', secretKey).update(dataCheckString).digest();
}

export function verifyInitData(
  initData: string,
  botToken: string,
  options: { maxAgeSeconds: number; now?: Date },
): VerifiedInitData {
  const params = new URLSearchParams(initData);
  const fields = new Map<string, string>();
  for (const [key, value] of params) {
    // A repeated key has no defined meaning; refuse instead of guessing which one Telegram signed.
    if (fields.has(key)) throw new InitDataError('malformed');
    fields.set(key, value);
  }

  const receivedHash = fields.get('hash');
  if (!receivedHash || !/^[0-9a-f]{64}$/i.test(receivedHash)) {
    throw new InitDataError('missing_hash');
  }
  fields.delete('hash');
  if (fields.size === 0) throw new InitDataError('malformed');

  const dataCheckString = [...fields.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`)
    .join('\n');

  const expected = computeInitDataHash(dataCheckString, botToken);
  const received = Buffer.from(receivedHash, 'hex');
  if (received.length !== expected.length || !timingSafeEqual(received, expected)) {
    throw new InitDataError('bad_signature');
  }

  // Everything below is read only after the signature has been checked.
  const authDateRaw = fields.get('auth_date');
  if (!authDateRaw || !/^\d{1,12}$/.test(authDateRaw)) {
    throw new InitDataError('missing_auth_date');
  }
  const authSeconds = Number(authDateRaw);
  const nowSeconds = Math.floor((options.now ?? new Date()).getTime() / 1000);
  if (nowSeconds - authSeconds > options.maxAgeSeconds) throw new InitDataError('expired');
  if (authSeconds - nowSeconds > FUTURE_SKEW_SECONDS) throw new InitDataError('from_the_future');

  const userRaw = fields.get('user');
  if (!userRaw) throw new InitDataError('missing_user');
  let user: TelegramUser;
  try {
    user = telegramUserSchema.parse(JSON.parse(userRaw));
  } catch {
    throw new InitDataError('missing_user');
  }
  if (user.is_bot) throw new InitDataError('bot_user');

  return {
    user,
    authDate: new Date(authSeconds * 1000),
    startParam: fields.get('start_param') ?? null,
  };
}

/**
 * Builds launch data signed with `botToken`. Used by tests and by the local
 * development link generator; the signature is checked the same way as real data.
 */
export function signInitData(
  fields: { user: TelegramUser; authDate?: Date; startParam?: string; queryId?: string },
  botToken: string,
): string {
  const entries: Array<[string, string]> = [
    ['auth_date', String(Math.floor((fields.authDate ?? new Date()).getTime() / 1000))],
    ['user', JSON.stringify(fields.user)],
  ];
  if (fields.queryId) entries.push(['query_id', fields.queryId]);
  if (fields.startParam) entries.push(['start_param', fields.startParam]);

  const dataCheckString = entries
    .slice()
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`)
    .join('\n');
  const hash = computeInitDataHash(dataCheckString, botToken).toString('hex');

  const params = new URLSearchParams(entries);
  params.set('hash', hash);
  return params.toString();
}
