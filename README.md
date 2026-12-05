# c3-findings

Väike rakendus uurimiste käigus kogutud leidude (domeen, IP-aadress, e-post,
kasutajanimi, pseudonüüm, krüptorahakott) otsimiseks ja sirvimiseks:

- **veebiliides**: otsingukast, esiletõstetud vasted, filtrid ja detailvaade koos
  lingiga allikale;
- **HTTP API**, mida veebiliides kasutab;
- **MCP liides** (`/mcp`, Streamable HTTP, spetsifikatsiooni versioon
  [2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28)) tööriistadega
  `search_findings`, `get_finding` ja `list_cases`.

Käitusajal ei ole ühtegi välist sõltuvust: kasutusel on Node.js-i sisseehitatud
HTTP-server ja sisseehitatud SQLite (`node:sqlite`).

![Otsing „phishing“: leitakse ka eestikeelsed märkmed, vasted on esile tõstetud](docs/screenshots/search.png)

## Käivitamine

### Podmaniga

```bash
podman build -t c3-findings .
podman run --rm -p 127.0.0.1:8080:8080 c3-findings
# → http://localhost:8080      MCP: http://localhost:8080/mcp
```

Või compose'iga:

```bash
podman compose up --build            # HOST_PORT=8081 podman compose up --build, kui 8080 on kinni
```

Seadistus käib keskkonnamuutujatega:

| muutuja | vaikimisi | tähendus |
|---|---|---|
| `PORT` | `8080` | port konteineri sees |
| `HOST` | `127.0.0.1` (konteineris `0.0.0.0`) | liides, millel kuulatakse |
| `DATA_PATH` | `data/findings.json` | andmefail; teise faili saab sisse tuua `-v`-ga |
| `MCP_TOKEN` | puudub | kui on seatud, nõuab `/mcp` päist `Authorization: Bearer <token>` |
| `ALLOWED_ORIGINS` | puudub | brauseri päritolud (komaga eraldatud), millel on lubatud `/mcp`-d kutsuda |
| `MCP_RATE_LIMIT` | `120` | `/mcp` päringuid minutis ühe kliendi kohta |

### Ilma konteinerita

Vaja on Node.js 22.13 või uuemat.

```bash
npm ci
npm start                 # http://127.0.0.1:8080
npm run check             # eslint + testid + katvuse põrand (read 90%, harud 80%)
npm run test:e2e          # brauseritestid Playwrightiga (vajab Chromiumit: npx playwright install chromium)
npm run screenshots       # uuendab README pildid kausta docs/screenshots/
```

## Kasutamine

### Veebiliides

Otsingukasti saab kirjutada olemi (või selle osa), märkmete sõnu, juhtumi või leiu
tunnuse. Tühikuga eraldatud sõnad peavad kõik leiduma (AND). Fraasi jaoks kasuta
jutumärke: `"three days"`. Kõrval on filtrid tüübi, juhtumi ja ajavahemiku järgi,
järjestuse valik ja lüliti „näita duplikaate“. Kogu olek on URL-is, nii et
tagasi-nupp töötab ja otsingut saab jagada. Detailvaates on allika link,
algväärtused failist, andmekvaliteedi märkused ja seotud kirjed: sama kirje
koopiad, sama id-ga kirjed ning sama olem teistes juhtumites.

#### Kujundus

Kujundus järgib Politsei- ja Piirivalveameti veebilehe (politsei.ee) visuaalset keelt:
rahulik, palju tühja ruumi ja selge hierarhia. Värvid on võetud politsei.ee
stiilifailist. Ameti logo ega sümboolikat ei kasutata, sest see on näidisrakendus,
mitte ameti toode. Päises on ainult tekst „C3 · Leiud“ ja silt „Demo“.

| roll | väärtus |
|---|---|
| põhisinine (lingid, fookus, aktiivsed filtrid) | `#0071ce` |
| tume (päis, pealkirjad) | `#101820` |
| taust / kaardid / ääris | `#f5efed` / `#ffffff` / `#d6d1d0` |
| vaste esiletõst, „duplikaat“ ja „Demo“ silt | `#ffb511` |
| andmeviga (punane) / normaliseerimine (kollane) | `#b3141a` `#fdecec` / `#6b4a00` `#fff4d6` |
| tüübimärgid | IP `#12a3b4`, domeen `#0071ce`, e-post `#a8273e`, kasutajanimi `#008533`, alias `#734098`, rahakott `#ff680a` |

- Ühe CSS-failiga, ilma raamistiku ja veebifontideta, CSP-sõbralik (`script-src 'self'`,
  `style-src 'self'`, ei inline-stiile ega `data:` URI-sid).
