// CSV files the admin opens in Excel (PO 23/12/2026): UTF-8 with BOM so Vietnamese shows, CRLF lines,
// every text quoted. Names and notes are typed by users, so a text Excel could read as a formula gets a leading '
// (also behind spaces or invisible characters). A code or phone made of digits gets it too: Excel would drop its
// leading zeros. Pass money and counts as numbers, never as text.
export type CsvCell = string | number | boolean | null | undefined;

const FORMULA_START = /^(?:[\t\r\n]|[\s\p{C}]*[=+\-@＝＋－＠])/u;
const READ_AS_NUMBER = /^\d+(?:E\d+)?$/i;

export function csvCell(value: CsvCell): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  if (typeof value === 'boolean') return value ? '"Có"' : '"Không"';
  const text = FORMULA_START.test(value) || READ_AS_NUMBER.test(value) ? `'${value}` : value;
  return `"${text.replace(/"/g, '""')}"`;
}

export function toCsv(rows: CsvCell[][]): string {
  return '\uFEFF' + rows.map((row) => row.map(csvCell).join(',')).join('\r\n');
}

export function downloadCsv(fileName: string, rows: CsvCell[][]): void {
  const blob = new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', fileName);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/** Reads every page of a list for an export, capped so a huge period cannot hang the tab. */
export async function readAllPages<T>(
  readPage: (page: number) => Promise<{ rows: T[]; total: number; totalPages: number }>,
  maxPages = 20,
): Promise<{ rows: T[]; total: number }> {
  const rows: T[] = [];
  let total = 0;
  for (let page = 1; page <= maxPages; page++) {
    const result = await readPage(page);
    rows.push(...result.rows);
    total = result.total;
    if (page >= result.totalPages || result.rows.length === 0) break;
  }
  return { rows, total };
}
