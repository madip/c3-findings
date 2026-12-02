// Turns one raw record from findings.json into a clean, uniformly shaped finding.
// Nothing is thrown away: every raw value that had to be changed or guessed is
// kept under `raw`, and the reason is listed in `issues`, so an analyst can see
// exactly what the tool assumed.

export const TYPES = ['ip', 'domain', 'email', 'handle', 'alias', 'wallet'];

const TYPE_SYNONYMS = {
  ipv4: 'ip',
  ipv6: 'ip',
  'ip-address': 'ip',
  mail: 'email',
  'e-mail': 'email',
  username: 'handle',
  user: 'handle',
  pseudonym: 'alias',
  nickname: 'alias',
  crypto: 'wallet',
};

const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
const IPV6 = /^(?=.*:)[0-9a-f:]{2,39}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ETH_WALLET = /^0x[0-9a-f]{40}$/i;
const BTC_WALLET = /^(bc1[02-9ac-hj-np-z]{11,71}|[13][1-9A-HJ-NP-Za-km-z]{25,34})$/;
const DOMAIN = /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/i;
const NAME_LIKE = /^[\p{L}\p{N}_.\- ]{1,64}$/u;
const CASE_ID = /^C-\d+$/;

/** What the entity value itself looks like, independent of the declared type. */
export function detectShape(entity) {
  if (IPV4.test(entity) || IPV6.test(entity)) return 'ip';
  if (EMAIL.test(entity)) return 'email';
  if (ETH_WALLET.test(entity) || BTC_WALLET.test(entity)) return 'wallet';
  if (DOMAIN.test(entity)) return 'domain';
  if (NAME_LIKE.test(entity)) return 'name';
  return null;
}

export function normalizeType(rawType, entity, issues) {
  const declared = typeof rawType === 'string' ? rawType.trim().toLowerCase() : '';
  const canonical = TYPE_SYNONYMS[declared] ?? declared;
  if (canonical !== rawType) issues.push('type_not_canonical');

  const shape = detectShape(entity);
  if (shape && shape !== 'name') {
    if (shape !== canonical) issues.push('type_mismatch');
    return shape;
  }
  // Handles and aliases cannot be told apart by their shape, so a declared
  // handle/alias is trusted; anything else that looks like a name becomes a handle.
  if (canonical === 'handle' || canonical === 'alias') return canonical;
  if (shape === 'name') {
    issues.push('type_mismatch');
    return 'handle';
  }
  issues.push('type_unknown');
  return 'unknown';
}

export function normalizeCaseIds(rawCase, issues) {
  const list = Array.isArray(rawCase) ? rawCase : rawCase == null ? [] : [rawCase];
  if (Array.isArray(rawCase)) issues.push('multiple_cases');
  const ids = [
    ...new Set(list.filter((c) => typeof c === 'string').map((c) => c.trim().toUpperCase())),
  ];
  if (ids.length === 0) issues.push('case_missing');
  if (ids.some((c) => !CASE_ID.test(c))) issues.push('case_id_invalid');
  return ids;
}

export function normalizeTimestamp(raw, issues) {
  let date = null;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    // 13 digits are epoch milliseconds, 10 digits are epoch seconds.
    date = new Date(raw < 1e11 ? raw * 1000 : raw);
    issues.push('timestamp_epoch');
  } else if (typeof raw === 'string' && raw.trim() !== '') {
    const text = raw.trim();
    if (!/(Z|[+-]\d\d:?\d\d)$/i.test(text)) issues.push('timestamp_no_timezone');
    date = new Date(text);
  }
  if (!date || Number.isNaN(date.getTime())) {
    issues.push('timestamp_invalid');
    return null;
  }
  return date.toISOString();
}

const TRACKING_PARAM = /^(utm_\w+|fbclid|gclid)$/i;

export function normalizeSource(raw, issues) {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (text === '') {
    issues.push('source_missing');
    return { url: null, host: null };
  }
  let candidate = text;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(candidate)) {
    candidate = `https://${candidate}`;
    issues.push('source_scheme_assumed');
  }
  let url;
  try {
    url = new URL(candidate);
  } catch {
    issues.push('source_invalid');
    return { url: null, host: null };
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    // javascript:, data: and friends must never become a clickable link.
    issues.push('source_unsafe_scheme');
    return { url: null, host: null };
  }
  const tracking = [...url.searchParams.keys()].filter((k) => TRACKING_PARAM.test(k));
  if (tracking.length > 0) {
    tracking.forEach((k) => url.searchParams.delete(k));
    issues.push('source_tracking_params');
  }
  if (url.pathname.length > 1 && url.pathname.endsWith('/')) {
    url.pathname = url.pathname.replace(/\/+$/, '');
  }
  return { url: url.toString(), host: url.hostname };
}

/** Case-insensitive identity of an entity, used to spot the same artefact twice. */
export function entityKey(type, entity) {
  return `${type}:${entity.normalize('NFC').toLowerCase()}`;
}

export function normalizeFinding(raw, index) {
  const issues = [];
  const record = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  if (record !== raw) issues.push('record_not_object');

  const rawEntity = typeof record.entity === 'string' ? record.entity : '';
  const entity = rawEntity.normalize('NFC').trim();
  if (entity !== rawEntity) issues.push('entity_whitespace');
  if (entity === '') issues.push('entity_missing');

  const id = typeof record.id === 'string' && record.id.trim() !== '' ? record.id.trim() : null;
  if (!id) issues.push('id_missing');

  const type = normalizeType(record.type, entity, issues);
  const caseIds = normalizeCaseIds(record.caseId, issues);
  const observedAt = normalizeTimestamp(record.observedAt, issues);
  const source = normalizeSource(record.sourceUrl, issues);

  let notes = '';
  if (typeof record.notes === 'string') notes = record.notes.trim();
  else issues.push('notes_missing');

  return {
    key: id ?? `row-${index}`,
    id,
    entity,
    type,
    caseIds,
    observedAt,
    sourceUrl: source.url,
    sourceHost: source.host,
    notes,
    issues,
    duplicateOf: null,
    raw: {
      id: record.id,
      entity: record.entity,
      type: record.type,
      caseId: record.caseId,
      observedAt: record.observedAt,
      sourceUrl: record.sourceUrl,
      notes: record.notes,
    },
  };
}

function duplicateSignature(f) {
  return [entityKey(f.type, f.entity), f.caseIds.join(','), f.sourceUrl ?? '', f.observedAt ?? ''].join('|');
}

/**
 * Normalises the whole dataset: unique keys for records that share an id, and
 * near-duplicate detection (same entity, case, source and instant, differing
 * only in formatting). The cleanest copy stays canonical; the others point to it.
 */
export function normalizeDataset(rawFindings) {
  const findings = rawFindings.map((raw, i) => normalizeFinding(raw, i));

  const byId = Map.groupBy(findings.filter((f) => f.id), (f) => f.id);
  for (const group of byId.values()) {
    if (group.length < 2) continue;
    group.forEach((f, n) => {
      f.issues.push('id_not_unique');
      if (n > 0) f.key = `${f.id}~${n + 1}`;
    });
  }

  const bySignature = Map.groupBy(findings, duplicateSignature);
  for (const group of bySignature.values()) {
    if (group.length < 2) continue;
    const [canonical, ...copies] = [...group].sort(
      (a, b) => a.issues.length - b.issues.length || a.key.localeCompare(b.key),
    );
    for (const copy of copies) {
      copy.duplicateOf = canonical.key;
      copy.issues.push('duplicate');
    }
  }
  return findings;
}
