// Search UI. Everything that comes from the data is put on the page with
// textContent or as an attribute value, never as HTML: entities and notes are
// collected from untrusted sources and some of them contain markup.

const PAGE_SIZE = 25;
const TYPE_LABELS = {
  ip: 'IP',
  domain: 'domeen',
  email: 'e-post',
  handle: 'kasutajanimi',
  alias: 'alias',
  wallet: 'rahakott',
  unknown: 'tundmatu',
};

// Data-quality issues: what the analyst reads, and whether it is a real
// problem (red) or only a normalisation the tool did (amber).
const ISSUES = {
  source_unsafe_scheme: ['allika aadress ohtlik, ei lingita', 'error'],
  source_invalid: ['allika aadress vigane', 'error'],
  source_missing: ['allikas puudub', 'error'],
  timestamp_invalid: ['aeg puudub või vigane', 'error'],
  case_missing: ['juhtum puudub', 'error'],
  case_id_invalid: ['juhtumi tunnus vigane', 'error'],
  id_missing: ['id puudub', 'error'],
  id_not_unique: ['sama id on mitmel kirjel', 'error'],
  entity_missing: ['olem puudub', 'error'],
  record_not_object: ['kirje vigane', 'error'],
  type_mismatch: ['deklareeritud tüüp ei vastanud väärtusele', 'warn'],
  type_unknown: ['tüüp tundmatu', 'warn'],
  type_not_canonical: ['tüübi kirjapilt parandatud', 'warn'],
  multiple_cases: ['seotud mitme juhtumiga', 'warn'],
  timestamp_epoch: ['aeg oli Unixi ajatemplina', 'warn'],
  timestamp_no_timezone: ['ajal polnud ajavööndit', 'warn'],
  source_scheme_assumed: ['allika aadressil puudus https://', 'warn'],
  source_tracking_params: ['allikast eemaldati jälgimisparameetrid', 'warn'],
  entity_whitespace: ['olemi ümber oli tühikuid', 'warn'],
  notes_missing: ['märkmed puuduvad', 'warn'],
  duplicate: ['duplikaat', 'warn'],
};
// Issues worth a red flag right on the result card.
const CARD_FLAGS = {
  source_unsafe_scheme: 'ohtlik allikas',
  source_missing: 'allikas puudub',
  timestamp_invalid: 'aeg puudub',
  case_missing: 'juhtum puudub',
  id_not_unique: 'id ei ole unikaalne',
  type_mismatch: 'tüüp parandatud',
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

function formatTime(iso, { dateOnly = false } = {}) {
  if (!iso) return 'aeg teadmata';
  const opts = dateOnly
    ? { timeZone: 'Europe/Tallinn', day: '2-digit', month: '2-digit', year: 'numeric' }
    : { timeZone: 'Europe/Tallinn', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' };
  const text = new Date(iso).toLocaleString('et-EE', opts);
  return dateOnly ? text : `${text} (Tallinn)`;
}

const typeBadge = (type) => el('span', { class: `type type-${type}`, text: TYPE_LABELS[type] ?? type });
const findingHref = (key) => `#/f/${encodeURIComponent(key)}`;
const cases = (ids) => (ids.length ? ids.join(', ') : 'juhtumita');

// ---- state in the URL: #/?q=…&type=ip&type=email  or  #/f/F-10327 ----

let lastListHash = '#/';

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
  // Leave the box alone while it already says the same thing (the user may be
  // mid-word with a trailing space); otherwise follow the URL (back button, links).
  const q = p.get('q') ?? '';
  if ($('q').value.trim() !== q) $('q').value = q;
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
  if (replace) {
    history.replaceState(null, '', hash);
    render();
  } else location.hash = hash;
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
  const flags = r.issues.filter((i) => CARD_FLAGS[i]).map((i) => el('span', { class: 'flag', text: CARD_FLAGS[i] }));
  return el(
    'li',
    { class: r.duplicateOf ? 'result dup' : 'result' },
    el('a', { href: findingHref(r.key), class: 'entity' }, highlighted(r.highlight?.entity, r.entity)),
    typeBadge(r.type),
    flags,
    el('div', {
      class: 'meta',
      text: [cases(r.caseIds), formatTime(r.observedAt), r.sourceHost ?? 'allikas puudub', r.key].join(' · ') +
        (r.duplicateOf ? ` · koopia kirjest ${r.duplicateOf}` : ''),
    }),
    el('p', { class: 'notes' }, r.notes ? highlighted(r.highlight?.notes, r.notes) : 'märkmed puuduvad'),
  );
}

function showState(kind, title, text, retry) {
  $('results').replaceChildren();
  $('pager').hidden = true;
  if (!kind) {
    $('state').replaceChildren();
    return;
  }
  const box = el(
    'div',
    { class: `state state-${kind}`, role: kind === 'error' ? 'alert' : null },
    el('h2', { text: title }),
    el('p', { text }),
  );
  if (retry) {
    const btn = el('button', { type: 'button', class: 'btn', text: 'Proovi uuesti' });
    btn.addEventListener('click', retry);
    box.append(btn);
  }
  $('state').replaceChildren(box);
}

function showLoading() {
  $('status').textContent = 'Otsin…';
  $('status').classList.add('loading');
  $('state').replaceChildren();
  $('results').setAttribute('aria-busy', 'true');
  if ($('results').children.length === 0) {
    $('results').replaceChildren(...[1, 2, 3].map(() => el('li', { class: 'result skeleton' }, el('span'))));
  }
}

async function renderList(params) {
  $('list-view').hidden = false;
  $('detail-view').hidden = true;
  lastListHash = location.hash || '#/';
  fillForm(params);
  const offset = Number(params.get('offset') ?? 0);
  const query = new URLSearchParams(params);
  query.set('limit', PAGE_SIZE);
  showLoading();
  let data;
  try {
    data = await api(`/api/findings?${query}`);
  } catch (e) {
    if (e.name === 'AbortError') return;
    $('status').classList.remove('loading');
    $('results').removeAttribute('aria-busy');
    $('status').textContent = '';
    showState('error', 'Leidude laadimine ebaõnnestus', e.message, () => renderList(params));
    return;
  }
  $('status').classList.remove('loading');
  $('results').removeAttribute('aria-busy');

  const pages = Math.max(1, Math.ceil(data.total / PAGE_SIZE));
  const page = Math.floor(offset / PAGE_SIZE) + 1;
  const expanded = data.terms.flatMap((t) => t.variants);
  const parts = [`${data.total} leidu`];
  if (params.get('q')) parts.push(`päring „${params.get('q')}”`);
  if (data.total > PAGE_SIZE) parts.push(`leht ${page} / ${pages}`);
  if (expanded.length) parts.push(`otsiti ka: ${expanded.join(', ')}`);
  $('status').textContent = parts.join(' · ');

  if (data.total === 0) {
    showState('empty', 'Tulemusi ei leitud', 'Proovi lühemat päringut, eemalda filtreid või lülita sisse „näita duplikaate”.');
    return;
  }
  $('state').replaceChildren();
  $('results').replaceChildren(...data.results.map(resultItem));
  $('pager').hidden = data.total <= PAGE_SIZE;
  $('prev').disabled = offset === 0;
  $('next').disabled = offset + PAGE_SIZE >= data.total;
  $('page').textContent = `${page} / ${pages}`;
}

function page(delta) {
  const { params } = readRoute();
  const offset = Math.max(0, Number(params.get('offset') ?? 0) + delta * PAGE_SIZE);
  if (offset) params.set('offset', offset);
  else params.delete('offset');
  go(params);
}

// ---- detail view ----

function row(label, value, { mono = false } = {}) {
  return el('tr', {}, el('th', { scope: 'row', text: label }), el('td', { class: mono ? 'mono' : null }, value));
}

function relatedItem(o, why) {
  return el(
    'li',
    {},
    el('a', { class: 'entity', href: findingHref(o.key), text: o.entity }),
    ' ',
    typeBadge(o.type),
    ' ',
    el('span', { class: 'meta', text: `${why} · ${cases(o.caseIds)} · ${formatTime(o.observedAt, { dateOnly: true })} · ${o.key}` }),
  );
}

async function renderDetail(key) {
  $('list-view').hidden = true;
  $('detail-view').hidden = false;
  $('back').setAttribute('href', lastListHash);
  const box = $('detail');
  box.replaceChildren(el('p', { id: 'detail-status', class: 'meta', text: 'Laen…' }));
  let f;
  try {
    f = await api(`/api/findings/${encodeURIComponent(key)}`);
  } catch (e) {
    if (e.name === 'AbortError') return;
    box.replaceChildren(
      el('div', { class: 'state state-error', role: 'alert' }, el('h2', { text: 'Leidu ei õnnestunud avada' }), el('p', { text: e.message })),
    );
    return;
  }

  const source = f.sourceUrl
    ? el('a', { href: f.sourceUrl, target: '_blank', rel: 'noopener noreferrer', text: f.sourceUrl })
    : [
        el('span', { class: 'mono', text: JSON.stringify(f.raw.sourceUrl ?? null) }),
        ' ',
        el('span', { class: 'flag', text: 'link puudub' }),
      ];

  const related = [
    ...f.related.duplicates.map((o) => relatedItem(o, 'sama kirje koopia')),
    ...f.related.sameId.map((o) => relatedItem(o, 'sama id')),
    ...f.related.sameEntity.map((o) => relatedItem(o, 'sama olem')),
  ];
  const issues = f.issues.map((i) => {
    const [text, level] = ISSUES[i] ?? [i, 'warn'];
    return el('li', { class: level === 'warn' ? 'issue warn' : 'issue', text });
  });

  box.replaceChildren(
    el('h2', {}, el('span', { class: 'entity', text: f.entity }), ' ', typeBadge(f.type)),
    el(
      'table',
      { class: 'fields' },
      el(
        'tbody',
        {},
        row('Id', `${f.id ?? '—'}${f.key !== f.id ? ` (võti ${f.key})` : ''}`, { mono: true }),
        row('Juhtum', f.caseIds.length ? f.caseIds.join(', ') : 'puudub'),
        row('Vaadeldud', formatTime(f.observedAt)),
        row('Allikas', source),
        row('Märkmed', f.notes || 'puuduvad'),
        row('Duplikaat', f.duplicateOf ? el('a', { href: findingHref(f.duplicateOf), text: `jah, koopia kirjest ${f.duplicateOf}` }) : 'ei'),
      ),
    ),
    el('h3', { text: 'Seotud' }),
    related.length ? el('ul', { class: 'related' }, related) : el('p', { class: 'meta', text: 'Seotud kirjeid ei ole.' }),
    el('h3', { text: 'Andmekvaliteet' }),
    issues.length ? el('ul', { class: 'quality' }, issues) : el('p', { class: 'meta', text: 'Märkusi ei ole.' }),
    el('details', {}, el('summary', { text: 'Algandmed (nii nagu failis)' }), el('pre', { text: JSON.stringify(f.raw, null, 2) })),
  );
  document.title = `${f.entity} — C3 · Leiud`;
}

// ---- wiring ----

function render() {
  const route = readRoute();
  if (route.view === 'detail') renderDetail(route.key);
  else {
    document.title = 'C3 · Leiud — leidude otsing';
    renderList(route.params);
  }
}

async function init() {
  const [facets, caseList] = await Promise.all([api('/api/facets'), fetch('/api/cases').then((r) => r.json())]);
  for (const [type, count] of Object.entries(facets.types)) {
    $('types').append(
      el('label', { class: 'check' }, el('input', { type: 'checkbox', name: 'type', value: type }), ` ${TYPE_LABELS[type] ?? type} ${count}`),
    );
  }
  for (const c of caseList.cases) {
    if (c.caseId) $('case').append(el('option', { value: c.caseId, text: `${c.caseId} (${c.findings})` }));
  }

  let timer;
  const onChange = (e) => {
    if (e.target.id === 'filters-toggle') return;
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
  $('q-clear').addEventListener('click', () => {
    $('q').value = '';
    $('q').focus();
    go(formParams(), { replace: true });
  });
  $('prev').addEventListener('click', () => page(-1));
  $('next').addEventListener('click', () => page(1));
  window.addEventListener('hashchange', render);
  render();
}

init();
