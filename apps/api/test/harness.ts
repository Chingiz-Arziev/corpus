import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { AuthResponse, DatasetDetail, DatasetDraftInput, FileKind } from '@corpus/shared';
import request from 'supertest';
import { inject } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { signInitData, type TelegramUser } from '../src/auth/telegram-init-data.js';
import { API_PREFIX, configureApp } from '../src/bootstrap.js';
import { type FetchLike, HTTP_FETCH } from '../src/common/http.js';
import { AppConfig } from '../src/config/app-config.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

export const BOT_TOKEN = '1234567890:AAEhBOweik6ad9r_QXMENQjcrGbqCr4K-bs';
export const WEBHOOK_SECRET = 'test-webhook-secret-0123456789';
export const ADMIN_TELEGRAM_ID = 900;
export const PROOF_DOMAIN = 'app.corpus.test';

export interface TelegramCall {
  method: string;
  params: Record<string, unknown>;
}

/** Stands in for api.telegram.org and toncenter.com; records what the API sent. */
export class FakeRemote {
  readonly telegramCalls: TelegramCall[] = [];
  private readonly telegramFailures = new Map<string, string>();
  /** Responses for TON Center, keyed by path prefix (e.g. "/accountStates"). */
  readonly tonCenter = new Map<string, unknown>();
  private invoiceCounter = 0;

  /** Makes the next call of `method` fail with a Bot API error. */
  failTelegramOnce(method: string, description: string): void {
    this.telegramFailures.set(method, description);
  }

  callsOf(method: string): TelegramCall[] {
    return this.telegramCalls.filter((call) => call.method === method);
  }

  readonly fetch: FetchLike = async (input, init) => {
    const url = new URL(input);
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

    if (url.hostname === 'api.telegram.org') {
      const method = url.pathname.split('/').at(-1) ?? '';
      if (!url.pathname.startsWith(`/bot${BOT_TOKEN}/`)) {
        return json({ ok: false, error_code: 401, description: 'Unauthorized' }, 401);
      }
      const params = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as Record<string, unknown>;
      this.telegramCalls.push({ method, params });
      const failure = this.telegramFailures.get(method);
      if (failure) {
        this.telegramFailures.delete(method);
        return json({ ok: false, error_code: 400, description: failure }, 400);
      }
      if (method === 'createInvoiceLink') {
        this.invoiceCounter += 1;
        return json({ ok: true, result: `https://t.me/$test-invoice-${this.invoiceCounter}` });
      }
      return json({ ok: true, result: true });
    }

    if (url.hostname.endsWith('toncenter.com')) {
      for (const [prefix, body] of this.tonCenter) {
        if (url.pathname.endsWith(prefix)) return json(body);
      }
      return json({ error: 'not stubbed' }, 404);
    }

    throw new Error(`Unexpected outbound request to ${url.origin}`);
  };
}

export interface Session {
  token: string;
  refreshToken: string;
  userId: string;
  telegramId: number;
}

export type TestApp = Awaited<ReturnType<typeof createTestApp>>;

