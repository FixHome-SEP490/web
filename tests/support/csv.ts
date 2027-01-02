import { vi } from 'vitest';

/** Reads a CSV text the way a spreadsheet splits it. `quoted` tells a text cell from a raw number. */
export function parseCsv(csv: string): { value: string; quoted: boolean }[][] {
  const text = csv.replace(/^\uFEFF/, '');
  const rows: { value: string; quoted: boolean }[][] = [[]];
  let i = 0;
  while (i <= text.length) {
    let value = '';
    const quoted = text[i] === '"';
    if (quoted) {
      i += 1;
      while (i < text.length && !(text[i] === '"' && text[i + 1] !== '"')) {
        if (text[i] === '"') i += 1;
        value += text[i];
        i += 1;
      }
      i += 1;
    } else {
      while (i < text.length && text[i] !== ',' && text[i] !== '\r') {
        value += text[i];
        i += 1;
      }
    }
    if (i < text.length && text[i] !== ',' && text[i] !== '\r') throw new Error(`Broken CSV near ${text.slice(i - 10, i + 10)}`);
    rows[rows.length - 1].push({ value, quoted });
    if (text[i] === '\r') {
      rows.push([]);
      i += 2;
    } else {
      i += 1;
    }
  }
  return rows;
}

/** Collects the files a page downloads: their Blob and their name. */
export function captureDownloads() {
  const files: { name: string; blob: Blob }[] = [];
  let last: Blob | null = null;
  vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => { last = b as Blob; return 'blob:x'; });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    if (last) files.push({ name: this.getAttribute('download') ?? '', blob: last });
    last = null;
  });
  return {
    files,
    rows: async (index = 0) => parseCsv(await files[index].blob.text()),
  };
}

export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
