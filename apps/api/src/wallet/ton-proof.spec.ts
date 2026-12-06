import { createHash } from 'node:crypto';
import { Address, beginCell, Cell, contractAddress } from '@ton/core';
import { keyPairFromSeed } from '@ton/crypto';
import { encodeStateInit, makeProof, makeWallet } from '../../test/ton-proof.helper.js';
import { TonProofError, tonProofDigest, verifyTonProof } from './ton-proof.js';
import { extractWalletPublicKey } from './wallet-keys.js';

const DOMAIN = 'app.corpus.test';
const expectation = { network: 'testnet', domain: DOMAIN, maxAgeSeconds: 600 } as const;

const rejection = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof TonProofError) return error.reason;
    throw error;
  }
  return 'accepted';
};

describe('tonProofDigest', () => {
  it('lays the message out exactly as the TON Connect specification says', () => {
    const address = Address.parseRaw(`0:${'11'.repeat(32)}`);
    // Written out byte by byte, independently of the implementation.
    const message = Buffer.concat([
      Buffer.from('ton-proof-item-v2/'),
      Buffer.from([0, 0, 0, 0]), // workchain 0, int32 big-endian
      Buffer.alloc(32, 0x11), // account hash
      Buffer.from([15, 0, 0, 0]), // domain length 15, uint32 little-endian
      Buffer.from('app.corpus.test'),
      Buffer.from([0x00, 0xf1, 0x53, 0x65, 0, 0, 0, 0]), // 1700000000, uint64 little-endian
      Buffer.from('nonce'),
    ]);
    const expected = createHash('sha256')
      .update(
        Buffer.concat([
          Buffer.from([0xff, 0xff]),
          Buffer.from('ton-connect'),
          createHash('sha256').update(message).digest(),
        ]),
      )
      .digest();

    expect(
      tonProofDigest({ address, domain: DOMAIN, timestamp: 1_700_000_000, payload: 'nonce' }),
    ).toEqual(expected);
  });

  it('encodes a negative workchain as a signed integer', () => {
    const basechain = Address.parseRaw(`0:${'11'.repeat(32)}`);
    const masterchain = Address.parseRaw(`-1:${'11'.repeat(32)}`);
    const input = { domain: DOMAIN, timestamp: 1_700_000_000, payload: 'nonce' };
    expect(tonProofDigest({ address: masterchain, ...input })).not.toEqual(
      tonProofDigest({ address: basechain, ...input }),
    );
  });
});

