import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../telegram/telegram', () => ({ initData: 'signed-launch-data' }));

type Client = typeof import('./client');

interface Call {
  path: string;
  method: string;
  authorization: string | null;
  body: unknown;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const unauthorized = () => json({ error: { code: 'unauthorized', message: 'Session expired' } }, 401);

const session = (generation: number) => ({
  accessToken: `access-${generation}`,
  refreshToken: `refresh-${generation}`,
  expiresIn: 900,
  user: { id: 'user-1' },
});

/** A stand-in API: records every call and answers with whatever the test decides. */
function serve(handler: (call: Call) => Response | Promise<Response>): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', async (input: string, init: RequestInit = {}) => {
    const headers = init.headers as Record<string, string>;
    const call: Call = {
      path: input,
      method: init.method ?? 'GET',
      authorization: headers.authorization ?? null,
      body: typeof init.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined,
    };
    calls.push(call);
    return handler(call);
  });
  return calls;
}

let client: Client;

beforeEach(async () => {
  vi.resetModules();
  vi.unstubAllGlobals();
  // Tokens are module state; every test starts signed out.
  client = await import('./client');
});

describe('signing in', () => {
  it('sends the launch data and uses the access token afterwards', async () => {
    const calls = serve((call) =>
      call.path.endsWith('/auth/telegram') ? json(session(1)) : json({ ok: true }),
    );

    expect(client.hasSession()).toBe(false);
    await client.signIn();
    expect(client.hasSession()).toBe(true);
    await client.api('/me');

    expect(calls[0]).toMatchObject({
      path: '/api/v1/auth/telegram',
      method: 'POST',
      authorization: null,
      body: { initData: 'signed-launch-data' },
    });
    expect(calls[1]).toMatchObject({ path: '/api/v1/me', authorization: 'Bearer access-1' });
  });
});

describe('an expired session', () => {
  it('is renewed with the refresh token and the call is repeated', async () => {
    const calls = serve((call) => {
      if (call.path.endsWith('/auth/telegram')) return json(session(1));
      if (call.path.endsWith('/auth/refresh')) return json(session(2));
      return call.authorization === 'Bearer access-1' ? unauthorized() : json({ items: [] });
    });
    await client.signIn();

    await expect(client.api('/purchases')).resolves.toEqual({ items: [] });

    expect(calls.map((call) => call.path)).toEqual([
      '/api/v1/auth/telegram',
      '/api/v1/purchases',
      '/api/v1/auth/refresh',
      '/api/v1/purchases',
    ]);
    expect(calls[2]?.body).toEqual({ refreshToken: 'refresh-1' });
    expect(calls[3]?.authorization).toBe('Bearer access-2');
  });

  it('is renewed once when several calls fail at the same time', async () => {
    // A refresh token works only once; a second attempt would revoke the session.
    let refreshes = 0;
    serve(async (call) => {
      if (call.path.endsWith('/auth/telegram')) return json(session(1));
      if (call.path.endsWith('/auth/refresh')) {
        refreshes += 1;
        await new Promise((resolve) => setTimeout(resolve, 5));
        return json(session(2));
      }
      return call.authorization === 'Bearer access-1' ? unauthorized() : json({ path: call.path });
    });
    await client.signIn();

    const results = await Promise.all([client.api('/a'), client.api('/b'), client.api('/c')]);

    expect(refreshes).toBe(1);
    expect(results).toEqual([{ path: '/api/v1/a' }, { path: '/api/v1/b' }, { path: '/api/v1/c' }]);
  });

  it('falls back to signing in again when the refresh token is refused', async () => {
    let signIns = 0;
    const calls = serve((call) => {
      if (call.path.endsWith('/auth/telegram')) {
        signIns += 1;
        return json(session(signIns));
      }
      if (call.path.endsWith('/auth/refresh')) return unauthorized();
      return call.authorization === 'Bearer access-1' ? unauthorized() : json({ ok: true });
    });
    await client.signIn();

    await expect(client.api('/me')).resolves.toEqual({ ok: true });

    expect(signIns).toBe(2);
    expect(calls.at(-1)?.authorization).toBe('Bearer access-2');
  });

  it('surfaces the error when it cannot be renewed', async () => {
    serve((call) => (call.path.endsWith('/auth/telegram') && call.body ? json(session(1)) : unauthorized()));
    await client.signIn();
    serve(() => unauthorized());

    await expect(client.api('/me')).rejects.toMatchObject({ status: 401, code: 'unauthorized' });
    expect(client.hasSession()).toBe(false);
  });

  it('does not renew for calls made without a session', async () => {
    const calls = serve(() => unauthorized());

    await expect(client.api('/config', { auth: false })).rejects.toMatchObject({ status: 401 });

    expect(calls).toHaveLength(1);
  });
});

describe('replies', () => {
  it('turns an error body into an ApiError with the server code and details', async () => {
    serve(() =>
      json({ error: { code: 'conflict', message: 'Already owned', details: { reason: 'owned' } } }, 409),
    );

    const error: unknown = await client.api('/orders', { method: 'POST', body: {}, auth: false }).catch(
      (caught: unknown) => caught,
    );

    expect(client.isApiError(error, 'conflict')).toBe(true);
    expect(client.isApiError(error, 'not_found')).toBe(false);
    expect(error).toMatchObject({ status: 409, message: 'Already owned', details: { reason: 'owned' } });
  });

  it('reports an unreadable error reply as an internal error', async () => {
    serve(() => new Response('<html>Bad gateway</html>', { status: 502 }));

    await expect(client.api('/config', { auth: false })).rejects.toMatchObject({
      status: 502,
      code: 'internal_error',
    });
  });

  it('reports a failed connection as a network error', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')));

    await expect(client.api('/config', { auth: false })).rejects.toMatchObject({
      status: 0,
      code: 'network_error',
    });
  });

  it('lets a cancelled request stay a cancellation', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new DOMException('Aborted', 'AbortError')));

    await expect(client.api('/config', { auth: false })).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('returns nothing for an empty reply', async () => {
    serve(() => new Response(null, { status: 204 }));

    await expect(client.api('/wallet', { method: 'DELETE', auth: false })).resolves.toBeUndefined();
  });
});

describe('query strings', () => {
  it('leave out empty values', async () => {
    const calls = serve(() => json({ items: [] }));

    await client.api('/datasets', {
      auth: false,
      query: { q: 'speech', modality: undefined, cursor: null, language: '', free: true, limit: 20 },
    });

    expect(calls[0]?.path).toBe('/api/v1/datasets?q=speech&free=true&limit=20');
  });
});
