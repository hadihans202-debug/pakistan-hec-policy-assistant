import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { extract, validatePdf } from './ingest.mjs';
import { createRetriever } from './retrieve.mjs';
import { sources } from './sources.mjs';

async function readPassages(source, file) {
  const bytes = await readFile(file);
  validatePdf(source, bytes);
  return extract(source, bytes);
}

export async function checkCache(cache, pdfDir = cache, load = readPassages) {
  const checks = [];
  const expected = [];
  for (const source of sources) {
    const file = join(pdfDir, source.id + '.pdf');
    try {
      const passages = await load(source, file);
      expected.push(...passages);
      checks.push({ file, ok: true, message: 'Verified SHA-256, extracted ' + passages.length + ' passages.' });
    } catch (error) {
      checks.push({ file, ok: false, message: error.code === 'ENOENT' ? 'PDF missing.' : error.message });
    }
  }
  const file = join(cache, 'index.json');
  try {
    const index = JSON.parse(await readFile(file, 'utf8'));
    createRetriever(index);
    if (checks.some((check) => !check.ok)) {
      throw new Error('Index loads, but passage comparison requires both verified PDFs.');
    }
    if (!isDeepStrictEqual(index.passages, expected)) {
      throw new Error('Indexed passages differ from the verified PDFs. Rebuild the index.');
    }
    checks.push({ file, ok: true, message: 'All ' + expected.length + ' passages match fresh extraction.' });
  } catch (error) {
    checks.push({ file, ok: false, message: error.code === 'ENOENT' ? 'Index missing.' : error.message });
  }
  const ok = checks.every((check) => check.ok);
  return { ok, checks, ...(!ok && {
    recovery: 'Check --cache and --pdf-dir. Keep mismatched PDFs for review. Run npm run index in a fresh cache or rebuild with verified local copies.',
  }) };
}
