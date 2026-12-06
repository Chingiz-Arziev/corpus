import type { DatasetDetail, Order } from '@corpus/shared';
import { EarningsService } from '../src/earnings/earnings.service.js';
import { OrdersService } from '../src/orders/orders.service.js';
import {
  ADMIN_TELEGRAM_ID,
  createTestApp,
  preCheckoutUpdate,
  type Session,
  successfulPaymentUpdate,
  type TestApp,
} from './harness.js';

const DAY = 86_400_000;

describe('purchases', () => {
  let t: TestApp;
  let admin: Session;
  let seller: Session;
  let buyer: Session;
  let dataset: DatasetDetail;

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());
  beforeEach(async () => {
    await t.reset();
    admin = await t.login(ADMIN_TELEGRAM_ID);
    seller = await t.login(1);
    buyer = await t.login(2);
    dataset = await t.publishDataset(seller, admin); // 500 Stars
    t.remote.telegramCalls.length = 0;
  });

  const startOrder = async (session: Session, datasetId = dataset.id) =>
    (await t.api.post('/orders', session, { datasetId }).expect(201)).body as {
      order: Order;
      invoiceLink: string | null;
    };

  /** Telegram reports the charge for an order. */
  const pay = (order: Order, payer: Session, chargeId: string, amount = order.priceStars) =>
    t.webhook(
      successfulPaymentUpdate({ fromTelegramId: payer.telegramId, orderId: order.id, amount, chargeId }),
    );

  const preCheckout = async (order: Order, payer: Session, overrides: { amount?: number; currency?: string } = {}) => {
    const before = t.remote.callsOf('answerPreCheckoutQuery').length;
    await t
      .webhook(
        preCheckoutUpdate({
          fromTelegramId: payer.telegramId,
          orderId: order.id,
          amount: overrides.amount ?? order.priceStars,
          currency: overrides.currency,
        }),
      )
      .expect(200);
    const answers = t.remote.callsOf('answerPreCheckoutQuery');
    expect(answers).toHaveLength(before + 1);
    return answers.at(-1)!.params as { ok: boolean; error_message?: string };
  };

  const canDownload = async (session: Session, datasetId = dataset.id) =>
    (await t.api.post(`/datasets/${datasetId}/download`, session, { kind: 'data' })).status === 200;

  const purchasesOf = async (session: Session) =>
    (await t.api.get('/me/purchases', session).expect(200)).body as Array<{ dataset: { id: string } }>;

  describe('free datasets', () => {
    let free: DatasetDetail;
    beforeEach(async () => {
      free = await t.publishDataset(seller, admin, { title: 'Free word list', priceStars: 0 });
      t.remote.telegramCalls.length = 0;
    });

    it('are granted at once, without an invoice or an earning', async () => {
      const { order, invoiceLink } = await startOrder(buyer, free.id);
      expect(invoiceLink).toBeNull();
      expect(order).toMatchObject({ status: 'paid', priceStars: 0, datasetId: free.id });
      expect(t.remote.callsOf('createInvoiceLink')).toHaveLength(0);

      expect((await purchasesOf(buyer)).map((purchase) => purchase.dataset.id)).toEqual([free.id]);
      expect(await canDownload(buyer, free.id)).toBe(true);
      expect(await t.prisma.earning.count()).toBe(0);

      const page = (await t.api.get(`/datasets/${free.id}`, buyer).expect(200)).body;
      expect(page).toMatchObject({ salesCount: 1, access: { purchased: true, canDownload: true } });
    });

    it('can be claimed only once, even by simultaneous requests', async () => {
      const results = await Promise.all([
        t.api.post('/orders', buyer, { datasetId: free.id }),
        t.api.post('/orders', buyer, { datasetId: free.id }),
      ]);
      expect(results.map((result) => result.status).sort()).toEqual([201, 409]);
      await t.api.post('/orders', buyer, { datasetId: free.id }).expect(409);

      expect(await t.prisma.purchase.count()).toBe(1);
      expect((await t.prisma.dataset.findUniqueOrThrow({ where: { id: free.id } })).salesCount).toBe(1);
    });
  });

  describe('starting a paid order', () => {
    it('creates a Stars invoice and grants nothing yet', async () => {
      const { order, invoiceLink } = await startOrder(buyer);
      expect(order).toMatchObject({ status: 'pending', priceStars: 500, paidAt: null });
      expect(invoiceLink).toMatch(/^https:\/\/t\.me\/\$/);

      const invoices = t.remote.callsOf('createInvoiceLink');
      expect(invoices).toHaveLength(1);
      expect(invoices[0]?.params).toMatchObject({
        currency: 'XTR',
        provider_token: '',
        payload: `order:${order.id}`,
        prices: [{ amount: 500 }],
      });
      expect(String(invoices[0]?.params.title).length).toBeLessThanOrEqual(32);

      const stored = await t.prisma.order.findUniqueOrThrow({ where: { id: order.id } });
      expect(stored).toMatchObject({ priceStars: 500, feeStars: 50, netStars: 450 });

      expect(await canDownload(buyer)).toBe(false);
      expect(await purchasesOf(buyer)).toEqual([]);
      expect((await t.api.get(`/orders/${order.id}`, buyer).expect(200)).body.status).toBe('pending');
    });

    it('reuses the open order when Buy is tapped again', async () => {
      const first = await startOrder(buyer);
      const second = await startOrder(buyer);
      expect(second.order.id).toBe(first.order.id);
      expect(await t.prisma.order.count()).toBe(1);
    });

    it('refuses the seller, repeat buyers, hidden listings and anonymous requests', async () => {
      await t.api.post('/orders', undefined, { datasetId: dataset.id }).expect(401);
      const own = await t.api.post('/orders', seller, { datasetId: dataset.id }).expect(409);
      expect(own.body.error.code).toBe('conflict');
      await t.api.post('/orders', buyer, { datasetId: 'nope' }).expect(400);

      const draft = (await t.api.post('/datasets', seller, { title: 'Still a draft' }).expect(201)).body;
      await t.api.post('/orders', buyer, { datasetId: draft.id as string }).expect(404);

      await t.api.post(`/datasets/${dataset.id}/unlist`, seller).expect(200);
      await t.api.post('/orders', buyer, { datasetId: dataset.id }).expect(404);
      expect(await t.prisma.order.count()).toBe(0);
    });

    it('keeps orders private to their buyer', async () => {
      const { order } = await startOrder(buyer);
      await t.api.get(`/orders/${order.id}`, seller).expect(404);
      await t.api.get(`/orders/${order.id}`, admin).expect(404);
      await t.api.get(`/orders/${order.id}`).expect(401);
    });

    it('reports a Telegram failure instead of pretending an invoice exists', async () => {
      t.remote.failTelegramOnce('createInvoiceLink', 'Bad Request: CURRENCY_INVALID');
      const response = await t.api.post('/orders', buyer, { datasetId: dataset.id }).expect(500);
      expect(response.body.error).toEqual({ code: 'internal_error', message: 'Internal server error' });
      expect(await purchasesOf(buyer)).toEqual([]);
    });
  });

  describe('the check before Telegram charges the buyer', () => {
    it('approves the buyer paying the exact price of an open order', async () => {
      const { order } = await startOrder(buyer);
      expect(await preCheckout(order, buyer)).toEqual({ pre_checkout_query_id: expect.any(String), ok: true });
    });

    it('refuses anyone but the buyer the invoice was made for', async () => {
      const { order } = await startOrder(buyer);
      const answer = await preCheckout(order, seller);
      expect(answer.ok).toBe(false);
      expect(answer.error_message).toEqual(expect.any(String));
    });

    it('refuses a different amount or currency', async () => {
      const { order } = await startOrder(buyer);
      expect((await preCheckout(order, buyer, { amount: 1 })).ok).toBe(false);
      expect((await preCheckout(order, buyer, { currency: 'USD' })).ok).toBe(false);
    });

    it('refuses an expired order, a listing taken off sale and an unknown order', async () => {
      const { order } = await startOrder(buyer);

      await t.app.get(OrdersService).expireStale(new Date(Date.now() + DAY));
      expect((await t.api.get(`/orders/${order.id}`, buyer).expect(200)).body.status).toBe('expired');
      expect((await preCheckout(order, buyer)).ok).toBe(false);

      const fresh = (await startOrder(buyer)).order;
      expect(fresh.id).not.toBe(order.id);
      await t.api.post(`/datasets/${dataset.id}/unlist`, seller).expect(200);
      expect((await preCheckout(fresh, buyer)).ok).toBe(false);

      const ghost = { ...fresh, id: '01939f3c-0000-7000-8000-000000000000' };
      expect((await preCheckout(ghost, buyer)).ok).toBe(false);
    });

    it('refuses to charge for a dataset the buyer already owns', async () => {
      const first = (await startOrder(buyer)).order;
      // A price change means the next tap on Buy opens a second order.
      await t.api.patch(`/datasets/${dataset.id}/price`, seller, { priceStars: 600 }).expect(200);
      const second = (await startOrder(buyer)).order;
      expect(second.id).not.toBe(first.id);

      await pay(first, buyer, 'charge-1').expect(200);
      const answer = await preCheckout(second, buyer);
      expect(answer.ok).toBe(false);
    });
  });

  describe('payment', () => {
    it('opens access and credits the seller only when Telegram reports the charge', async () => {
      const { order } = await startOrder(buyer);
      await pay(order, buyer, 'charge-1').expect(200);

      const paid = (await t.api.get(`/orders/${order.id}`, buyer).expect(200)).body;
      expect(paid).toMatchObject({ status: 'paid', paidAt: expect.any(String) });
      expect((await purchasesOf(buyer)).map((purchase) => purchase.dataset.id)).toEqual([dataset.id]);

      const link = await t.api.post(`/datasets/${dataset.id}/download`, buyer, { kind: 'data' }).expect(200);
      expect((await t.fetchLink(link.body.url as string).expect(200)).body.toString()).toBe(
        '{"text":"salam","label":"greeting"}\n',
      );

      const earnings = await t.prisma.earning.findMany();
      expect(earnings).toHaveLength(1);
      expect(earnings[0]).toMatchObject({
        sellerId: seller.userId,
        orderId: order.id,
        grossStars: 500,
        feeStars: 50,
        netStars: 450,
        status: 'pending',
      });
      const hold = earnings[0]!.availableAt.getTime() - Date.now();
      expect(hold).toBeGreaterThan(21 * DAY - 60_000);
      expect(hold).toBeLessThanOrEqual(21 * DAY);

      const messages = t.remote.callsOf('sendMessage').map((call) => call.params.chat_id);
      expect(messages.sort()).toEqual([seller.telegramId, buyer.telegramId].sort());
      expect((await t.api.get(`/datasets/${dataset.id}`).expect(200)).body.salesCount).toBe(1);
      expect(await t.prisma.auditLog.count({ where: { action: 'order.paid' } })).toBe(1);
    });

    it('is recorded once however many times Telegram delivers the message', async () => {
      const { order } = await startOrder(buyer);
      const update = successfulPaymentUpdate({
        fromTelegramId: buyer.telegramId,
        orderId: order.id,
        amount: 500,
        chargeId: 'charge-1',
      });

      await t.webhook(update).expect(200);
      await t.webhook(update).expect(200);
      const simultaneous = await Promise.all([t.webhook(update), t.webhook(update), t.webhook(update)]);
      expect(simultaneous.map((response) => response.status)).toEqual([200, 200, 200]);

      expect(await t.prisma.purchase.count()).toBe(1);
      expect(await t.prisma.earning.count()).toBe(1);
      expect((await t.prisma.dataset.findUniqueOrThrow({ where: { id: dataset.id } })).salesCount).toBe(1);
      // A repeat of a payment that was honoured must never trigger a refund.
      expect(t.remote.callsOf('refundStarPayment')).toHaveLength(0);
      expect(t.remote.callsOf('sendMessage')).toHaveLength(2);
    });

    it('handles the first delivery arriving twice at the same moment', async () => {
      const { order } = await startOrder(buyer);
      const update = successfulPaymentUpdate({
        fromTelegramId: buyer.telegramId,
        orderId: order.id,
        amount: 500,
        chargeId: 'charge-1',
      });
      const responses = await Promise.all([t.webhook(update), t.webhook(update)]);
      expect(responses.map((response) => response.status)).toEqual([200, 200]);

      expect(await t.prisma.purchase.count()).toBe(1);
      expect(await t.prisma.earning.count()).toBe(1);
      expect(t.remote.callsOf('refundStarPayment')).toHaveLength(0);
      expect(await canDownload(buyer)).toBe(true);
    });

    it('accepts nothing without the webhook secret', async () => {
      const { order } = await startOrder(buyer);
      const update = successfulPaymentUpdate({
        fromTelegramId: buyer.telegramId,
        orderId: order.id,
        amount: 500,
        chargeId: 'forged',
      });
      await t.webhook(update, null).expect(403);
      await t.webhook(update, 'wrong-secret').expect(403);
      await t.webhook(update, '').expect(403);

      expect(await canDownload(buyer)).toBe(false);
      expect(await t.prisma.earning.count()).toBe(0);
      expect((await t.api.get(`/orders/${order.id}`, buyer).expect(200)).body.status).toBe('pending');
    });

    it('cannot be claimed by the Mini App: no client request marks an order paid', async () => {
      const { order } = await startOrder(buyer);
      await t.api.post(`/orders/${order.id}`, buyer, { status: 'paid' }).expect(404);
      await t.api.patch(`/orders/${order.id}`, buyer, { status: 'paid' }).expect(404);
      await t.api.post('/orders', buyer, { datasetId: dataset.id, status: 'paid', paidAt: new Date() }).expect(201);
      expect(await canDownload(buyer)).toBe(false);
    });

    it('rejects a payment whose amount differs from the order, leaving a trace for an admin', async () => {
      const { order } = await startOrder(buyer);
      await pay(order, buyer, 'charge-1', 1).expect(200);

      expect(await canDownload(buyer)).toBe(false);
      expect(await t.prisma.earning.count()).toBe(0);
      const trace = await t.prisma.auditLog.findMany({ where: { action: 'payment.mismatch' } });
      expect(trace).toHaveLength(1);
      expect(trace[0]?.entityId).toBe(order.id);
    });

    it('records a payment that names no known order', async () => {
      const ghost = { id: '01939f3c-0000-7000-8000-000000000000', priceStars: 500 } as Order;
      await pay(ghost, buyer, 'charge-x').expect(200);
      expect(await t.prisma.auditLog.count({ where: { action: 'payment.unmatched' } })).toBe(1);
      expect(await t.prisma.purchase.count()).toBe(0);
    });

    it('honours a payment that lands after the order expired', async () => {
      const { order } = await startOrder(buyer);
      await t.app.get(OrdersService).expireStale(new Date(Date.now() + DAY));
      await pay(order, buyer, 'charge-1').expect(200);

      expect(await canDownload(buyer)).toBe(true);
      expect((await t.api.get(`/orders/${order.id}`, buyer).expect(200)).body.status).toBe('paid');
    });

    it('returns a second charge for an order that is already settled', async () => {
      const { order } = await startOrder(buyer);
      await pay(order, buyer, 'charge-1').expect(200);
      await pay(order, buyer, 'charge-2').expect(200);

      const refunds = t.remote.callsOf('refundStarPayment');
      expect(refunds).toHaveLength(1);
      expect(refunds[0]?.params).toEqual({
        user_id: buyer.telegramId,
        telegram_payment_charge_id: 'charge-2',
      });
      // The original purchase is untouched.
      const stored = await t.prisma.order.findUniqueOrThrow({ where: { id: order.id } });
      expect(stored).toMatchObject({ status: 'paid', telegramChargeId: 'charge-1' });
      expect(await t.prisma.earning.count()).toBe(1);
      expect(await canDownload(buyer)).toBe(true);
      expect(await t.prisma.auditLog.count({ where: { action: 'payment.duplicate_refunded' } })).toBe(1);
    });

    it('returns the charge when two orders for one dataset are both paid', async () => {
      const first = (await startOrder(buyer)).order;
      await t.api.patch(`/datasets/${dataset.id}/price`, seller, { priceStars: 600 }).expect(200);
      const second = (await startOrder(buyer)).order;

      await pay(first, buyer, 'charge-1').expect(200);
      await pay(second, buyer, 'charge-2').expect(200);

      const refunds = t.remote.callsOf('refundStarPayment');
      expect(refunds.map((call) => call.params.telegram_payment_charge_id)).toEqual(['charge-2']);
      expect(await t.prisma.purchase.count()).toBe(1);
      expect(await t.prisma.earning.count()).toBe(1);
      expect((await t.prisma.order.findUniqueOrThrow({ where: { id: second.id } })).status).toBe('refunded');
      expect((await t.prisma.dataset.findUniqueOrThrow({ where: { id: dataset.id } })).salesCount).toBe(1);
    });

    it('flags a duplicate charge for manual refund when Telegram cannot be reached', async () => {
      const { order } = await startOrder(buyer);
      await pay(order, buyer, 'charge-1').expect(200);
      t.remote.failTelegramOnce('refundStarPayment', 'Internal Server Error');
      await pay(order, buyer, 'charge-2').expect(200);

      const flagged = await t.prisma.auditLog.findMany({ where: { action: 'payment.needs_manual_refund' } });
      expect(flagged).toHaveLength(1);
      expect(flagged[0]?.metadata).toMatchObject({ telegramChargeId: 'charge-2' });
    });
  });

  describe('earnings', () => {
    const overviewOf = async (session: Session) =>
      (await t.api.get('/me/earnings', session).expect(200)).body as {
        summary: { pendingStars: number; availableStars: number; paidOutStars: number };
        items: Array<{ status: string; netStars: number; datasetTitle: string }>;
      };

    it('are held first and released when the hold ends', async () => {
      const { order } = await startOrder(buyer);
      await pay(order, buyer, 'charge-1').expect(200);

      const held = await overviewOf(seller);
      expect(held.summary).toEqual({ pendingStars: 450, availableStars: 0, paidOutStars: 0 });
      expect(held.items).toMatchObject([{ status: 'pending', netStars: 450, datasetTitle: dataset.title }]);

      const earnings = t.app.get(EarningsService);
      expect(await earnings.releaseDue(new Date(Date.now() + 20 * DAY))).toBe(0);
      expect(await earnings.releaseDue(new Date(Date.now() + 22 * DAY))).toBe(1);
      expect(await earnings.releaseDue(new Date(Date.now() + 22 * DAY))).toBe(0);

      const released = await overviewOf(seller);
      expect(released.summary).toEqual({ pendingStars: 0, availableStars: 450, paidOutStars: 0 });
      expect(released.items[0]?.status).toBe('available');
    });

    it('count as available from the end of the hold, before the job has run', async () => {
      const { order } = await startOrder(buyer);
      await pay(order, buyer, 'charge-1').expect(200);
      await t.prisma.earning.updateMany({ data: { availableAt: new Date(Date.now() - 1000) } });

      const overview = await overviewOf(seller);
      expect(overview.summary).toEqual({ pendingStars: 0, availableStars: 450, paidOutStars: 0 });
      expect(overview.items[0]?.status).toBe('available');
    });

    it('are visible only to the seller who earned them', async () => {
      const { order } = await startOrder(buyer);
      await pay(order, buyer, 'charge-1').expect(200);

      const other = await overviewOf(buyer);
      expect(other).toEqual({ summary: { pendingStars: 0, availableStars: 0, paidOutStars: 0 }, items: [] });
      await t.api.get('/me/earnings').expect(401);
    });
  });

  describe('refunds', () => {
    let order: Order;
    beforeEach(async () => {
      order = (await startOrder(buyer)).order;
      await pay(order, buyer, 'charge-1').expect(200);
      t.remote.telegramCalls.length = 0;
    });

    const refund = (session: Session | undefined, id = order.id, reason = 'Does not match the description') =>
      t.api.post(`/admin/orders/${id}/refund`, session, { reason });

    it('return the Stars, withdraw access and cancel the earning', async () => {
      const response = await refund(admin).expect(200);
      expect(response.body.status).toBe('refunded');

      expect(t.remote.callsOf('refundStarPayment').map((call) => call.params)).toEqual([
        { user_id: buyer.telegramId, telegram_payment_charge_id: 'charge-1' },
      ]);
      expect(await canDownload(buyer)).toBe(false);
      expect(await purchasesOf(buyer)).toEqual([]);
      expect((await t.prisma.earning.findFirstOrThrow()).status).toBe('reversed');
      expect((await t.prisma.dataset.findUniqueOrThrow({ where: { id: dataset.id } })).salesCount).toBe(0);

      const overview = (await t.api.get('/me/earnings', seller).expect(200)).body;
      expect(overview.summary).toEqual({ pendingStars: 0, availableStars: 0, paidOutStars: 0 });

      const audit = await t.prisma.auditLog.findMany({ where: { action: 'order.refunded' } });
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({ actorId: admin.userId, entityId: order.id });
      expect(t.remote.callsOf('sendMessage').map((call) => call.params.chat_id)).toEqual([buyer.telegramId]);
    });

    it('happen once: a repeat changes nothing and sends no second refund', async () => {
      await refund(admin).expect(200);
      const again = await refund(admin).expect(200);
      expect(again.body.status).toBe('refunded');

      expect(t.remote.callsOf('refundStarPayment')).toHaveLength(1);
      expect(await t.prisma.auditLog.count({ where: { action: 'order.refunded' } })).toBe(1);
      expect((await t.prisma.dataset.findUniqueOrThrow({ where: { id: dataset.id } })).salesCount).toBe(0);
    });

    it('complete when Telegram says the charge was already refunded', async () => {
      t.remote.failTelegramOnce('refundStarPayment', 'Bad Request: CHARGE_ALREADY_REFUNDED');
      await refund(admin).expect(200);
      expect(await canDownload(buyer)).toBe(false);
    });

    it('change nothing when Telegram refuses the refund', async () => {
      t.remote.failTelegramOnce('refundStarPayment', 'Bad Request: CHARGE_NOT_FOUND');
      await refund(admin).expect(500);

      expect((await t.api.get(`/orders/${order.id}`, buyer).expect(200)).body.status).toBe('paid');
      expect(await canDownload(buyer)).toBe(true);
      expect((await t.prisma.earning.findFirstOrThrow()).status).toBe('pending');
    });

    it('can be found by an admin in the list of paid orders', async () => {
      await t.api.get('/admin/orders', seller).expect(403);
      const other = await t.login(3, { username: 'third' });
      await startOrder(other); // unpaid: not in the default list

      const paid = (await t.api.get('/admin/orders', admin).expect(200)).body;
      expect(paid.nextCursor).toBeNull();
      expect(paid.items).toHaveLength(1);
      expect(paid.items[0]).toMatchObject({
        id: order.id,
        status: 'paid',
        priceStars: 500,
        feeStars: 50,
        netStars: 450,
        datasetTitle: dataset.title,
        buyer: { id: buyer.userId, telegramId: String(buyer.telegramId) },
        seller: { id: seller.userId },
        earningStatus: 'pending',
      });
      // Payment identifiers stay on the server.
      expect(JSON.stringify(paid)).not.toContain('charge-1');

      await refund(admin).expect(200);
      expect((await t.api.get('/admin/orders', admin).expect(200)).body.items).toEqual([]);
      const refunded = (await t.api.get('/admin/orders?status=refunded', admin).expect(200)).body;
      expect(refunded.items).toMatchObject([
        { id: order.id, refundReason: 'Does not match the description', earningStatus: 'reversed' },
      ]);
      expect((await t.api.get('/admin/orders?status=pending', admin).expect(200)).body.items).toHaveLength(1);
    });

    it('are for admins only and only for paid orders', async () => {
      await refund(undefined).expect(401);
      await refund(seller).expect(403);
      await refund(buyer).expect(403);
      await t.api.post(`/admin/orders/${order.id}/refund`, admin, {}).expect(400);
      expect(t.remote.callsOf('refundStarPayment')).toHaveLength(0);
      expect(await canDownload(buyer)).toBe(true);

      const other = await t.login(3);
      const pending = (await startOrder(other)).order;
      await refund(admin, pending.id).expect(409);
      await refund(admin, '01939f3c-0000-7000-8000-000000000000').expect(404);
    });

    it('are refused once the seller has been paid out', async () => {
      await t.prisma.earning.updateMany({ data: { status: 'paid_out' } });
      await refund(admin).expect(409);
      expect(t.remote.callsOf('refundStarPayment')).toHaveLength(0);
    });

    it('let the buyer purchase the dataset again afterwards', async () => {
      await refund(admin).expect(200);
      const again = (await startOrder(buyer)).order;
      expect(again.id).not.toBe(order.id);
      expect((await preCheckout(again, buyer)).ok).toBe(true);
      await pay(again, buyer, 'charge-2').expect(200);

      expect(await canDownload(buyer)).toBe(true);
      expect(await t.prisma.purchase.count()).toBe(1);
      expect(await t.prisma.earning.count({ where: { status: 'pending' } })).toBe(1);
    });
  });

  describe('listings that change after a sale', () => {
    beforeEach(async () => {
      const { order } = await startOrder(buyer);
      await pay(order, buyer, 'charge-1').expect(200);
    });

    it('stay downloadable for buyers when the seller unlists them', async () => {
      await t.api.post(`/datasets/${dataset.id}/unlist`, seller).expect(200);
      expect(await canDownload(buyer)).toBe(true);
      await t.api.get(`/datasets/${dataset.id}`, buyer).expect(200);
      expect(await purchasesOf(buyer)).toHaveLength(1);
    });

    it('stay in the library but stop downloading when an admin blocks them', async () => {
      await t.api.post(`/admin/datasets/${dataset.id}/block`, admin, { reason: 'Copyright complaint' }).expect(200);
      const page = (await t.api.get(`/datasets/${dataset.id}`, buyer).expect(200)).body;
      expect(page.access).toEqual({ isSeller: false, purchased: true, canDownload: false });
      // The reason is addressed to the seller, not to buyers.
      expect(page.rejectionReason).toBeNull();
      expect(await canDownload(buyer)).toBe(false);
    });
  });

  describe('admin statistics', () => {
    it('count paid orders and the platform fee, ignoring free claims', async () => {
      const free = await t.publishDataset(seller, admin, { title: 'Free word list', priceStars: 0 });
      await startOrder(buyer, free.id);
      const { order } = await startOrder(buyer);
      await pay(order, buyer, 'charge-1').expect(200);
      await startOrder(await t.login(3)); // left unpaid

      const stats = (await t.api.get('/admin/stats', admin).expect(200)).body;
      expect(stats).toEqual({
        users: 4,
        datasetsPublished: 2,
        datasetsPendingReview: 0,
        ordersPaid: 1,
        grossStars: 500,
        feeStars: 50,
      });
    });
  });

  describe('bot commands', () => {
    const command = (text: string, languageCode = 'en') =>
      t.webhook({
        update_id: Date.now(),
        message: {
          message_id: 1,
          date: 0,
          from: { id: buyer.telegramId, is_bot: false, first_name: 'B', language_code: languageCode },
          chat: { id: buyer.telegramId, type: 'private' },
          text,
        },
      });

    it('answers the commands Telegram requires of bots that take payments', async () => {
      await command('/start').expect(200);
      await command('/terms').expect(200);
      await command('/support').expect(200);
      await command('/paysupport').expect(200);

      const replies = t.remote.callsOf('sendMessage');
      expect(replies).toHaveLength(4);
      expect(replies[0]?.params).toMatchObject({
        chat_id: buyer.telegramId,
        reply_markup: { inline_keyboard: [[{ web_app: { url: t.config.miniAppUrl } }]] },
      });
      expect(String(replies[3]?.params.text)).toContain('@corpus_support');
    });

    it('replies in Russian to Russian-speaking users and ignores other text', async () => {
      await command('/paysupport', 'ru').expect(200);
      await command('hello there').expect(200);
      await command('/unknown').expect(200);

      const replies = t.remote.callsOf('sendMessage');
      expect(replies).toHaveLength(1);
      expect(String(replies[0]?.params.text)).toMatch(/[а-яё]/i);
    });

    it('ignores updates it does not understand', async () => {
      await t.webhook({ update_id: 1, edited_message: { text: 'x' } }).expect(200);
      await t.webhook({ nonsense: true }).expect(200);
      expect(t.remote.telegramCalls).toHaveLength(0);
    });
  });
});

describe('a server without a real bot token', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp({ TELEGRAM_BOT_TOKEN: 'local-dev-stand-in-token' });
  });
  afterAll(() => t.close());
  beforeEach(() => t.reset());

  it('says payments are off, sells nothing, and still gives away free datasets', async () => {
    const config = (await t.api.get('/config').expect(200)).body;
    expect(config).toMatchObject({ paymentsEnabled: false, platformFeeBps: 1000, tonNetwork: 'testnet' });

    const admin = await t.login(ADMIN_TELEGRAM_ID);
    const seller = await t.login(1);
    const buyer = await t.login(2);
    const paid = await t.publishDataset(seller, admin);
    const free = await t.publishDataset(seller, admin, { title: 'Free word list', priceStars: 0 });

    const refused = await t.api.post('/orders', buyer, { datasetId: paid.id }).expect(503);
    expect(refused.body.error.code).toBe('payment_unavailable');
    expect(await t.prisma.order.count()).toBe(0);

    await t.api.post('/orders', buyer, { datasetId: free.id }).expect(201);
    // No request ever left for Telegram.
    expect(t.remote.telegramCalls).toHaveLength(0);
  });
});
