import { createHash } from 'node:crypto';
import request from 'supertest';
import { completeDraft, createTestApp, ADMIN_TELEGRAM_ID, type Session, type TestApp } from './harness.js';

describe('listings', () => {
  let t: TestApp;
  let admin: Session;
  let seller: Session;
  let stranger: Session;

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());
  beforeEach(async () => {
    await t.reset();
    admin = await t.login(ADMIN_TELEGRAM_ID);
    seller = await t.login(1);
    stranger = await t.login(2);
  });

  const catalogIds = async (query = '') =>
    ((await t.api.get(`/datasets${query}`).expect(200)).body.items as Array<{ id: string }>).map(
      (item) => item.id,
    );

  describe('drafts', () => {
    it('saves a draft from a title alone and keeps it private', async () => {
      const created = await t.api.post('/datasets', seller, { title: 'Half-finished idea' }).expect(201);
      expect(created.body).toMatchObject({
        title: 'Half-finished idea',
        status: 'draft',
        priceStars: 0,
        dataFile: null,
        access: { isSeller: true },
      });
      const id = created.body.id as string;

      const mine = await t.api.get('/me/datasets', seller).expect(200);
      expect(mine.body.map((item: { id: string }) => item.id)).toEqual([id]);

      expect(await catalogIds()).toEqual([]);
      await t.api.get(`/datasets/${id}`).expect(404);
      await t.api.get(`/datasets/${id}`, stranger).expect(404);
      await t.api.get(`/datasets/${id}`, seller).expect(200);
      // Moderators can open anything.
      await t.api.get(`/datasets/${id}`, admin).expect(200);
    });

    it('lets only the owner change, submit or delete a draft', async () => {
      const id = (await t.api.post('/datasets', seller, completeDraft).expect(201)).body.id as string;

      await t.api.patch(`/datasets/${id}`, stranger, { title: 'Hijacked title' }).expect(404);
      await t.api.patch(`/datasets/${id}/price`, stranger, { priceStars: 1 }).expect(404);
      await t.api.post(`/datasets/${id}/submit`, stranger).expect(404);
      await t.api
        .post(`/datasets/${id}/files`, stranger, { kind: 'data', fileName: 'x.csv', sizeBytes: 3 })
        .expect(404);
      await t.api.delete(`/datasets/${id}`, stranger).expect(404);
      // Being an admin does not make someone the owner either.
      await t.api.patch(`/datasets/${id}`, admin, { title: 'Edited by admin' }).expect(404);

      const updated = await t.api.patch(`/datasets/${id}`, seller, { title: 'Renamed by owner' }).expect(200);
      expect(updated.body.title).toBe('Renamed by owner');
      await t.api.delete(`/datasets/${id}`, seller).expect(204);
      await t.api.get(`/datasets/${id}`, seller).expect(404);
    });

    it('validates input', async () => {
      await t.api.post('/datasets').expect(401);
      await t.api.post('/datasets', seller, { title: 'abc' }).expect(400);
      await t.api.post('/datasets', seller, { title: 'Valid title', modality: 'smell' }).expect(400);
      await t.api.post('/datasets', seller, { title: 'Valid title', priceStars: 1.5 }).expect(400);
      await t.api.post('/datasets', seller, { title: 'Valid title', priceStars: -1 }).expect(400);
      const tooExpensive = await t.api
        .post('/datasets', seller, { title: 'Valid title', priceStars: t.config.maxPriceStars + 1 })
        .expect(400);
      expect(tooExpensive.body.error.code).toBe('validation_failed');
      await t.api.get('/datasets/not-a-uuid', seller).expect(400);
    });

    it('refuses to submit an incomplete listing and says what is missing', async () => {
      const id = (
        await t.api.post('/datasets', seller, { title: 'Only a title', priceStars: 100 }).expect(201)
      ).body.id as string;

      const response = await t.api.post(`/datasets/${id}/submit`, seller).expect(400);
      const paths = (response.body.error.details as Array<{ path: string }>).map((issue) => issue.path);
      expect(paths).toEqual(
        expect.arrayContaining(['summary', 'description', 'format', 'rightsConfirmed', 'dataFile', 'sampleFile']),
      );
      expect((await t.api.get(`/datasets/${id}`, seller).expect(200)).body.status).toBe('draft');
    });

    it('does not require a sample for a free dataset', async () => {
      const id = (
        await t.api.post('/datasets', seller, { ...completeDraft, priceStars: 0 }).expect(201)
      ).body.id as string;
      await t.uploadFile(seller, id, 'data', 'data.csv', 'a,b\n1,2\n');
      const submitted = await t.api.post(`/datasets/${id}/submit`, seller).expect(200);
      expect(submitted.body.status).toBe('pending_review');
    });
  });

  describe('files', () => {
    let datasetId: string;
    beforeEach(async () => {
      datasetId = (await t.api.post('/datasets', seller, completeDraft).expect(201)).body.id as string;
    });

    const ticketFor = (kind: 'data' | 'sample', fileName: string, sizeBytes: number) =>
      t.api.post(`/datasets/${datasetId}/files`, seller, { kind, fileName, sizeBytes });
    const put = (link: string, bytes: Buffer) =>
      request(t.server)
        .put(new URL(link).pathname)
        .set('content-type', 'application/octet-stream')
        .send(bytes);

    it('stores an upload, hashes it on the server and builds a preview of the sample', async () => {
      const csv = 'text,label\nsalam,greeting\nrahmat,thanks\n';
      await t.uploadFile(seller, datasetId, 'sample', 'sample.csv', csv);
      await t.uploadFile(seller, datasetId, 'data', 'data.bin', Buffer.from([0, 1, 2, 255]));

      const dataset = (await t.api.get(`/datasets/${datasetId}`, seller).expect(200)).body;
      expect(dataset.sampleFile).toMatchObject({
        status: 'ready',
        fileName: 'sample.csv',
        sizeBytes: Buffer.byteLength(csv),
        sha256: createHash('sha256').update(csv).digest('hex'),
        preview: {
          kind: 'table',
          columns: ['text', 'label'],
          rows: [
            ['salam', 'greeting'],
            ['rahmat', 'thanks'],
          ],
        },
      });
      expect(dataset.dataFile).toMatchObject({
        status: 'ready',
        sizeBytes: 4,
        sha256: createHash('sha256').update(Buffer.from([0, 1, 2, 255])).digest('hex'),
        preview: null,
      });
      expect(dataset.sizeBytes).toBe(4);
    });

    it('replaces the previous file of the same kind', async () => {
      const first = await t.uploadFile(seller, datasetId, 'data', 'v1.csv', 'old\n');
      const second = await t.uploadFile(seller, datasetId, 'data', 'v2.csv', 'new and longer\n');
      expect(second).not.toBe(first);

      const dataset = (await t.api.get(`/datasets/${datasetId}`, seller).expect(200)).body;
      expect(dataset.dataFile).toMatchObject({ id: second, fileName: 'v2.csv' });
      expect(await t.prisma.datasetFile.count({ where: { datasetId } })).toBe(1);
    });

    it('rejects an upload that is not exactly the declared size', async () => {
      const ticket = await ticketFor('data', 'data.csv', 10).expect(201);
      const link = ticket.body.upload.url as string;

      await put(link, Buffer.alloc(11)).expect(413);
      await put(link, Buffer.alloc(4)).expect(400);
      // Nothing was stored, so the upload cannot be completed.
      await t.api
        .post(`/datasets/${datasetId}/files/${ticket.body.file.id as string}/complete`, seller)
        .expect(409);

      await put(link, Buffer.alloc(10)).expect(204);
      await t.api
        .post(`/datasets/${datasetId}/files/${ticket.body.file.id as string}/complete`, seller)
        .expect(200);
    });

    it('enforces the size limits before any bytes are sent', async () => {
      const tooBig = await ticketFor('data', 'huge.bin', t.config.maxDataFileBytes + 1).expect(413);
      expect(tooBig.body.error.code).toBe('payload_too_large');
      await ticketFor('sample', 'huge.csv', t.config.maxSampleFileBytes + 1).expect(413);
      await ticketFor('data', '../escape.csv', 10).expect(400);
      await ticketFor('data', 'ok.csv', 0).expect(400);
    });

    it('accepts only links it signed, for the action they were signed for', async () => {
      const ticket = await ticketFor('data', 'data.csv', 5).expect(201);
      const link = ticket.body.upload.url as string;
      const [body, mac] = new URL(link).pathname.split('/').at(-1)!.split('.') as [string, string];

      // Tampering with the ticket (here: a larger size) breaks the signature.
      const forged = Buffer.from(
        JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url').toString('utf8')), s: 500 }),
      ).toString('base64url');
      await request(t.server)
        .put(t.url(`/storage/local/${forged}.${mac}`))
        .set('content-type', 'application/octet-stream')
        .send(Buffer.alloc(5))
        .expect(403);
      await request(t.server).put(t.url('/storage/local/garbage')).send('x').expect(403);

      // An upload link cannot be used to read, nor a download link to write.
      await request(t.server).get(new URL(link).pathname).expect(403);
      await put(link, Buffer.from('hello')).expect(204);
      await t.api
        .post(`/datasets/${datasetId}/files/${ticket.body.file.id as string}/complete`, seller)
        .expect(200);
      const download = await t.api.post(`/datasets/${datasetId}/download`, seller, { kind: 'data' }).expect(200);
      await put(download.body.url as string, Buffer.from('HELLO')).expect(403);
      expect((await t.fetchLink(download.body.url as string).expect(200)).body.toString()).toBe('hello');
    });

    it('serves downloads as attachments that a browser will not render', async () => {
      await t.uploadFile(seller, datasetId, 'data', 'page.html', '<script>alert(1)</script>');
      const link = (await t.api.post(`/datasets/${datasetId}/download`, seller, { kind: 'data' }).expect(200)).body;
      expect(link).toMatchObject({ fileName: 'page.html', sizeBytes: 25 });

      const response = await t.fetchLink(link.url as string).expect(200);
      expect(response.headers['content-type']).toBe('application/octet-stream');
      expect(response.headers['content-disposition']).toContain('attachment');
      expect(response.headers['content-disposition']).toContain('page.html');
      expect(response.headers['x-content-type-options']).toBe('nosniff');
    });

    it('lets the owner remove a file', async () => {
      const fileId = await t.uploadFile(seller, datasetId, 'data', 'data.csv', 'a\n');
      await t.api.delete(`/datasets/${datasetId}/files/${fileId}`, stranger).expect(404);
      await t.api.delete(`/datasets/${datasetId}/files/${fileId}`, seller).expect(204);
      expect((await t.api.get(`/datasets/${datasetId}`, seller).expect(200)).body.dataFile).toBeNull();
    });
  });

  describe('moderation', () => {
    const submitted = async () => {
      const id = (await t.api.post('/datasets', seller, completeDraft).expect(201)).body.id as string;
      await t.uploadFile(seller, id, 'data', 'data.csv', 'a,b\n1,2\n');
      await t.uploadFile(seller, id, 'sample', 'sample.csv', 'a,b\n1,2\n');
      await t.api.post(`/datasets/${id}/submit`, seller).expect(200);
      return id;
    };

    it('is closed to everyone but admins', async () => {
      const id = await submitted();
      await t.api.get('/admin/datasets').expect(401);
      await t.api.get('/admin/datasets', seller).expect(403);
      await t.api.get('/admin/stats', seller).expect(403);
      await t.api.post(`/admin/datasets/${id}/approve`, seller).expect(403);
      await t.api.post(`/admin/datasets/${id}/reject`, stranger, { reason: 'No reason' }).expect(403);
      expect((await t.api.get(`/datasets/${id}`, seller).expect(200)).body.status).toBe('pending_review');
    });

    it('publishes an approved listing and tells the seller', async () => {
      const id = await submitted();
      expect(await catalogIds()).toEqual([]);

      const queue = await t.api.get('/admin/datasets', admin).expect(200);
      expect(queue.body.items.map((item: { id: string }) => item.id)).toEqual([id]);

      const approved = await t.api.post(`/admin/datasets/${id}/approve`, admin).expect(200);
      expect(approved.body.status).toBe('published');
      expect(approved.body.publishedAt).toEqual(expect.any(String));

      expect(await catalogIds()).toEqual([id]);
      // Anyone can now open the page, signed in or not.
      const page = await t.api.get(`/datasets/${id}`).expect(200);
      expect(page.body.access).toEqual({ isSeller: false, purchased: false, canDownload: false });

      const messages = t.remote.callsOf('sendMessage');
      expect(messages).toHaveLength(1);
      expect(messages[0]?.params).toMatchObject({ chat_id: seller.telegramId });
      expect(String(messages[0]?.params.text)).toContain(completeDraft.title);

      // A decision is made once.
      await t.api.post(`/admin/datasets/${id}/approve`, admin).expect(409);
      await t.api.post(`/admin/datasets/${id}/reject`, admin, { reason: 'Changed my mind' }).expect(409);
      expect(await t.prisma.auditLog.count({ where: { action: 'dataset.published' } })).toBe(1);
    });

    it('returns a rejected listing to the seller with the reason', async () => {
      const id = await submitted();
      await t.api.post(`/admin/datasets/${id}/reject`, admin, { reason: '' }).expect(400);
      await t.api
        .post(`/admin/datasets/${id}/reject`, admin, { reason: 'The sample contains phone numbers' })
        .expect(200);

      const mine = (await t.api.get(`/datasets/${id}`, seller).expect(200)).body;
      expect(mine).toMatchObject({
        status: 'rejected',
        rejectionReason: 'The sample contains phone numbers',
      });
      expect(await catalogIds()).toEqual([]);
      await t.api.get(`/datasets/${id}`, stranger).expect(404);

      await t.api.patch(`/datasets/${id}`, seller, { containsPersonalData: true }).expect(200);
      const again = await t.api.post(`/datasets/${id}/submit`, seller).expect(200);
      expect(again.body).toMatchObject({ status: 'pending_review', rejectionReason: null });
    });

    it('freezes the content of a listing once it is submitted', async () => {
      const id = await submitted();
      await t.api.patch(`/datasets/${id}`, seller, { title: 'Bait and switch' }).expect(409);
      await t.api.post(`/datasets/${id}/files`, seller, { kind: 'data', fileName: 'other.csv', sizeBytes: 3 }).expect(409);
      await t.api.patch(`/datasets/${id}/price`, seller, { priceStars: 1 }).expect(409);
      await t.api.post(`/datasets/${id}/submit`, seller).expect(409);

      await t.api.post(`/admin/datasets/${id}/approve`, admin).expect(200);
      await t.api.patch(`/datasets/${id}`, seller, { title: 'Bait and switch' }).expect(409);
      await t.api.post(`/datasets/${id}/files`, seller, { kind: 'data', fileName: 'other.csv', sizeBytes: 3 }).expect(409);
      await t.api.delete(`/datasets/${id}`, seller).expect(409);
    });

    it('lets the seller change the price of a live listing, within the rules', async () => {
      const dataset = await t.publishDataset(seller, admin);
      const cheaper = await t.api.patch(`/datasets/${dataset.id}/price`, seller, { priceStars: 250 }).expect(200);
      expect(cheaper.body).toMatchObject({ priceStars: 250, status: 'published' });
      await t.api
        .patch(`/datasets/${dataset.id}/price`, seller, { priceStars: t.config.maxPriceStars + 1 })
        .expect(400);
    });

    it('hides an unlisted listing and brings it back on relist', async () => {
      const dataset = await t.publishDataset(seller, admin);
      await t.api.post(`/datasets/${dataset.id}/unlist`, stranger).expect(404);

      await t.api.post(`/datasets/${dataset.id}/unlist`, seller).expect(200);
      expect(await catalogIds()).toEqual([]);
      await t.api.get(`/datasets/${dataset.id}`, stranger).expect(404);
      await t.api.get(`/datasets/${dataset.id}`, seller).expect(200);
      await t.api.post(`/datasets/${dataset.id}/unlist`, seller).expect(409);

      const relisted = await t.api.post(`/datasets/${dataset.id}/relist`, seller).expect(200);
      expect(relisted.body.status).toBe('published');
      expect(await catalogIds()).toEqual([dataset.id]);
    });

    it('removes a blocked listing from sale and stops the seller from relisting it', async () => {
      const dataset = await t.publishDataset(seller, admin);
      await t.api.post(`/admin/datasets/${dataset.id}/block`, admin, { reason: 'Copyright complaint' }).expect(200);

      expect(await catalogIds()).toEqual([]);
      await t.api.get(`/datasets/${dataset.id}`, stranger).expect(404);
      const mine = (await t.api.get(`/datasets/${dataset.id}`, seller).expect(200)).body;
      expect(mine).toMatchObject({ status: 'blocked', rejectionReason: 'Copyright complaint' });
      await t.api.post(`/datasets/${dataset.id}/relist`, seller).expect(409);
      await t.api.patch(`/datasets/${dataset.id}/price`, seller, { priceStars: 1 }).expect(409);
    });
  });

  describe('catalog', () => {
    it('filters by modality, language, licence, price and search text', async () => {
      const speech = await t.publishDataset(seller, admin);
      const reviews = await t.publishDataset(seller, admin, {
        title: 'Russian product reviews',
        summary: 'Two hundred thousand marketplace reviews with ratings',
        modality: 'text',
        languages: ['ru', 'en'],
        tags: ['sentiment'],
        license: 'cc_by',
        priceStars: 0,
      });

      expect(await catalogIds('?modality=text')).toEqual([reviews.id]);
      expect(await catalogIds('?modality=audio')).toEqual([speech.id]);
      expect(await catalogIds('?language=en')).toEqual([reviews.id]);
      expect(await catalogIds('?language=ky')).toEqual([speech.id]);
      expect(await catalogIds('?license=cc_by')).toEqual([reviews.id]);
      expect(await catalogIds('?free=true')).toEqual([reviews.id]);
      expect(await catalogIds('?free=false')).toEqual([speech.id]);
      expect(await catalogIds('?q=KYRGYZ')).toEqual([speech.id]);
      expect(await catalogIds('?q=marketplace')).toEqual([reviews.id]);
      expect(await catalogIds('?q=sentiment')).toEqual([reviews.id]);
      expect(await catalogIds('?q=nothing-like-this')).toEqual([]);
      // Search text is matched literally: LIKE wildcards have no special meaning.
      expect(await catalogIds('?q=%25')).toEqual([]);
      expect(await catalogIds('?q=sent_ment')).toEqual([]);
      expect(await catalogIds('?modality=text&language=ky')).toEqual([]);

      await t.api.get('/datasets?modality=smell').expect(400);
      await t.api.get('/datasets?limit=500').expect(400);
      await t.api.get('/datasets?cursor=garbage').expect(400);
    });

    it('never exposes file locations or the rejection reason in the catalog', async () => {
      await t.publishDataset(seller, admin);
      const text = JSON.stringify((await t.api.get('/datasets').expect(200)).body);
      expect(text).not.toContain('storageKey');
      expect(text).not.toContain('datasets/');
    });

    it('sorts by date, price and popularity', async () => {
      const a = await t.publishDataset(seller, admin, { title: 'Dataset A', priceStars: 100 });
      const b = await t.publishDataset(seller, admin, { title: 'Dataset B', priceStars: 300 });
      const c = await t.publishDataset(seller, admin, { title: 'Dataset C', priceStars: 0 });

      expect(await catalogIds()).toEqual([c.id, b.id, a.id]);
      expect(await catalogIds('?sort=newest')).toEqual([c.id, b.id, a.id]);
      expect(await catalogIds('?sort=price_asc')).toEqual([c.id, a.id, b.id]);
      expect(await catalogIds('?sort=price_desc')).toEqual([b.id, a.id, c.id]);

      await t.api.post('/orders', stranger, { datasetId: c.id }).expect(201);
      const popular = await catalogIds('?sort=popular');
      expect(popular[0]).toBe(c.id);
      expect(popular).toHaveLength(3);
    });

    it('pages through every listing exactly once, even with equal sort values', async () => {
      const prices = [100, 100, 200, 200, 300];
      const published: string[] = [];
      for (const [index, priceStars] of prices.entries()) {
        published.push((await t.publishDataset(seller, admin, { title: `Dataset ${index}`, priceStars })).id);
      }

      for (const sort of ['price_asc', 'price_desc', 'newest', 'popular']) {
        const seen: Array<{ id: string; priceStars: number }> = [];
        let cursor: string | null = null;
        let pages = 0;
        do {
          const query: string = `?sort=${sort}&limit=2${cursor ? `&cursor=${cursor}` : ''}`;
          const page = (await t.api.get(`/datasets${query}`).expect(200)).body as {
            items: Array<{ id: string; priceStars: number }>;
            nextCursor: string | null;
          };
          seen.push(...page.items);
          cursor = page.nextCursor;
          pages += 1;
        } while (cursor && pages < 10);

        expect(pages).toBe(3);
        expect(seen.map((item) => item.id).sort()).toEqual([...published].sort());
        if (sort === 'price_asc') {
          expect(seen.map((item) => item.priceStars)).toEqual([100, 100, 200, 200, 300]);
        }
        if (sort === 'price_desc') {
          expect(seen.map((item) => item.priceStars)).toEqual([300, 200, 200, 100, 100]);
        }
      }
    });
  });

  describe('downloads', () => {
    it('gives the sample to any signed-in user and the data only to those entitled', async () => {
      const dataset = await t.publishDataset(seller, admin);

      await t.api.post(`/datasets/${dataset.id}/download`, undefined, { kind: 'sample' }).expect(401);
      const sample = await t.api.post(`/datasets/${dataset.id}/download`, stranger, { kind: 'sample' }).expect(200);
      expect((await t.fetchLink(sample.body.url as string).expect(200)).body.toString()).toBe(
        'text,label\nsalam,greeting\n',
      );

      const refused = await t.api.post(`/datasets/${dataset.id}/download`, stranger, { kind: 'data' }).expect(403);
      expect(refused.body.error.code).toBe('forbidden');
      // The default kind is the data file, so omitting it grants nothing extra.
      await t.api.post(`/datasets/${dataset.id}/download`, stranger).expect(403);
      expect(await t.prisma.downloadEvent.count()).toBe(0);

      const own = await t.api.post(`/datasets/${dataset.id}/download`, seller, { kind: 'data' }).expect(200);
      expect((await t.fetchLink(own.body.url as string).expect(200)).body.toString()).toBe(
        '{"text":"salam","label":"greeting"}\n',
      );
      expect(await t.prisma.downloadEvent.count()).toBe(1);
    });
  });
});
