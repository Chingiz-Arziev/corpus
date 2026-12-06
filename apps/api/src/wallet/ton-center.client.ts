import { Inject, Injectable } from '@nestjs/common';
import type { Address } from '@ton/core';
import { z } from 'zod';
import { type FetchLike, HTTP_FETCH } from '../common/http.js';
import { AppConfig } from '../config/app-config.js';
import { type OnChainKeyResolver, TonProofError } from './ton-proof.js';

const BASE_URLS = {
  mainnet: 'https://toncenter.com/api/v3',
  testnet: 'https://testnet.toncenter.com/api/v3',
} as const;

const accountStatesSchema = z.object({
  accounts: z.array(
    z.object({
      status: z.string(),
      /** Base64; absent for accounts without code. */
      code_hash: z.string().nullish(),
    }),
  ),
});

const runGetMethodSchema = z.object({
  exit_code: z.number(),
  stack: z.array(z.object({ type: z.string(), value: z.unknown() })),
});

/**
 * Minimal client for TON Center API v3, the indexed HTTP API recommended in the
 * TON docs (https://docs.ton.org/api/overview). Works without a key at 1 request
 * per second; set TONCENTER_API_KEY for more.
 */
@Injectable()
export class TonCenterClient implements OnChainKeyResolver {
  private readonly baseUrl: string;

  constructor(
    private readonly config: AppConfig,
    @Inject(HTTP_FETCH) private readonly fetch: FetchLike,
  ) {
    this.baseUrl = BASE_URLS[config.ton.network];
  }

  private async request(path: string, init?: RequestInit): Promise<unknown> {
    const headers: Record<string, string> = { accept: 'application/json' };
    if (init?.body) headers['content-type'] = 'application/json';
    if (this.config.ton.toncenterApiKey) headers['x-api-key'] = this.config.ton.toncenterApiKey;

    const response = await this.fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers,
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`TON Center responded ${response.status} for ${path}`);
    return response.json();
  }

  async getAccount(address: Address): Promise<{ status: string; codeHash: string | null }> {
    const query = new URLSearchParams({ address: address.toRawString(), include_boc: 'false' });
    const body = accountStatesSchema.parse(await this.request(`/accountStates?${query.toString()}`));
    const account = body.accounts[0];
    if (!account) return { status: 'nonexist', codeHash: null };
    return {
      status: account.status,
      codeHash: account.code_hash ? Buffer.from(account.code_hash, 'base64').toString('hex') : null,
    };
  }

  async getPublicKeyOfActiveContract(address: Address, expectedCodeHash: string): Promise<Buffer> {
    const account = await this.getAccount(address);
    if (account.status !== 'active' || account.codeHash !== expectedCodeHash) {
      throw new TonProofError('wallet_not_active');
    }

    const body = runGetMethodSchema.parse(
      await this.request('/runGetMethod', {
        method: 'POST',
        body: JSON.stringify({
          address: address.toRawString(),
          method: 'get_public_key',
          stack: [],
        }),
      }),
    );
    const top = body.stack[0];
    if (body.exit_code !== 0 || top?.type !== 'num' || typeof top.value !== 'string') {
      throw new TonProofError('wallet_not_active');
    }
    const key = BigInt(top.value);
    if (key < 0n || key >= 1n << 256n) throw new TonProofError('wallet_not_active');
    return Buffer.from(key.toString(16).padStart(64, '0'), 'hex');
  }
}
