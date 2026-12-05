import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FindingStore, loadFindings } from '../src/store.js';
import { expandTerm } from '../src/glossary.js';
import { fold, highlight, parseQuery } from '../src/text.js';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const rec = (id, entity, type, notes, extra = {}) => ({
  id,
  caseId: 'C-101',
  entity,
  type,
  sourceUrl: `https://forum.example/${id}`,
  observedAt: '2026-09-10T10:00:00Z',
  notes,
  ...extra,
});

const FIXTURE = [
  rec('F-1', 'Öökull', 'alias', 'Kasutaja märgiti õngitsuskampaanias.'),
  rec('F-2', '198.51.100.2', 'ip', 'Seen in phishing kit config.', { observedAt: '2026-09-01T00:00:00Z' }),
  rec('F-3', '198.51.100.237', 'ip', 'Sõnum saadeti ühelt ja samalt IP-aadressilt.', { caseId: 'C-102' }),
  rec('F-4', '0x1cb4d861f4f409de90802d6440c0dada0fcd783f', 'wallet', 'Resolved to known C2 range.'),
  rec('F-5', 'tundra-salt.test', 'domain', 'Domeen registreeriti kolm päeva enne rünnakut.', {
    observedAt: '2026-10-01T00:00:00Z',
  }),
  rec('F-6', '  TUNDRA-SALT.TEST ', 'domain', 'Domeen registreeriti kolm päeva enne rünnakut.', {
    observedAt: '2026-10-01T00:00:00Z',
    sourceUrl: 'https://forum.example/F-5?utm_source=x',
  }),
  rec('F-7', 'tundra.pixel@zephyr-tundra.test', 'email', null, { caseId: null, observedAt: null }),
];

const store = new FindingStore(FIXTURE);
const keys = (r) => r.results.map((x) => x.finding.key);

test('fold keeps length and strips Estonian diacritics', () => {
  assert.equal(fold('Õunavaras Šokolaad Žurnaal Jääkaru Öö Mürgi'), 'ounavaras sokolaad zurnaal jaakaru oo murgi');
  assert.equal(fold('İ').length, 'İ'.length);
});

test('parseQuery keeps quoted phrases', () => {
  assert.deepEqual(parseQuery(' "three days"  ip  '), ['three days', 'ip']);
  assert.deepEqual(parseQuery(null), []);
});

test('highlight returns safe segments on the original text', () => {
  assert.deepEqual(highlight('Öökull <b>', ['ookull', 'b']), [
    { text: 'Öökull', match: true },
    { text: ' <', match: false },
    { text: 'b', match: true },
    { text: '>', match: false },
  ]);
  assert.deepEqual(highlight('', ['x']), []);
  assert.deepEqual(highlight('aaaa', ['aa', 'aaa']), [{ text: 'aaaa', match: true }]);
});

test('short terms are highlighted at word starts only, like the search matches them', () => {
  const marked = (text, needles) => highlight(text, needles).filter((s) => s.match).map((s) => s.text);
  assert.deepEqual(marked('0x92c2dc resolved to known C2 range', ['c2']), ['C2']);
  assert.deepEqual(marked('c2 at start', ['c2']), ['c2']);
  assert.deepEqual(marked('IP-aadress: ip', ['ip']), ['IP', 'ip']);
});

test('glossary expands both ways and on inflected forms', () => {
  assert.ok(expandTerm('phishing').includes('ongitsus'));
  assert.ok(expandTerm('ongitsuskampaanias').includes('phishing'));
  assert.ok(expandTerm('domeeni').includes('domain'));
  assert.ok(expandTerm('regist').includes('registreeri'));
  assert.deepEqual(expandTerm('xyz'), []);
});

test('Estonian search without diacritics finds the alias', () => {
  assert.deepEqual(keys(store.search({ q: 'ookull' })), ['F-1']);
  assert.deepEqual(keys(store.search({ q: 'Öökull' })), ['F-1']);
});

test('English query finds Estonian notes and vice versa', () => {
  assert.deepEqual(keys(store.search({ q: 'phishing' })).sort(), ['F-1', 'F-2']);
  assert.deepEqual(keys(store.search({ q: 'õngitsus' })).sort(), ['F-1', 'F-2']);
  assert.deepEqual(keys(store.search({ q: 'attack' })), ['F-5']);
});

test('exact entity outranks a prefix match', () => {
  const r = store.search({ q: '198.51.100.2' });
  assert.deepEqual(keys(r), ['F-2', 'F-3']);
  assert.ok(r.results[0].score > r.results[1].score);
});

test('wallet fragments match by substring', () => {
  assert.deepEqual(keys(store.search({ q: 'd861f4' })), ['F-4']);
});

