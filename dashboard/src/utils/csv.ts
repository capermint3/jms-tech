import { downloadBlob } from './zip';

export type CsvCell = string | number | boolean | null | undefined;

/**
 * Neutralize spreadsheet formula injection (OWASP CSV Injection) while preserving
 * legitimate negative numbers (e.g. "-5", "-12.5").
 */
const sanitizeFormula = (s: string): string => {
  if (/^[=+@\t\r]/.test(s)) return `'${s}`;
  if (s.startsWith('-') && !/^-\d+(\.\d+)?$/.test(s)) return `'${s}`;
  return s;
};

/** Quote a CSV field per RFC 4180 when it contains a delimiter, quote or newline. */
const escapeCell = (value: CsvCell): string => {
  const raw = value === null || value === undefined ? '' : String(value);
  const s = typeof value === 'string' ? sanitizeFormula(raw) : raw;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Build a UTF-8 BOM-prefixed CSV string for Excel compatibility. */
export const buildCsvString = (headers: string[], rows: CsvCell[][]): string => {
  const csv = [headers, ...rows].map((row) => row.map(escapeCell).join(',')).join('\r\n');
  return '\uFEFF' + csv;
};

/**
 * Build a CSV and trigger a browser download.
 *
 * Uses a Blob URL rather than a `data:` URI: with `encodeURI`, any `#` in the
 * data (e.g. "Tracker #12" in visitor notes) is treated as a URL fragment and
 * everything after it is silently dropped from the file.
 */
export const downloadCsv = (filename: string, headers: string[], rows: CsvCell[][]): void => {
  const blob = new Blob([buildCsvString(headers, rows)], { type: 'text/csv;charset=utf-8;' });
  downloadBlob(filename, blob);
};
