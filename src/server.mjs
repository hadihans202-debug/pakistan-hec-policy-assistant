import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { sources } from './sources.mjs';

const paths = new Map([
  ['/', ['index.html', 'text/html']],
  ['/styles.css', ['styles.css', 'text/css']],
  ['/app.js', ['app.js', 'text/javascript']],
]);

const security = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store',
};

const send = (response, status, data, mime = 'application/json') => {
  response.writeHead(status, { ...security, 'Content-Type': mime + '; charset=utf-8' });
  response.end(mime === 'application/json' ? JSON.stringify(data) : data);
};

async function readBody(request) {
  let size = 0;
  const pieces = [];
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > 4000) throw new Error('Request is too large.');
    pieces.push(chunk);
  }
  return JSON.parse(Buffer.concat(pieces).toString('utf8'));
}

export async function makeServer(assistant, { model } = {}) {
  const assets = new Map(await Promise.all([...paths].map(async ([path, [file, mime]]) => {
    return [path, [await readFile(new URL('../web/' + file, import.meta.url)), mime]];
  })));
  return createServer(async (request, response) => {
    const host = request.headers.host;
    const authority = /^(?:localhost|127\.0\.0\.1)(?::(\d{1,5}))?$/i.exec(host ?? '');
    if (!authority || Number(authority[1]) > 65535 ||
        (request.headers.origin && request.headers.origin !== 'http://' + host)) {
      send(response, 403, { error: 'Local requests only.' });
      return;
    }
    if (!request.url.startsWith('/') || request.url.startsWith('//') || request.url.includes('\\')) {
      send(response, 400, { error: 'Invalid request path.' });
      return;
    }
    const path = new URL(request.url, 'http://127.0.0.1').pathname;
    const asset = assets.get(path);
    if (request.method === 'GET' && asset) {
      send(response, 200, ...asset);
      return;
    }
    if (request.method === 'GET' && path === '/api/sources') {
      send(response, 200, { sources, model: model ?? null });
      return;
    }
    if (request.method !== 'POST' || path !== '/api/ask') {
      send(response, 404, { error: 'Not found.' });
      return;
    }
    if (request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      send(response, 415, { error: 'Use application/json.' });
      return;
    }
    try {
      if (Number(request.headers['content-length']) > 4000) throw new Error('Request is too large.');
      const payload = await readBody(request);
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('Supply a question object.');
      const { question, scope } = payload;
      send(response, 200, await assistant(question, { scope }));
    } catch (error) {
      if (!response.destroyed) send(response, 400, { error: error instanceof SyntaxError ? 'Invalid JSON.' : error.message });
    }
  });
}
