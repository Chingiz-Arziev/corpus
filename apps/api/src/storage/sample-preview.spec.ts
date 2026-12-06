import { buildSamplePreview, parseDelimited } from './sample-preview.js';

const preview = (fileName: string, text: string, complete = true) =>
  buildSamplePreview(fileName, Buffer.from(text, 'utf8'), complete);

describe('parseDelimited', () => {
  it('handles quoted fields with delimiters, quotes and line breaks inside', () => {
    expect(parseDelimited('a,b\n"x, y","say ""hi"""\n"line1\nline2",z\n', ',', 10)).toEqual([
      ['a', 'b'],
      ['x, y', 'say "hi"'],
      ['line1\nline2', 'z'],
    ]);
  });

  it('accepts Windows line endings and a missing final newline', () => {
    expect(parseDelimited('a\tb\r\n1\t2', '\t', 10)).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it('stops at the row limit', () => {
    expect(parseDelimited('1\n2\n3\n4\n', ',', 2)).toEqual([['1'], ['2']]);
  });
});

describe('buildSamplePreview', () => {
  it('turns CSV into a table with the first row as the header', () => {
    expect(preview('sample.csv', 'text,label\nsalam,greeting\nrahmat,thanks\n')).toEqual({
      kind: 'table',
      columns: ['text', 'label'],
      rows: [
        ['salam', 'greeting'],
        ['rahmat', 'thanks'],
      ],
      truncated: false,
    });
  });

  it('strips a byte-order mark', () => {
    expect(preview('sample.csv', '\uFEFFid,name\n1,a\n')).toMatchObject({ columns: ['id', 'name'] });
  });

  it('pads short rows so every row has a cell per column', () => {
    expect(preview('sample.csv', 'a,b,c\n1\n')).toMatchObject({ rows: [['1', '', '']] });
  });

  it('limits rows and columns and says so', () => {
    const header = Array.from({ length: 15 }, (_, i) => `c${i}`).join(',');
    const lines = Array.from({ length: 30 }, () => Array.from({ length: 15 }, () => 'v').join(','));
    const result = preview('big.csv', `${header}\n${lines.join('\n')}\n`);
    expect(result).toMatchObject({ kind: 'table', truncated: true });
    if (result?.kind !== 'table') throw new Error('expected a table');
    expect(result.columns).toHaveLength(12);
    expect(result.rows).toHaveLength(20);
  });

  it('shortens long cells', () => {
    const result = preview('sample.csv', `text\n${'x'.repeat(500)}\n`);
    if (result?.kind !== 'table') throw new Error('expected a table');
    expect(result.rows[0]?.[0]).toHaveLength(160);
  });

  it('turns JSON Lines into a table over the union of keys', () => {
    expect(preview('s.jsonl', '{"q":"2+2","a":4}\n{"q":"hi","meta":{"lang":"en"}}\n')).toEqual({
      kind: 'table',
      columns: ['q', 'a', 'meta'],
      rows: [
        ['2+2', '4', ''],
        ['hi', '', '{"lang":"en"}'],
      ],
      truncated: false,
    });
  });

  it('falls back to text when JSON Lines holds something other than objects', () => {
    expect(preview('s.jsonl', '[1,2]\n[3,4]\n')).toMatchObject({ kind: 'text' });
  });

  it('turns a JSON array of objects into a table and other JSON into text', () => {
    expect(preview('s.json', '[{"a":1},{"a":2}]')).toMatchObject({
      kind: 'table',
      columns: ['a'],
      rows: [['1'], ['2']],
    });
    expect(preview('s.json', '{"name":"corpus"}')).toEqual({
      kind: 'text',
      text: '{\n  "name": "corpus"\n}',
      truncated: false,
    });
  });

  it('drops the cut-off last line of a partial read and marks the preview truncated', () => {
    const result = preview('s.csv', 'a,b\n1,2\n3,', false);
    expect(result).toMatchObject({ rows: [['1', '2']], truncated: true });
  });

  it('shows plain text as text', () => {
    expect(preview('readme.txt', 'first\nsecond\n')).toMatchObject({ kind: 'text', truncated: false });
  });

  it('gives no preview for other formats, binary content and empty files', () => {
    expect(preview('audio.wav', 'RIFF')).toBeNull();
    expect(buildSamplePreview('fake.csv', Buffer.from([0x50, 0x4b, 0x00, 0x01]), true)).toBeNull();
    expect(preview('empty.csv', '  \n')).toBeNull();
  });
});
