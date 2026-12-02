import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { normalizeDataset, TYPES } from './normalize.js';
import { expandTerm } from './glossary.js';
import { fold, highlight, parseQuery } from './text.js';

// Words analysts may type for a type, indexed so "wallet 0x1c" or
// "rahakott 0x1c" both narrow to wallets.
const TYPE_WORDS = {
  ip: 'ip ip-aadress',
  domain: 'domain domeen',
  email: 'email e-post',
  handle: 'handle username kasutajanimi',
  alias: 'alias pseudonym pseudonuum varjunimi',
  wallet: 'wallet rahakott kruptorahakott',
  unknown: 'unknown',
};

// How much a hit is worth, by where it landed.
const SCORE = { entityExact: 100, entityPrefix: 40, entityContains: 20, notes: 5, meta: 2 };
const GLOSSARY_WEIGHT = 0.8;
const MAX_LIMIT = 200;

function ftsPhrase(text) {
  return `"${text.replaceAll('"', '""')}"`;
}

export function loadFindings(path) {
  const parsed = JSON.parse(readFileSync(path, 'utf8'));
  const list = Array.isArray(parsed) ? parsed : parsed?.findings;
  if (!Array.isArray(list)) throw new Error(`${path}: expected an array or { findings: [...] }`);
  return list;
}

export class FindingStore {
  constructor(rawFindings) {
    this.findings = normalizeDataset(rawFindings);
    this.byKey = new Map(this.findings.map((f) => [f.key, f]));
    this.db = new DatabaseSync(':memory:');
    this.#build();
  }

  static fromFile(path) {
    return new FindingStore(loadFindings(path));
  }

  #build() {
    this.db.exec(`
      CREATE TABLE finding (
        rowid INTEGER PRIMARY KEY,
        key TEXT NOT NULL UNIQUE,
        type TEXT NOT NULL,
        observed_at TEXT,
        source_host TEXT,
        is_duplicate INTEGER NOT NULL
      );
      CREATE TABLE finding_case (rowid INTEGER NOT NULL, case_id TEXT NOT NULL);
      CREATE INDEX finding_case_case ON finding_case(case_id);
      -- Substring search (IP fragments, wallet prefixes, Estonian word stems).
      CREATE VIRTUAL TABLE fts_tri USING fts5(entity, notes, meta,
        content='', tokenize='trigram remove_diacritics 1');
      -- Word-prefix search for terms shorter than a trigram ("ip", "c2").
      CREATE VIRTUAL TABLE fts_word USING fts5(entity, notes, meta,
        content='', tokenize='unicode61 remove_diacritics 2');
    `);
    const insert = this.db.prepare(
      'INSERT INTO finding (rowid, key, type, observed_at, source_host, is_duplicate) VALUES (?, ?, ?, ?, ?, ?)',
    );
    const insertCase = this.db.prepare('INSERT INTO finding_case (rowid, case_id) VALUES (?, ?)');
    const insertTri = this.db.prepare('INSERT INTO fts_tri (rowid, entity, notes, meta) VALUES (?, ?, ?, ?)');
    const insertWord = this.db.prepare('INSERT INTO fts_word (rowid, entity, notes, meta) VALUES (?, ?, ?, ?)');

