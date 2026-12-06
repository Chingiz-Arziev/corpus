import { PREVIEWABLE_EXTENSIONS, type SamplePreview } from '@corpus/shared';

/** How much of a sample file is read to build its preview. */
export const PREVIEW_READ_BYTES = 64 * 1024;

const MAX_ROWS = 20;
const MAX_COLUMNS = 12;
const MAX_CELL_CHARS = 160;
const MAX_TEXT_CHARS = 4000;
const MAX_TEXT_LINES = 40;

const clip = (value: string, max = MAX_CELL_CHARS) =>
  value.length > max ? `${value.slice(0, max - 1)}…` : value;

export function extensionOf(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  return dot < 0 ? '' : fileName.slice(dot + 1).toLowerCase();
}

/**
 * Splits delimited text into rows. Handles quoted fields, doubled quotes and line
 * breaks inside quotes; stops after `maxRows` rows.
 */
export function parseDelimited(text: string, delimiter: string, maxRows: number): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"' && field === '') {
      quoted = true;
    } else if (char === delimiter) {
      row.push(field);
      field = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i += 1;
      row.push(field);
      field = '';
      if (row.some((cell) => cell !== '')) rows.push(row);
      row = [];
      if (rows.length >= maxRows) return rows;
    } else {
      field += char;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    if (row.some((cell) => cell !== '')) rows.push(row);
  }
  return rows.slice(0, maxRows);
}

function tableFromObjects(records: Array<Record<string, unknown>>, truncated: boolean): SamplePreview {
  const allColumns: string[] = [];
  for (const record of records) {
    for (const key of Object.keys(record)) {
      if (!allColumns.includes(key)) allColumns.push(key);
    }
  }
  const columns = allColumns.slice(0, MAX_COLUMNS);
  return {
    kind: 'table',
    columns: columns.map((column) => clip(column, 60)),
    rows: records.slice(0, MAX_ROWS).map((record) =>
      columns.map((column) => {
        const value = record[column];
        if (value === undefined || value === null) return '';
        return clip(typeof value === 'string' ? value : JSON.stringify(value));
      }),
    ),
    truncated: truncated || records.length > MAX_ROWS || allColumns.length > MAX_COLUMNS,
  };
}

function textPreview(text: string, truncated: boolean): SamplePreview {
  const lines = text.split(/\r?\n/);
  const shown = lines.slice(0, MAX_TEXT_LINES).join('\n');
  return {
    kind: 'text',
    text: shown.length > MAX_TEXT_CHARS ? shown.slice(0, MAX_TEXT_CHARS) : shown,
    truncated: truncated || lines.length > MAX_TEXT_LINES || shown.length > MAX_TEXT_CHARS,
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Builds the inline preview shown on a dataset page from the beginning of its
 * sample file. Returns null when the format cannot be previewed.
 *
 * @param head     the first bytes of the file
 * @param complete whether `head` is the whole file
 */
export function buildSamplePreview(
  fileName: string,
  head: Buffer,
  complete: boolean,
): SamplePreview | null {
  const extension = extensionOf(fileName);
  if (!(PREVIEWABLE_EXTENSIONS as readonly string[]).includes(extension)) return null;
  if (head.includes(0)) return null; // binary content behind a text extension

  let text = new TextDecoder('utf-8').decode(head).replace(/^\uFEFF/, '');
  if (!complete) {
    // The cut may fall mid-line or mid-character; keep only whole lines.
    const lastBreak = text.lastIndexOf('\n');
    if (lastBreak > 0) text = text.slice(0, lastBreak);
  }
  if (text.trim() === '') return null;

  if (extension === 'csv' || extension === 'tsv') {
    const rows = parseDelimited(text, extension === 'tsv' ? '\t' : ',', MAX_ROWS + 2);
    const [header, ...body] = rows;
    if (!header) return null;
    const columns = header.slice(0, MAX_COLUMNS);
    return {
      kind: 'table',
      columns: columns.map((column) => clip(column, 60)),
      rows: body.slice(0, MAX_ROWS).map((row) => columns.map((_, index) => clip(row[index] ?? ''))),
      truncated: !complete || body.length > MAX_ROWS || header.length > MAX_COLUMNS,
    };
  }

  if (extension === 'jsonl') {
    const lines = text.split(/\r?\n/).filter((line) => line.trim() !== '');
    const records: Array<Record<string, unknown>> = [];
    for (const line of lines.slice(0, MAX_ROWS + 1)) {
      try {
        const value: unknown = JSON.parse(line);
        if (!isRecord(value)) return textPreview(text, !complete);
        records.push(value);
      } catch {
        return textPreview(text, !complete);
      }
    }
    return tableFromObjects(records, !complete || lines.length > MAX_ROWS);
  }

  if (extension === 'json' && complete) {
    try {
      const value: unknown = JSON.parse(text);
      if (Array.isArray(value) && value.length > 0 && value.every(isRecord)) {
        return tableFromObjects(value, false);
      }
      return textPreview(JSON.stringify(value, null, 2), false);
    } catch {
      return textPreview(text, false);
    }
  }

  return textPreview(text, !complete);
}
