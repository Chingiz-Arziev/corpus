// @ts-check
/**
 * `npm run seed` — fills the local catalog with demo listings so there is
 * something to look at. Run it while `npm run dev` is running.
 *
 * It works through the public API, the same way the Mini App does: signs in,
 * creates listings, uploads real (generated) files, submits them and approves
 * them as the administrator. Nothing is written to the database directly.
 *
 * Local development only: it refuses to run with a real bot token, so demo
 * listings can never appear on a live marketplace. Safe to run twice — listings
 * that already exist are skipped.
 */
import { DEV_USERS, loadDevEnv, signLaunchData } from './dev-env.mjs';

let env;
try {
  env = loadDevEnv();
} catch (error) {
  console.error(String(error instanceof Error ? error.message : error));
  process.exit(1);
}
if (!env.adminId) {
  console.error('ADMIN_TELEGRAM_IDS is empty in apps/api/.env: nobody could approve the listings.');
  process.exit(1);
}
const api = `${env.apiUrl}/api/v1`;

/* ───────────────────────── API helpers ───────────────────────── */

/**
 * @param {string} route
 * @param {{ method?: string, token?: string, body?: unknown }} [options]
 */
async function call(route, { method = 'GET', token, body } = {}) {
  const response = await fetch(`${api}${route}`, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${route} → ${response.status} ${text}`);
  return text ? JSON.parse(text) : null;
}

/** @param {{ id: number, first_name: string }} user */
async function signIn(user) {
  const session = await call('/auth/telegram', {
    method: 'POST',
    body: { initData: signLaunchData(user, env.token) },
  });
  return /** @type {string} */ (session.accessToken);
}

/**
 * @param {string} token @param {string} datasetId @param {'data' | 'sample'} kind
 * @param {string} fileName @param {Buffer} bytes
 */
async function upload(token, datasetId, kind, fileName, bytes) {
  const ticket = await call(`/datasets/${datasetId}/files`, {
    method: 'POST',
    token,
    body: { kind, fileName, sizeBytes: bytes.length },
  });
  const put = await fetch(ticket.upload.url, {
    method: ticket.upload.method,
    headers: ticket.upload.headers,
    body: new Uint8Array(bytes),
  });
  if (!put.ok) throw new Error(`Upload of ${fileName} failed: ${put.status} ${await put.text()}`);
  await call(`/datasets/${datasetId}/files/${ticket.file.id}/complete`, { method: 'POST', token });
}

/* ───────────────────────── generated data ───────────────────────── */

/** Small deterministic generator, so every run produces the same files. */
function random(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const csv = (/** @type {Array<Array<string | number>>} */ rows) =>
  Buffer.from(`${rows.map((row) => row.join(',')).join('\n')}\n`, 'utf8');
const jsonl = (/** @type {unknown[]} */ rows) =>
  Buffer.from(`${rows.map((row) => JSON.stringify(row)).join('\n')}\n`, 'utf8');

function numberWords() {
  const ky = {
    ones: ['', 'бир', 'эки', 'үч', 'төрт', 'беш', 'алты', 'жети', 'сегиз', 'тогуз'],
    tens: ['', 'он', 'жыйырма', 'отуз', 'кырк', 'элүү', 'алтымыш', 'жетимиш', 'сексен', 'токсон'],
  };
  const en = {
    small: ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven',
      'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'],
    tens: ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'],
  };
  const ru = {
    small: ['', 'один', 'два', 'три', 'четыре', 'пять', 'шесть', 'семь', 'восемь', 'девять', 'десять',
      'одиннадцать', 'двенадцать', 'тринадцать', 'четырнадцать', 'пятнадцать', 'шестнадцать',
      'семнадцать', 'восемнадцать', 'девятнадцать'],
    tens: ['', '', 'двадцать', 'тридцать', 'сорок', 'пятьдесят', 'шестьдесят', 'семьдесят',
      'восемьдесят', 'девяносто'],
    hundreds: ['', 'сто', 'двести', 'триста', 'четыреста', 'пятьсот', 'шестьсот', 'семьсот',
      'восемьсот', 'девятьсот'],
  };
  const join = (/** @type {string[]} */ parts) => parts.filter(Boolean).join(' ');
  const rows = [['number', 'kyrgyz', 'english', 'russian']];
  for (let n = 1; n <= 999; n += 1) {
    const h = Math.floor(n / 100);
    const rest = n % 100;
    const t = Math.floor(rest / 10);
    const o = rest % 10;
    const kyrgyz = join([h > 1 ? ky.ones[h] : '', h > 0 ? 'жүз' : '', ky.tens[t], ky.ones[o]]);
    const englishRest = rest < 20 ? en.small[rest] : [en.tens[t], en.small[o]].filter(Boolean).join('-');
    const english = join([h > 0 ? `${en.small[h]} hundred` : '', englishRest]);
    const russian = join([ru.hundreds[h], rest < 20 ? ru.small[rest] : join([ru.tens[t], ru.small[o]])]);
    rows.push([String(n), kyrgyz, english, russian]);
  }
  return rows;
}

function arithmeticProblems(count) {
  const next = random(11);
  const int = (/** @type {number} */ min, /** @type {number} */ max) => min + Math.floor(next() * (max - min + 1));
  const items = ['apples', 'notebooks', 'tickets', 'bricks', 'coins', 'stickers', 'bottles', 'seeds'];
  const names = ['Aida', 'Marat', 'Lena', 'Omar', 'Sofia', 'Daniel', 'Mira', 'Arman'];
  const rows = [];
  for (let i = 0; i < count; i += 1) {
    const name = names[int(0, names.length - 1)];
    const item = items[int(0, items.length - 1)];
    const kind = int(0, 3);
    if (kind === 0) {
      const a = int(3, 90);
      const b = int(2, 60);
      rows.push({ id: i + 1, operation: 'addition', question: `${name} has ${a} ${item} and gets ${b} more. How many ${item} does ${name} have now?`, answer: a + b });
    } else if (kind === 1) {
      const a = int(20, 150);
      const b = int(2, a - 1);
      rows.push({ id: i + 1, operation: 'subtraction', question: `${name} had ${a} ${item} and gave away ${b}. How many ${item} are left?`, answer: a - b });
    } else if (kind === 2) {
      const a = int(2, 12);
      const b = int(2, 15);
      rows.push({ id: i + 1, operation: 'multiplication', question: `There are ${a} boxes with ${b} ${item} in each. How many ${item} are there in total?`, answer: a * b });
    } else {
      const b = int(2, 12);
      const answer = int(2, 20);
      rows.push({ id: i + 1, operation: 'division', question: `${name} shares ${b * answer} ${item} equally among ${b} friends. How many ${item} does each friend get?`, answer });
    }
  }
  return rows;
}

function retailTransactions(count) {
  const next = random(23);
  const pick = (/** @type {readonly string[]} */ list) => list[Math.floor(next() * list.length)];
  const stores = ['BISH-01', 'BISH-02', 'OSH-01', 'ALA-01', 'ALA-02', 'TAS-01'];
  const categories = /** @type {const} */ ([
    ['groceries', 1, 25], ['household', 2, 60], ['electronics', 20, 900], ['clothing', 8, 150], ['toys', 4, 80],
  ]);
  const rows = [['order_id', 'date', 'store', 'category', 'quantity', 'unit_price', 'total']];
  const start = Date.UTC(2025, 0, 1);
  for (let i = 0; i < count; i += 1) {
    const [category, low, high] = categories[Math.floor(next() * categories.length)];
    const quantity = 1 + Math.floor(next() * 5);
    const unitPrice = Math.round((low + next() * (high - low)) * 100) / 100;
    const date = new Date(start + Math.floor(next() * 365) * 86_400_000).toISOString().slice(0, 10);
    rows.push([
      `T${String(i + 1).padStart(6, '0')}`, date, pick(stores), category, String(quantity),
      unitPrice.toFixed(2), (quantity * unitPrice).toFixed(2),
    ]);
  }
  return rows;
}

function calendar() {
  const rows = [['date', 'weekday', 'iso_week', 'day_of_year', 'quarter', 'is_weekend', 'is_leap_year']];
  const names = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  for (let time = Date.UTC(2000, 0, 1); time <= Date.UTC(2030, 11, 31); time += 86_400_000) {
    const date = new Date(time);
    const year = date.getUTCFullYear();
    const day = date.getUTCDay();
    const dayOfYear = Math.floor((time - Date.UTC(year, 0, 1)) / 86_400_000) + 1;
    // ISO 8601 week number: the week containing the year's first Thursday is week 1.
    const thursday = new Date(time + (4 - (day || 7)) * 86_400_000);
    const isoWeek = Math.ceil(((thursday.getTime() - Date.UTC(thursday.getUTCFullYear(), 0, 1)) / 86_400_000 + 1) / 7);
    const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    rows.push([
      date.toISOString().slice(0, 10), names[day], String(isoWeek), String(dayOfYear),
      String(Math.floor(date.getUTCMonth() / 3) + 1), String(day === 0 || day === 6), String(leap),
    ]);
  }
  return rows;
}

/** One WAV file (16 kHz, 16-bit mono) with a sequence of pure tones, and its manifest. */
function tones() {
  const sampleRate = 16_000;
  const seconds = 1;
  const notes = [['A2', 110], ['A3', 220], ['E4', 329.63], ['A4', 440], ['C5', 523.25], ['E5', 659.25], ['A5', 880]];
  const samples = Buffer.alloc(notes.length * sampleRate * seconds * 2);
  const manifest = [['start_s', 'end_s', 'note', 'frequency_hz']];
  notes.forEach(([note, frequency], index) => {
    for (let i = 0; i < sampleRate * seconds; i += 1) {
      // Short fade in and out, so the tones do not click.
      const edge = Math.min(1, i / 400, (sampleRate * seconds - i) / 400);
      const value = Math.sin((2 * Math.PI * Number(frequency) * i) / sampleRate) * 0.5 * edge;
      samples.writeInt16LE(Math.round(value * 32767), (index * sampleRate * seconds + i) * 2);
    }
    manifest.push([String(index * seconds), String((index + 1) * seconds), String(note), String(frequency)]);
  });
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + samples.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(samples.length, 40);
  return { wav: Buffer.concat([header, samples]), manifest };
}

/* ───────────────────────── listings ───────────────────────── */

const NOTE = 'Demo listing created by the development seed script; the data is generated.';
const words = numberWords();
const problems = arithmeticProblems(5000);
const transactions = retailTransactions(20_000);
const dates = calendar();
const audio = tones();

/**
 * @type {Array<{ seller: keyof typeof DEV_USERS, stopAt?: 'draft' | 'pending_review', listing: Record<string, unknown>,
 *   data?: [string, Buffer], sample?: [string, Buffer] }>}
 */
const LISTINGS = [
  {
    seller: 'seller',
    listing: {
      title: 'Number words 1–999: Kyrgyz, English, Russian',
      summary: 'Every number from 1 to 999 written out in three languages, aligned row by row',
      description: `A parallel list of cardinal numbers in Kyrgyz, English and Russian. Useful for text normalisation, TTS front-ends and small translation tests.\n\n${NOTE}`,
      modality: 'text', languages: ['ky', 'en', 'ru'], tags: ['parallel', 'numerals', 'tts'],
      format: 'csv', license: 'cc0', priceStars: 0, rowsCount: words.length - 1,
      containsPersonalData: false, rightsConfirmed: true,
    },
    data: ['number-words.csv', csv(words)],
    sample: ['number-words-sample.csv', csv(words.slice(0, 26))],
  },
  {
    seller: 'seller',
    listing: {
      title: 'Arithmetic word problems with answers',
      summary: 'Five thousand short word problems on the four basic operations, with numeric answers',
      description: `Template-generated word problems for evaluating and fine-tuning small language models on basic arithmetic. Each row has the question, the operation and the integer answer.\n\n${NOTE}`,
      modality: 'text', languages: ['en'], tags: ['math', 'qa', 'evaluation'],
      format: 'jsonl', license: 'ai_training', priceStars: 150, rowsCount: problems.length,
      containsPersonalData: false, rightsConfirmed: true,
    },
    data: ['arithmetic.jsonl', jsonl(problems)],
    sample: ['arithmetic-sample.jsonl', jsonl(problems.slice(0, 20))],
  },
  {
    seller: 'seller2',
    listing: {
      title: 'Synthetic retail transactions, 2025',
      summary: 'Twenty thousand point-of-sale rows across six stores and five product categories',
      description: `A fully synthetic transaction log for practising forecasting, anomaly detection and SQL. No real customers or stores are involved. Columns: order id, date, store, category, quantity, unit price, total.\n\n${NOTE}`,
      modality: 'tabular', languages: [], tags: ['retail', 'time-series', 'synthetic'],
      format: 'csv', license: 'cc_by', priceStars: 400, rowsCount: transactions.length - 1,
      containsPersonalData: false, rightsConfirmed: true,
    },
    data: ['transactions-2025.csv', csv(transactions)],
    sample: ['transactions-sample.csv', csv(transactions.slice(0, 31))],
  },
  {
    seller: 'seller2',
    listing: {
      title: 'Calendar features 2000–2030',
      summary: 'One row per day with weekday, ISO week, day of year, quarter and weekend flags',
      description: `A date dimension table for feature engineering and joins: every day from 1 January 2000 to 31 December 2030 with the usual calendar attributes precomputed.\n\n${NOTE}`,
      modality: 'tabular', languages: [], tags: ['calendar', 'features'],
      format: 'csv', license: 'cc0', priceStars: 50, rowsCount: dates.length - 1,
      containsPersonalData: false, rightsConfirmed: true,
    },
    data: ['calendar-2000-2030.csv', csv(dates)],
    sample: ['calendar-sample.csv', csv(dates.slice(0, 32))],
  },
  {
    seller: 'seller',
    listing: {
      title: 'Reference tones A2–A5 (WAV)',
      summary: 'Seven one-second pure tones in one 16 kHz mono file, with a timing manifest',
      description: `Clean sine tones for testing audio pipelines: resampling, pitch detection, loudness normalisation. The manifest lists the start, end, note name and frequency of every tone.\n\n${NOTE}`,
      modality: 'audio', languages: [], tags: ['audio', 'test-signal'],
      format: 'wav', license: 'cc0', priceStars: 100,
      containsPersonalData: false, rightsConfirmed: true,
    },
    data: ['reference-tones.wav', audio.wav],
    sample: ['tones-manifest.csv', csv(audio.manifest)],
  },
  {
    seller: 'seller2',
    stopAt: 'pending_review',
    listing: {
      title: 'Arithmetic word problems: hard set',
      summary: 'Two thousand additional problems, waiting for moderation in this demo',
      description: `A second batch of generated word problems, left in the review queue so the moderation screen has something to show.\n\n${NOTE}`,
      modality: 'text', languages: ['en'], tags: ['math', 'qa'],
      format: 'jsonl', license: 'research_only', priceStars: 200, rowsCount: 2000,
      containsPersonalData: false, rightsConfirmed: true,
    },
    data: ['arithmetic-hard.jsonl', jsonl(arithmeticProblems(2000))],
    sample: ['arithmetic-hard-sample.jsonl', jsonl(arithmeticProblems(20))],
  },
  {
    seller: 'seller',
    stopAt: 'draft',
    listing: { title: 'Customer support dialogues', modality: 'text', languages: ['ru'], priceStars: 900 },
  },
];

/* ───────────────────────── run ───────────────────────── */

try {
  await call('/health');
} catch {
  console.error(`The API is not reachable at ${api}. Start it with \`npm run dev\` and run the seed again.`);
  process.exit(1);
}

