import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { sources } from './sources.mjs';

const maxPdfBytes = 25 * 1024 * 1024;
const require = createRequire(import.meta.url);
const pdfPackage = dirname(require.resolve('pdfjs-dist/package.json'));
const clean = (text) => text.normalize('NFKC').replace(/\u00ad/g, '').replace(/\s+/g, ' ').trim();

async function atomicWrite(file, data) {
  const temporary = file + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temporary, data, { flag: 'wx' });
    await rename(temporary, file);
  } finally {
    await rm(temporary, { force: true });
  }
}

export function validatePdf(source, bytes) {
  if (bytes.length > maxPdfBytes || bytes.subarray(0, 5).toString() !== '%PDF-') {
    throw new Error(source.id + ': expected a PDF smaller than 25 MiB');
  }
  const observed = createHash('sha256').update(bytes).digest('hex');
  if (observed !== source.sha256) {
    throw new Error(source.id + ': SHA-256 mismatch (' + observed + '). Review the new file and source manifest before indexing it.');
  }
}

async function download(source) {
  const response = await fetch(source.url, { signal: AbortSignal.timeout(30_000), redirect: 'error' });
  if (!response.ok || !response.body) throw new Error(source.id + ': HEC returned HTTP ' + response.status);
  const chunks = [];
  let total = 0;
  for await (const chunk of response.body) {
    total += chunk.byteLength;
    if (total > maxPdfBytes) throw new Error(source.id + ': PDF download exceeded 25 MiB');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, total);
}

export function paragraphs(items) {
  const lines = [];
  let parts = [];
  let previousY;
  for (const item of items) {
    if (typeof item.str !== 'string' || !item.str.trim()) continue;
    const y = item.transform[5];
    if (parts.length && Math.abs(y - previousY) > 2) {
      lines.push({ text: clean(parts.join(' ')), y: previousY });
      parts = [];
    }
    previousY = y;
    parts.push(item.str);
    if (item.hasEOL) {
      lines.push({ text: clean(parts.join(' ')), y });
      parts = [];
    }
  }
  if (parts.length) lines.push({ text: clean(parts.join(' ')), y: previousY });
  const meaningful = lines.filter(({ text }) => text &&
    !/^(?:\d+|[ivx]+)\s*(?:\|\s*P\s*a\s*g\s*e)?$/i.test(text) &&
    !/^undergraduate education policy \(v\s*1\.1\)$/i.test(text));
  const gaps = meaningful.slice(1).map(({ y }, index) => meaningful[index].y - y)
    .filter((gap) => gap >= 6 && gap <= 18).sort((left, right) => left - right);
  const normal = gaps[Math.floor(gaps.length / 2)] ?? 12;
  const blocks = [];
  let block = [];
  meaningful.forEach(({ text, y }, index) => {
    const gap = index ? meaningful[index - 1].y - y : 0;
    const boundary = /^[a-z]\)\s|^[a-z]\.\s+(?=[A-Z])|^\d+\.\d+(?:\.\d+)?\s+(?=[A-Z])/.test(text);
    if (block.length && (gap > normal * 1.38 || gap < -2 || boundary)) {
      blocks.push(block.join(' '));
      block = [];
    }
    block.push(text);
  });
  if (block.length) blocks.push(block.join(' '));
  return blocks;
}

const stopHeading = /^(?:https?:|\d+\.\s+\d+)/i;
function titleOf(text) {
  const colon = text.indexOf(':');
  if (colon > 2 && colon <= 90 && !stopHeading.test(text)) return text.slice(0, colon);
  if (text.length <= 120 && (/^[IVX]+[.:]\s+/.test(text) || /^[A-Z\d \-:().]+$/.test(text)))
    return text;
  return undefined;
}

export function passageWindows(blocks) {
  let section = '';
  return blocks.flatMap((text, index) => {
    const title = titleOf(text);
    if (title && text === title && !/^\d/.test(title)) section = title;
    if (text.length < 75) {
      const next = blocks[index + 1];
      if (!next || !title) return [];
      return [{ title, text: (text + ' ' + next).slice(0, 1250) }];
    }
    if (text.length <= 1250) return [{ title: title ?? section, text }];
    const words = text.split(' ');
    const windows = [];
    for (let offset = 0; offset < words.length; offset += 125) {
      const window = words.slice(offset, offset + 165).join(' ');
      if (window.length >= 75) windows.push({ title: title ?? section, text: window });
    }
    return windows;
  });
}

export async function extract(source, bytes) {
  const task = getDocument({
    data: new Uint8Array(bytes),
    standardFontDataUrl: join(pdfPackage, 'standard_fonts').replaceAll('\\', '/') + '/',
    verbosity: 0,
  });
  try {
    const doc = await task.promise;
    if (doc.numPages !== source.pages) throw new Error(source.id + ': unexpected page count ' + doc.numPages);
    const passages = [];
    for (let number = source.firstIndexedPage; number <= source.lastIndexedPage; number++) {
      const page = await doc.getPage(number);
      const { items } = await page.getTextContent();
      passageWindows(paragraphs(items)).forEach((entry, index) => {
        passages.push({ id: source.id + '-' + number + '-' + (index + 1), source: source.id, page: number, ...entry });
      });
      page.cleanup();
    }
    if (!passages.length) throw new Error(source.id + ': no passages extracted');
    return passages;
  } finally {
    await task.destroy();
  }
}

export async function makeIndex(cache, localPdfs) {
  await mkdir(cache, { recursive: true });
  const passages = [];
  for (const source of sources) {
    const cachedPdf = join(cache, source.id + '.pdf');
    let bytes;
    try {
      bytes = await readFile(localPdfs ? join(localPdfs, source.id + '.pdf') : cachedPdf);
    } catch (error) {
      if (localPdfs || error.code !== 'ENOENT') throw error;
      bytes = await download(source);
      validatePdf(source, bytes);
      await atomicWrite(cachedPdf, bytes);
    }
    validatePdf(source, bytes);
    passages.push(...await extract(source, bytes));
  }
  const index = { schema: 1, sources: Object.fromEntries(sources.map(({ id, sha256 }) => [id, sha256])), passages };
  await atomicWrite(join(cache, 'index.json'), JSON.stringify(index) + '\n');
  return index;
}
