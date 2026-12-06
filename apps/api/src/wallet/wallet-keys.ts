import { Cell, type Slice, type StateInit } from '@ton/core';
import {
  WalletContractV1R1,
  WalletContractV1R2,
  WalletContractV1R3,
  WalletContractV2R1,
  WalletContractV2R2,
  WalletContractV3R1,
  WalletContractV3R2,
  WalletContractV4,
  WalletContractV5Beta,
  WalletContractV5R1,
} from '@ton/ton';
import { WALLET_V4R1_CODE_HEX } from './wallet-v4r1-code.js';

/**
 * Reads the owner's public key out of a wallet's StateInit.
 *
 * A wallet is recognised by the hash of its code, and only then is its data
 * parsed with the layout of that version. An unrecognised contract yields null:
 * a key is never taken from data whose layout is not known.
 *
 * Versions and layouts follow the TON Connect reference backend:
 * https://docs.ton.org/applications/ton-connect/how-to/ton-proof
 */

type KeyReader = (data: Slice) => Buffer;

/** v1, v2: seqno(32) · key(256) */
const afterSeqno: KeyReader = (data) => {
  data.skip(32);
  return data.loadBuffer(32);
};

/** v3, v4: seqno(32) · wallet_id(32) · key(256) */
const afterSeqnoAndWalletId: KeyReader = (data) => {
  data.skip(64);
  return data.loadBuffer(32);
};

/** v5 beta: signature_allowed(1) · seqno(32) · wallet_id(80) · key(256) */
const v5Beta: KeyReader = (data) => {
  data.skip(1 + 32 + 80);
  return data.loadBuffer(32);
};

/** v5r1: signature_allowed(1) · seqno(32) · wallet_id(32) · key(256) */
const v5: KeyReader = (data) => {
  data.skip(1 + 32 + 32);
  return data.loadBuffer(32);
};

interface WalletClass {
  create(args: { workchain: number; publicKey: Buffer }): { init: { code: Cell } };
}

const codeHashOf = (contract: WalletClass): string =>
  contract
    .create({ workchain: 0, publicKey: Buffer.alloc(32) })
    .init.code.hash()
    .toString('hex');

const v4r1Code = Cell.fromBoc(Buffer.from(WALLET_V4R1_CODE_HEX, 'hex'))[0];
if (!v4r1Code) throw new Error('Wallet v4r1 bytecode failed to load');

const KNOWN_WALLETS: ReadonlyArray<{ version: string; codeHash: string; readKey: KeyReader }> = [
  { version: 'v1r1', codeHash: codeHashOf(WalletContractV1R1), readKey: afterSeqno },
  { version: 'v1r2', codeHash: codeHashOf(WalletContractV1R2), readKey: afterSeqno },
  { version: 'v1r3', codeHash: codeHashOf(WalletContractV1R3), readKey: afterSeqno },
  { version: 'v2r1', codeHash: codeHashOf(WalletContractV2R1), readKey: afterSeqno },
  { version: 'v2r2', codeHash: codeHashOf(WalletContractV2R2), readKey: afterSeqno },
  { version: 'v3r1', codeHash: codeHashOf(WalletContractV3R1), readKey: afterSeqnoAndWalletId },
  { version: 'v3r2', codeHash: codeHashOf(WalletContractV3R2), readKey: afterSeqnoAndWalletId },
  { version: 'v4r1', codeHash: v4r1Code.hash().toString('hex'), readKey: afterSeqnoAndWalletId },
  { version: 'v4r2', codeHash: codeHashOf(WalletContractV4), readKey: afterSeqnoAndWalletId },
  { version: 'v5beta', codeHash: codeHashOf(WalletContractV5Beta), readKey: v5Beta },
  { version: 'v5r1', codeHash: codeHashOf(WalletContractV5R1), readKey: v5 },
];

/**
 * Code hash of the WalletTg trampoline (the wallet built into Telegram). Its
 * signing key can rotate, so the key in StateInit may be stale and the current
 * one has to be read from the chain.
 */
export const WALLET_TG_TRAMPOLINE_CODE_HASH =
  '9149ae51c1e4689710cebf7830297b16acfbadb363a920a537893e7ffeeca768';

export function extractWalletPublicKey(
  stateInit: StateInit,
): { version: string; publicKey: Buffer } | null {
  if (!stateInit.code || !stateInit.data) return null;
  const codeHash = stateInit.code.hash().toString('hex');
  const wallet = KNOWN_WALLETS.find((known) => known.codeHash === codeHash);
  if (!wallet) return null;
  try {
    return { version: wallet.version, publicKey: wallet.readKey(stateInit.data.beginParse()) };
  } catch {
    return null;
  }
}
