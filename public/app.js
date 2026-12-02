// Search UI. Everything that comes from the data is put on the page with
// textContent or as an attribute value, never as HTML: entities and notes are
// collected from untrusted sources and some of them contain markup.

const PAGE_SIZE = 25;
const TYPE_LABELS = {
  ip: 'IP-aadress',
  domain: 'domeen',
  email: 'e-post',
  handle: 'kasutajanimi',
  alias: 'pseudonüüm',
  wallet: 'krüptorahakott',
  unknown: 'tundmatu',
};
const ISSUE_LABELS = {
  type_not_canonical: 'tüübi kirjapilt parandatud',
  type_mismatch: 'deklareeritud tüüp ei vastanud väärtusele',
  type_unknown: 'tüüp tundmatu',
  multiple_cases: 'seotud mitme juhtumiga',
  case_missing: 'juhtum puudub',
  case_id_invalid: 'juhtumi tunnus vigane',
  timestamp_epoch: 'aeg oli Unixi ajatemplina',
  timestamp_no_timezone: 'ajal polnud ajavööndit',
  timestamp_invalid: 'aeg puudub või vigane',
  source_missing: 'allikas puudub',
  source_scheme_assumed: 'allika aadressil puudus https://',
  source_invalid: 'allika aadress vigane',
  source_unsafe_scheme: 'allika aadress ohtlik (ei lingita)',
  source_tracking_params: 'allikast eemaldati jälgimisparameetrid',
  entity_whitespace: 'olemi ümber oli tühikuid',
  entity_missing: 'olem puudub',
  notes_missing: 'märkmed puuduvad',
  id_missing: 'id puudub',
  id_not_unique: 'sama id on mitmel kirjel',
  duplicate: 'duplikaat',
  record_not_object: 'kirje vigane',
};

const $ = (id) => document.getElementById(id);

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else node.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children.flat()) if (c != null) node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return node;
}

function highlighted(segments, fallback) {
  if (!segments || segments.length === 0) return document.createTextNode(fallback ?? '');
  const frag = document.createDocumentFragment();
  for (const s of segments) frag.append(s.match ? el('mark', { text: s.text }) : document.createTextNode(s.text));
  return frag;
}

function formatTime(iso) {
  if (!iso) return 'aeg teadmata';
  const d = new Date(iso);
  return `${d.toLocaleString('et-EE', { timeZone: 'Europe/Tallinn', dateStyle: 'short', timeStyle: 'medium' })} (Tallinn)`;
}

const typeBadge = (type) => el('span', { class: `type type-${type}`, text: TYPE_LABELS[type] ?? type });

// ---- state in the URL: #/?q=…&type=ip&type=email  or  #/f/F-10327 ----

function readRoute() {
  const hash = location.hash.replace(/^#/, '') || '/';
  const detail = /^\/f\/(.+)$/.exec(hash);
  if (detail) return { view: 'detail', key: decodeURIComponent(detail[1]) };
  const params = new URLSearchParams(hash.split('?')[1] ?? '');
  return { view: 'list', params };
}

function formParams() {
  const p = new URLSearchParams();
  const set = (k, v) => v && p.set(k, v);
  set('q', $('q').value.trim());
  document.querySelectorAll('#types input:checked').forEach((i) => p.append('type', i.value));
  set('case', $('case').value);
  set('from', $('from').value);
  set('to', $('to').value);
  set('sort', $('sort').value);
  if ($('duplicates').checked) p.set('duplicates', '1');
  return p;
}

function fillForm(p) {
  $('q').value = p.get('q') ?? '';
  const types = p.getAll('type');
  document.querySelectorAll('#types input').forEach((i) => (i.checked = types.includes(i.value)));
  $('case').value = p.get('case') ?? '';
  $('from').value = p.get('from') ?? '';
  $('to').value = p.get('to') ?? '';
  $('sort').value = p.get('sort') ?? '';
  $('duplicates').checked = p.get('duplicates') === '1';
}

function go(params, { replace = false } = {}) {
  const hash = `#/?${params}`;
  if (replace) history.replaceState(null, '', hash);
  else location.hash = hash;
  if (replace) render();
}

// ---- data ----

let pending;
async function api(path) {
  pending?.abort();
  pending = new AbortController();
  const res = await fetch(path, { signal: pending.signal, headers: { accept: 'application/json' } });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error ?? res.statusText);
  return body;
}

// ---- list view ----

function resultItem(r) {
  return el(
    'li',
    { class: r.duplicateOf ? 'result dup' : 'result' },
    el(
      'a',
      { href: `#/f/${encodeURIComponent(r.key)}`, class: 'entity' },
      highlighted(r.highlight?.entity, r.entity),
    ),
    ' ',
    typeBadge(r.type),
    el(
      'div',
      { class: 'meta' },
      `${r.caseIds.join(', ') || 'juhtumita'} · ${formatTime(r.observedAt)} · ${r.sourceHost ?? 'allikas puudub'} · ${r.key}`,
      r.duplicateOf ? el('span', { class: 'flag', text: ` duplikaat: ${r.duplicateOf}` }) : null,
    ),
    el('p', { class: 'notes' }, r.notes ? highlighted(r.highlight?.notes, r.notes) : el('em', { text: 'märkmed puuduvad' })),
  );
}

