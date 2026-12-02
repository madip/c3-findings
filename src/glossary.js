// A small, curated Estonian ↔ English glossary for the vocabulary analysts use
// in notes. Each group holds folded (lowercase, no diacritics) stems that mean
// the same thing; a query term that hits one stem also searches the others.
// Stems are deliberately short so they match inflected Estonian forms as
// substrings ("ongitsus" matches "õngitsuskampaanias").
//
// This is not machine translation. It covers the domain words that appear in
// the data and that an analyst is likely to type, and it is easy to extend.

export const GLOSSARY = [
  ['phishing', 'ongitsus', 'andmepuug'],
  ['domain', 'domeen'],
  ['register', 'registreeri'],
  ['incident', 'attack', 'runnak', 'intsident'],
  ['password', 'parool', 'salasona'],
  ['hash', 'rasi'],
  ['encrypt', 'sifreeri', 'kruptee'],
  ['file', 'fail'],
  ['user', 'kasutaja'],
  ['message', 'sonum'],
  ['source', 'allika'],
  ['unreliable', 'uncertain', 'low confidence', 'ebakindel', 'ebausaldus'],
  ['verify', 'verification', 'kontroll'],
  ['login', 'log in', 'sign-in', 'sisselogimi'],
  ['night', 'oosel', 'oine'],
  ['leak', 'lekki', 'leke', 'lekke'],
  ['chat', 'vestlus'],
  ['three', 'kolm'],
  ['days', 'paeva'],
  ['same', 'sama'],
  ['beacon', 'majakas'],
  ['c2', 'command and control', 'juhtserver'],
  ['observed', 'seen', 'nahtud', 'taheldat'],
  ['journal', 'log', 'zurnaal', 'logi'],
  ['repeated', 'korduv'],
  ['campaign', 'kampaania'],
  ['wallet', 'rahakott'],
  ['email', 'e-mail', 'e-post', 'meiliaadress'],
  ['ip address', 'ip-aadress'],
  ['alias', 'pseudonym', 'pseudonuum', 'varjunimi'],
  ['handle', 'username', 'kasutajanimi'],
];

const MIN_PREFIX = 4;

/**
 * Returns the other-language variants for one folded query term. A term
 * triggers a group when it starts with one of the stems ("domeeni" → domeen),
 * or when it is a prefix of a stem and long enough to be meaningful
 * ("regist" → register).
 */
export function expandTerm(foldedTerm) {
  const variants = new Set();
  for (const group of GLOSSARY) {
    const hit = group.some(
      (stem) =>
        foldedTerm.startsWith(stem) || (foldedTerm.length >= MIN_PREFIX && stem.startsWith(foldedTerm)),
    );
    if (hit) group.forEach((stem) => variants.add(stem));
  }
  variants.delete(foldedTerm);
  return [...variants];
}
