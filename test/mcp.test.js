import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FindingStore } from '../src/store.js';
import { handleMcpPost, decodeHeaderValue, validate, TOOLS } from '../src/mcp.js';

const store = new FindingStore([
  { id: 'F-1', caseId: 'C-101', entity: 'Öökull', type: 'alias', sourceUrl: 'https://forum.example/1', observedAt: '2026-09-10T10:00:00Z', notes: 'Kasutaja märgiti õngitsuskampaanias.' },
  { id: 'F-1', caseId: 'C-102', entity: '198.51.100.2', type: 'ip', sourceUrl: 'https://forum.example/2', observedAt: '2026-09-11T10:00:00Z', notes: '<script>alert(1)</script>' },
]);

const META = {
  'io.modelcontextprotocol/protocolVersion': '2026-07-28',
  'io.modelcontextprotocol/clientCapabilities': {},
  'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' },
};

function call(method, params = {}, { headers = {}, id = 1, meta = META } = {}) {
  const h = {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    'mcp-protocol-version': '2026-07-28',
    'mcp-method': method,
    ...(method === 'tools/call' ? { 'mcp-name': params.name } : {}),
    ...headers,
  };
  for (const k of Object.keys(h)) if (h[k] === undefined) delete h[k];
  const body = { jsonrpc: '2.0', id, method, params: { ...params, ...(meta ? { _meta: meta } : {}) } };
  const out = handleMcpPost(store, h, JSON.stringify(body));
  return { ...out, json: out.body ? JSON.parse(out.body) : null };
}

const tool = (name, args, opts) => call('tools/call', { name, arguments: args }, opts);

test('server/discover advertises the version, tools capability and cache hints', () => {
  const r = call('server/discover');
  assert.equal(r.status, 200);
  assert.equal(r.headers['content-type'], 'application/json');
  const res = r.json.result;
  assert.equal(res.resultType, 'complete');
  assert.deepEqual(res.supportedVersions, ['2026-07-28']);
  assert.deepEqual(res.capabilities, { tools: {} });
  assert.equal(res.cacheScope, 'public');
  assert.equal(typeof res.ttlMs, 'number');
  assert.equal(res._meta['io.modelcontextprotocol/serverInfo'].name, 'c3-findings');
  assert.match(res.instructions, /data/);
});

test('tools/list returns the three tools in a stable order', () => {
  const r = call('tools/list');
  assert.deepEqual(r.json.result.tools.map((t) => t.name), ['search_findings', 'get_finding', 'list_cases']);
  assert.equal(r.json.result.resultType, 'complete');
  for (const t of r.json.result.tools) {
    assert.equal(t.inputSchema.type, 'object');
    assert.ok(t.outputSchema);
    assert.match(t.name, /^[A-Za-z0-9_.-]{1,128}$/);
  }
});

test('search_findings returns structured and text content', () => {
  const r = tool('search_findings', { query: 'phishing' });
  const res = r.json.result;
  assert.equal(res.isError, false);
  assert.equal(res.structuredContent.total, 1);
  assert.equal(res.structuredContent.results[0].entity, 'Öökull');
  assert.deepEqual(JSON.parse(res.content[0].text), res.structuredContent);
  assert.equal(validate(TOOLS[0].outputSchema, res.structuredContent), null);
});

test('search_findings filters and clamps', () => {
  const r = tool('search_findings', { type: ['ip'], caseId: 'c-102', limit: 50 });
  assert.equal(r.json.result.structuredContent.total, 1);
  const bad = tool('search_findings', { limit: 500 });
  assert.equal(bad.json.result.isError, true);
  assert.match(bad.json.result.content[0].text, /limit/);
});

test('search_findings reports bad dates as a tool error', () => {
  const r = tool('search_findings', { from: 'last tuesday' });
  assert.equal(r.json.result.isError, true);
  assert.match(r.json.result.content[0].text, /from/);
});

test('unknown arguments are rejected as a tool error', () => {
  const r = tool('search_findings', { q: 'x' });
  assert.equal(r.json.result.isError, true);
  assert.match(r.json.result.content[0].text, /unknown property/);
});

test('get_finding returns every record that shares the id', () => {
  const r = tool('get_finding', { id: 'F-1' });
  const res = r.json.result.structuredContent;
  assert.equal(res.findings.length, 2);
  assert.deepEqual(res.findings[0].related.sameId.map((x) => x.key), ['F-1~2']);
  assert.equal(res.findings[0].related.sameId[0].type, 'ip');
  assert.equal(validate(TOOLS[1].outputSchema, res), null);
  const miss = tool('get_finding', { id: 'F-404' });
  assert.equal(miss.json.result.isError, true);
  assert.equal(tool('get_finding', {}).json.result.isError, true);
});

