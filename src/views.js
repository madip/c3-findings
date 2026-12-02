// The public shape of a finding, used by both the HTTP API and the MCP tools.
import { entityKey } from './normalize.js';

export function summary(f) {
  return {
    key: f.key,
    id: f.id,
    type: f.type,
    entity: f.entity,
    caseIds: f.caseIds,
    observedAt: f.observedAt,
    sourceUrl: f.sourceUrl,
    sourceHost: f.sourceHost,
    notes: f.notes,
    duplicateOf: f.duplicateOf,
    issues: f.issues,
  };
}

/** Full record plus what an analyst wants next: copies, id clashes, the same entity elsewhere. */
export function detail(store, f) {
  const identity = entityKey(f.type, f.entity);
  const others = store.findings.filter((o) => o !== f);
  return {
    ...summary(f),
    raw: f.raw,
    related: {
      duplicates: others.filter((o) => o.duplicateOf === f.key).map((o) => o.key),
      sameId: f.id ? others.filter((o) => o.id === f.id).map((o) => o.key) : [],
      sameEntity: others
        .filter((o) => !o.duplicateOf && o.key !== f.duplicateOf && entityKey(o.type, o.entity) === identity)
        .map((o) => ({ key: o.key, caseIds: o.caseIds, observedAt: o.observedAt })),
    },
  };
}