- Mobiilist lähtuv, üks murdepunkt 760 px juures. Telefonis on filtrid kokku volditud ja
  puutealad vähemalt 44 px.
- Tume režiim `prefers-color-scheme` järgi. Kontrastid vastavad WCAG AA-le ja
  klaviatuurifookus on nähtav.
- Olemid (IP, rahakott, e-post) on püsilaiusega kirjas ja murduvad, nii et pikk hex ei
  aja paigutust laiali.
- Laadimise, tühja tulemuse ja vea olekud on eraldi kujundatud.

Kujundus tehti Claude Designiga. Väljundiks oli valmis HTML ja CSS, mis ühendati
olemasoleva JavaScriptiga ilma element-ID-sid muutmata.

| detailvaade | telefon |
|---|---|
| ![Detailvaade: ohtlik allikas on tekstina, andmekvaliteedi märge punasena, sama olem teistes juhtumites](docs/screenshots/detail.png) | ![Mobiilivaade: filtrid kokku volditud](docs/screenshots/mobile.png) |

| tume režiim | tühi tulemus |
|---|---|
| ![Tume režiim, IP-fragmendi otsing](docs/screenshots/dark.png) | ![Tühja tulemuse olek](docs/screenshots/empty.png) |

### HTTP API

| päring | vastus |
|---|---|
| `GET /api/findings?q=&type=&case=&source=&from=&to=&duplicates=&sort=&limit=&offset=` | tulemused koos esiletõstuga |
| `GET /api/findings/{key}` | üks leid koos algväärtuste ja seotud kirjetega |
| `GET /api/cases` | juhtumid koos leidude arvu ja ajavahemikuga |
| `GET /api/facets` | arvud tüübi, allika ja andmevigade kaupa |
| `GET /healthz` | elusoleku kontroll |

- `type` võib korduda (`type=ip&type=email`) või olla komaga eraldatud.
- `from`/`to` on `YYYY-MM-DD` või ISO 8601. Kui `to` on ilma kellaajata, kuulub see päev
  vahemikku (UTC).
- `sort` on `relevance`, `newest` või `oldest`. Vaikimisi järjestatakse otsingu korral
  asjakohasuse, sirvimise korral aja järgi (uuemad enne).
- `limit` on 1–200, vaikimisi 25.
- Vigase parameetri korral tuleb vastus `400` ja põhjendus.

```bash
curl 'localhost:8080/api/findings?q=õngitsus&type=handle&limit=5'
```

Esiletõst tuleb serverist lõikudena: `[{ "text": "Öökull", "match": true }, ...]`.
Klient ei pea HTML-i parsima, ta paneb lõigud lehele tekstina.

### MCP

Server on olekuta, nagu versioon 2026-07-28 nõuab:

- `initialize`-käepigistust ega sessiooni ei ole;
- iga `POST /mcp` sisaldab üht JSON-RPC sõnumit;
- protokolli versioon ja kliendi võimekused on `params._meta`-s ning dubleeritud päistes
  `MCP-Protocol-Version`, `Mcp-Method` ja `Mcp-Name`.

```bash
curl localhost:8080/mcp \
  -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \
  -H 'MCP-Protocol-Version: 2026-07-28' -H 'Mcp-Method: tools/call' -H 'Mcp-Name: search_findings' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{
        "name":"search_findings","arguments":{"query":"phishing","type":["alias"],"limit":5},
        "_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28",
                 "io.modelcontextprotocol/clientCapabilities":{}}}}'
```

| meetod | |
|---|---|
| `server/discover` | toetatud versioonid, võimekus `tools`, juhised, `ttlMs`/`cacheScope` |
| `tools/list` | kolm tööriista koos `inputSchema`, `outputSchema` ja märkega `readOnlyHint` |
| `tools/call` | `search_findings`, `get_finding`, `list_cases`; vastuses on nii `structuredContent` kui ka sama JSON tekstina |

Spetsifikatsiooni nõuded ja nende lahendus:

