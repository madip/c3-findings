import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { FindingStore } from '../src/store.js';
import { createApp, configFromEnv, originAllowed, start } from '../src/server.js';
import { parseDate } from '../src/params.js';

const store = new FindingStore([
  { id: 'F-1', caseId: 'C-101', entity: 'Öökull', type: 'alias', sourceUrl: 'https://forum.example/1', observedAt: '2026-09-10T10:00:00Z', notes: 'Kasutaja märgiti õngitsuskampaanias.' },
  { id: 'F-2', caseId: 'C-101', entity: ' öökull ', type: 'ALIAS', sourceUrl: 'https://forum.example/1?utm_source=x', observedAt: 1789034400000, notes: 'Kasutaja märgiti õngitsuskampaanias.' },
  { id: 'F-3', caseId: 'C-102', entity: 'Öökull', type: 'alias', sourceUrl: "javascript:alert('x')", observedAt: '2026-09-12T10:00:00Z', notes: '<img src=x onerror=alert(1)>' },
]);

let server;
let base;

before(async () => {
  server = createServer(createApp(store, { allowedOrigins: ['https://ui.example'], mcpToken: null }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const get = async (path, init) => {
  const res = await fetch(base + path, init);
  const text = await res.text();
  let body = text;
  try {
    body = JSON.parse(text);
  } catch {
    /* not json */
  }
  return { status: res.status, headers: res.headers, body };
};

test('search endpoint returns highlighted results, duplicates hidden', async () => {
  const r = await get('/api/findings?q=ookull');
  assert.equal(r.status, 200);
  assert.equal(r.body.total, 2);
  assert.ok(r.body.results[0].highlight.entity.some((s) => s.match));
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
});

test('type can repeat or be comma separated', async () => {
  assert.equal((await get('/api/findings?type=alias&type=ip')).body.total, 2);
  assert.equal((await get('/api/findings?type=alias,ip&duplicates=1')).body.total, 3);
});

test('bad parameters are 400 with a reason', async () => {
  for (const q of ['type=nope', 'limit=0', 'limit=abc', 'sort=sideways', 'from=never', 'from=2026-10-01&to=2026-09-01']) {
    const r = await get(`/api/findings?${q}`);
    assert.equal(r.status, 400, q);
    assert.ok(r.body.error);
  }
  assert.equal((await get(`/api/findings?q=${'x'.repeat(501)}`)).status, 400);
});

test('to= a bare date includes that whole day', async () => {
  assert.equal(parseDate('2026-09-10', 'to', { endOfDay: true }), '2026-09-11T00:00:00.000Z');
  const r = await get('/api/findings?to=2026-09-10');
  assert.deepEqual(r.body.results.map((x) => x.key), ['F-1']);
});

test('detail has raw values and related records', async () => {
  const r = await get('/api/findings/F-1');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.related.duplicates.map((x) => x.key), ['F-2']);
  assert.equal(r.body.related.sameEntity[0].entity, 'Öökull');
  assert.deepEqual(r.body.related.sameEntity.map((x) => x.key), ['F-3']);
  const dup = await get('/api/findings/F-2');
  assert.equal(dup.body.duplicateOf, 'F-1');
  assert.equal(dup.body.raw.entity, ' öökull ');
  assert.equal((await get('/api/findings/F-404')).status, 404);
  assert.equal((await get('/api/findings/%E0%A4%A')).status, 400);
});

test('an unsafe source is never exposed as a link', async () => {
  const r = await get('/api/findings/F-3');
  assert.equal(r.body.sourceUrl, null);
  assert.equal(r.body.raw.sourceUrl, "javascript:alert('x')");
  assert.ok(r.body.issues.includes('source_unsafe_scheme'));
});

test('cases, facets, health', async () => {
  assert.deepEqual((await get('/api/cases')).body.cases.map((c) => c.caseId), ['C-101', 'C-102']);
  assert.equal((await get('/api/facets')).body.types.alias, 2);
  assert.equal((await get('/healthz')).body.ok, true);
  assert.equal((await get('/api/nope')).status, 404);
});

test('static files with a CSP; no path traversal', async () => {
  const r = await get('/');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-security-policy'), /script-src 'self'/);
  assert.equal((await get('/app.js')).status, 200);
  assert.equal((await get('/../package.json')).status, 404);
  assert.equal((await get('/%2e%2e/package.json')).status, 404);
  assert.equal((await get('/missing.js')).status, 404);
  assert.equal((await get('/', { method: 'DELETE' })).status, 405);
});

const mcpHeaders = {
  'content-type': 'application/json',
  accept: 'application/json, text/event-stream',
  'mcp-protocol-version': '2026-07-28',
  'mcp-method': 'tools/list',
};
const mcpBody = JSON.stringify({
  jsonrpc: '2.0',
  id: 1,
  method: 'tools/list',
  params: { _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} } },
});

test('/mcp over HTTP: POST works, GET and DELETE are 405', async () => {
  const r = await get('/mcp', { method: 'POST', headers: mcpHeaders, body: mcpBody });
  assert.equal(r.status, 200);
  assert.equal(r.body.result.tools.length, 3);
  assert.equal((await get('/mcp')).status, 405);
  assert.equal((await get('/mcp', { method: 'DELETE' })).status, 405);
});

test('/mcp rejects foreign browser origins', async () => {
  const bad = await get('/mcp', { method: 'POST', headers: { ...mcpHeaders, origin: 'https://evil.example' }, body: mcpBody });
  assert.equal(bad.status, 403);
  const ok = await get('/mcp', { method: 'POST', headers: { ...mcpHeaders, origin: 'https://ui.example' }, body: mcpBody });
  assert.equal(ok.status, 200);
});

test('/mcp rejects oversized bodies', async () => {
  const r = await fetch(`${base}/mcp`, { method: 'POST', headers: mcpHeaders, body: 'x'.repeat(1_100_000) }).catch(() => null);
  assert.ok(r === null || r.status === 400);
});

test('originAllowed', () => {
  assert.equal(originAllowed(undefined, 'h:1', []), true);
  assert.equal(originAllowed('http://h:1', 'h:1', []), true);
  assert.equal(originAllowed('http://other:1', 'h:1', []), false);
  assert.equal(originAllowed('not a url', 'h:1', []), false);
});

test('bearer token protects /mcp when configured', async () => {
  const s = createServer(createApp(store, { mcpToken: 'secret' }));
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${s.address().port}/mcp`;
  assert.equal((await fetch(url, { method: 'POST', headers: mcpHeaders, body: mcpBody })).status, 401);
  const ok = await fetch(url, { method: 'POST', headers: { ...mcpHeaders, authorization: 'Bearer secret' }, body: mcpBody });
  assert.equal(ok.status, 200);
  s.close();
});

test('configFromEnv and start', async () => {
  const c = configFromEnv({ PORT: '0', HOST: '127.0.0.1', ALLOWED_ORIGINS: 'a, b', MCP_TOKEN: '' });
  assert.deepEqual(c.allowedOrigins, ['a', 'b']);
  assert.equal(c.mcpToken, null);
  assert.equal(configFromEnv({}).host, '127.0.0.1');
  const s = await start(c);
  const res = await fetch(`http://127.0.0.1:${s.address().port}/healthz`);
  assert.equal((await res.json()).findings, 1032);
  s.close();
});

test('an unexpected failure is a 500 without details', async () => {
  const broken = { search: () => { throw new Error('boom'); } };
  const s = createServer(createApp(broken));
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const orig = console.error;
  console.error = () => {};
  const res = await fetch(`http://127.0.0.1:${s.address().port}/api/findings`);
  console.error = orig;
  assert.equal(res.status, 500);
  assert.deepEqual(await res.json(), { error: 'internal error' });
  s.close();
});

test('/mcp is rate limited per client', async () => {
  const s = createServer(createApp(store, { mcpRateLimit: 2 }));
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${s.address().port}/mcp`;
  const codes = [];
  for (let i = 0; i < 3; i++) codes.push((await fetch(url, { method: 'POST', headers: mcpHeaders, body: mcpBody })).status);
  assert.deepEqual(codes, [200, 200, 429]);
  s.close();
});