    this.db.exec('BEGIN');
    this.findings.forEach((f, i) => {
      const rowid = i + 1;
      const meta = [f.id ?? '', ...f.caseIds, TYPE_WORDS[f.type], f.sourceHost ?? ''].join(' ');
      insert.run(rowid, f.key, f.type, f.observedAt, f.sourceHost, f.duplicateOf ? 1 : 0);
      f.caseIds.forEach((c) => insertCase.run(rowid, c));
      insertTri.run(rowid, f.entity, f.notes, meta);
      insertWord.run(rowid, f.entity, f.notes, meta);
    });
    this.db.exec('COMMIT');
  }

  get(key) {
    return this.byKey.get(key) ?? null;
  }

  /** All records that carry this original id (the dataset has duplicate ids). */
  getById(id) {
    return this.findings.filter((f) => f.id === id || f.key === id);
  }

  /** Terms and their glossary variants, as the search will use them. */
  static plan(query) {
    return parseQuery(query).map((term) => {
      const folded = fold(term);
      return { term, folded, variants: expandTerm(folded) };
    });
  }

  search(options = {}) {
    const {
      q = '',
      types = [],
      caseId = null,
      sourceHost = null,
      from = null,
      to = null,
      includeDuplicates = false,
      sort = null,
      limit = 25,
      offset = 0,
    } = options;
    const plan = FindingStore.plan(q);
    const where = [];
    const params = [];

    for (const { folded, variants } of plan) {
      const alternatives = [folded, ...variants].map((v) => {
        if ([...v].length >= 3) {
          params.push(ftsPhrase(v));
          return 'f.rowid IN (SELECT rowid FROM fts_tri WHERE fts_tri MATCH ?)';
        }
        params.push(`${ftsPhrase(v)}*`);
        return 'f.rowid IN (SELECT rowid FROM fts_word WHERE fts_word MATCH ?)';
      });
      where.push(`(${alternatives.join(' OR ')})`);
    }
    if (types.length > 0) {
      where.push(`f.type IN (${types.map(() => '?').join(',')})`);
      params.push(...types);
    }
    if (caseId) {
      where.push('f.rowid IN (SELECT rowid FROM finding_case WHERE case_id = ?)');
      params.push(caseId);
    }
    if (sourceHost) {
      where.push('f.source_host = ?');
      params.push(sourceHost);
    }
    if (from) {
      where.push('f.observed_at >= ?');
      params.push(from);
    }
    if (to) {
      where.push('f.observed_at < ?');
      params.push(to);
    }
    if (!includeDuplicates) where.push('f.is_duplicate = 0');

    const sql = `SELECT f.key FROM finding f ${where.length ? `WHERE ${where.join(' AND ')}` : ''}`;
    const hits = this.db
      .prepare(sql)
      .all(...params)
      .map((row) => this.byKey.get(row.key));

    const effectiveSort = sort ?? (plan.length > 0 ? 'relevance' : 'newest');
    const scored = hits.map((finding) => ({ finding, score: scoreFinding(finding, plan) }));
    scored.sort(comparator(effectiveSort));

    const size = Math.min(Math.max(1, limit), MAX_LIMIT);
    const page = scored.slice(offset, offset + size);
    const needles = plan.flatMap((p) => [p.term, ...p.variants]);
    return {
      total: scored.length,
      limit: size,
      offset,
      sort: effectiveSort,
      terms: plan,
      results: page.map(({ finding, score }) => ({
        finding,
        score,
        highlight: {
          entity: highlight(finding.entity, needles),
          notes: highlight(finding.notes, needles),
        },
      })),
    };
  }

  listCases() {
    const cases = new Map();
    for (const f of this.findings) {
      if (f.duplicateOf) continue;
      const ids = f.caseIds.length ? f.caseIds : [null];
      for (const id of ids) {
        const c = cases.get(id) ?? { caseId: id, findings: 0, types: {}, firstSeen: null, lastSeen: null };
        c.findings += 1;
        c.types[f.type] = (c.types[f.type] ?? 0) + 1;
        if (f.observedAt && (!c.firstSeen || f.observedAt < c.firstSeen)) c.firstSeen = f.observedAt;
        if (f.observedAt && (!c.lastSeen || f.observedAt > c.lastSeen)) c.lastSeen = f.observedAt;
        cases.set(id, c);
      }
    }
    // Unassigned findings (caseId null) go last.
    const order = (c) => c.caseId ?? '\uffff';
    return [...cases.values()].sort((a, b) => (order(a) < order(b) ? -1 : order(a) > order(b) ? 1 : 0));
  }

  facets() {
    const types = Object.fromEntries(TYPES.map((t) => [t, 0]));
    const sources = {};
    const issues = {};
    for (const f of this.findings) {
      if (!f.duplicateOf) {
        types[f.type] = (types[f.type] ?? 0) + 1;
        if (f.sourceHost) sources[f.sourceHost] = (sources[f.sourceHost] ?? 0) + 1;
      }
      f.issues.forEach((i) => (issues[i] = (issues[i] ?? 0) + 1));
    }
    return { total: this.findings.length, types, sources, issues };
  }
}

function scoreFinding(finding, plan) {
  if (plan.length === 0) return 0;
  const entity = fold(finding.entity);
  const notes = fold(finding.notes);
  let total = 0;
  for (const { folded, variants } of plan) {
    let best = 0;
    for (const [v, weight] of [[folded, 1], ...variants.map((x) => [x, GLOSSARY_WEIGHT])]) {
      let s = SCORE.meta;
      if (entity === v) s = SCORE.entityExact;
      else if (entity.startsWith(v)) s = SCORE.entityPrefix;
      else if (contains(entity, v)) s = SCORE.entityContains;
      else if (contains(notes, v)) s = SCORE.notes;
      best = Math.max(best, s * weight);
    }
    total += best;
  }
  return Math.round(total * 10) / 10;
}

// Mirrors the index: terms of 3+ characters match anywhere (trigram index),
// shorter ones only at the start of a word (word index).
function contains(text, term) {
  if ([...term].length >= 3) return text.includes(term);
  return new RegExp(`(^|[^\\p{L}\\p{N}])${term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, 'u').test(text);
}

function byTime(direction) {
  return (a, b) => {
    const x = a.finding.observedAt ?? '';
    const y = b.finding.observedAt ?? '';
    if (x === y) return a.finding.key.localeCompare(b.finding.key);
    // Records without a time always go last.
    if (!x) return 1;
    if (!y) return -1;
    return direction * x.localeCompare(y);
  };
}

function comparator(sort) {
  if (sort === 'oldest') return byTime(1);
  if (sort === 'newest') return byTime(-1);
  const newest = byTime(-1);
  return (a, b) => b.score - a.score || newest(a, b);
}
