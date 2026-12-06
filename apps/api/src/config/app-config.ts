import { existsSync } from 'node:fs';
import path from 'node:path';
import { LIMITS, TON_NETWORKS, type TonNetwork } from '@corpus/shared';
import { z } from 'zod';

const csv = (value: string | undefined): string[] =>
  (value ?? '')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);

const blankToUndefined = (value: unknown) =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;

const optional = <T extends z.ZodType>(schema: T) => z.preprocess(blankToUndefined, schema.optional());

const withDefault = <T extends z.ZodType>(schema: T, fallback: z.output<T>) =>
  z.preprocess(blankToUndefined, schema.default(fallback as never));

const int = (min: number, max: number) => z.coerce.number().int().min(min).max(max);

/** Real bot tokens look like "123456789:AA…"; anything else is a local stand-in. */
const REAL_BOT_TOKEN = /^\d{5,}:[A-Za-z0-9_-]{30,}$/;

const envSchema = z.object({
  NODE_ENV: withDefault(z.enum(['development', 'test', 'production']), 'development'),
  PORT: withDefault(int(1, 65_535), 3000),
  DATABASE_URL: z.string().min(1),

  /** Public origin of this API, used in links handed to clients. */
  PUBLIC_API_URL: z.url(),
  /** Public origin of the Mini App. */
  MINI_APP_URL: z.url(),
  /** Extra origins allowed by CORS, comma-separated. The Mini App origin is always allowed. */
  CORS_ORIGINS: optional(z.string()),
  /** Number of reverse proxies in front of the API; needed for correct client IPs. */
  TRUST_PROXY_HOPS: withDefault(int(0, 10), 0),

  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  STORAGE_SIGNING_SECRET: z
    .string()
    .min(32, 'STORAGE_SIGNING_SECRET must be at least 32 characters'),
  ACCESS_TOKEN_TTL_SECONDS: withDefault(int(60, 86_400), 900),
  REFRESH_TOKEN_TTL_DAYS: withDefault(int(1, 365), 30),

  TELEGRAM_BOT_TOKEN: z.string().min(10),
  TELEGRAM_BOT_USERNAME: optional(z.string().regex(/^[A-Za-z0-9_]{5,32}$/)),
  TELEGRAM_WEBHOOK_SECRET: optional(z.string().regex(/^[A-Za-z0-9_-]{16,256}$/)),
  /** Telegram user ids with the admin role, comma-separated. */
  ADMIN_TELEGRAM_IDS: optional(z.string().regex(/^[\d,\s]*$/)),
  /** How old `auth_date` in initData may be. */
  INIT_DATA_MAX_AGE_SECONDS: withDefault(int(60, 7 * 86_400), 86_400),
  /** Shown by the bot's /support and /paysupport commands. */
  SUPPORT_CONTACT: optional(z.string().max(120)),
  /** Link to the full terms of sale, shown by /terms. */
  TERMS_URL: optional(z.url()),

  TON_NETWORK: withDefault(z.enum(TON_NETWORKS), 'testnet'),
  /** Domain wallets sign in ton_proof. Defaults to the Mini App host. */
  TON_PROOF_DOMAIN: optional(z.string().max(255)),
  TON_PROOF_MAX_AGE_SECONDS: withDefault(int(60, 3600), 600),
  TONCENTER_API_KEY: optional(z.string()),

  PLATFORM_FEE_BPS: withDefault(int(0, 10_000), 1000),
  MAX_PRICE_STARS: withDefault(int(1, 10_000_000), 10_000),
  EARNINGS_HOLD_DAYS: withDefault(int(0, 365), 21),
  ORDER_TTL_MINUTES: withDefault(int(1, 1440), 30),

  STORAGE_DIR: withDefault(z.string().min(1), '.data/storage'),
  MAX_DATA_FILE_BYTES: withDefault(int(1, Number.MAX_SAFE_INTEGER), 2 * 1024 ** 3),
  UPLOAD_URL_TTL_SECONDS: withDefault(int(60, 86_400), 3600),
  DOWNLOAD_URL_TTL_SECONDS: withDefault(int(30, 86_400), 600),

  RATE_LIMIT_PER_MINUTE: withDefault(int(1, 100_000), 240),
});

export type NodeEnv = 'development' | 'test' | 'production';

/**
 * Validated runtime configuration. Built once at startup; a missing or malformed
 * variable stops the process with a message naming it.
 */
export class AppConfig {
  readonly nodeEnv: NodeEnv;
  readonly port: number;
  readonly databaseUrl: string;
  readonly publicApiUrl: string;
  readonly miniAppUrl: string;
  readonly corsOrigins: string[];
  readonly trustProxyHops: number;

  readonly jwtSecret: Uint8Array;
  readonly storageSigningSecret: string;
  readonly accessTokenTtlSeconds: number;
  readonly refreshTokenTtlDays: number;

