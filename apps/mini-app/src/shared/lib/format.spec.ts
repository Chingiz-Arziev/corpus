import { describe, expect, it } from 'vitest';
import {
  formatBytes,
  formatCompact,
  formatDate,
  formatStarsAsUsd,
  languageName,
  shortAddress,
} from './format';

// Intl separates a number from its unit with a no-break space.
const plain = (text: string) => text.replaceAll(String.fromCharCode(0xa0), ' ').replaceAll(String.fromCharCode(0x202f), ' ');

describe('formatBytes', () => {
  it('picks the unit that keeps the number short', () => {
    expect(plain(formatBytes(512, 'en'))).toBe('512 bytes');
    expect(plain(formatBytes(2048, 'en'))).toBe('2 kB');
    expect(plain(formatBytes(1_500_000, 'en'))).toBe('1.4 MB');
    expect(plain(formatBytes(25 * 1024 * 1024, 'en'))).toBe('25 MB');
    expect(plain(formatBytes(2 * 1024 ** 3, 'en'))).toBe('2 GB');
  });

  it('follows the language', () => {
    expect(plain(formatBytes(1_500_000, 'ru'))).toBe('1,4 МБ');
  });
});

describe('formatCompact', () => {
  it('shortens large counts', () => {
    expect(formatCompact(950, 'en')).toBe('950');
    expect(formatCompact(20_000, 'en')).toBe('20K');
    expect(formatCompact(11_323, 'en')).toBe('11.3K');
  });
});

describe('formatDate', () => {
  it('writes a short date in the language', () => {
    expect(formatDate('2026-12-06T09:00:00.000Z', 'en')).toBe('Dec 6, 2026');
    expect(formatDate('2026-12-06T09:00:00.000Z', 'ru')).toMatch(/^6 дек\. 2026/);
  });
});

describe('formatStarsAsUsd', () => {
  it('uses the rate a developer receives per Star', () => {
    expect(formatStarsAsUsd(400, 'en')).toBe('$5.20');
    expect(formatStarsAsUsd(0, 'en')).toBe('$0.00');
  });
});

describe('shortAddress', () => {
  it('keeps both ends of a long address', () => {
    expect(shortAddress('UQAbcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHx9Fz')).toBe('UQAbc…Hx9Fz');
    expect(shortAddress('short')).toBe('short');
  });
});

describe('languageName', () => {
  it('names a language in the reader’s own', () => {
    expect(languageName('ky', 'en')).toBe('Kyrgyz');
    expect(languageName('en', 'ru')).toBe('английский');
  });

  it('falls back to the code when it means nothing', () => {
    expect(languageName('not a code', 'en')).toBe('NOT A CODE');
  });
});
