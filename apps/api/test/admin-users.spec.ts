import { ADMIN_TELEGRAM_ID, createTestApp, type Session, type TestApp } from './harness.js';

describe('blocking accounts', () => {
  let t: TestApp;
  let admin: Session;
  let seller: Session;
  let buyer: Session;

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());
  beforeEach(async () => {
    await t.reset();
    admin = await t.login(ADMIN_TELEGRAM_ID);
    seller = await t.login(1, { first_name: 'Aigul', last_name: 'Sadykova', username: 'aigul_data' });
    buyer = await t.login(2, { first_name: 'Timur', username: 'timur_ml' });
  });

  const block = (session: Session | undefined, userId: string, reason: unknown = 'Sells data they do not own') =>
    t.api.post(`/admin/users/${userId}/block`, session, { reason });
  const unblock = (session: Session | undefined, userId: string) =>
    t.api.post(`/admin/users/${userId}/unblock`, session);
  const found = async (query: string) =>
    ((await t.api.get(`/admin/users${query}`, admin).expect(200)).body.items as Array<{ id: string }>).map(
      (user) => user.id,
    );
  const catalogIds = async () =>
    ((await t.api.get('/datasets').expect(200)).body.items as Array<{ id: string }>).map((item) => item.id);

  describe('the list of accounts', () => {
    it('is for administrators only', async () => {
      await t.api.get('/admin/users').expect(401);
      await t.api.get('/admin/users', seller).expect(403);
    });

    it('shows who someone is and how much they sell', async () => {
      await t.publishDataset(seller, admin);

      const list = await t.api.get('/admin/users?q=aigul', admin).expect(200);

      expect(list.body.items).toEqual([
        expect.objectContaining({
          id: seller.userId,
          displayName: 'Aigul Sadykova',
          username: 'aigul_data',
          telegramId: '1',
          role: 'user',
          status: 'active',
          datasetsPublished: 1,
        }),
      ]);
    });

    it('finds people by part of a name, by username and by Telegram id', async () => {
      expect(await found('?q=SADYK')).toEqual([seller.userId]);
      expect(await found('?q=@timur_ml')).toEqual([buyer.userId]);
      expect(await found('?q=2')).toEqual([buyer.userId]);
      expect(await found(`?q=${ADMIN_TELEGRAM_ID}`)).toEqual([admin.userId]);
      expect(await found('?q=nobody')).toEqual([]);
      // A search string is data, never a pattern.
      expect(await found('?q=%25')).toEqual([]);
      expect(await found('?q=timur%5Fml')).toEqual([buyer.userId]);
      expect(await found('?q=tim_r')).toEqual([]);
    });

    it('filters by status and pages through everyone, newest first', async () => {
      await block(admin, buyer.userId).expect(200);

      expect(await found('?status=blocked')).toEqual([buyer.userId]);
      expect(await found('?status=active')).toEqual([seller.userId, admin.userId]);

      const first = await t.api.get('/admin/users?limit=2', admin).expect(200);
      expect(first.body.items.map((user: { id: string }) => user.id)).toEqual([buyer.userId, seller.userId]);
      const second = await t.api
        .get(`/admin/users?limit=2&cursor=${first.body.nextCursor as string}`, admin)
        .expect(200);
      expect(second.body.items.map((user: { id: string }) => user.id)).toEqual([admin.userId]);
      expect(second.body.nextCursor).toBeNull();
    });
  });

  describe('a blocked account', () => {
    it('is shut out at once: current token, refresh and a new sign-in all fail', async () => {
      await t.api.get('/me', seller).expect(200);

      const blocked = await block(admin, seller.userId).expect(200);
      expect(blocked.body).toMatchObject({ id: seller.userId, status: 'blocked' });

      await t.api.get('/me', seller).expect(403);
      await t.api.post('/auth/refresh', undefined, { refreshToken: seller.refreshToken }).expect(401);
      await expect(t.login(1)).rejects.toThrow();
    });

    it('has its listings taken off the catalog, while buyers keep what they bought', async () => {
      const free = await t.publishDataset(seller, admin, { title: 'Free word list', priceStars: 0 });
      const paid = await t.publishDataset(seller, admin);
      await t.api.post('/orders', buyer, { datasetId: free.id }).expect(201);
      expect(await catalogIds()).toHaveLength(2);

      const blocked = await block(admin, seller.userId).expect(200);

      expect(blocked.body.datasetsPublished).toBe(0);
      expect(await catalogIds()).toEqual([]);
      // Nothing new can be bought from the account…
      await t.api.post('/orders', buyer, { datasetId: paid.id }).expect(404);
      // …but a completed purchase stays downloadable.
      await t.api.post(`/datasets/${free.id}/download`, buyer).expect(200);
    });

    it('is recorded with the reason and the administrator who decided', async () => {
      await t.publishDataset(seller, admin);
      await block(admin, seller.userId).expect(200);

      const entry = await t.prisma.auditLog.findFirstOrThrow({ where: { action: 'user.blocked' } });
      expect(entry).toMatchObject({
        actorId: admin.userId,
        entityType: 'user',
        entityId: seller.userId,
        metadata: { reason: 'Sells data they do not own', listingsUnlisted: 1 },
      });
    });

    it('can be let back in; its listings wait for the seller to relist them', async () => {
      const dataset = await t.publishDataset(seller, admin);
      await block(admin, seller.userId).expect(200);

      const restored = await unblock(admin, seller.userId).expect(200);
      expect(restored.body).toMatchObject({ status: 'active', datasetsPublished: 0 });

      const again = await t.login(1);
      expect(await catalogIds()).toEqual([]);
      await t.api.post(`/datasets/${dataset.id}/relist`, again).expect(200);
      expect(await catalogIds()).toEqual([dataset.id]);
      expect(await t.prisma.auditLog.count({ where: { action: 'user.unblocked' } })).toBe(1);
    });
  });

  describe('the decision', () => {
    it('belongs to administrators and needs a reason', async () => {
      await block(undefined, buyer.userId).expect(401);
      await block(seller, buyer.userId).expect(403);
      await unblock(seller, buyer.userId).expect(403);
      await block(admin, buyer.userId, '').expect(400);
      await block(admin, 'not-an-id').expect(400);
      await block(admin, '01939f3c-0000-7000-8000-000000000000').expect(404);
      await unblock(admin, '01939f3c-0000-7000-8000-000000000000').expect(404);

      await t.api.get('/me', buyer).expect(200);
    });

    it('cannot be turned on an administrator, oneself included', async () => {
      await block(admin, admin.userId).expect(403);
      await t.api.get('/me', admin).expect(200);
    });

    it('happens once', async () => {
      await unblock(admin, buyer.userId).expect(409);
      await block(admin, buyer.userId).expect(200);
      await block(admin, buyer.userId).expect(409);

      expect(await t.prisma.auditLog.count({ where: { action: 'user.blocked' } })).toBe(1);
    });
  });
});
