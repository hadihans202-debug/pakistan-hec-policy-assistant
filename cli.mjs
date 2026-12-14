#!/usr/bin/env node
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { createRetriever } from './src/retrieve.mjs';
import { createAssistant, createOllamaPicker } from './src/answer.mjs';
import { evaluate } from './src/evaluation.mjs';
import { makeServer } from './src/server.mjs';

const usage = `Pakistan HEC Policy Assistant

  node cli.mjs index [--cache DIR] [--pdf-dir DIR]
  node cli.mjs doctor [--cache DIR] [--pdf-dir DIR] [--json]
  node cli.mjs ask "question" [--scope all|ugep|gep] [--model NAME] [--json]
  node cli.mjs serve [--port 4177] [--model NAME]
  node cli.mjs evaluate [--dataset FILE] [--save FILE]

A previously built --cache DIR can also be supplied to ask, serve or evaluate.
`;

const readJson = async (path) => JSON.parse(await readFile(path, 'utf8'));
const print = (value) => console.log(JSON.stringify(value, null, 2));

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      cache: { type: 'string' }, 'pdf-dir': { type: 'string' }, scope: { type: 'string' },
      model: { type: 'string' }, json: { type: 'boolean' }, port: { type: 'string' },
      dataset: { type: 'string' }, save: { type: 'string' }, help: { type: 'boolean' },
    },
  });
  const [command, ...args] = positionals;
  if (!command || command === 'help' || values.help) {
    console.log(usage);
    return;
  }
  if (!['index', 'doctor', 'ask', 'serve', 'evaluate'].includes(command)) throw new Error('Unknown command. Run with --help.');
  const cache = resolve(values.cache ?? '.hec-cache');
  if (command === 'doctor') {
    const { checkCache } = await import('./src/doctor.mjs');
    const report = await checkCache(cache, values['pdf-dir']);
    if (values.json) print(report);
    else {
      for (const check of report.checks) {
        console.log(check.ok ? 'OK  ' : 'FAIL', check.file, '—', check.message);
      }
      if (!report.ok) console.log(report.recovery);
    }
    if (!report.ok) process.exitCode = 1;
    return;
  }
  if (command === 'index') {
    const { makeIndex } = await import('./src/ingest.mjs');
    const index = await makeIndex(cache, values['pdf-dir']);
    console.log('Indexed ' + index.passages.length + ' passages from ' + Object.keys(index.sources).length + ' verified PDFs.');
    return;
  }
  let index;
  try {
    index = await readJson(join(cache, 'index.json'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    throw new Error('No index found. Run npm run index, then retry.');
  }
  const retrieve = createRetriever(index);
  if (command === 'evaluate') {
    const dataset = values.dataset ?? new URL('./evaluation/questions.json', import.meta.url);
    const cases = await readJson(dataset);
    const results = ['lexical', 'expanded'].map((mode) => evaluate(retrieve, cases, mode));
    if (values.save) await writeFile(values.save, JSON.stringify(results, null, 2) + '\n');
    print(results.map(({ rows: _, ...summary }) => summary));
    return;
  }
  const assistant = createAssistant(retrieve, values.model && createOllamaPicker(values.model));
  if (command === 'serve') {
    const port = Number(values.port ?? 4177);
    if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Choose a port between 0 and 65535.');
    const server = await makeServer(assistant, { model: values.model });
    await new Promise((accept, reject) => server.once('error', reject).listen(port, '127.0.0.1', accept));
    console.log('HEC Policy Assistant is ready at http://127.0.0.1:' + server.address().port);
    return;
  }
  const result = await assistant(args.join(' '), { scope: values.scope });
  if (values.json) print(result);
  else if (result.status === 'abstained') console.log(result.message);
  else {
    if (result.selected) {
      for (const { quote, sourceId } of result.selected) console.log('“' + quote + '” [' + sourceId + ']');
    }
    if (result.modelStatus) console.log('Showing source passages because the local model did not supply verified quotes.');
    for (const { id, title, page, url, excerpt, truncated } of result.evidence) {
      console.log('\n[' + id + '] ' + title + ' · PDF page ' + page + '\n' + url + '\n' + excerpt + (truncated ? ' …' : ''));
    }
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