  readonly bot: {
    readonly token: string;
    readonly username: string | null;
    readonly webhookSecret: string | null;
    /** False for a stand-in token: no Bot API calls are made and paid checkout is off. */
    readonly apiEnabled: boolean;
  };
  readonly adminTelegramIds: ReadonlySet<bigint>;
  readonly initDataMaxAgeSeconds: number;
  readonly supportContact: string | null;
  readonly termsUrl: string | null;

  readonly ton: {
    readonly network: TonNetwork;
    readonly proofDomain: string;
    readonly proofMaxAgeSeconds: number;
    readonly toncenterApiKey: string | null;
  };

  readonly platformFeeBps: number;
  readonly maxPriceStars: number;
  readonly earningsHoldDays: number;
  readonly orderTtlMinutes: number;

  readonly storageDir: string;
  readonly maxDataFileBytes: number;
  readonly maxSampleFileBytes: number;
  readonly uploadUrlTtlSeconds: number;
  readonly downloadUrlTtlSeconds: number;

  readonly rateLimitPerMinute: number;

  constructor(env: z.output<typeof envSchema>) {
    const origin = (url: string) => new URL(url).origin;

    this.nodeEnv = env.NODE_ENV;
    this.port = env.PORT;
    this.databaseUrl = env.DATABASE_URL;
    this.publicApiUrl = env.PUBLIC_API_URL.replace(/\/+$/, '');
    this.miniAppUrl = env.MINI_APP_URL.replace(/\/+$/, '');
    this.corsOrigins = [...new Set([origin(env.MINI_APP_URL), ...csv(env.CORS_ORIGINS).map(origin)])];
    this.trustProxyHops = env.TRUST_PROXY_HOPS;

    this.jwtSecret = new TextEncoder().encode(env.JWT_SECRET);
    this.storageSigningSecret = env.STORAGE_SIGNING_SECRET;
    this.accessTokenTtlSeconds = env.ACCESS_TOKEN_TTL_SECONDS;
    this.refreshTokenTtlDays = env.REFRESH_TOKEN_TTL_DAYS;

    this.bot = {
      token: env.TELEGRAM_BOT_TOKEN,
      username: env.TELEGRAM_BOT_USERNAME ?? null,
      webhookSecret: env.TELEGRAM_WEBHOOK_SECRET ?? null,
      apiEnabled: REAL_BOT_TOKEN.test(env.TELEGRAM_BOT_TOKEN),
    };
    this.adminTelegramIds = new Set(csv(env.ADMIN_TELEGRAM_IDS).map((id) => BigInt(id)));
    this.initDataMaxAgeSeconds = env.INIT_DATA_MAX_AGE_SECONDS;
    this.supportContact = env.SUPPORT_CONTACT ?? null;
    this.termsUrl = env.TERMS_URL ?? null;

    this.ton = {
      network: env.TON_NETWORK,
      proofDomain: env.TON_PROOF_DOMAIN ?? new URL(env.MINI_APP_URL).host,
      proofMaxAgeSeconds: env.TON_PROOF_MAX_AGE_SECONDS,
      toncenterApiKey: env.TONCENTER_API_KEY ?? null,
    };

    this.platformFeeBps = env.PLATFORM_FEE_BPS;
    this.maxPriceStars = env.MAX_PRICE_STARS;
    this.earningsHoldDays = env.EARNINGS_HOLD_DAYS;
    this.orderTtlMinutes = env.ORDER_TTL_MINUTES;

    this.storageDir = path.resolve(env.STORAGE_DIR);
    this.maxDataFileBytes = env.MAX_DATA_FILE_BYTES;
    this.maxSampleFileBytes = LIMITS.sampleMaxBytes;
    this.uploadUrlTtlSeconds = env.UPLOAD_URL_TTL_SECONDS;
    this.downloadUrlTtlSeconds = env.DOWNLOAD_URL_TTL_SECONDS;

    this.rateLimitPerMinute = env.RATE_LIMIT_PER_MINUTE;

    if (this.nodeEnv === 'production') {
      if (!this.bot.apiEnabled) {
        throw new Error('TELEGRAM_BOT_TOKEN is not a real bot token; refusing to start in production.');
      }
      if (!this.bot.webhookSecret) {
        throw new Error('TELEGRAM_WEBHOOK_SECRET is required in production.');
      }
    }
  }

  get isProduction(): boolean {
    return this.nodeEnv === 'production';
  }

  static fromEnv(env: Record<string, string | undefined>): AppConfig {
    const parsed = envSchema.safeParse(env);
    if (!parsed.success) {
      const lines = parsed.error.issues.map(
        (issue) => `  ${issue.path.join('.') || '(root)'}: ${issue.message}`,
      );
      throw new Error(`Invalid configuration:\n${lines.join('\n')}`);
    }
    return new AppConfig(parsed.data);
  }

  /** Reads `.env` from the working directory when present, then the process environment. */
  static load(): AppConfig {
    if (existsSync('.env')) process.loadEnvFile('.env');
    return AppConfig.fromEnv(process.env);
  }
}
