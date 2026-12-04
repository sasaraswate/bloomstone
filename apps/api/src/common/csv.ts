/**
 * Minimal RFC 4180 CSV reader/writer (no dependency). Handles quoted fields, escaped quotes,
 * embedded commas and line breaks, CRLF or LF line endings and a UTF-8 byte-order mark.
 */
export class CsvError extends Error {
  constructor(
    message: string,
    readonly line: number,
  ) {
    super(message);
    this.name = 'CsvError';
  }
}

export function parseCsv(text: string): string[][] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let line = 1;
  let i = 0;
  let fieldStarted = false;
  while (i < src.length) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        quoted = false;
        i += 1;
        const next = src[i];
        if (next !== undefined && next !== ',' && next !== '\n' && next !== '\r') {
          throw new CsvError('unexpected character after closing quote', line);
        }
        continue;
      }
      if (ch === '\n') line += 1;
      field += ch;
      i += 1;
      continue;
    }
    if (ch === '"' && !fieldStarted) {
      quoted = true;
      fieldStarted = true;
      i += 1;
      continue;
    }
    if (ch === ',') {
      row.push(field);
      field = '';
      fieldStarted = false;
      i += 1;
      continue;
    }
    if (ch === '\r' || ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      fieldStarted = false;
      i += ch === '\r' && src[i + 1] === '\n' ? 2 : 1;
      line += 1;
      continue;
    }
    if (ch === '"') throw new CsvError('unexpected quote inside an unquoted field', line);
    field += ch;
    fieldStarted = true;
    i += 1;
  }
  if (quoted) throw new CsvError('unterminated quoted field', line);
  if (fieldStarted || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  // Drop completely blank lines.
  return rows.filter((r) => !(r.length === 1 && r[0] === ''));
}

const FORMULA_START = /^[=+\-@\t\r]/;
const NUMBER = /^-?\d+(\.\d+)?$/;

/**
 * Text that a spreadsheet would run as a formula is prefixed with an apostrophe
 * (CSV/formula injection). Plain numbers such as "-73.5" are left alone.
 */
export function neutralizeFormula(value: string): string {
  return FORMULA_START.test(value) && !NUMBER.test(value) ? `'${value}` : value;
}

/** Reverse of neutralizeFormula, so exported files import back unchanged. */
export function restoreFormula(value: string): string {
  return value.startsWith("'") && FORMULA_START.test(value.slice(1)) ? value.slice(1) : value;
}

function quote(value: string): string {
  return /[",\r\n]/.test(value) || value !== value.trim()
    ? `"${value.replace(/"/g, '""')}"`
    : value;
}

export function toCsv(rows: readonly (readonly (string | number | null | undefined)[])[]): string {
  return (
    rows
      .map((r) => r.map((v) => quote(neutralizeFormula(v == null ? '' : String(v)))).join(','))
      .join('\r\n') + '\r\n'
  );
}
