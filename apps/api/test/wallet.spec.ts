import { Address } from '@ton/core';
import { TonCenterClient } from '../src/wallet/ton-center.client.js';
import { TonProofError } from '../src/wallet/ton-proof.js';
import { createTestApp, PROOF_DOMAIN, type Session, type TestApp } from './harness.js';
import { makeProof, makeWallet } from './ton-proof.helper.js';

describe('wallet linking', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());
  beforeEach(() => t.reset());

  const payloadFor = async (session: Session) =>
    (await t.api.post('/wallet/proof-payload', session).expect(200)).body.payload as string;

  const reasonOf = (response: { body: { error?: { details?: { reason?: string } } } }) =>
    response.body.error?.details?.reason;

  it('links a wallet that signed the payload issued to the user', async () => {
    const user = await t.login(1);
    const wallet = makeWallet(1);
    const payload = await payloadFor(user);

    const linked = await t.api
      .post('/wallet/verify', user, makeProof(wallet, { payload, domain: PROOF_DOMAIN }))
      .expect(200);
    expect(linked.body).toMatchObject({
      rawAddress: wallet.address.toRawString(),
      address: wallet.address.toString({ bounceable: false, urlSafe: true, testOnly: true }),
      network: 'testnet',
    });

    const me = await t.api.get('/me', user).expect(200);
    expect(me.body.wallet.rawAddress).toBe(wallet.address.toRawString());

    const audit = await t.prisma.auditLog.findMany({ where: { action: 'wallet.linked' } });
    expect(audit).toHaveLength(1);
    expect(audit[0]?.actorId).toBe(user.userId);
  });

  it('accepts older wallet versions too', async () => {
    const user = await t.login(1);
    const wallet = makeWallet(2, 'v4');
    const payload = await payloadFor(user);
    await t.api
      .post('/wallet/verify', user, makeProof(wallet, { payload, domain: PROOF_DOMAIN }))
      .expect(200);
  });

  it('accepts a proof only once', async () => {
    const user = await t.login(1);
    const proof = makeProof(makeWallet(1), { payload: await payloadFor(user), domain: PROOF_DOMAIN });

    await t.api.post('/wallet/verify', user, proof).expect(200);
    const replay = await t.api.post('/wallet/verify', user, proof).expect(400);
    expect(reasonOf(replay)).toBe('unknown_or_expired_payload');
  });

  it('links one wallet when the same proof arrives twice at once', async () => {
    const user = await t.login(1);
    const proof = makeProof(makeWallet(1), { payload: await payloadFor(user), domain: PROOF_DOMAIN });

    const results = await Promise.all([
      t.api.post('/wallet/verify', user, proof),
      t.api.post('/wallet/verify', user, proof),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual([200, 400]);
    expect(await t.prisma.wallet.count()).toBe(1);
  });

  it('rejects a payload issued to someone else', async () => {
    const alice = await t.login(1);
    const mallory = await t.login(2);
    const proof = makeProof(makeWallet(1), { payload: await payloadFor(alice), domain: PROOF_DOMAIN });

    const response = await t.api.post('/wallet/verify', mallory, proof).expect(400);
    expect(reasonOf(response)).toBe('unknown_or_expired_payload');
    expect(await t.prisma.wallet.count()).toBe(0);
  });

  it('rejects a payload the server never issued', async () => {
    const user = await t.login(1);
    const proof = makeProof(makeWallet(1), { payload: 'a'.repeat(64), domain: PROOF_DOMAIN });
    const response = await t.api.post('/wallet/verify', user, proof).expect(400);
    expect(reasonOf(response)).toBe('unknown_or_expired_payload');
  });

  it('rejects an expired payload', async () => {
    const user = await t.login(1);
    const payload = await payloadFor(user);
    await t.prisma.walletProofNonce.updateMany({
      where: { payload },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const proof = makeProof(makeWallet(1), { payload, domain: PROOF_DOMAIN });
    const response = await t.api.post('/wallet/verify', user, proof).expect(400);
    expect(reasonOf(response)).toBe('unknown_or_expired_payload');
  });

  it('rejects a proof signed by a key that does not own the wallet', async () => {
    const user = await t.login(1);
    const victim = makeWallet(1);
    const attacker = makeWallet(9);
    const proof = makeProof(victim, {
      payload: await payloadFor(user),
      domain: PROOF_DOMAIN,
      signWith: attacker.keyPair,
    });
    const response = await t.api.post('/wallet/verify', user, proof).expect(400);
    expect(reasonOf(response)).toBe('bad_signature');
    expect(await t.prisma.wallet.count()).toBe(0);
  });

  it('rejects a proof made for another site or another network', async () => {
    const user = await t.login(1);
    const wallet = makeWallet(1);

    const elsewhere = makeProof(wallet, { payload: await payloadFor(user), domain: 'evil.example' });
    expect(reasonOf(await t.api.post('/wallet/verify', user, elsewhere).expect(400))).toBe(
      'wrong_domain',
    );

    const mainnet = makeProof(wallet, {
      payload: await payloadFor(user),
      domain: PROOF_DOMAIN,
      chain: '-239',
    });
    expect(reasonOf(await t.api.post('/wallet/verify', user, mainnet).expect(400))).toBe(
      'wrong_network',
    );
  });

  it('refuses a wallet that belongs to another account', async () => {
    const alice = await t.login(1);
    const bob = await t.login(2);
    const wallet = makeWallet(1);

    await t.api
      .post('/wallet/verify', alice, makeProof(wallet, { payload: await payloadFor(alice), domain: PROOF_DOMAIN }))
      .expect(200);
    const second = await t.api
      .post('/wallet/verify', bob, makeProof(wallet, { payload: await payloadFor(bob), domain: PROOF_DOMAIN }))
      .expect(409);
    expect(second.body.error.code).toBe('conflict');
    expect((await t.api.get('/me', bob).expect(200)).body.wallet).toBeNull();
  });

  it('replaces the linked wallet when the user proves a new one', async () => {
    const user = await t.login(1);
    const first = makeWallet(1);
    const second = makeWallet(2);

    await t.api
      .post('/wallet/verify', user, makeProof(first, { payload: await payloadFor(user), domain: PROOF_DOMAIN }))
      .expect(200);
    await t.api
      .post('/wallet/verify', user, makeProof(second, { payload: await payloadFor(user), domain: PROOF_DOMAIN }))
      .expect(200);

    const wallets = await t.prisma.wallet.findMany();
    expect(wallets.map((wallet) => wallet.address)).toEqual([second.address.toRawString()]);
  });

  it('unlinks the wallet', async () => {
    const user = await t.login(1);
    await t.api
      .post('/wallet/verify', user, makeProof(makeWallet(1), { payload: await payloadFor(user), domain: PROOF_DOMAIN }))
      .expect(200);

    await t.api.delete('/wallet', user).expect(204);
    expect((await t.api.get('/me', user).expect(200)).body.wallet).toBeNull();
    await t.api.delete('/wallet', user).expect(204);
    expect(await t.prisma.auditLog.count({ where: { action: 'wallet.unlinked' } })).toBe(1);
  });

  it('requires a session and a well-formed request', async () => {
    await t.api.post('/wallet/proof-payload').expect(401);
    await t.api.post('/wallet/verify', undefined, {}).expect(401);

    const user = await t.login(1);
    const malformed = await t.api.post('/wallet/verify', user, { address: 'not-an-address' }).expect(400);
    expect(malformed.body.error.code).toBe('validation_failed');
  });
});

describe('TonCenterClient', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());
  beforeEach(() => t.reset());

  const address = Address.parseRaw(`0:${'ab'.repeat(32)}`);
  const codeHash = 'cd'.repeat(32);
  const codeHashBase64 = Buffer.from(codeHash, 'hex').toString('base64');
  const key = `0x${'7'.repeat(63)}`;

  const failure = async (promise: Promise<unknown>) => {
    try {
      await promise;
    } catch (error) {
      if (error instanceof TonProofError) return error.reason;
      throw error;
    }
    return 'resolved';
  };

  it('reads the key of an active contract with the expected code', async () => {
    t.remote.tonCenter.set('/accountStates', {
      accounts: [{ status: 'active', code_hash: codeHashBase64 }],
    });
    t.remote.tonCenter.set('/runGetMethod', { exit_code: 0, stack: [{ type: 'num', value: key }] });

    const publicKey = await t.app.get(TonCenterClient).getPublicKeyOfActiveContract(address, codeHash);
    // Leading zeros are restored: the key is always 32 bytes.
    expect(publicKey.toString('hex')).toBe(`0${'7'.repeat(63)}`);
  });

  it('refuses an account that is not deployed or runs other code', async () => {
    const client = t.app.get(TonCenterClient);
    t.remote.tonCenter.set('/runGetMethod', { exit_code: 0, stack: [{ type: 'num', value: key }] });

    t.remote.tonCenter.set('/accountStates', { accounts: [] });
    expect(await failure(client.getPublicKeyOfActiveContract(address, codeHash))).toBe('wallet_not_active');

    t.remote.tonCenter.set('/accountStates', { accounts: [{ status: 'uninit', code_hash: null }] });
    expect(await failure(client.getPublicKeyOfActiveContract(address, codeHash))).toBe('wallet_not_active');

    t.remote.tonCenter.set('/accountStates', {
      accounts: [{ status: 'active', code_hash: Buffer.alloc(32, 1).toString('base64') }],
    });
    expect(await failure(client.getPublicKeyOfActiveContract(address, codeHash))).toBe('wallet_not_active');
  });

  it('refuses a get-method that failed or returned something that is not a key', async () => {
    const client = t.app.get(TonCenterClient);
    t.remote.tonCenter.set('/accountStates', {
      accounts: [{ status: 'active', code_hash: codeHashBase64 }],
    });

    t.remote.tonCenter.set('/runGetMethod', { exit_code: 11, stack: [] });
    expect(await failure(client.getPublicKeyOfActiveContract(address, codeHash))).toBe('wallet_not_active');

    t.remote.tonCenter.set('/runGetMethod', { exit_code: 0, stack: [{ type: 'cell', value: 'te6c' }] });
    expect(await failure(client.getPublicKeyOfActiveContract(address, codeHash))).toBe('wallet_not_active');
  });
});
