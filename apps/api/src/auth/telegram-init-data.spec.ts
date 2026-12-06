import { createHmac } from 'node:crypto';
import { InitDataError, signInitData, verifyInitData } from './telegram-init-data.js';

const TOKEN = '1234567890:AAEhBOweik6ad9r_QXMENQjcrGbqCr4K-bs';
const NOW = new Date('2026-12-06T12:00:00Z');
const options = { maxAgeSeconds: 3600, now: NOW };

const reasonOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    if (error instanceof InitDataError) return error.reason;
    throw error;
  }
  return 'accepted';
};

/** Launch data built by hand, following Telegram's description step by step. */
function byTheBook(fields: Record<string, string>, token = TOKEN): string {
  const dataCheckString = Object.keys(fields)
    .sort()
    .map((key) => `${key}=${fields[key]}`)
    .join('\n');
  const secretKey = createHmac('sha256', 'WebAppData').update(token).digest();
  const hash = createHmac('sha256', secretKey).update(dataCheckString).digest('hex');
  return new URLSearchParams({ ...fields, hash }).toString();
}

const authDate = String(Math.floor(NOW.getTime() / 1000) - 10);
const user = JSON.stringify({ id: 42, first_name: 'Aigul', username: 'aigul' });

describe('verifyInitData', () => {
  it('accepts data signed as Telegram documents, including fields it does not read', () => {
    const verified = verifyInitData(
      byTheBook({
        auth_date: authDate,
        user,
        query_id: 'AAHdF6IQAAAAAN0XohDhrOrc',
        chat_instance: '-3788475317572404878',
        chat_type: 'private',
        signature: 'ed25519-signature-for-third-parties',
        start_param: 'ref_abc',
      }),
      TOKEN,
      options,
    );
    expect(verified.user).toMatchObject({ id: 42, first_name: 'Aigul', username: 'aigul' });
    expect(verified.startParam).toBe('ref_abc');
    expect(verified.authDate.toISOString()).toBe('2026-12-06T11:59:50.000Z');
  });

  it('handles values that need URL encoding', () => {
    const withSymbols = JSON.stringify({ id: 42, first_name: 'Айгүл & Co = "x"', last_name: '+1' });
    const verified = verifyInitData(byTheBook({ auth_date: authDate, user: withSymbols }), TOKEN, options);
    expect(verified.user.first_name).toBe('Айгүл & Co = "x"');
    expect(verified.user.last_name).toBe('+1');
  });

  it('agrees with the signer used by the tests and the dev link', () => {
    const initData = signInitData({ user: { id: 7, first_name: 'T' }, authDate: NOW }, TOKEN);
    expect(verifyInitData(initData, TOKEN, options).user.id).toBe(7);
  });

  it('rejects another bot\'s signature', () => {
    const initData = byTheBook({ auth_date: authDate, user }, '999:another-bot-token');
    expect(reasonOf(() => verifyInitData(initData, TOKEN, options))).toBe('bad_signature');
  });

  it('rejects a repeated field', () => {
    const initData = `${byTheBook({ auth_date: authDate, user })}&user=${encodeURIComponent(
      JSON.stringify({ id: 1, first_name: 'Mallory' }),
    )}`;
    expect(reasonOf(() => verifyInitData(initData, TOKEN, options))).toBe('malformed');
  });

  it('rejects a hash that is not 64 hex characters', () => {
    const params = new URLSearchParams(byTheBook({ auth_date: authDate, user }));
    params.set('hash', 'abc');
    expect(reasonOf(() => verifyInitData(params.toString(), TOKEN, options))).toBe('missing_hash');
  });

  it('rejects data past its age limit and data from the future', () => {
    const now = Math.floor(NOW.getTime() / 1000);
    const old = byTheBook({ auth_date: String(now - 3601), user });
    const future = byTheBook({ auth_date: String(now + 301), user });
    const edge = byTheBook({ auth_date: String(now - 3600), user });
    expect(reasonOf(() => verifyInitData(old, TOKEN, options))).toBe('expired');
    expect(reasonOf(() => verifyInitData(future, TOKEN, options))).toBe('from_the_future');
    expect(reasonOf(() => verifyInitData(edge, TOKEN, options))).toBe('accepted');
  });

  it('rejects correctly signed data without a usable user', () => {
    expect(reasonOf(() => verifyInitData(byTheBook({ auth_date: authDate }), TOKEN, options))).toBe(
      'missing_user',
    );
    expect(
      reasonOf(() =>
        verifyInitData(byTheBook({ auth_date: authDate, user: '{"id":"42"}' }), TOKEN, options),
      ),
    ).toBe('missing_user');
    expect(
      reasonOf(() =>
        verifyInitData(
          byTheBook({ auth_date: authDate, user: '{"id":42,"first_name":"B","is_bot":true}' }),
          TOKEN,
          options,
        ),
      ),
    ).toBe('bot_user');
  });

  it('rejects signed data without auth_date', () => {
    expect(reasonOf(() => verifyInitData(byTheBook({ user }), TOKEN, options))).toBe(
      'missing_auth_date',
    );
  });
});
