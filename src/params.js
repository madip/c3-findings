// Validation of search parameters, shared by the HTTP API and the MCP tools so
// both front doors accept exactly the same thing.
import { TYPES } from './normalize.js';

export const SEARCHABLE_TYPES = [...TYPES, 'unknown'];
export const SORTS = ['relevance', 'newest', 'oldest'];

export class ParamError extends Error {}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Accepts YYYY-MM-DD or a full ISO timestamp. A bare date as an upper bound
 * means "through the end of that day" (UTC), so to=2026-09-30 includes the 30th.
 */
export function parseDate(value, name, { endOfDay = false } = {}) {
  if (value == null || value === '') return null;
  const text = String(value).trim();
  const date = new Date(DATE_ONLY.test(text) ? `${text}T00:00:00Z` : text);
  if (Number.isNaN(date.getTime())) throw new ParamError(`${name}: not a date: ${text}`);
  if (endOfDay && DATE_ONLY.test(text)) date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString();
}

function parseInteger(value, name, { min, max, fallback }) {
  if (value == null || value === '') return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new ParamError(`${name}: expected an integer from ${min} to ${max}`);
  }
  return n;
}

function parseTypes(value) {
  const list = (Array.isArray(value) ? value : value == null ? [] : [value])
    .flatMap((v) => String(v).split(','))
    .map((v) => v.trim().toLowerCase())
    .filter(Boolean);
  for (const t of list) {
    if (!SEARCHABLE_TYPES.includes(t)) {
      throw new ParamError(`type: unknown type "${t}" (expected one of ${SEARCHABLE_TYPES.join(', ')})`);
    }
  }
  return [...new Set(list)];
}

function parseBoolean(value) {
  if (typeof value === 'boolean') return value;
  return ['1', 'true', 'yes', 'on'].includes(String(value ?? '').toLowerCase());
}

/** Builds store.search() options from loosely typed input (query string or tool arguments). */
export function searchOptions(input, { maxLimit = 200, defaultLimit = 25 } = {}) {
  const q = input.q ?? input.query ?? '';
  if (typeof q !== 'string') throw new ParamError('query: expected a string');
  if (q.length > 500) throw new ParamError('query: longer than 500 characters');
  const sort = input.sort ?? null;
  if (sort != null && sort !== '' && !SORTS.includes(sort)) {
    throw new ParamError(`sort: expected one of ${SORTS.join(', ')}`);
  }
  const caseId = input.caseId ?? input.case ?? null;
  const from = parseDate(input.from, 'from');
  const to = parseDate(input.to, 'to', { endOfDay: true });
  if (from && to && from >= to) throw new ParamError('from: must be before to');
  return {
    q,
    types: parseTypes(input.type),
    caseId: caseId ? String(caseId).trim().toUpperCase() : null,
    sourceHost: input.source ? String(input.source).trim().toLowerCase() : null,
    from,
    to,
    includeDuplicates: parseBoolean(input.includeDuplicates ?? input.duplicates),
    sort: sort || null,
    limit: parseInteger(input.limit, 'limit', { min: 1, max: maxLimit, fallback: defaultLimit }),
    offset: parseInteger(input.offset, 'offset', { min: 0, max: 1_000_000, fallback: 0 }),
  };
}