async function renderList(params) {
  $('list-view').hidden = false;
  $('detail-view').hidden = true;
  fillForm(params);
  const offset = Number(params.get('offset') ?? 0);
  const query = new URLSearchParams(params);
  query.set('limit', PAGE_SIZE);
  $('status').textContent = 'Otsin…';
  let data;
  try {
    data = await api(`/api/findings?${query}`);
  } catch (e) {
    if (e.name === 'AbortError') return;
    $('status').textContent = `Viga: ${e.message}`;
    $('results').replaceChildren();
    $('pager').hidden = true;
    return;
  }
  const expanded = data.terms.flatMap((t) => t.variants);
  const shown = data.total === 0 ? 0 : `${offset + 1}–${Math.min(offset + PAGE_SIZE, data.total)}`;
  $('status').textContent =
    `${data.total} leidu${data.total ? `, näitan ${shown}` : ''}` +
    (expanded.length ? `. Otsiti ka: ${expanded.join(', ')}` : '');
  $('results').replaceChildren(...data.results.map(resultItem));
  $('pager').hidden = data.total <= PAGE_SIZE;
  $('prev').disabled = offset === 0;
  $('next').disabled = offset + PAGE_SIZE >= data.total;
  $('page').textContent = `${Math.floor(offset / PAGE_SIZE) + 1} / ${Math.max(1, Math.ceil(data.total / PAGE_SIZE))}`;
}

function page(delta) {
  const { params } = readRoute();
  const offset = Math.max(0, Number(params.get('offset') ?? 0) + delta * PAGE_SIZE);
  if (offset) params.set('offset', offset);
  else params.delete('offset');
  go(params);
}

// ---- detail view ----

function row(label, value) {
  return el('tr', {}, el('th', { scope: 'row', text: label }), el('td', {}, value));
}

const findingLink = (key) => el('a', { href: `#/f/${encodeURIComponent(key)}`, text: key });

async function renderDetail(key) {
  $('list-view').hidden = true;
  $('detail-view').hidden = false;
  const box = $('detail');
  box.replaceChildren(el('p', { text: 'Laen…' }));
  let f;
  try {
    f = await api(`/api/findings/${encodeURIComponent(key)}`);
  } catch (e) {
    if (e.name !== 'AbortError') box.replaceChildren(el('p', { text: `Viga: ${e.message}` }));
    return;
  }
  const source = f.sourceUrl
    ? el('a', { href: f.sourceUrl, target: '_blank', rel: 'noopener noreferrer', text: f.sourceUrl })
    : el('span', { class: 'flag', text: `link puudub (algväärtus: ${JSON.stringify(f.raw.sourceUrl ?? null)})` });
  const list = (items, render) => (items.length ? el('ul', {}, items.map((i) => el('li', {}, render(i)))) : '—');

  box.replaceChildren(
    el('h2', {}, el('span', { class: 'entity', text: f.entity }), ' ', typeBadge(f.type)),
    el(
      'table',
      { class: 'fields' },
      row('Id', `${f.id ?? '—'}${f.key !== f.id ? ` (võti ${f.key})` : ''}`),
      row('Juhtum', f.caseIds.length ? f.caseIds.join(', ') : 'puudub'),
      row('Vaadeldud', formatTime(f.observedAt)),
      row('Allikas', source),
      row('Märkmed', f.notes || el('em', { text: 'puuduvad' })),
      row('Duplikaat', f.duplicateOf ? findingLink(f.duplicateOf) : 'ei'),
    ),
    el('h3', { text: 'Seotud' }),
    el(
      'table',
      { class: 'fields' },
      row('Sama kirje koopiad', list(f.related.duplicates, findingLink)),
      row('Sama id-ga kirjed', list(f.related.sameId, findingLink)),
      row(
        'Sama olem mujal',
        list(f.related.sameEntity, (o) => [findingLink(o.key), ` ${o.caseIds.join(', ') || 'juhtumita'} · ${formatTime(o.observedAt)}`]),
      ),
    ),
    el('h3', { text: 'Andmekvaliteet' }),
    list(f.issues, (i) => ISSUE_LABELS[i] ?? i),
    el('details', {}, el('summary', { text: 'Algandmed (nii nagu failis)' }), el('pre', { text: JSON.stringify(f.raw, null, 2) })),
  );
  document.title = `${f.entity} – Leiud`;
}

// ---- wiring ----

function render() {
  const route = readRoute();
  if (route.view === 'detail') renderDetail(route.key);
  else {
    document.title = 'Leiud';
    renderList(route.params);
  }
}

async function init() {
  const [facets, cases] = await Promise.all([api('/api/facets'), fetch('/api/cases').then((r) => r.json())]);
  for (const [type, count] of Object.entries(facets.types)) {
    $('types').append(el('label', { class: 'check' }, el('input', { type: 'checkbox', name: 'type', value: type }), ` ${TYPE_LABELS[type] ?? type} (${count})`));
  }
  for (const c of cases.cases) {
    if (c.caseId) $('case').append(el('option', { value: c.caseId, text: `${c.caseId} (${c.findings})` }));
  }

  let timer;
  const onChange = () => {
    clearTimeout(timer);
    timer = setTimeout(() => go(formParams(), { replace: true }), 200);
  };
  $('search').addEventListener('input', onChange);
  $('search').addEventListener('change', onChange);
  $('search').addEventListener('submit', (e) => {
    e.preventDefault();
    go(formParams());
  });
  $('search').addEventListener('reset', () => setTimeout(() => go(new URLSearchParams()), 0));
  $('prev').addEventListener('click', () => page(-1));
  $('next').addEventListener('click', () => page(1));
  window.addEventListener('hashchange', render);
  render();
}

init();
