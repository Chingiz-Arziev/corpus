import type { WalletVerifyRequest } from '@corpus/shared';
import { type Address, beginCell, type StateInit, storeStateInit } from '@ton/core';
import { type KeyPair, keyPairFromSeed, sign } from '@ton/crypto';
import { WalletContractV4, WalletContractV5R1 } from '@ton/ton';
import { tonProofDigest } from '../src/wallet/ton-proof.js';

export interface TestWallet {
  keyPair: KeyPair;
  address: Address;
  /** Base64 BoC, as TON Connect reports it. */
  stateInit: string;
}

export const encodeStateInit = (init: StateInit): string =>
  beginCell().store(storeStateInit(init)).endCell().toBoc().toString('base64');

/** A deterministic wallet with a real key pair and the real contract code. */
export function makeWallet(seed: number, version: 'v4' | 'v5' = 'v5'): TestWallet {
  const keyPair = keyPairFromSeed(Buffer.alloc(32, seed));
  const contract =
    version === 'v4'
      ? WalletContractV4.create({ workchain: 0, publicKey: keyPair.publicKey })
      : WalletContractV5R1.create({ workchain: 0, publicKey: keyPair.publicKey });
  return { keyPair, address: contract.address, stateInit: encodeStateInit(contract.init) };
}

/** Builds what a wallet returns for a ton_proof request, signing like a wallet does. */
export function makeProof(
  wallet: TestWallet,
  options: {
    payload: string;
    domain: string;
    timestamp?: number;
    chain?: '-239' | '-3';
    /** Sign with another key, as an impostor without the owner's key would. */
    signWith?: KeyPair;
  },
): WalletVerifyRequest {
  const timestamp = options.timestamp ?? Math.floor(Date.now() / 1000);
  const digest = tonProofDigest({
    address: wallet.address,
    domain: options.domain,
    timestamp,
    payload: options.payload,
  });
  return {
    address: wallet.address.toRawString(),
    chain: options.chain ?? '-3',
    walletStateInit: wallet.stateInit,
    publicKey: wallet.keyPair.publicKey.toString('hex'),
    proof: {
      timestamp,
      domain: { lengthBytes: Buffer.byteLength(options.domain, 'utf8'), value: options.domain },
      payload: options.payload,
      signature: sign(digest, (options.signWith ?? wallet.keyPair).secretKey).toString('base64'),
    },
  };
}
