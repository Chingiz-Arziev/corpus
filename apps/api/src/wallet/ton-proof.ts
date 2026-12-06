import { createHash } from 'node:crypto';
import { TON_CHAIN_IDS, type TonNetwork, type WalletVerifyRequest } from '@corpus/shared';
import { Address, Cell, contractAddress, loadStateInit, type StateInit } from '@ton/core';
import { signVerify } from '@ton/crypto';
import { extractWalletPublicKey } from './wallet-keys.js';

/**
 * ton_proof verification, following the official guide step by step:
 * https://docs.ton.org/applications/ton-connect/how-to/ton-proof
 *
 *   message = "ton-proof-item-v2/" ++ workchain(int32 BE) ++ hash(32 bytes)
 *             ++ domainLength(uint32 LE) ++ domain ++ timestamp(uint64 LE) ++ payload
 *   digest  = sha256(0xffff ++ "ton-connect" ++ sha256(message))
 *
 * The payload (nonce) is checked and consumed by the caller, which owns the
 * database; everything else is checked here.
 */

export type TonProofFailure =
  | 'wrong_network'
  | 'bad_state_init'
  | 'address_mismatch'
  | 'unsupported_wallet'
  | 'wallet_not_active'
  | 'public_key_mismatch'
  | 'wrong_domain'
  | 'bad_domain_length'
  | 'expired'
  | 'bad_signature';

export class TonProofError extends Error {
  constructor(readonly reason: TonProofFailure) {
    super(`ton_proof rejected: ${reason}`);
    this.name = 'TonProofError';
  }
}

/** Reads the current signing key of a deployed contract whose code is trusted. */
export interface OnChainKeyResolver {
  /**
   * Must fail with `wallet_not_active` unless the account is active and its code
   * hash equals `expectedCodeHash`; only then may it call `get_public_key`.
   */
  getPublicKeyOfActiveContract(address: Address, expectedCodeHash: string): Promise<Buffer>;
}

export interface TonProofExpectation {
  network: TonNetwork;
  /** The Mini App's host, as wallets see it. */
  domain: string;
  maxAgeSeconds: number;
  now?: Date;
  /**
   * Contracts whose signing key lives on-chain rather than in StateInit, named by
   * code hash, and the resolver that reads it. A code hash belongs here only
   * after its `get_public_key` has been reviewed.
   */
  onChain?: { codeHashes: ReadonlySet<string>; resolver: OnChainKeyResolver };
}

export interface VerifiedWallet {
  /** Raw form, "workchain:hex", lowercase. */
  rawAddress: string;
  publicKey: Buffer;
  walletVersion: string;
}

const sha256 = (data: Buffer) => createHash('sha256').update(data).digest();

export function tonProofDigest(input: {
  address: Address;
  domain: string;
  timestamp: number;
  payload: string;
}): Buffer {
  const workchain = Buffer.alloc(4);
  workchain.writeInt32BE(input.address.workChain, 0);

  const domain = Buffer.from(input.domain, 'utf8');
  const domainLength = Buffer.alloc(4);
  domainLength.writeUInt32LE(domain.length, 0);

  const timestamp = Buffer.alloc(8);
  timestamp.writeBigUInt64LE(BigInt(input.timestamp), 0);

  const message = Buffer.concat([
    Buffer.from('ton-proof-item-v2/', 'utf8'),
    workchain,
    input.address.hash,
    domainLength,
    domain,
    timestamp,
    Buffer.from(input.payload, 'utf8'),
  ]);

  return sha256(
    Buffer.concat([Buffer.from([0xff, 0xff]), Buffer.from('ton-connect', 'utf8'), sha256(message)]),
  );
}

export async function verifyTonProof(
  input: WalletVerifyRequest,
  expected: TonProofExpectation,
): Promise<VerifiedWallet> {
  // The signature does not bind the network, so the application must check it.
  if (input.chain !== TON_CHAIN_IDS[expected.network]) throw new TonProofError('wrong_network');

  let stateInit: StateInit;
  let claimed: Address;
  try {
    stateInit = loadStateInit(Cell.fromBase64(input.walletStateInit).beginParse());
    claimed = Address.parseRaw(input.address);
  } catch {
    throw new TonProofError('bad_state_init');
  }

  // The address is derived from the code and data, independently of any key.
  const derived = contractAddress(claimed.workChain, stateInit);
  if (!derived.equals(claimed)) throw new TonProofError('address_mismatch');

  const codeHash = stateInit.code?.hash().toString('hex');
  let publicKey: Buffer;
  let walletVersion: string;
  if (codeHash && expected.onChain?.codeHashes.has(codeHash)) {
    publicKey = await expected.onChain.resolver.getPublicKeyOfActiveContract(derived, codeHash);
    walletVersion = 'on-chain-key';
  } else {
    const known = extractWalletPublicKey(stateInit);
    if (!known) throw new TonProofError('unsupported_wallet');
    publicKey = known.publicKey;
    walletVersion = known.version;
  }
  if (publicKey.length !== 32) throw new TonProofError('unsupported_wallet');

  // The key the wallet reports is never trusted on its own; it only has to agree.
  if (input.publicKey !== undefined && !publicKey.equals(Buffer.from(input.publicKey, 'hex'))) {
    throw new TonProofError('public_key_mismatch');
  }

  if (input.proof.domain.value !== expected.domain) throw new TonProofError('wrong_domain');
  if (input.proof.domain.lengthBytes !== Buffer.byteLength(input.proof.domain.value, 'utf8')) {
    throw new TonProofError('bad_domain_length');
  }

  const timestamp = Number(input.proof.timestamp);
  const nowSeconds = Math.floor((expected.now ?? new Date()).getTime() / 1000);
  if (!Number.isSafeInteger(timestamp) || Math.abs(nowSeconds - timestamp) > expected.maxAgeSeconds) {
    throw new TonProofError('expired');
  }

  const signature = Buffer.from(input.proof.signature, 'base64');
  const digest = tonProofDigest({
    address: derived,
    domain: input.proof.domain.value,
    timestamp,
    payload: input.proof.payload,
  });
  if (signature.length !== 64 || !signVerify(digest, signature, publicKey)) {
    throw new TonProofError('bad_signature');
  }

  return { rawAddress: derived.toRawString(), publicKey, walletVersion };
}
