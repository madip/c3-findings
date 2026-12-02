import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  detectShape,
  normalizeFinding,
  normalizeDataset,
  normalizeSource,
  normalizeTimestamp,
  normalizeType,
  normalizeCaseIds,
} from '../src/normalize.js';

const base = {
  id: 'F-1',
  caseId: 'C-101',
  entity: 'example-domain.test',
  type: 'domain',
  sourceUrl: 'https://forum.example/1',
  observedAt: '2026-09-10T14:11:30Z',
  notes: 'Registered three days before the incident.',
};

test('detectShape recognises every entity family', () => {
  assert.equal(detectShape('198.51.100.237'), 'ip');
  assert.equal(detectShape('2001:db8::1'), 'ip');
  assert.equal(detectShape('a.b@c-d.test'), 'email');
  assert.equal(detectShape('0x1cb4d861f4f409de90802d6440c0dada0fcd783f'), 'wallet');
  assert.equal(detectShape('bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'), 'wallet');
  assert.equal(detectShape('sable-nimbus.test'), 'domain');
  assert.equal(detectShape('Öökull'), 'name');
  assert.equal(detectShape('salt_drift73'), 'name');
  assert.equal(detectShape('<script>'), null);
  assert.equal(detectShape('999.1.1.1'), 'name');
});

test('a clean record passes through without issues', () => {
  const f = normalizeFinding(base, 0);
  assert.deepEqual(f.issues, []);
  assert.equal(f.key, 'F-1');
  assert.deepEqual(f.caseIds, ['C-101']);
  assert.equal(f.observedAt, '2026-09-10T14:11:30.000Z');
  assert.equal(f.sourceHost, 'forum.example');
});

test('type spelling is canonicalised', () => {
  const issues = [];
  assert.equal(normalizeType(' email ', 'a@b.test', issues), 'email');
  assert.equal(normalizeType('ALIAS', 'cobalt_harbor31', []), 'alias');
  assert.equal(normalizeType('Handle', 'x_y1', []), 'handle');
  assert.deepEqual(issues, ['type_not_canonical']);
});

test('the entity shape wins over a wrong declared type', () => {
  const issues = [];
  assert.equal(normalizeType('ipv4', 'tundra-ember.test', issues), 'domain');
  assert.deepEqual(issues, ['type_not_canonical', 'type_mismatch']);
  assert.equal(normalizeType('url', 'z.n@salt-flat.test', []), 'email');
  assert.equal(normalizeType('Domain', '192.0.2.14', []), 'ip');
});

test('a name declared as IP becomes a handle', () => {
  const issues = [];
  assert.equal(normalizeType('IP', 'zephyr_raven92', issues), 'handle');
  assert.ok(issues.includes('type_mismatch'));
});

test('unknown type with an unrecognisable entity stays unknown', () => {
  const issues = [];
  assert.equal(normalizeType(undefined, '<b>', issues), 'unknown');
  assert.ok(issues.includes('type_unknown'));
});

test('case ids: list, null and junk', () => {
  const a = [];
  assert.deepEqual(normalizeCaseIds(['C-104', 'C-122', 'C-104'], a), ['C-104', 'C-122']);
  assert.deepEqual(a, ['multiple_cases']);
  const b = [];
  assert.deepEqual(normalizeCaseIds(null, b), []);
  assert.deepEqual(b, ['case_missing']);
  const c = [];
  assert.deepEqual(normalizeCaseIds('case 7', c), ['CASE 7']);
  assert.deepEqual(c, ['case_id_invalid']);
});

test('timestamps: epoch ms, epoch s, offsets, garbage', () => {
  const i = [];
  assert.equal(normalizeTimestamp(1789082402000, i), '2026-09-10T23:20:02.000Z');
  assert.equal(normalizeTimestamp(1789082402, []), '2026-09-10T23:20:02.000Z');
  assert.deepEqual(i, ['timestamp_epoch']);
  assert.equal(normalizeTimestamp('2026-09-10T14:11:30+03:00', []), '2026-09-10T11:11:30.000Z');
  const n = [];
  normalizeTimestamp('2026-09-10T14:11:30', n);
  assert.deepEqual(n, ['timestamp_no_timezone']);
  const g = [];
  assert.equal(normalizeTimestamp('yesterday', g), null);
  assert.ok(g.includes('timestamp_invalid'));
  assert.equal(normalizeTimestamp(undefined, []), null);
});

test('sources: tracking params, trailing slash, missing scheme', () => {
  const i = [];
  assert.equal(
    normalizeSource('https://chat.example/65984?utm_source=telegram&utm_medium=share', i).url,
    'https://chat.example/65984',
  );
  assert.deepEqual(i, ['source_tracking_params']);
  assert.equal(normalizeSource('https://archive.example/31008/', []).url, 'https://archive.example/31008');
  const s = [];
  assert.equal(normalizeSource('forum.example/thread/88', s).url, 'https://forum.example/thread/88');
  assert.deepEqual(s, ['source_scheme_assumed']);
});

test('sources: unsafe schemes and empties never become links', () => {
  for (const bad of ["javascript:alert('x')", 'data:text/html,<h1>hi</h1>']) {
    const i = [];
    assert.deepEqual(normalizeSource(bad, i), { url: null, host: null });
    assert.deepEqual(i, ['source_unsafe_scheme']);
  }
  const e = [];
  assert.equal(normalizeSource('', e).url, null);
  assert.deepEqual(e, ['source_missing']);
  const inv = [];
  assert.equal(normalizeSource('https://exa mple/', inv).url, null);
  assert.deepEqual(inv, ['source_invalid']);
});

test('missing notes, whitespace entity and missing id are reported', () => {
  const f = normalizeFinding({ ...base, id: '', entity: '  onyx-quill.test ', notes: null }, 7);
  assert.equal(f.key, 'row-7');
  assert.equal(f.entity, 'onyx-quill.test');
  assert.equal(f.notes, '');
  assert.ok(f.issues.includes('id_missing'));
  assert.ok(f.issues.includes('entity_whitespace'));
  assert.ok(f.issues.includes('notes_missing'));
  assert.equal(f.raw.entity, '  onyx-quill.test ');
});

test('a non-object record is survived', () => {
  const f = normalizeFinding('garbage', 3);
  assert.ok(f.issues.includes('record_not_object'));
  assert.ok(f.issues.includes('entity_missing'));
});

test('dataset: shared ids get unique keys', () => {
  const out = normalizeDataset([base, { ...base, entity: 'other.test' }]);
  assert.deepEqual(out.map((f) => f.key), ['F-1', 'F-1~2']);
  assert.ok(out.every((f) => f.issues.includes('id_not_unique')));
});

test('dataset: formatting-only copies point at the cleanest record', () => {
  const copy = {
    ...base,
    id: 'F-2',
    entity: '  EXAMPLE-DOMAIN.TEST ',
    sourceUrl: 'https://forum.example/1?utm_source=telegram',
    observedAt: Date.parse(base.observedAt),
  };
  const other = { ...base, id: 'F-3', caseId: 'C-999' };
  const [a, b, c] = normalizeDataset([copy, base, other]);
  assert.equal(a.duplicateOf, 'F-1');
  assert.ok(a.issues.includes('duplicate'));
  assert.equal(b.duplicateOf, null);
  assert.equal(c.duplicateOf, null, 'same entity in another case is a separate finding');
});
