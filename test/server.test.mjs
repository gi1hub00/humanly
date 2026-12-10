import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { request } from 'node:http';
import { createServer } from '../server.mjs';

async function withServer(fn, options = {}) {
  const server = createServer({ env: {}, ...options });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  try { await fn(base); }
  finally { server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); }
}

const post = (base, body, headers = {}) => fetch(`${base}/api/rewrite`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
});

test('status reports selected engine without exposing API credentials', async () => {
  await withServer(async (base) => {
    const response = await fetch(`${base}/api/status`);
    assert.equal(response.status, 200);
    const status = await response.json();
    assert.deepEqual(status, { engine: 'openai', label: 'OpenAI rewrite', model: 'test-model', maxCharacters: 20_000 });
    assert.ok(!JSON.stringify(status).includes('secret'));
  }, { env: { OPENAI_API_KEY: 'secret', OPENAI_MODEL: 'test-model' } });
});

test('rewrite validates and forwards real input and settings', async () => {
  let received;
  await withServer(async (base) => {
    const response = await post(base, { text: 'Original 24.', tone: 'professional', strength: 'deep' });
    assert.equal(response.status, 200);
    assert.deepEqual(received, ['Original 24.', { tone: 'professional', strength: 'deep' }]);
    const result = await response.json();
    assert.equal(result.text, 'Edited 24.');
    assert.equal(result.engine, 'local');
    assert.deepEqual(result.changes, [{ label: 'Test edit', count: 1 }]);
  }, { localRewrite: (text, options) => { received = [text, options]; return { text: 'Edited 24.', changes: [{ label: 'Test edit', count: 1 }], warnings: [] }; } });
});

test('empty, malformed, unsupported and oversized requests are rejected', async () => {
  await withServer(async (base) => {
    for (const body of [{ text: ' ' }, { text: 24 }, [], { text: 'Hello', tone: 'unknown' }, { text: 'Hello', strength: 'unknown' }]) {
      const response = await post(base, body);
      assert.equal(response.status, 400);
      assert.equal(typeof (await response.json()).error, 'string');
    }
    assert.equal((await post(base, { text: 'a'.repeat(20_001) })).status, 413);
    assert.equal((await post(base, { text: 'a'.repeat(110_000) })).status, 413);
    assert.equal((await fetch(`${base}/api/rewrite`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{invalid' })).status, 400);
    assert.equal((await fetch(`${base}/api/rewrite`, { method: 'POST', body: 'hello' })).status, 415);
    assert.equal((await fetch(`${base}/api/rewrite`)).status, 405);
  });
});

test('cross-origin and hostile Host requests are blocked; server files stay private', async () => {
  await withServer(async (base) => {
    assert.equal((await post(base, { text: 'Hello' }, { Origin: 'https://evil.example' })).status, 403);
    const hostileHostStatus = await new Promise((resolve, reject) => {
      const req = request(`${base}/api/status`, { headers: { Host: 'evil.example' } }, (res) => { res.resume(); resolve(res.statusCode); });
      req.on('error', reject);
      req.end();
    });
    assert.equal(hostileHostStatus, 403);
    assert.equal((await fetch(`${base}/.env`)).status, 404);
    assert.equal((await fetch(`${base}/server.mjs`)).status, 404);
    assert.equal((await fetch(`${base}/%2e%2e%2fserver.mjs`)).status, 403);
    assert.equal((await fetch(`${base}/api/unknown`)).status, 404);
    const response = await post(base, { text: 'Hello' }, { Origin: base });
    assert.equal(response.status, 200);
    assert.ok(response.headers.get('content-security-policy').includes("frame-ancestors 'none'"));
  });
});

test('production accepts matching HTTPS origins and rejects cross-origin requests', async () => {
  await withServer(async (base) => {
    const host = new URL(base).host;
    const good = await post(base, { text: 'In order to finish.' }, { Origin: `https://${host}` });
    assert.equal(good.status, 200);
    const hostile = await post(base, { text: 'In order to finish.' }, { Origin: 'https://other.example' });
    assert.equal(hostile.status, 403);
    const insecure = await post(base, { text: 'In order to finish.' }, { Origin: `http://${host}` });
    assert.equal(insecure.status, 403);
    assert.equal((await fetch(`${base}/api/status`)).status, 200);
  }, { env: { NODE_ENV: 'production' } });
});

test('provider failures surface as errors instead of a fabricated success', async () => {
  await withServer(async (base) => {
    const response = await post(base, { text: 'Hello' });
    assert.equal(response.status, 502);
    assert.match((await response.json()).error, /authentication/);
  }, { env: { OPENAI_API_KEY: 'secret' }, fetchImpl: async () => new Response('', { status: 401 }) });
});

test('concurrency is bounded and releases slots after completion', async () => {
  const release = [];
  await withServer(async (base) => {
    const requests = Array.from({ length: 3 }, () => post(base, { text: 'Hello' }));
    while (release.length < 3) await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal((await post(base, { text: 'Fourth' })).status, 429);
    for (const done of release) done();
    const responses = await Promise.all(requests);
    assert.ok(responses.every((response) => response.status === 200));
  }, { localRewrite: () => new Promise((resolve) => release.push(() => resolve({ text: 'Edited.' }))) });
});

test('simultaneous request bodies cannot race past the concurrency limit', async () => {
  const release = [];
  await withServer(async (base) => {
    const requests = Array.from({ length: 4 }, () => post(base, { text: 'Concurrent input' }));
    let timer;
    try {
      const response = await Promise.race([
        ...requests,
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Concurrency limit did not reject the fourth request.')), 1500); }),
      ]);
      assert.equal(response.status, 429);
    } finally {
      clearTimeout(timer);
      for (const done of release) done();
    }
    const responses = await Promise.all(requests);
    assert.equal(responses.filter((response) => response.status === 200).length, 3);
    assert.equal(responses.filter((response) => response.status === 429).length, 1);
  }, { localRewrite: () => new Promise((resolve) => release.push(() => resolve({ text: 'Edited.' }))) });
});
