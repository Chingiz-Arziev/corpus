import { createHmac } from 'node:crypto';
import { signInitData } from '../src/auth/telegram-init-data.js';
import { ADMIN_TELEGRAM_ID, BOT_TOKEN, createTestApp, type TestApp } from './harness.js';

describe('authentication', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());
  beforeEach(() => t.reset());

  const signIn = (initData: string) => t.api.post('/auth/telegram', undefined, { initData });
  const user = { id: 42, first_name: 'Aigul', username: 'aigul', language_code: 'ru' };

  it('creates a user from valid launch data and returns a working session', async () => {
    const response = await signIn(signInitData({ user }, BOT_TOKEN)).expect(200);
    expect(response.body.user).toMatchObject({
      telegramId: '42',
      firstName: 'Aigul',
      username: 'aigul',
      languageCode: 'ru',
      role: 'user',
      wallet: null,
    });

    const me = await t.api
      .get('/me')
      .set('authorization', `Bearer ${response.body.accessToken as string}`)
      .expect(200);
    expect(me.body.id).toBe(response.body.user.id);
  });

  it('keeps one account per Telegram id and refreshes the profile on each sign-in', async () => {
    const first = await signIn(signInitData({ user }, BOT_TOKEN)).expect(200);
    const second = await signIn(
      signInitData({ user: { ...user, first_name: 'Aigul B.' } }, BOT_TOKEN),
    ).expect(200);
    expect(second.body.user.id).toBe(first.body.user.id);
    expect(second.body.user.firstName).toBe('Aigul B.');
    expect(await t.prisma.user.count()).toBe(1);
  });

  it('gives the admin role to ids listed in ADMIN_TELEGRAM_IDS', async () => {
    const response = await signIn(
      signInitData({ user: { id: ADMIN_TELEGRAM_ID, first_name: 'Admin' } }, BOT_TOKEN),
    ).expect(200);
    expect(response.body.user.role).toBe('admin');
  });

  describe('rejects forged launch data', () => {
    it('signed with a different bot token', async () => {
      await signIn(signInitData({ user }, '999999999:AAFakeFakeFakeFakeFakeFakeFakeFakeFake')).expect(401);
    });

    it('with a field changed after signing', async () => {
      const params = new URLSearchParams(signInitData({ user }, BOT_TOKEN));
      params.set('user', JSON.stringify({ ...user, id: ADMIN_TELEGRAM_ID }));
      await signIn(params.toString()).expect(401);
    });

    it('with a field added after signing', async () => {
      const params = new URLSearchParams(signInitData({ user }, BOT_TOKEN));
      params.set('start_param', 'ref_1');
      await signIn(params.toString()).expect(401);
    });

    it('without a hash', async () => {
      const params = new URLSearchParams(signInitData({ user }, BOT_TOKEN));
      params.delete('hash');
      await signIn(params.toString()).expect(401);
    });

    it('signed with the bot token used directly as the key', async () => {
      // A common mistake in home-made implementations; it must not be accepted.
      const fields = `auth_date=${Math.floor(Date.now() / 1000)}\nuser=${JSON.stringify(user)}`;
      const hash = createHmac('sha256', BOT_TOKEN).update(fields).digest('hex');
      const params = new URLSearchParams({
        auth_date: String(Math.floor(Date.now() / 1000)),
        user: JSON.stringify(user),
        hash,
      });
      await signIn(params.toString()).expect(401);
    });

    it('never creates a user', async () => {
      await signIn(signInitData({ user }, 'wrong-token-wrong-token')).expect(401);
      expect(await t.prisma.user.count()).toBe(0);
    });
  });

  it('rejects launch data older than the allowed age', async () => {
    const old = new Date(Date.now() - (t.config.initDataMaxAgeSeconds + 60) * 1000);
    await signIn(signInitData({ user, authDate: old }, BOT_TOKEN)).expect(401);
  });

  it('rejects launch data dated in the future', async () => {
    const future = new Date(Date.now() + 3600_000);
    await signIn(signInitData({ user, authDate: future }, BOT_TOKEN)).expect(401);
  });

  it('refuses requests without a token or with a bad one', async () => {
    await t.api.get('/me').expect(401);
    await t.api.get('/me').set('authorization', 'Bearer not-a-jwt').expect(401);
    const response = await t.api.get('/me').expect(401);
    expect(response.body).toEqual({
      error: { code: 'unauthorized', message: 'Authentication required' },
    });
  });

  it('locks a blocked user out at once, even with a valid token', async () => {
    const session = await t.login(42);
    await t.api.get('/me', session).expect(200);
    await t.prisma.user.update({ where: { id: session.userId }, data: { status: 'blocked' } });
    await t.api.get('/me', session).expect(403);
    await signIn(signInitData({ user: { id: 42, first_name: 'X' } }, BOT_TOKEN)).expect(403);
  });

  describe('refresh tokens', () => {
    it('are exchanged for a new pair exactly once', async () => {
      const session = await t.login(42);
      const refreshed = await t.api
        .post('/auth/refresh', undefined, { refreshToken: session.refreshToken })
        .expect(200);
      expect(refreshed.body.refreshToken).not.toBe(session.refreshToken);
      await t.api
        .get('/me')
        .set('authorization', `Bearer ${refreshed.body.accessToken as string}`)
        .expect(200);
    });

    it('revoke the whole family when a used token is presented again', async () => {
      const session = await t.login(42);
      const refreshed = await t.api
        .post('/auth/refresh', undefined, { refreshToken: session.refreshToken })
        .expect(200);
      // The old token is replayed, as an attacker holding a stolen copy would.
      await t.api.post('/auth/refresh', undefined, { refreshToken: session.refreshToken }).expect(401);
      // The legitimate holder's newer token dies with it.
      await t.api
        .post('/auth/refresh', undefined, { refreshToken: refreshed.body.refreshToken as string })
        .expect(401);
    });

    it('stop working after logout', async () => {
      const session = await t.login(42);
      await t.api.post('/auth/logout', undefined, { refreshToken: session.refreshToken }).expect(204);
      await t.api.post('/auth/refresh', undefined, { refreshToken: session.refreshToken }).expect(401);
    });

    it('let only one of two simultaneous refreshes succeed', async () => {
      const session = await t.login(42);
      const results = await Promise.all([
        t.api.post('/auth/refresh', undefined, { refreshToken: session.refreshToken }),
        t.api.post('/auth/refresh', undefined, { refreshToken: session.refreshToken }),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 401]);
    });
  });
});