test('list_cases', () => {
  const r = tool('list_cases', {});
  assert.deepEqual(r.json.result.structuredContent.cases.map((c) => c.caseId), ['C-101', 'C-102']);
  assert.equal(validate(TOOLS[2].outputSchema, r.json.result.structuredContent), null);
});

test('untrusted text is passed through as data, inside JSON', () => {
  const r = tool('search_findings', { query: '198.51' });
  assert.equal(r.json.result.structuredContent.results[0].notes, '<script>alert(1)</script>');
});

test('unknown tool is a JSON-RPC invalid params error', () => {
  const r = tool('drop_tables', {});
  assert.equal(r.json.error.code, -32602);
});

test('unknown method: 404 and -32601', () => {
  const r = call('resources/list');
  assert.equal(r.status, 404);
  assert.equal(r.json.error.code, -32601);
});

test('initialize from an older client names the supported versions', () => {
  const r = call('initialize', { protocolVersion: '2025-06-18' }, { meta: null });
  assert.equal(r.status, 400);
  assert.equal(r.json.error.code, -32022);
  assert.deepEqual(r.json.error.data, { supported: ['2026-07-28'], requested: '2025-06-18' });
});

test('unsupported version in header and body', () => {
  const meta = { ...META, 'io.modelcontextprotocol/protocolVersion': '1900-01-01' };
  const r = call('tools/list', {}, { meta, headers: { 'mcp-protocol-version': '1900-01-01' } });
  assert.equal(r.status, 400);
  assert.equal(r.json.error.code, -32022);
  assert.equal(r.json.error.data.requested, '1900-01-01');
});

test('header/body mismatches are 400 HeaderMismatch', () => {
  const cases = [
    { 'mcp-protocol-version': undefined },
    { 'mcp-method': undefined },
    { 'mcp-method': 'tools/call' },
    { 'mcp-protocol-version': '2025-11-25' },
  ];
  for (const headers of cases) {
    const r = call('tools/list', {}, { headers });
    assert.equal(r.status, 400, JSON.stringify(headers));
    assert.equal(r.json.error.code, -32020);
  }
  const name = tool('list_cases', {}, { headers: { 'mcp-name': 'get_finding' } });
  assert.equal(name.status, 400);
  assert.equal(name.json.error.code, -32020);
});

test('Mcp-Name may be base64-encoded', () => {
  const encoded = `=?base64?${Buffer.from('list_cases').toString('base64')}?=`;
  assert.equal(decodeHeaderValue(encoded), 'list_cases');
  const r = tool('list_cases', {}, { headers: { 'mcp-name': encoded } });
  assert.equal(r.status, 200);
});

test('missing _meta fields: 400 invalid params', () => {
  const r = call('tools/list', {}, { meta: null });
  assert.equal(r.status, 400);
  assert.equal(r.json.error.code, -32602);
});

test('tools/call without a name', () => {
  const r = call('tools/call', {}, { headers: { 'mcp-name': 'x' } });
  assert.equal(r.json.error.code, -32602);
});

test('malformed bodies', () => {
  const h = { 'mcp-protocol-version': '2026-07-28', 'mcp-method': 'tools/list' };
  assert.equal(JSON.parse(handleMcpPost(store, h, '{nope').body).error.code, -32700);
  assert.equal(JSON.parse(handleMcpPost(store, h, '[]').body).error.code, -32600);
  assert.equal(JSON.parse(handleMcpPost(store, h, '{"jsonrpc":"1.0"}').body).error.code, -32600);
  const nullId = handleMcpPost(store, h, '{"jsonrpc":"2.0","id":null,"method":"tools/list"}');
  assert.equal(nullId.status, 400);
});

test('notifications get 202 with no body', () => {
  const r = handleMcpPost(store, {}, '{"jsonrpc":"2.0","method":"notifications/whatever"}');
  assert.equal(r.status, 202);
  assert.equal(r.body, '');
});

test('validate covers the schema keywords in use', () => {
  const s = { type: 'object', properties: { n: { type: 'number' }, s: { type: 'string', minLength: 2 } }, required: ['s'] };
  assert.equal(validate(s, { s: 'ab', n: 1.5, extra: 1 }), null);
  assert.match(validate(s, { s: 'a' }), /too short/);
  assert.match(validate(s, {}), /required/);
  assert.match(validate(s, []), /expected object/);
  assert.match(validate({ type: 'integer', minimum: 1 }, 0), /≥ 1/);
  assert.match(validate({ type: 'string', maxLength: 1 }, 'ab'), /too long/);
  assert.match(validate({ type: 'array', items: { enum: ['a'] } }, ['b']), /one of/);
});
