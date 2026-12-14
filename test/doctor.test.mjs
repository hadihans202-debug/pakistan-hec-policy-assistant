import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { checkCache } from '../src/doctor.mjs';
import { sources } from '../src/sources.mjs';

async function directory(t) {
  const path = await mkdtemp(join(tmpdir(), 'hec-doctor-'));
  t.after(() => rm(path, { recursive: true, force: true }));
  return path;
}

test('doctor reports missing files and invalid PDFs without downloading replacements', async (t) => {
  const cache = await directory(t);
  await writeFile(join(cache, 'ugep.pdf'), '%PDF-wrong-edition');
  const report = await checkCache(cache);
  assert.equal(report.ok, false);
  assert.match(report.checks[0].message, /SHA-256 mismatch/);
  assert.match(report.checks[1].message, /PDF missing/);
  assert.match(report.checks[2].message, /Index missing/);
  assert.deepEqual(await readdir(cache), ['ugep.pdf']);
});

test('doctor detects changes to indexed text even with valid revision hashes', async (t) => {
  const cache = await directory(t);
  const pdfDir = join(cache, 'local');
  const passages = sources.map(({ id }) => ({
    source: id, id: id + '-5-1', page: 5, title: 'Test', text: 'Original test passage.',
  }));
  const load = async ({ id }, file) => {
    assert.equal(file, join(pdfDir, id + '.pdf'));
    return passages.filter((row) => row.source === id);
  };
  const index = { schema: 1, sources: Object.fromEntries(sources.map((s) => [s.id, s.sha256])), passages };
  const file = join(cache, 'index.json');
  await writeFile(file, JSON.stringify(index));
  assert.equal((await checkCache(cache, pdfDir, load)).ok, true);
  const changed = structuredClone(index);
  changed.passages[0].text = 'Edited test passage.';
  await writeFile(file, JSON.stringify(changed));
  const report = await checkCache(cache, pdfDir, load);
  assert.equal(report.ok, false);
  assert.match(report.checks.at(-1).message, /passages differ/);
});