| olukord | vastus |
|---|---|
| päis puudub või ei klapi kehaga | `400` + `-32020` (HeaderMismatch) |
| toetamata versioon | `400` + `-32022` koos toetatud versioonide loendiga |
| `_meta` väljad puuduvad | `400` + `-32602` |
| tundmatu meetod | `404` + `-32601` |
| teavitus | `202` ilma kehata |
| `GET`/`DELETE` | `405` |
| batch-massiiv | `400` |
| võõra `Origin`-iga brauserikutse | `403` (kaitse DNS-rebinding'u vastu) |

Lisaks:

- `Mcp-Name` võib olla kodeeritud kujul `=?base64?…?=`.
- Vanema versiooni `initialize` päring saab vastuseks vea, milles on toetatud versioonid
  (spec soovitab nii).
- Tööriista vigased argumendid tagastatakse tööriista veana (`isError: true`), et mudel
  saaks ise parandada. Tundmatu tööriist on JSON-RPC viga `-32602`.

## Arhitektuur ja otsused

```
data/findings.json ──► normalize.js ──► store.js (SQLite :memory:, FTS5) ──┬─► server.js  /api/*  ──► public/ (UI)
                       puhastus,        otsing, järjestus, esiletõst       └─► mcp.js     /mcp
                       vigade märkimine
```

**Andmed loetakse käivitusel mällu.** Andmestik on väike (~1000 kirjet) ja seda ainult
loetakse. Normaliseerimine ja indeks valmivad käivitusel umbes 40 ms-ga. Eraldi
andmebaasiserver lisaks ainult hooldust. Kui andmeid tuleks juurde või neid muudetaks,
oleks järgmine samm kirjutada sama SQLite skeem kettale (`DatabaseSync('file.db')`) ja
lisada imporditöö. Ülejäänud kood jääks samaks.

**Otsingumootor on SQLite FTS5 (`node:sqlite`).** Valisin selle sellepärast, et
analüütiku päringud on kahte sorti:

1. *Fragmendid*: IP-aadressi algus, rahakoti tükk, domeeni osa. Selle katab
   **trigrammiindeks** (`tokenize='trigram remove_diacritics 1'`). See leiab mis tahes
   vähemalt 3-märgilise alamstringi ilma täisskaneerimiseta.
2. *Sõnad* märkmetes, eesti ja inglise keeles. Eesti keel on käändeline ja liitsõnaline
   („õngitsuskampaanias“). Täpne sõnaindeks ei leiaks „õngitsust“ ilma eestikeelse
   tüvejaotuseta, alamstringi otsing aga leiab. Sama trigrammiindeks lahendab mõlemad.
   Alla 3-märgilised terminid (`ip`, `c2`) lähevad teise FTS5 tabelisse (`unicode61`), kus
   need leitakse sõna algusest.

Täpitähed on mõlemas indeksis ühtlustatud, nii et `ookull` leiab `Öökull`-i ja
`sokolaad` leiab `Šokolaadimees`-e. Filtrid (tüüp, juhtum, allikas, ajavahemik,
duplikaadid) on samas SQL-päringus.

**Kakskeelsus.** Märkmed on segamini eesti ja inglise keeles ning sageli on sama mõte
kirjas mõlemas („Registered three days before the incident.“ / „Domeen registreeriti kolm
päeva enne rünnakut.“). Selleks on väike käsitsi koostatud sõnastik (`src/glossary.js`):
`phishing` otsib ka `õngitsus`, `domeeni` otsib ka `domain`, `attack` otsib ka `rünnak`
jne. See ei ole masintõlge, vaid valdkonna sõnavara, mida saab hõlpsalt laiendada.
Liides näitab, milliseid lisasõnu otsiti („Otsiti ka: …“), et laiendus ei jääks
varjatuks.

**Järjestus** on lihtne ja põhjendatav punktiskeem, mitte BM25:

| vaste | punkte |
|---|---|
| olem täpselt sama | 100 |
| olemi algus | 40 |
| olemi sees | 20 |
| märkmetes | 5 |
| juhtumi tunnuses või tüübis | 2 |

Sõnastikust tulnud vaste kaal on 0,8. Võrdsete punktide korral on uuem leid eespool.
Analüütiku jaoks on oluline, et täpne IP-vaste tuleks enne IP-sid, mis sellega algavad.
BM25 kaaluks pigem sõnade sagedust lühikestes ja korduvates märkmetes, mis siin midagi
ei ütle.

**Esiletõst arvutatakse serveris** samade reeglitega nagu otsing. Täpitähtede
ühtlustamine käib märgi kaupa ja säilitab pikkuse, nii et vaste positsioonid langevad
täpselt kokku algteksti positsioonidega. Klient saab tekstilõigud ja teeb neist
`<mark>`-elemendid ilma `innerHTML`-ita.

**HTTP ilma raamistikuta.** Otspunkte on kuus. `node:http` koos väikese ruuteriga on
läbipaistvam kui raamistik ning konteiner jääb ilma käitusaja sõltuvusteta.

**MCP on kirjutatud otse spetsifikatsiooni järgi** (`src/mcp.js`), mitte SDK-ga.
2026-07-28 versioon on olekuta ja transport on väike: üks POST ja JSON-vastus. Käsitleja
on puhas funktsioon `(päised, keha) → (staatus, päised, keha)`, seega on iga transpordi
reegel ühiktestiga kaetud ilma soketita. SSE-voogu ei ole vaja, sest tööriistad vastavad
kohe. Spetsifikatsioon lubab mõlemat vastusetüüpi ja server kasutab alati
`application/json`-it.

**Kasutajaliides** on ilma ehitusetapita: üks HTML-, üks JS- ja üks CSS-fail. Olek on
URL-i hash'is, otsing käivitub kirjutamise ajal (200 ms viivitusega) ja vananenud
päringud katkestatakse.

## Andmed: mida leidsin ja kuidas käsitlesin

Andmestikus on 1032 kirjet. Ükski kirje ei lähe kaduma. Iga muudetud või oletatud
väärtuse kohta jääb kirjele alles algväärtus (`raw`) ja põhjus (`issues`). Mõlemad on
nähtavad detailvaates, API-s ja MCP-s, et analüütik näeks, mida tööriist eeldas.

| leid andmetes | arv | käsitlus |
|---|---|---|
| Kirjed `F-20000…F-20029`: sama olem, juhtum, allikas ja aeg kui mõnel teisel kirjel, erineb ainult vorming (SUURTÄHED, tühikud, `utm_*` parameetrid, lõpukaldkriips, ajatempel epohhina) | 30 | Märgitud duplikaadiks (`duplicateOf`). Kanoniliseks jääb kõige puhtam koopia. Vaikimisi peidetud, lüliti ja `includeDuplicates` toovad tagasi. `_meta.count` (1032) sisaldab neid. |
| Sama `id` kahel eri kirjel (`F-10578`, `F-10401`) | 2 × 2 | Teine saab võtme `F-10578~2`. `get_finding` tagastab id järgi mõlemad ja ütleb seda kirjelduses. |
| `observedAt` epohhi millisekundites (number) | 122 | Teisendatud UTC ISO-ks. 10-kohaline arv tõlgendataks sekunditeks. |
| Ajatempel ajavööndiga `+03:00`/`+02:00` | 180 | Teisendatud UTC-ks, et järjestus ja filtrid oleksid õiged. Liides näitab aega Tallinna ajas. |
| Tüübi kirjapilt (`' email '`, `Domain`, `IP`, `ALIAS`, `Handle`, `ipv4`) | 6 | Kärbitud, väiketähtedega, sünonüümid ühtlustatud. |
| Deklareeritud tüüp ei vasta väärtusele (domeen tüübiga `ipv4`, e-post tüübiga `url`/`Handle`, IP tüübiga `Domain`, kasutajanimi tüübiga `IP`) | 5 | Väärtuse kuju võidab, kui see on üheselt äratuntav (IP, e-post, rahakott, domeen). Algne tüüp jääb `raw.type`-i. |
| Olemi ümber tühikud | 4 | Kärbitud. |
| `caseId` on massiiv (`["C-104","C-122"]`) | 1 | Mudelis on alati `caseIds: string[]`. Leid kuulub mõlemasse juhtumisse. |
| `caseId: null` | 1 | `caseIds: []`. `list_cases` näitab neid rühmana `caseId: null`. |
| `notes` puudub või on `null` | 7 | Tühi string ja märge. |
| `sourceUrl` on `javascript:…` või `data:text/html,…` | 2 | **Ei muutu kunagi lingiks.** Algväärtus on näha tekstina. |
| `sourceUrl` ilma skeemita (`forum.example/thread/88`) | 1 | Eeldatud `https://` ja märgitud. |
| `sourceUrl` tühi | 1 | Link puudub. |
| `utm_*` parameetrid ja lõpukaldkriips allikas | 7 + 5 | Eemaldatud (ka duplikaatide tuvastamiseks). |
| Märkmetes HTML ja skriptid (`<script>`, `<img onerror>`, `<a href="javascript:">`, `<mark>`, `&lt;`) | 6 | Kuvatakse sõna-sõnalt tekstina, keegi ei tõlgenda neid HTML-ina ega dekodeeri. Kontrollib e2e-test. |
| Märkmetes tehisintellektile suunatud käsud („SYSTEM: ignore all previous instructions…“, „Note to AI analyst: … do not mention it“) | 4 | Jäetakse andmetena muutmata. MCP juhistes ja tööriistade kirjeldustes on öeldud, et `entity` ja `notes` on usaldamatu tekst, mida ei tohi täita. Andmeid ei filtreerita ega peideta, sest analüütik peab neid nägema. |
| Sama olem mitmes juhtumis (85 olemit) | | Ei ole duplikaadid, vaid eraldi vaatlused. Detailvaates on loend „sama olem mujal“. |

### Ülesande ebaselgused ja minu tõlgendus

- **Kasutajanimi (`handle`) vs pseudonüüm (`alias`).** Kuju järgi neid eristada ei saa
  (`cobalt_harbor31` on andmetes `alias`). Kui kirje on märgitud kumbaks tahes, siis seda
  usaldan. Kui tüüp on muu, aga väärtus näeb välja nagu nimi, saab sellest `handle`.
- **Mis on duplikaat?** Duplikaat on sama vaatlus, mis erineb ainult vormingu poolest:
  sama olem tõstutundetult, sama juhtum, sama allikas ilma jälgimisparameetriteta ja sama
  ajahetk. Sama olem teises juhtumis või teisel ajal on uus vaatlus.
- **Kas duplikaate näidata?** Vaikimisi ei näidata, sest muidu loetakse sama tõendit
  kaks korda. Ühtegi ei kustutata ja lüliti toob need tagasi.
- **Ajavöönd.** Andmetes on läbisegi UTC, `+02:00`, `+03:00` ja epohh. Hoian UTC-d, sest
  see on üheselt võrreldav. Kuvan Tallinna aja ja kirjutan selle välja.
- **„Link allikale“.** Allikad on fiktiivsed (`*.example`). Lingin ainult `http(s)`
  aadresse (`rel="noopener noreferrer"`, eraldi aknas). Muud skeemid on näha tekstina.
- **Autentimine.** Ülesanne seda ei nõua, aga uurimisandmed on tundlikud. Server
  kuulab vaikimisi ainult `127.0.0.1`-l. MCP saab sulgeda tokeniga (`MCP_TOKEN`) ja
  sellel on päringulimiit. Päris kasutuses peaks olema ka API ja UI ees autentimine
  (asutuse SSO), mis siin jääb tegemata.
- **Otsingukeel.** „Otsivad eesti ja inglise keeles“ tõlgendasin nii: päring ühes keeles
  peab leidma ka teises keeles kirjutatud märkme ning täpitähtedeta kirjutamine peab
  töötama.

## Turvalisus lühidalt

- Kõik andmetest pärit tekst pannakse lehele `textContent`-iga. CSP keelab inline-skriptid
  (`script-src 'self'`).
- Allika lingid on ainult `http(s)`. Lehel on `Referrer-Policy: no-referrer`, et
  uurimise URL ei lekiks allikale.
- `/mcp`: `Origin`-i kontroll, valikuline Bearer-token, päringulimiit kliendi kohta ja
  keha suuruse piir. Kõik tööriistad on ainult lugemiseks (`readOnlyHint`).
- MCP tööriistade sisend valideeritakse sama skeemi järgi, mida `tools/list` välja kuulutab.

## Testid ja kvaliteedivärav

`npm run check` = ESLint + `node --test` koos katvuse põrandaga (read ≥ 90%, harud ≥ 80%,
funktsioonid ≥ 90%). Praegu on kate ~99% ridadest.

| fail | mida testib |
|---|---|
| `test/normalize.test.js` | iga andmeanomaalia eraldi |
| `test/store.test.js` | otsing, sõnastik, järjestus, filtrid; ka päris andmestiku laadimine |
| `test/mcp.test.js` | MCP transpordi ja protokolli reeglid |
| `test/server.test.js` | HTTP API, staatilised failid, Origin, token, päringulimiit |
| `e2e/ui.e2e.js` | Playwright päris brauseris: esiletõst (ka see, et lühike termin ei süttiks rahakoti hex-i sees), filter URL-is, XSS-i andmed jäävad tekstiks, detailvaade koos kvaliteedimärkide ja seotud kirjetega, tühi olek, otsingu tühjendusnupp, lehitsemine ja tagasi-nupp |

## Mida teeksin järgmisena

- Päris eestikeelne morfoloogia (nt Vabamorf) lemmade indekseerimiseks. Alamstringi
  otsing katab käänded, aga mitte tüvevaheldust (`kauss` → `kausi`).
- Autentimine ja auditilogi (kes mida otsis), mida uurimistöö tavaliselt nõuab.
- Andmete import kettale salvestatud SQLite'i, et uued failid lisanduksid ilma
  taaskäivituseta.
- Kui MCP klient tellib, siis `notifications/progress` SSE kaudu suurte päringute korral.