const adminToken = await signIn({ id: env.adminId, first_name: 'Admin', username: 'corpus_admin' });
/** @type {Record<string, string>} */
const tokens = {};
let created = 0;

for (const entry of LISTINGS) {
  const token = (tokens[entry.seller] ??= await signIn(DEV_USERS[entry.seller]));
  const title = String(entry.listing.title);
  const mine = /** @type {Array<{ title: string }>} */ (await call('/me/datasets', { token }));
  if (mine.some((dataset) => dataset.title === title)) {
    console.log(`[seed] exists   ${title}`);
    continue;
  }

  const dataset = await call('/datasets', { method: 'POST', token, body: entry.listing });
  if (entry.data) await upload(token, dataset.id, 'data', ...entry.data);
  if (entry.sample) await upload(token, dataset.id, 'sample', ...entry.sample);
  if (entry.stopAt !== 'draft') {
    await call(`/datasets/${dataset.id}/submit`, { method: 'POST', token });
    if (entry.stopAt !== 'pending_review') {
      await call(`/admin/datasets/${dataset.id}/approve`, { method: 'POST', token: adminToken });
    }
  }
  created += 1;
  console.log(`[seed] ${(entry.stopAt ?? 'published').padEnd(8)} ${title}`);
}

// One free dataset in the buyer's library, so the Purchases screen is not empty.
const buyerToken = await signIn(DEV_USERS.buyer);
const free = await call('/datasets?free=true&limit=1');
if (free.items[0]) {
  const owned = /** @type {Array<{ dataset: { id: string } }>} */ (await call('/me/purchases', { token: buyerToken }));
  if (!owned.some((purchase) => purchase.dataset.id === free.items[0].id)) {
    await call('/orders', { method: 'POST', token: buyerToken, body: { datasetId: free.items[0].id } });
    console.log(`[seed] buyer claimed the free dataset “${free.items[0].title}”`);
  }
}

console.log(`[seed] done: ${created} listing(s) created. Sign in with \`npm run dev:link\`.`);
