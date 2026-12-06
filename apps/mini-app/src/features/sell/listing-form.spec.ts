import type { DatasetDetail, DatasetFile } from '@corpus/shared';
import { describe, expect, it } from 'vitest';
import { checklist, formFrom, invalidFields, type ListingForm, toPayload } from './listing-form';

const MAX_PRICE = 10_000;

const file = (kind: DatasetFile['kind'], status: DatasetFile['status']): DatasetFile => ({
  id: '01900000-0000-7000-8000-00000000000f',
  kind,
  fileName: `${kind}.jsonl`,
  sizeBytes: 2048,
  contentType: 'application/octet-stream',
  sha256: null,
  status,
  preview: null,
});

const dataset = (overrides: Partial<DatasetDetail> = {}): DatasetDetail => ({
  id: '01900000-0000-7000-8000-000000000001',
  title: 'Support dialogues',
  summary: 'Two thousand annotated support conversations',
  description: 'Collected from our own help desk with consent; each turn has an intent label.',
  modality: 'text',
  languages: ['en', 'ru'],
  tags: ['dialogue', 'support'],
  format: 'jsonl',
  license: 'ai_training',
  licenseNotes: '',
  priceStars: 500,
  salesCount: 0,
  rowsCount: 2000,
  sizeBytes: 2048,
  status: 'draft',
  publishedAt: null,
  seller: { id: '01900000-0000-7000-8000-000000000002', displayName: 'Aigul', username: null },
  containsPersonalData: false,
  rightsConfirmed: true,
  rejectionReason: null,
  dataFile: file('data', 'ready'),
  sampleFile: file('sample', 'ready'),
  access: { isSeller: true, purchased: false, canDownload: true },
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
  ...overrides,
});

const form = (overrides: Partial<ListingForm> = {}): ListingForm => ({
  ...formFrom(dataset()),
  ...overrides,
});

const done = (items: Array<{ key: string; done: boolean }>) =>
  Object.fromEntries(items.map((item) => [item.key, item.done]));

describe('formFrom', () => {
  it('shows lists and numbers as editable text', () => {
    expect(formFrom(dataset())).toMatchObject({
      languages: 'en, ru',
      tags: 'dialogue, support',
      rowsCount: '2000',
      priceStars: '500',
    });
    expect(formFrom(dataset({ rowsCount: null })).rowsCount).toBe('');
  });
});

describe('toPayload', () => {
  it('trims text and splits lists however the seller typed them', () => {
    const payload = toPayload(
      form({
        title: '  Support dialogues  ',
        languages: 'EN; ru  ky,',
        tags: ' Speech , call centre,, ',
        rowsCount: ' 1500 ',
        priceStars: ' 250 ',
      }),
    );

    expect(payload).toMatchObject({
      title: 'Support dialogues',
      languages: ['en', 'ru', 'ky'],
      tags: ['speech', 'call centre'],
      rowsCount: 1500,
      priceStars: 250,
    });
  });

  it('treats an empty price as free and an empty row count as unknown', () => {
    expect(toPayload(form({ priceStars: '', rowsCount: '' }))).toMatchObject({
      priceStars: 0,
      rowsCount: null,
    });
  });

  it('round-trips an unchanged listing', () => {
    const original = dataset();
    expect(toPayload(formFrom(original))).toEqual({
      title: original.title,
      summary: original.summary,
      description: original.description,
      modality: original.modality,
      languages: original.languages,
      tags: original.tags,
      format: original.format,
      rowsCount: original.rowsCount,
      license: original.license,
      licenseNotes: original.licenseNotes,
      priceStars: original.priceStars,
      containsPersonalData: original.containsPersonalData,
      rightsConfirmed: original.rightsConfirmed,
    });
  });
});

describe('invalidFields', () => {
  it('accepts a complete listing', () => {
    expect([...invalidFields(form(), MAX_PRICE)]).toEqual([]);
  });

  it.each(['12.5', '-3', '1e3', 'ten', '0x10'])('refuses the price "%s"', (priceStars) => {
    expect(invalidFields(form({ priceStars }), MAX_PRICE).has('priceStars')).toBe(true);
  });

  it('refuses a price above the marketplace limit', () => {
    expect(invalidFields(form({ priceStars: '10000' }), MAX_PRICE).has('priceStars')).toBe(false);
    expect(invalidFields(form({ priceStars: '10001' }), MAX_PRICE).has('priceStars')).toBe(true);
  });

  it('points at the field that is wrong', () => {
    expect([...invalidFields(form({ languages: 'english' }), MAX_PRICE)]).toEqual(['languages']);
    expect([...invalidFields(form({ rowsCount: 'many' }), MAX_PRICE)]).toEqual(['rowsCount']);
  });
});

describe('checklist', () => {
  it('is complete for a finished paid listing', () => {
    const items = checklist(form(), dataset(), MAX_PRICE);
    expect(items.every((item) => item.done)).toBe(true);
    expect(items.map((item) => item.key)).toContain('sampleFile');
  });

  it('asks a paid listing for a sample, and a free one not', () => {
    const withoutSample = dataset({ sampleFile: null });

    expect(done(checklist(form({ priceStars: '500' }), withoutSample, MAX_PRICE))).toMatchObject({
      sampleFile: false,
    });
    expect(done(checklist(form({ priceStars: '0' }), withoutSample, MAX_PRICE))).not.toHaveProperty(
      'sampleFile',
    );
  });

  it('does not count a file that is still uploading', () => {
    const uploading = dataset({ dataFile: file('data', 'pending') });
    expect(done(checklist(form(), uploading, MAX_PRICE))).toMatchObject({ dataFile: false });
  });

  it('lists what a fresh draft is missing', () => {
    const empty = form({ summary: '', description: 'Too short', format: '', rightsConfirmed: false });
    const state = done(checklist(empty, dataset({ dataFile: null, sampleFile: null }), MAX_PRICE));

    expect(state).toMatchObject({
      title: true,
      summary: false,
      description: false,
      format: false,
      dataFile: false,
      rightsConfirmed: false,
    });
  });

  it('mentions the price and languages only when they are wrong', () => {
    expect(done(checklist(form(), dataset(), MAX_PRICE))).not.toHaveProperty('priceStars');
    expect(done(checklist(form(), dataset(), MAX_PRICE))).not.toHaveProperty('languages');

    const broken = done(checklist(form({ priceStars: '99999', languages: 'english' }), dataset(), MAX_PRICE));
    expect(broken).toMatchObject({ priceStars: false, languages: false });
  });
});