export async function createTestApp(env: Record<string, string> = {}) {
  const storageDir = mkdtempSync(path.join(os.tmpdir(), 'corpus-test-storage-'));
  const config = AppConfig.fromEnv({
    NODE_ENV: 'test',
    DATABASE_URL: inject('databaseUrl'),
    PUBLIC_API_URL: 'http://127.0.0.1:3000',
    MINI_APP_URL: `https://${PROOF_DOMAIN}`,
    JWT_SECRET: 'test-jwt-secret-test-jwt-secret-test-jwt-secret',
    STORAGE_SIGNING_SECRET: 'test-storage-secret-test-storage-secret-test',
    TELEGRAM_BOT_TOKEN: BOT_TOKEN,
    TELEGRAM_BOT_USERNAME: 'corpus_test_bot',
    TELEGRAM_WEBHOOK_SECRET: WEBHOOK_SECRET,
    ADMIN_TELEGRAM_IDS: String(ADMIN_TELEGRAM_ID),
    SUPPORT_CONTACT: '@corpus_support',
    TON_NETWORK: 'testnet',
    STORAGE_DIR: storageDir,
    MAX_DATA_FILE_BYTES: String(1024 * 1024),
    ...env,
  });
  const remote = new FakeRemote();

  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(AppConfig)
    .useValue(config)
    .overrideProvider(HTTP_FETCH)
    .useValue(remote.fetch)
    .compile();

  const app = moduleRef.createNestApplication<NestExpressApplication>();
  configureApp(app);
  await app.init();

  const prisma = app.get(PrismaService);
  const server = app.getHttpServer();
  const url = (route: string) => `/${API_PREFIX}${route}`;

  /** Empties every table. Call in `beforeEach`. */
  async function reset(): Promise<void> {
    await prisma.$executeRawUnsafe(
      `TRUNCATE TABLE audit_logs, download_events, earnings, purchases, orders, dataset_files,
       datasets, wallet_proof_nonces, wallets, sessions, users RESTART IDENTITY CASCADE`,
    );
    remote.telegramCalls.length = 0;
    remote.tonCenter.clear();
  }

  /** Signs in through the real endpoint with launch data signed by the test bot token. */
  async function login(telegramId: number, profile: Partial<TelegramUser> = {}): Promise<Session> {
    const initData = signInitData(
      { user: { id: telegramId, first_name: `User${telegramId}`, ...profile } },
      config.bot.token,
    );
    const response = await request(server).post(url('/auth/telegram')).send({ initData });
    if (response.status !== 200) {
      throw new Error(`login failed: ${response.status} ${JSON.stringify(response.body)}`);
    }
    const body = response.body as AuthResponse;
    return {
      token: body.accessToken,
      refreshToken: body.refreshToken,
      userId: body.user.id,
      telegramId,
    };
  }

  const api = {
    get: (route: string, session?: Session) => authorised(request(server).get(url(route)), session),
    post: (route: string, session?: Session, body?: object) =>
      authorised(request(server).post(url(route)), session).send(body ?? {}),
    patch: (route: string, session?: Session, body?: object) =>
      authorised(request(server).patch(url(route)), session).send(body ?? {}),
    delete: (route: string, session?: Session) =>
      authorised(request(server).delete(url(route)), session),
  };

  /** Uploads a file through the same two-step flow the Mini App uses. */
  async function uploadFile(
    seller: Session,
    datasetId: string,
    kind: FileKind,
    fileName: string,
    content: Buffer | string,
  ): Promise<string> {
    const bytes = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
    const ticket = await api
      .post(`/datasets/${datasetId}/files`, seller, { kind, fileName, sizeBytes: bytes.length })
      .expect(201);
    const target = new URL(ticket.body.upload.url as string);
    await request(server)
      .put(target.pathname)
      .set(ticket.body.upload.headers as Record<string, string>)
      .send(bytes)
      .expect(204);
    await api
      .post(`/datasets/${datasetId}/files/${ticket.body.file.id as string}/complete`, seller)
      .expect(200);
    return ticket.body.file.id as string;
  }

  /** Creates a complete listing and takes it through moderation. */
  async function publishDataset(
    seller: Session,
    admin: Session,
    overrides: Partial<DatasetDraftInput> = {},
  ): Promise<DatasetDetail> {
    const created = await api
      .post('/datasets', seller, { ...completeDraft, ...overrides })
      .expect(201);
    const id = created.body.id as string;
    await uploadFile(seller, id, 'data', 'data.jsonl', '{"text":"salam","label":"greeting"}\n');
    await uploadFile(seller, id, 'sample', 'sample.csv', 'text,label\nsalam,greeting\n');
    await api.post(`/datasets/${id}/submit`, seller).expect(200);
    const approved = await api.post(`/admin/datasets/${id}/approve`, admin).expect(200);
    return approved.body as DatasetDetail;
  }

  /** Delivers an update the way Telegram does, with the webhook secret. */
  function webhook(update: object, secret: string | null = WEBHOOK_SECRET) {
    const call = request(server).post(url('/telegram/webhook'));
    if (secret !== null) call.set('x-telegram-bot-api-secret-token', secret);
    return call.send(update);
  }

  /** Follows a signed storage link and returns the response with the raw bytes as its body. */
  function fetchLink(link: string) {
    return request(server)
      .get(new URL(link).pathname)
      .buffer(true)
      .parse((response, done) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => done(null, Buffer.concat(chunks)));
      });
  }

  async function close(): Promise<void> {
    await app.close();
    rmSync(storageDir, { recursive: true, force: true });
  }

  return {
    app,
    server,
    prisma,
    config,
    remote,
    url,
    api,
    reset,
    login,
    uploadFile,
    publishDataset,
    webhook,
    fetchLink,
    close,
  };
}

function authorised<T extends request.Test>(call: T, session?: Session): T {
  return session ? call.set('authorization', `Bearer ${session.token}`) : call;
}

/** A listing that satisfies every submission rule. */
export const completeDraft: DatasetDraftInput = {
  title: 'Kyrgyz conversational speech',
  summary: 'Forty hours of read and spontaneous Kyrgyz speech',
  description:
    'Recordings from 120 speakers made on phones in quiet rooms, with verbatim transcripts and speaker metadata.',
  modality: 'audio',
  languages: ['ky'],
  tags: ['asr', 'speech'],
  format: 'wav + jsonl',
  license: 'ai_training',
  priceStars: 500,
  containsPersonalData: false,
  rightsConfirmed: true,
};

let updateId = 1;

export function preCheckoutUpdate(input: {
  fromTelegramId: number;
  orderId: string;
  amount: number;
  currency?: string;
}) {
  updateId += 1;
  return {
    update_id: updateId,
    pre_checkout_query: {
      id: `pcq-${updateId}`,
      from: { id: input.fromTelegramId, is_bot: false, first_name: 'Buyer', language_code: 'en' },
      currency: input.currency ?? 'XTR',
      total_amount: input.amount,
      invoice_payload: `order:${input.orderId}`,
    },
  };
}

export function successfulPaymentUpdate(input: {
  fromTelegramId: number;
  orderId: string;
  amount: number;
  chargeId: string;
}) {
  updateId += 1;
  return {
    update_id: updateId,
    message: {
      message_id: updateId,
      date: Math.floor(Date.now() / 1000),
      from: { id: input.fromTelegramId, is_bot: false, first_name: 'Buyer', language_code: 'en' },
      chat: { id: input.fromTelegramId, type: 'private' },
      successful_payment: {
        currency: 'XTR',
        total_amount: input.amount,
        invoice_payload: `order:${input.orderId}`,
        telegram_payment_charge_id: input.chargeId,
        provider_payment_charge_id: '',
      },
    },
  };
}
