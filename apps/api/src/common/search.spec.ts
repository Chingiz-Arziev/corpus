import { likeLiteral } from './search.js';

const BACKSLASH = String.fromCharCode(92);

describe('likeLiteral', () => {
  it('leaves ordinary text alone', () => {
    expect(likeLiteral('speech corpus 2026')).toBe('speech corpus 2026');
    expect(likeLiteral('')).toBe('');
  });

  it('puts a backslash before each LIKE wildcard', () => {
    expect(likeLiteral('timur_ml')).toBe(`timur${BACKSLASH}_ml`);
    expect(likeLiteral('100%')).toBe(`100${BACKSLASH}%`);
    expect(likeLiteral('%_%')).toHaveLength(6);
  });

  it('doubles a backslash, so it cannot cancel the escaping that follows', () => {
    expect(likeLiteral(`a${BACKSLASH}%`)).toBe(`a${BACKSLASH}${BACKSLASH}${BACKSLASH}%`);
  });
});