describe('verifyTonProof', () => {
  for (const version of ['v4', 'v5'] as const) {
    it(`accepts a proof signed by a ${version} wallet's owner`, async () => {
      const wallet = makeWallet(1, version);
      const verified = await verifyTonProof(
        makeProof(wallet, { payload: 'nonce', domain: DOMAIN }),
        expectation,
      );
      expect(verified.rawAddress).toBe(wallet.address.toRawString());
      expect(verified.publicKey).toEqual(wallet.keyPair.publicKey);
    });
  }

  it('accepts the timestamp as a decimal string, as the wire format sends it', async () => {
    const wallet = makeWallet(1);
    const request = makeProof(wallet, { payload: 'nonce', domain: DOMAIN });
    request.proof.timestamp = String(request.proof.timestamp);
    expect(await rejection(verifyTonProof(request, expectation))).toBe('accepted');
  });

  it('rejects a signature made with another key', async () => {
    const wallet = makeWallet(1);
    const impostor = keyPairFromSeed(Buffer.alloc(32, 9));
    const request = makeProof(wallet, { payload: 'nonce', domain: DOMAIN, signWith: impostor });
    expect(await rejection(verifyTonProof(request, expectation))).toBe('bad_signature');
  });

  it('rejects an impostor who presents their own key next to the victim\'s address', async () => {
    const victim = makeWallet(1);
    const attacker = makeWallet(2);
    const request = makeProof(attacker, { payload: 'nonce', domain: DOMAIN });
    // The attacker's StateInit and signature are genuine; only the address is the victim's.
    request.address = victim.address.toRawString();
    expect(await rejection(verifyTonProof(request, expectation))).toBe('address_mismatch');
  });

  it('rejects a reported public key that differs from the one in the wallet data', async () => {
    const wallet = makeWallet(1);
    const request = makeProof(wallet, { payload: 'nonce', domain: DOMAIN });
    request.publicKey = 'ab'.repeat(32);
    expect(await rejection(verifyTonProof(request, expectation))).toBe('public_key_mismatch');
  });

  it('rejects a proof signed for another site', async () => {
    const wallet = makeWallet(1);
    const request = makeProof(wallet, { payload: 'nonce', domain: 'evil.example' });
    expect(await rejection(verifyTonProof(request, expectation))).toBe('wrong_domain');
  });

  it('rejects a domain length that does not match the domain', async () => {
    const wallet = makeWallet(1);
    const request = makeProof(wallet, { payload: 'nonce', domain: DOMAIN });
    request.proof.domain.lengthBytes += 1;
    expect(await rejection(verifyTonProof(request, expectation))).toBe('bad_domain_length');
  });

  it('rejects a payload changed after signing', async () => {
    const wallet = makeWallet(1);
    const request = makeProof(wallet, { payload: 'nonce', domain: DOMAIN });
    request.proof.payload = 'another-nonce';
    expect(await rejection(verifyTonProof(request, expectation))).toBe('bad_signature');
  });

  it('rejects an old proof and one dated in the future', async () => {
    const wallet = makeWallet(1);
    const now = Math.floor(Date.now() / 1000);
    for (const timestamp of [now - 601, now + 601]) {
      const request = makeProof(wallet, { payload: 'nonce', domain: DOMAIN, timestamp });
      expect(await rejection(verifyTonProof(request, expectation))).toBe('expired');
    }
  });

  it('rejects a wallet connected on the other network', async () => {
    const wallet = makeWallet(1);
    const request = makeProof(wallet, { payload: 'nonce', domain: DOMAIN, chain: '-239' });
    expect(await rejection(verifyTonProof(request, expectation))).toBe('wrong_network');
  });

  it('rejects a contract that is not a known wallet', async () => {
    const keyPair = keyPairFromSeed(Buffer.alloc(32, 3));
    // Looks like a wallet's data, but under code nobody has reviewed.
    const init = {
      code: beginCell().storeUint(0xdeadbeef, 32).endCell(),
      data: beginCell().storeUint(0, 64).storeBuffer(keyPair.publicKey).endCell(),
    };
    const wallet = { keyPair, address: contractAddress(0, init), stateInit: encodeStateInit(init) };
    const request = makeProof(wallet, { payload: 'nonce', domain: DOMAIN });
    expect(await rejection(verifyTonProof(request, expectation))).toBe('unsupported_wallet');
  });

  it('rejects garbage in place of StateInit', async () => {
    const wallet = makeWallet(1);
    const request = makeProof(wallet, { payload: 'nonce', domain: DOMAIN });
    request.walletStateInit = 'not-a-boc';
    expect(await rejection(verifyTonProof(request, expectation))).toBe('bad_state_init');
  });

  describe('wallets whose key is read from the chain', () => {
    const currentKey = keyPairFromSeed(Buffer.alloc(32, 7));
    const staleKey = keyPairFromSeed(Buffer.alloc(32, 8));
    const code = beginCell().storeUint(0x7472616d, 32).endCell(); // stands in for the trampoline
    const init = { code, data: beginCell().storeBuffer(staleKey.publicKey).endCell() };
    const address = contractAddress(0, init);
    const wallet = { keyPair: currentKey, address, stateInit: encodeStateInit(init) };
    const codeHashes = new Set([code.hash().toString('hex')]);

    it('verifies against the key the resolver returns, not the one in StateInit', async () => {
      const calls: string[] = [];
      const request = makeProof(wallet, { payload: 'nonce', domain: DOMAIN });
      delete request.publicKey;
      const verified = await verifyTonProof(request, {
        ...expectation,
        onChain: {
          codeHashes,
          resolver: {
            getPublicKeyOfActiveContract: async (target, expectedHash) => {
              calls.push(`${target.toRawString()}|${expectedHash}`);
              return currentKey.publicKey;
            },
          },
        },
      });
      expect(verified.walletVersion).toBe('on-chain-key');
      expect(calls).toEqual([`${address.toRawString()}|${code.hash().toString('hex')}`]);
    });

    it('fails when the resolver refuses the account', async () => {
      const request = makeProof(wallet, { payload: 'nonce', domain: DOMAIN });
      delete request.publicKey;
      const reason = await rejection(
        verifyTonProof(request, {
          ...expectation,
          onChain: {
            codeHashes,
            resolver: {
              getPublicKeyOfActiveContract: async () => {
                throw new TonProofError('wallet_not_active');
              },
            },
          },
        }),
      );
      expect(reason).toBe('wallet_not_active');
    });

    it('is not used for a code hash outside the allowlist', async () => {
      const request = makeProof(wallet, { payload: 'nonce', domain: DOMAIN });
      delete request.publicKey;
      expect(await rejection(verifyTonProof(request, expectation))).toBe('unsupported_wallet');
    });
  });
});

describe('extractWalletPublicKey', () => {
  it('reads the key of a real mainnet v3r2 wallet', () => {
    // Code and data of the TON Foundation wallet as returned by TON Center on
    // 2026-12-06; the expected key is what its get_public_key getter returned.
    const code = Cell.fromBase64(
      'te6ccgEBAQEAcQAA3v8AIN0gggFMl7ohggEznLqxn3Gw7UTQ0x/THzHXC//jBOCk8mCDCNcYINMf0x/TH/gjE7vyY+1E0NMf0x/T/9FRMrryoVFEuvKiBPkBVBBV+RDyo/gAkyDXSpbTB9QC+wDo0QGkyMsfyx/L/8ntVA==',
    );
    const data = Cell.fromBase64(
      'te6ccgEBAQEAKgAAUAAAAVcpqaMXcsnta2Km4uuhSpO5BGLno2d3e+uKOPsVufM4RNIs4v8=',
    );
    const extracted = extractWalletPublicKey({ code, data });
    expect(extracted?.version).toBe('v3r2');
    expect(extracted?.publicKey.toString('hex')).toBe(
      '72c9ed6b62a6e2eba14a93b90462e7a367777beb8a38fb15b9f33844d22ce2ff',
    );
  });

  it('returns null for unknown code, however wallet-like the data looks', () => {
    const key = keyPairFromSeed(Buffer.alloc(32, 5)).publicKey;
    expect(
      extractWalletPublicKey({
        code: beginCell().storeUint(1, 8).endCell(),
        data: beginCell().storeUint(0, 64).storeBuffer(key).endCell(),
      }),
    ).toBeNull();
  });
});
