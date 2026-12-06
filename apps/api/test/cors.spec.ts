import request from 'supertest';
import { createTestApp, PROOF_DOMAIN, type TestApp } from './harness.js';

/**
 * In production the Mini App and the API live on different addresses, so every
 * call from the Mini App is a cross-origin one and the browser asks first.
 */
describe('calls from a browser on another address', () => {
  const MINI_APP = `https://${PROOF_DOMAIN}`;
  const PREVIEW = 'https://preview.corpus.test';
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp({ CORS_ORIGINS: `${PREVIEW}/` });
  });
  afterAll(() => t.close());

  const ask = (origin: string, route: string, method: string, headers: string) =>
    request(t.server)
      .options(t.url(route))
      .set('Origin', origin)
      .set('Access-Control-Request-Method', method)
      .set('Access-Control-Request-Headers', headers);

  it('lets the Mini App send signed-in JSON requests', async () => {
    const reply = await ask(MINI_APP, '/orders', 'POST', 'authorization,content-type').expect(204);

    expect(reply.headers['access-control-allow-origin']).toBe(MINI_APP);
    expect(reply.headers['access-control-allow-methods']).toContain('POST');
    expect(reply.headers['access-control-allow-headers']).toMatch(/authorization/i);
    expect(reply.headers['access-control-allow-headers']).toMatch(/content-type/i);
  });

  it('lets the Mini App upload a file straight to storage', async () => {
    const reply = await ask(MINI_APP, '/storage/local/any-ticket', 'PUT', 'content-type').expect(204);

    expect(reply.headers['access-control-allow-origin']).toBe(MINI_APP);
    expect(reply.headers['access-control-allow-methods']).toContain('PUT');
  });

  it('accepts the extra origins listed in CORS_ORIGINS', async () => {
    const reply = await ask(PREVIEW, '/datasets', 'GET', 'authorization').expect(204);
    expect(reply.headers['access-control-allow-origin']).toBe(PREVIEW);
  });

  it('gives a page on any other address no permission to read replies', async () => {
    const asked = await ask('https://evil.example', '/orders', 'POST', 'authorization,content-type');
    expect(asked.headers['access-control-allow-origin']).toBeUndefined();

    const fetched = await request(t.server).get(t.url('/config')).set('Origin', 'https://evil.example').expect(200);
    expect(fetched.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('marks ordinary replies to the Mini App as readable', async () => {
    const reply = await request(t.server).get(t.url('/config')).set('Origin', MINI_APP).expect(200);
    expect(reply.headers['access-control-allow-origin']).toBe(MINI_APP);
  });
});
