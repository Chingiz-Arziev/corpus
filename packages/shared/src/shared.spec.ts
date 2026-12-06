import { describe, expect, it } from 'vitest';
import {
  catalogQuerySchema,
  datasetDraftSchema,
  datasetSubmissionSchema,
  fileUploadRequestSchema,
  splitSale,
  walletVerifyRequestSchema,
} from './index.js';

describe('splitSale', () => {
  it('rounds the fee down and gives the seller the remainder', () => {
    expect(splitSale(999, 1000)).toEqual({ grossStars: 999, feeStars: 99, netStars: 900 });
  });

  it('charges no fee when the price is too small to split', () => {
    expect(splitSale(1, 1000)).toEqual({ grossStars: 1, feeStars: 0, netStars: 1 });
  });

  it('always adds up to the price', () => {
    for (const price of [0, 1, 7, 10, 333, 10_000]) {
      for (const bps of [0, 1, 250, 1000, 3333, 10_000]) {
        const { feeStars, netStars } = splitSale(price, bps);
        expect(feeStars + netStars).toBe(price);
        expect(feeStars).toBeGreaterThanOrEqual(0);
        expect(netStars).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it('rejects fractional and negative amounts', () => {
    expect(() => splitSale(1.5, 1000)).toThrow(RangeError);
    expect(() => splitSale(-1, 1000)).toThrow(RangeError);
    expect(() => splitSale(10, 10_001)).toThrow(RangeError);
  });
});

describe('datasetDraftSchema', () => {
  it('accepts a title-only draft', () => {
    expect(datasetDraftSchema.parse({ title: 'Kyrgyz speech' })).toEqual({
      title: 'Kyrgyz speech',
    });
  });

  it('normalises language codes and tags and drops duplicates', () => {
    const parsed = datasetDraftSchema.parse({
      title: 'Kyrgyz speech',
      languages: ['KY', 'ky', 'ru'],
      tags: ['ASR', 'asr', 'call centre'],
    });
    expect(parsed.languages).toEqual(['ky', 'ru']);
    expect(parsed.tags).toEqual(['asr', 'call centre']);
  });

  it('rejects a fractional price', () => {
    expect(datasetDraftSchema.safeParse({ title: 'Kyrgyz speech', priceStars: 1.5 }).success).toBe(
      false,
    );
  });
});

describe('datasetSubmissionSchema', () => {
  const complete = {
    title: 'Kyrgyz speech',
    summary: 'Read speech from 120 speakers',
    description: 'Forty hours of read Kyrgyz speech recorded on phones, with transcripts.',
    modality: 'audio',
    languages: ['ky'],
    format: 'wav + jsonl',
    license: 'ai_training',
    rightsConfirmed: true,
  };

  it('accepts a complete listing', () => {
    expect(datasetSubmissionSchema.safeParse(complete).success).toBe(true);
  });

  it('requires the rights confirmation', () => {
    expect(datasetSubmissionSchema.safeParse({ ...complete, rightsConfirmed: false }).success).toBe(
      false,
    );
  });
});

describe('catalogQuerySchema', () => {
  it('applies defaults and coerces query strings', () => {
    expect(catalogQuerySchema.parse({ limit: '10', free: 'true' })).toEqual({
      limit: 10,
      free: true,
      sort: 'newest',
    });
  });

  it('caps the page size', () => {
    expect(catalogQuerySchema.safeParse({ limit: '500' }).success).toBe(false);
  });
});

describe('fileUploadRequestSchema', () => {
  it('rejects path separators in file names', () => {
    for (const fileName of ['../secret.csv', 'a/b.csv', 'a\\b.csv']) {
      expect(
        fileUploadRequestSchema.safeParse({ kind: 'data', fileName, sizeBytes: 10 }).success,
      ).toBe(false);
    }
  });

  it('defaults the content type', () => {
    expect(
      fileUploadRequestSchema.parse({ kind: 'data', fileName: 'data.zip', sizeBytes: 10 })
        .contentType,
    ).toBe('application/octet-stream');
  });
});

describe('walletVerifyRequestSchema', () => {
  const base = {
    address: `0:${'ab'.repeat(32)}`,
    chain: '-239',
    walletStateInit: 'te6cc',
    proof: {
      timestamp: 1_800_000_000,
      domain: { lengthBytes: 10, value: 'corpus.app' },
      payload: 'nonce',
      signature: 'c2ln',
    },
  };

  it('accepts the timestamp as a number or a decimal string', () => {
    expect(walletVerifyRequestSchema.safeParse(base).success).toBe(true);
    expect(
      walletVerifyRequestSchema.safeParse({
        ...base,
        proof: { ...base.proof, timestamp: '1800000000' },
      }).success,
    ).toBe(true);
  });

  it('rejects a user-friendly address where a raw one is required', () => {
    expect(
      walletVerifyRequestSchema.safeParse({ ...base, address: 'UQAbc...' }).success,
    ).toBe(false);
  });
});