test('short terms match word starts only', () => {
  assert.deepEqual(keys(store.search({ q: 'c2' })), ['F-4']);
  assert.deepEqual(keys(store.search({ q: 'ip', types: ['ip'] })), ['F-3', 'F-2']);
});

test('terms combine with AND', () => {
  assert.deepEqual(keys(store.search({ q: 'tundra domeen' })), ['F-5']);
  assert.deepEqual(keys(store.search({ q: 'ookull phishing' })), ['F-1']);
  assert.equal(store.search({ q: 'ookull wallet' }).total, 0);
});

test('case ids and finding ids are searchable', () => {
  assert.deepEqual(keys(store.search({ q: 'C-102' })), ['F-3']);
  assert.deepEqual(keys(store.search({ q: 'F-4' })), ['F-4']);
});

test('filters: type, case, source host, date range', () => {
  assert.deepEqual(keys(store.search({ types: ['ip', 'wallet'], sort: 'oldest' })), ['F-2', 'F-3', 'F-4']);
  assert.deepEqual(keys(store.search({ caseId: 'C-102' })), ['F-3']);
  assert.equal(store.search({ sourceHost: 'forum.example' }).total, 6);
  assert.deepEqual(keys(store.search({ from: '2026-09-15T00:00:00Z' })), ['F-5']);
  assert.deepEqual(keys(store.search({ to: '2026-09-02T00:00:00Z' })), ['F-2']);
});

test('duplicates are hidden unless asked for', () => {
  assert.deepEqual(keys(store.search({ q: 'tundra-salt' })), ['F-5']);
  const all = store.search({ q: 'tundra-salt', includeDuplicates: true });
  assert.deepEqual(keys(all).sort(), ['F-5', 'F-6']);
  assert.equal(store.get('F-6').duplicateOf, 'F-5');
});

test('browsing without a query sorts newest first, undated last', () => {
  const r = store.search({});
  assert.equal(r.sort, 'newest');
  assert.equal(keys(r)[0], 'F-5');
  assert.equal(keys(r).at(-1), 'F-7');
});

test('pagination clamps the limit', () => {
  const r = store.search({ limit: 2, offset: 1, sort: 'oldest' });
  assert.equal(r.total, 6);
  assert.equal(r.results.length, 2);
  assert.equal(store.search({ limit: 10_000 }).limit, 200);
  assert.equal(store.search({ limit: 0 }).limit, 1);
});

test('quotes in a query do not break the FTS syntax', () => {
  assert.equal(store.search({ q: 'a"b' }).total, 0);
});

test('results carry highlight segments', () => {
  const [hit] = store.search({ q: 'phishing ookull' }).results;
  assert.ok(hit.highlight.entity.some((s) => s.match && s.text === 'Öökull'));
  assert.ok(hit.highlight.notes.some((s) => s.match && s.text === 'õngitsus'));
});

test('get and getById', () => {
  assert.equal(store.get('nope'), null);
  assert.equal(store.getById('F-1').length, 1);
});

test('cases list counts, unassigned last', () => {
  const cases = store.listCases();
  assert.deepEqual(cases.map((c) => c.caseId), ['C-101', 'C-102', null]);
  assert.equal(cases[0].findings, 4, 'the duplicate is not counted');
  assert.equal(cases[0].firstSeen, '2026-09-01T00:00:00.000Z');
  assert.equal(cases[2].firstSeen, null);
});

test('facets', () => {
  const f = store.facets();
  assert.equal(f.total, 7);
  assert.equal(f.types.domain, 1);
  assert.equal(f.issues.duplicate, 1);
});

test('loadFindings accepts both file shapes and rejects others', () => {
  const dir = mkdtempSync(join(tmpdir(), 'c3-'));
  const a = join(dir, 'a.json');
  const b = join(dir, 'b.json');
  const c = join(dir, 'c.json');
  writeFileSync(a, JSON.stringify(FIXTURE));
  writeFileSync(b, JSON.stringify({ findings: FIXTURE }));
  writeFileSync(c, JSON.stringify({ nope: 1 }));
  assert.equal(loadFindings(a).length, 7);
  assert.equal(FindingStore.fromFile(b).findings.length, 7);
  assert.throws(() => loadFindings(c), /expected an array/);
});

test('the real dataset loads and finds its planted duplicates', () => {
  const real = FindingStore.fromFile(new URL('../data/findings.json', import.meta.url).pathname);
  assert.equal(real.findings.length, 1032);
  assert.equal(real.findings.filter((f) => f.duplicateOf).length, 30);
  assert.equal(real.search({}).total, 1002);
});
