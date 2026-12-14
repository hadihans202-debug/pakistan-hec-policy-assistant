import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { get } from 'node:http';
import { test } from 'node:test';
import { createAssistant, createOllamaPicker } from '../src/answer.mjs';
import { evaluate } from '../src/evaluation.mjs';
import { validatePdf, paragraphs, passageWindows } from '../src/ingest.mjs';
import { createRetriever } from '../src/retrieve.mjs';
import { makeServer } from '../src/server.mjs';
import { sources } from '../src/sources.mjs';

const index = {
  schema: 1,
  sources: Object.fromEntries(sources.map(({ id, sha256 }) => [id, sha256])),
  passages: [
    { id: 'a', source: 'ugep', page: 12, title: 'Capstone planning', text: 'A capstone is included in the undergraduate program as a supervised project worth three credits.' },
    { id: 'b', source: 'gep', page: 20, title: 'Doctoral degree completion timeline', text: 'The doctoral degree completion timeline has a minimum duration of three years and a maximum duration of eight years.' },
    { id: 'c', source: 'gep', page: 20, title: 'Doctoral exceptions', text: 'The doctoral completion timeline can have exceptions that are addressed through an institutional review process.' },
    { id: 'd', source: 'gep', page: 16, title: 'Research integrity', text: 'Document the contribution to original research when preparing and reviewing a dissertation.' },
  ],
};
const retrieve = createRetriever(index);

test('the index must match the verified source revisions', () => {
  assert.throws(() => createRetriever({ ...index, sources: {} }), /different policy revision/);
  assert.throws(() => createRetriever({ ...index, passages: [{ ...index.passages[0], page: 999 }] }), /Malformed/);
});

test('retrieval preserves physical page links and avoids duplicate page citations', () => {
  const result = retrieve('How long is the PhD completion timeline?');
  assert.equal(result.status, 'evidence');
  assert.equal(result.scope, 'gep');
  assert.equal(result.evidence[0].page, 20);
  assert.match(result.evidence[0].url, /^https:\/\/www\.hec\.gov\.pk\//);
  assert.match(result.evidence[0].url, /#page=20$/);
  assert.equal(result.evidence.filter(({ page }) => page === 20).length, 1);
  const undergrad = retrieve('What is the capstone credit requirement?');
  assert.equal(undergrad.evidence[0].source, 'ugep');
});

test('outdated, out-of-scope and unrelated questions abstain instead of returning citations', () => {
  assert.equal(retrieve('Latest capstone rules as of 2026?').reason, 'date');
  assert.equal(retrieve('What is the graduate application fee?').reason, 'excluded');
  assert.equal(retrieve('How can I fix a bicycle chain?').reason, 'weak');
  assert.equal(retrieve('داخلے کی شرائط کیا ہیں؟').reason, 'language');
  assert.throws(() => retrieve('test', { scope: 'invalid' }), /Choose all/);
});

test('PDF input must match both the expected signature and the pinned digest', () => {
  const bytes = Buffer.from('%PDF-1.7\n');
  const source = { id: 'example', sha256: createHash('sha256').update(bytes).digest('hex') };
  assert.doesNotThrow(() => validatePdf(source, bytes));
  assert.throws(() => validatePdf(source, Buffer.from('%PDF-1.6\n')), /SHA-256 mismatch/);
  assert.throws(() => validatePdf(source, Buffer.from('<html>')), /expected a PDF/);
});

test('extraction removes footer counters and preserves recovered paragraph boundaries', () => {
  const item = (str, y) => ({ str, transform: [0, 0, 0, 0, 0, y], hasEOL: true });
  const blocks = paragraphs([item('10 | P a g e', 50), item('THESIS AWARD', 750), item('The researcher documents the scope of the thesis before submitting the work to the department.', 720)]);
  assert.deepEqual(blocks, ['THESIS AWARD', 'The researcher documents the scope of the thesis before submitting the work to the department.']);
  assert.equal(passageWindows(blocks)[0].title, 'THESIS AWARD');
});

test('evaluation measures page hits separately from correct abstention', () => {
  const labels = [
    { id: 'one', question: 'Capstone credit requirement?', expectedPages: ['ugep/12'] },
    { id: 'two', question: 'Where can I get a student visa?', expectedPages: [] },
  ];
  const result = evaluate(retrieve, labels);
  assert.equal(result.hitAt1, 1);
  assert.equal(result.outsideScopeAbstention, 1);
  assert.throws(() => evaluate(retrieve, [labels[0], labels[0]]), /unique/);
});

test('the optional provider accepts only literal quotes from known evidence', async () => {
  const evidence = retrieve('Undergraduate capstone credits').evidence;
  const quote = 'a supervised project worth three credits';
  const makeTransport = (payload) => async (url, request) => {
    assert.equal(url, 'http://127.0.0.1:11434/api/chat');
    assert.equal(JSON.parse(request.body).format.type, 'object');
    return { ok: true, json: async () => ({ message: { content: JSON.stringify(payload) } }) };
  };
  const legitimate = createOllamaPicker('testing:model', makeTransport({ selections: [{ sourceId: 'S1', quote }] }));
  assert.equal((await legitimate('Question', evidence))[0].quote, quote);
  const corrupt = createOllamaPicker('testing:model', makeTransport({ selections: [{ sourceId: 'S1', quote: quote.replace('three', 'nine') }] }));
  assert.deepEqual(await corrupt('Question', evidence), []);
  const badCitation = createOllamaPicker('testing:model', makeTransport({ selections: [{ sourceId: 'S9', quote }] }));
  assert.deepEqual(await badCitation('Question', evidence), []);
  const assistant = createAssistant(retrieve, async () => { throw new Error('Provider unavailable'); });
  const result = await assistant('What is the undergraduate capstone credit requirement?');
  assert.equal(result.modelStatus, 'unavailable');
  assert.equal(result.status, 'evidence');
  assert.equal((await assistant('student visa')).status, 'abstained');
});

test('local web API serves the app and rejects cross-origin requests', async (context) => {
  const server = await makeServer(createAssistant(retrieve));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(() => new Promise((resolve) => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port;
  const page = await fetch(base);
  assert.match(await page.text(), /Pakistan HEC Policy Assistant/);
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  const request = {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ question: 'Capstone project credits' }),
  };
  const response = await fetch(base + '/api/ask', request);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).evidence[0].page, 12);
  const crossOrigin = await fetch(base + '/api/ask', { ...request, headers: { ...request.headers, origin: 'https://example.org' } });
  assert.equal(crossOrigin.status, 403);
  const malformedHost = await new Promise((resolve, reject) => {
    get(base, { headers: { Host: '127.0.0.1:99999' } }, (response) => {
      response.resume();
      resolve(response.statusCode);
    }).once('error', reject);
  });
  assert.equal(malformedHost, 403);
  assert.equal((await fetch(base + '/api/ask', { method: 'POST', body: 'test' })).status, 415);
});
