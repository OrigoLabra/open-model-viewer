# Opit IFClite-projektista

Tämä dokumentti kokoaa, mitä open-model-viewer voi oppia IFClite-repositoriosta
(github.com/LTplus-AG/ifc-lite, MPL-2.0, dokumentaatio ifclite.dev/docs).
Tutkittu versio: commit `6ebc3c9` (2026-12-03). Kaikki polut ovat heidän
repositoriossaan.

**Lähtökohta.** IFClite on valtava (yli 23 000 tiedostoa, 56 GitHub Actions
-työnkulkua, `test.yml` yksinään ~5 000 riviä, 108 tiedostoa zustand-storessa,
173 i18n-katalogia). Sen insinöörityö on huolellista: jokaisen tarkistuksen
otsakekommentti kertoo, minkä bugin se esti. Mittakaava ei kuitenkaan sovi
meille. Poimitaan **mallit ja pienet, itsenäiset tiedostot**, ei infraa.

**Rajaus: insinöörikäytännöt kyllä, UI ei.** IFClitestä otetaan
testaus-, e2e-, i18n-mekaniikka-, CI-, suorituskyky- ja muistivartija-,
julkaisu-, dokumentaatio- ja arkkitehtuurikäytännöt. Sen käyttöliittymästä **ei
oteta mitään** oletuksena. Siinä on aivan liikaa painikkeita, paneeleja ja
ominaisuuksia (kuuden välilehden nauhavalikko, komentopaletti, AI-assistentti,
kymmeniä analyysipaneeleja). Kevyen katseluohjelman ja määrälaskennan
ydintoiminnot ovat: **avaa, katsele, valitse, ominaisuudet, näkyvyys,
taulukot, vie**. UI-kohta päätyy Ota käyttöön- tai Sovella-osioon vain, jos se
palvelee suoraan jotakin näistä, ja silloin kohdassa kerrotaan, miksi se on
välttämätön. Kaikki muut IFClite-paneelit ja -ominaisuudet ovat
Ohita-osion taulukossa "Käyttöliittymä".

**Lisenssi ja brändi.** MPL-2.0 on tiedostokohtainen, ja meidänkin projektimme on
MPL-2.0, joten tiedostoja saa kopioida, kun MPL-otsake säilyy. Muutettu tiedosto
pysyy MPL:n alaisena. IFClite-nimeä ja -logoa ei käytetä missään: ei
käyttöliittymässä, ei avaimissa (`ifc-lite:locale`, `__ifc_lite_viewer_store__`,
`IFC_LITE_FIXTURE_BASE_URL` nimetään uudelleen) eikä dokumentaatiossa
markkinointimielessä. Alkuperä kirjataan commit-viestiin (repo + commit), ei
käyttöliittymään.

**Työmääräasteikko:** XS < 2 h · S ≈ ½ päivää · M 1–2 päivää · L 3–5 päivää.

---

## Ota käyttöön

Nämä kannattaa tehdä heti tai ensimmäisten viikkojen aikana. Ne ovat halpoja ja
suoraan siirrettävissä.

### 1. Oma kevyt i18n react-i18nextin sijaan (suositus)

- **Mitä:** Typescript-katalogit (`en.ts`/`fi.ts`, `as const`), avaintyyppi
  `keyof typeof en`, oma `useTranslation()` (`useSyncExternalStore`
  moduulitason rekisterin päällä), kielikohtaiset osittaiset katalogit, jotka
  putoavat avain kerrallaan englantiin, monikot `Intl.PluralRules`-luokalla
  (`{ one, other }`) ja `{param}`-interpolointi.
- **Polku:** `apps/viewer/src/i18n/registry.ts`, `useTranslation.ts`,
  `types.ts`, `en.ts`, `locales.boot.ts`, `locales/<tag>.ts`, `README.md`.
- **Miksi tämä eikä react-i18next:**
  1. *Tyyppiturva ilman lisätyötä.* Väärä avain on käännösvirhe.
     react-i18nextissä sama vaatii `CustomTypeOptions`-moduulilaajennuksen ja
     JSON-resurssien tyyppigeneroinnin.
  2. *Ei riippuvuuksia.* Koko ydin on noin 300 riviä, kun i18next +
     react-i18next on noin 40–50 kt minifioituna. Sopii linjaamme
     ("lean").
  3. *Suomi ei tarvitse ICU:ta.* Suomen monikkosäännöt ovat `one`/`other`, ja
     `Intl.PluralRules` hoitaa ne. Sijamuodot ratkaistaan kirjoittamalla
     kokonaisia viestejä, ei liimaamalla paloja yhteen (heidän README:nsä
     sääntö, joka kannattaa ottaa sellaisenaan).
  4. *Laiska lataus ilmaiseksi.* `import.meta.glob('./locales/*.ts')` tekee
     jokaisesta kielestä oman chunkin. Uusi kieli on yksi tiedosto eikä vaadi
     koodimuutoksia (`locales.boot.ts`).
  5. *`captureTranslation()`* (`registry.ts`) jäädyttää kielen ja katalogin
     asynkronisen viennin ajaksi, jotta PDF- tai Excel-määräluettelo ei vaihda
     kieltä kesken. Tämä on suoraan tarpeellinen meidän takeoff-vienneissämme.
  6. *`TranslatableMessage { labelKey, params }`* (`types.ts`): data ja store
     kantavat avainta, ja käännös tehdään vasta renderöidessä. `t()`-kutsuja ei
     tehdä datamoduuleissa.
- **Milloin react-i18next olisi parempi:** jos tarvitsemme ICU-syntaksia
  (select/gender), käännöspalvelun (Crowdin/Locize) JSON-putken tai
  `<Trans>`-komponentteja runsaasti. Mitään näistä ei ole näköpiirissä.
  Kevyt ratkaisu on helppo vaihtaa myöhemmin, koska kutsupinta (`t(key, params)`)
  on sama.
- **Työmäärä:** M. Ydintiedostot kopioidaan, ja oma `en.ts` + `fi.ts`
  kirjoitetaan alusta. Jos web-mvp on jo ottanut react-i18nextin käyttöön,
  vaihto on S–M.

### 2. Katalogin muototesti ja kielikohtaiset testit

- **Mitä:** Testi lataa jokaisen `locales/*.ts`-tiedoston ja hylkää avaimet,
  joita ei ole englannissa, kadonneet tai uudelleennimetyt `{placeholderit}` sekä
  monikot ilman `other`-muotoa. Sama tarkistus ajetaan selaimessa kielen
  latautuessa: rikkinäiset viestit pudotetaan ja niiden tilalle tulee englanti
  (ei raakaa `{modelName}`-tekstiä).
- **Polku:** `apps/viewer/src/i18n/catalogue-problems.ts`,
  `catalogue-problems.test.ts`, `__tests__/catalogue-batch.ts`,
  `german-catalogue.test.ts`.
- **Lisäidea:** `locales/de-identical.json` listaa avaimet, jotka on *tarkoituksella*
  käännetty englannin kaltaisiksi (esim. "Export", "IFC", yksikkösymbolit),
  perustelun kera. Näin testi voi vaatia, että `fi`-katalogi kattaa kaikki
  avaimet, eikä sama-kuin-englanti -tapaus näy puutteena. Meille: vaaditaan
  100 % `fi`-kattavuus testissä.
- **Työmäärä:** S.

### 3. Lokaalitietoinen numeroiden muotoilu ja jäsennys

- **Mitä:** `formatLocaleNumber`, `formatLocaleDate`, `formatLocaleList` ja
  ennen kaikkea `parseLocaleNumber` (lukee käyttäjän kirjoittaman `1 234,5`:n
  lokaalin erottimilla) sekä `formatLocaleValueList`, joka käyttää `; `-erotinta,
  kun desimaalierotin on pilkku (`1,5; 0`, ei `1,5, 0`).
- **Polku:** `apps/viewer/src/i18n/intlFormat.ts` (+ `intlFormat.test.ts`).
- **Miksi:** Määrälaskenta on numeroita. Suomessa desimaalipilkku ja
  välilyöntiryhmittely rikkovat helposti CSV-viennit ja suodatinkentät.
- **Työmäärä:** XS (kopio).

### 4. Kielen neuvottelu ja valintajärjestys

- **Mitä:** BCP 47 -neuvottelu (`fi-FI` → `fi`, alueellinen sisarkieli, sama
  kirjoitusjärjestelmä) ja järjestys *käyttäjän valinta (localStorage) →
  isännän konfiguraatio → `navigator.languages` → en*. Kieli vaihtuu ilman
  uudelleenlatausta, ja `<html lang>` seuraa aktiivista kieltä. URL-parametria
  ei ole.
- **Polku:** `apps/viewer/src/i18n/negotiate-locale.ts`, `locale-activation.ts`,
  `locales.boot.ts`.
- **Työmäärä:** S. `negotiate-locale.ts` kopioidaan sellaisenaan, ja
  aktivointilogiikka kirjoitetaan omana, kevyempänä versiona.

### 5. Rikas interpolointi ilman `<Trans>`-komponenttia

- **Mitä:** `styleInterpolatedValues(t, key, [['name', <strong>…</strong>]])`
  ratkaisee koko viestin ja korvaa placeholderit React-solmuilla. Kääntäjä
  hallitsee sanajärjestyksen.
- **Polku:** `apps/viewer/src/i18n/richInterpolate.tsx`.
- **Työmäärä:** XS.

### 6. Testimallit GitHub Releasessa, SHA-256-manifestilla

- **Mitä:** Malleja ei pidetä gitissä eikä LFS:ssä. `tests/models/manifest.json`
  listaa `{ path, sha256, size }`, ja tiedostot ovat GitHub Releasen
  (`fixtures-v1`) assetteina, nimettyinä *hashillaan*. `pnpm fixtures` lataa
  rinnakkain, tarkistaa hashin ja on idempotentti. `--check` on CI:tä varten.
  Peilin voi asettaa ympäristömuuttujalla. Testit ohittavat itsensä
  (`test.skip`), jos malli puuttuu. CI välimuistittaa kansion.
- **Polku:** `tests/models/manifest.json`, `tests/models/README.md`,
  `scripts/fixtures/fetch-fixtures.mjs`, `build-manifest.mjs`,
  `upload-fixtures.mjs`, `manifest-validation.mjs`, `download-url.mjs`.
- **Voimmeko hostata julkiset testimallit samoin? Kyllä.** Release-assetin
  enimmäiskoko on 2 Gt, eikä Releaseilla ole LFS:n kaistakiintiötä (IFClite
  siirtyi pois LFS:stä juuri kiintiön loputtua, PR #585). Ehdot:
  1. Vain malleja, joiden lisenssi sallii uudelleenjakelun. README kirjaa
     *jokaisen* mallin alkuperän ja lisenssin (ks. heidän "provenance"-osionsa;
     malli ilman jakelulupaa ladataan suoraan alkuperästä
     commit-pinnattuna, ei meidän releasesta).
  2. Asiakasmalleja ei koskaan julkiseen releaseen.
  3. Jakelukanavana voi olla open-model-viewerin oma release (`fixtures-v1`).
- **Työmäärä:** M (skriptit kopioidaan, LandXML- ja Gaussian-erikoistapaukset
  poistetaan `manifest-validation.mjs`:stä, ja provenance-README kirjoitetaan).

### 7. Playwright-savutesti oikealla mallilla tuotantobuildia vastaan

- **Mitä:** Yksi e2e-testi, joka lataa oikean IFC:n (heillä `AC20-FZK-Haus.ifc`)
  oikeassa selaimessa ja tarkistaa mesh-määrän toleranssilla (heillä 317 ± 5 %,
  "muutos kumpaan suuntaan tahansa on tietoinen päätös"). Tila luetaan
  zustand-storesta, joka rekisteröidään `globalThis`-avaimeen.
  `webServer` ajaa `vite preview` -komennon, joten testataan tuotantobuildia,
  ei dev-palvelinta. CI:ssä `reporter: 'dot'`, `trace: 'retain-on-failure'`
  ja `screenshot: 'only-on-failure'`.
- **Polku:** `playwright.config.ts` (projekti `viewer-e2e-ci`),
  `tests/e2e/viewer-smoke.e2e.spec.ts`.
- **Miksi:** Heidän kommenttinsa mukaan tämä on *ainoa* testi, joka huomaa
  "renderöi väärin" -regressiot. Yksikkötestit mockaavat WASM-rajan.
- **Työmäärä:** M.

### 8. "Mikään ei poistu laitteelta" -lupaus testiksi ja CSP:ksi

- **Mitä:** (a) e2e-testi kerää `page.on('request')`-pyynnöt mallin latauksen
  ajalta ja epäonnistuu, jos yksikin menee muualle kuin omaan originiin (mallina
  heidän `tests/e2e/retained-browser-never-fetch.e2e.spec.ts`, joka varmistaa,
  ettei tiettyjä assetteja haeta). (b) Tiukka Content-Security-Policy
  Cloudflare Pagesin `_headers`-tiedostoon: `default-src 'self'; connect-src 'self';
  worker-src 'self' blob:; script-src 'self' 'wasm-unsafe-eval'`.
- **Polku (vertailu):** `vercel.json` `headers`-osio: heillä on
  COOP/COEP (`same-origin` / `credentialless`), `.wasm`-Content-Type ja
  välimuistiotsakkeet, mutta **ei CSP:tä**. Siinä voimme olla heitä parempia.
- **Miksi:** Yksityisyyslupaus on tuotteemme ydin. Selain itse valvoo CSP:n,
  ja testi estää regressiot (esim. vahingossa lisätty CDN-fontti tai
  analytiikka).
- **Työmäärä:** S.

### 9. Saavutettavuuden axe-ratchet

- **Mitä:** axe-core-skannaus e2e-testissä. Sitoutettu baseline
  (`{ ruleId: nodeCount }`) per näkymätila. Uusi rikkomus kaatuu, korjattu
  rikkomus kaatuu kunnes baselinea lasketaan, ja nostaminen vaatii erillisen
  ympäristömuuttujan. `region`-sääntö lasketaan vain läsnä/poissa.
- **Polku:** `tests/e2e/axe-baseline.ts`, `scripts/lib/count-ratchet.mjs`,
  `tests/e2e/viewer-smoke.axe-baseline.json`.
- **Miksi:** Meillä on vielä pieni käyttöliittymä, joten aloitetaan nollasta ja
  pidetään se nollassa. Ratchet-malli on yleiskäyttöinen.
- **Työmäärä:** S.

### 10. Bundle-koon portti

- **Mitä:** Sitoutettu JSON (`ceiling` per mittari: WASM-tavut,
  pääentry-chunk, `index.html`:n eagerly lataamat JS-tavut, parser-workerin
  chunk). CI-vaihe mittaa `dist/`-kansion ja kaatuu, jos raja ylittyy.
  Mitataan **raakatavuja, ei brotlia**, koska brotli-koko heiluu
  epäjatkuvasti (heillä ~0,5 % pelkästä aikaleimamuutoksesta). Brotli
  raportoidaan, mutta sitä ei portiteta. Rajan nosto on ihmisen PR perusteluineen.
- **Polku:** `tests/perf-ratchets/bundle.json`,
  `scripts/perf-ratchet/measure-bundle.mjs`, `scripts/measure-bundle-size.sh`.
- **Mitä emme ota:** päivittäinen automaattinen laskuajo
  (`perf-ratchet-lower.yml`). Lasketaan käsin julkaisun yhteydessä.
- **Työmäärä:** S.

### 11. Lazy-chunkien virherajat ja deploy-skew-palautus

- **Mitä:** `ChunkErrorBoundary` kääritään jokaisen `React.lazy()`-juuren
  ympärille, ei koko sovelluksen. `vite:preloadError`-kuuntelija lataa sivun
  kerran uudelleen, kun välilehti on ollut auki deployn yli ja hashatut
  chunkit ovat kadonneet. Uudelleenlatausbudjetti on yksi per välilehti
  (sessionStorage), jotta luuppeja ei synny.
- **Polku:** `apps/viewer/src/components/ChunkErrorBoundary.tsx`,
  `apps/viewer/src/lib/chunk-version-skew.ts` (laaja kommentti Viten
  preload-käsittelijän kahdesta haarasta: lue ennen kuin kirjoitat omaa),
  `chunk-load-error.ts`, `StaleDeploymentNotice.tsx`.
- **Miksi välttämätön:** Tämä on virheenkäsittelyä, ei uusi UI-ominaisuus. Se
  turvaa ydintoiminnon "avaa": vientidialogi ja muut lazy-ladatut osat eivät
  saa kaataa koko näkymää. Cloudflare Pages vaihtaa assetit atomisesti, joten
  sama ongelma koskee meitäkin. Ilman rajaa React purkaa koko puun ja käyttäjä näkee tyhjän
  sivun (heidän issue #1941).
- **Työmäärä:** S (oma kevyempi versio, `chunk-load-error.ts` kopiona).

### 12. Puolustavat näppäimistölukijat

- **Mitä:** `KeyboardEvent.key` voi oikeasti puuttua (Chromiumin
  automaattitäyttö, laajennusten synteettiset tapahtumat). Ilman
  tarkistusta lentokameran liike jää päälle. Apufunktiot `key`:n ja
  "kirjoittaako käyttäjä" -tarkistuksen turvalliseen lukemiseen.
- **Polku:** `apps/viewer/src/lib/keyboard-event.ts`.
- **Työmäärä:** XS (kopio).

### 13. MPL-otsakkeet ja niiden tarkistus

- **Mitä:** `LICENSE_HEADER.md` kertoo otsakkeen jokaiselle tiedostotyypille
  (TS/CSS, Rust, Python, Markdown-kommentti) ja hyväksyy vaihtoehtoisesti
  SPDX-rivin, mutta ei molempia samaan tiedostoon. Skripti lisää puuttuvat
  otsakkeet, ja CI tarkistaa.
- **Polku:** `LICENSE_HEADER.md`, `scripts/add-license-headers.mjs`
  (+ `scripts/lib/license-scan.mjs`).
- **Meille:** Rust-osuus (Tauri) ja TS. Kirjoitetaan oma lyhyt
  `LICENSE_HEADER.md` ja yksinkertainen tarkistus (noin 50 riviä tai
  `grep -L`). Heidän 362-rivinen skriptinsä on tarpeettoman laaja.
- **Työmäärä:** XS.

### 14. SECURITY.md

- **Mitä:** Yksityinen raportointi GitHubin Security Advisoryn kautta. Scope
  kerrotaan selvästi: *epäluotettava IFC-syöte* (parserin kaatumiset,
  rajojen ylitykset, rajaton muisti tai aika muokatulla syötteellä) on scopessa.
  Pyyntö: ei asiakasmalleja raporttiin, mieluummin synteettinen minimitoisto.
  Vain uusin versio tuetaan.
- **Polku:** `SECURITY.md` (25 riviä).
- **Työmäärä:** XS. Kirjoitetaan omin sanoin, ja yhteystieto on oma.

### 15. CODE_OF_CONDUCT, PR-pohja, issue-lomakkeet

- **Mitä:** Contributor Covenant -toimintaohje, PR-pohja, jossa pakollinen
  osio **"How it was verified"** ("mitä AJOIT ja mitä HAVAITSIT", ei "pitäisi
  toimia"), ja YAML-muotoiset issue-lomakkeet (bug/feature).
- **Polku:** `CODE_OF_CONDUCT.md`, `.github/PULL_REQUEST_TEMPLATE.md`,
  `.github/ISSUE_TEMPLATE/{bug_report,feature_request,config}.yml`.
- **Miksi:** Todisteperusteinen PR-kulttuuri sopii hyvin projektiin, jossa
  suuri osa koodista on agenttien kirjoittamaa.
- **Työmäärä:** XS.

### 16. AGENTS.md lähdetotuutena, CLAUDE.md osoittimena

- **Mitä:** `CLAUDE.md` on kolme riviä ("katso AGENTS.md"). `AGENTS.md`
  sisältää komennot, talon säännöt ja domain-säännöt (esim. "IFC on Z-ylös,
  viewer Y-ylös", "vapauta jokainen WASM-kahva `try/finally`-lohkossa", "yksi
  kanoninen latauspolku"). Hyvä periaate: *"älä luota tähän tiedostoon
  kirjattuun CI-porttilistaan, lähdetotuus on `.github/workflows/`"*.
  Kokoa valvotaan skriptillä.
- **Polku:** `AGENTS.md`, `CLAUDE.md`, `apps/viewer/AGENTS.md` (alikansion
  oma), `scripts/check-agents-md-size.mjs`.
- **Meille:** Pidetään alle 150 rivin. Talon säännöt, jotka kannattaa ottaa
  sellaisinaan: ei `as any` / `@ts-ignore`, ei hiljaisia `catch {}` -lohkoja,
  ja tuotantomoduulit jaetaan noin 400 rivin kohdalla.
- **Työmäärä:** XS.

### 17. Dependabot ja SHA-pinnatut actionit

- **Mitä:** Kaikki `uses:` pinnataan commit-SHA:han versiokommentin kera
  (`actions/checkout@3d3c… # v7.0.1`). Dependabot päivittää viikoittain
  ryhmiteltyinä (actions minor+patch, npm minor+patch, cargo).
  `versioning-strategy: increase-if-necessary`. Työnkulun oletuksena
  `permissions: contents: read`.
- **Polku:** `.github/dependabot.yml`, mikä tahansa työnkulku.
- **Työmäärä:** XS.

### 18. Yksikkötestien sijoittelu ja nimeäminen

- **Mitä:** Testit sijoitetaan lähdetiedoston viereen: `X.ts` ja `X.test.ts`.
  Näkökulma kirjoitetaan nimeen: `useKeyboardControls.fly.test.tsx`,
  `KeyboardShortcutsDialog.i18n.test.tsx`, `basketSave.selection-race.test.ts`.
  Selainta vaativat testit nimetään `*.browser.test.tsx`. e2e on erikseen
  `tests/e2e/*.e2e.spec.ts`.
- **Polku:** `apps/viewer/src/**`, `tests/e2e/`.
- **Huom:** viewer ajaa yksikkötestit `node:test` + `tsx` -yhdistelmällä, ja
  osa paketeista käyttää Vitestiä. Pysytään Vitestissä, sillä sekakäyttö on
  heillä historiallinen taakka eikä hyöty.
- **Työmäärä:** XS (konventio CONTRIBUTING-tiedostoon).

---

## Sovella

Idea on hyvä, mutta heidän toteutuksensa on liian raskas tai erilaiselle
tuotteelle tehty. Tehdään oma, kevyempi versio.

### 19. i18n-literaalien portti

- **Mitä:** AST-pohjainen skannaus (TypeScript compiler API) löytää
  kovakoodatut JSX-tekstit sekä `aria-label`- ja `title`-literaalit. Sallittuja
  ovat IFC EXPRESS -nimet ja yksikkösymbolit. Tiedostokohtainen baseline toimii
  ratchetina molempiin suuntiin.
- **Polku:** `scripts/check-i18n-literals.mjs`, `scripts/lib/i18n-literals-scan.mjs`.
- **Sovellus:** Koska aloitamme puhtaalta pöydältä, ratchetia ei tarvita.
  Riittää ESLint-sääntö (`i18next/no-literal-string` tai
  `react/jsx-no-literals` sallituslistalla), joka on virhe ensimmäisestä
  päivästä lähtien.
- **Työmäärä:** XS–S.

### 20. Zustand-slicet

- **Mitä:** Yksi store, joka koostuu domain-sliceistä (`store/slices/*Slice.ts`,
  `createXSlice` + `XSlice`-tyyppi). Ristikkäiset toiminnot kootaan
  `createViewerActions.ts`-tiedostoon, ja storen kahva rekisteröidään
  (`viewerStoreHandle.ts`) e2e-testejä varten. Lokaali **ei** ole storessa vaan
  omassa `useSyncExternalStore`-rekisterissään, jotta käännöstyö ei koske
  storeen.
- **Polku:** `apps/viewer/src/store/index.ts`, `store/slices/`,
  `scripts/check-store-import-cycles.mjs`.
- **Sovellus:** Slice-malli kyllä, mutta noin 6–8 slicea (malli, valinta,
  näkyvyys, UI, kamera, takeoff), ei 50:tä. Erikoistapaukset, kuten
  "clearAllModels jättää vanhentuneen valinnan", kertovat, että
  mallin poisto vaatii yhden keskitetyn reset-polun. Tehdään se alusta asti.
- **Työmäärä:** S (suunnitteluohje web-mvp:lle).

### 21. Radix-primitiivit omalla CSS:llä, ilman Tailwindia

- **Mitä:** Heillä shadcn/ui ("new-york"), eli Radix + Tailwind 4 +
  `tailwind-merge`, ja `components/ui/`-kansiossa noin 40 komponenttia omine
  testeineen.
- **Polku:** `apps/viewer/components.json`, `apps/viewer/src/components/ui/`.
- **Sovellus:** Tämä on komponenttitekniikka, ei UI-sisältöä. Tailwindia ja
  heidän komponenttikirjastoaan ei oteta, koska meillä on oma CSS-teema.
  Radixin tyylittömiä primitiivejä käytetään vain niissä harvoissa
  ydinkomponenteissa, joissa saavutettavuus on vaikea tehdä itse: Dialog
  (vientidialogi), DropdownMenu (vientimuodon valinta) ja Tooltip
  (kuvakepainikkeet). Ne antavat fokuksen hallinnan, Escin ja ARIA:n
  ilmaiseksi.
- **Työmäärä:** S per komponentti.

### 22. Workerit ja WASM-muistikuri

- **Mitä:** Raskas työ tehdään omissa workereissaan (`workers/*.worker.ts`:
  IDS-validointi, geometria, vienti). AGENTS.md:n säännöt: jokainen
  WASM-kahva vapautetaan `try/finally`-lohkossa (myös keskeytetyssä
  async-generaattorissa). `ArrayBuffer` *siirretään* (transfer) workeriin, ei
  kloonata.
- **Polku:** `apps/viewer/src/workers/`, `AGENTS.md` (osio "Geometry & WASM"),
  `docs/architecture/retained-viewer-memory.md`.
- **Muistidokumentin opit meille:** wasm32-muisti on enintään 4 GiB eikä koskaan
  kutistu. Yksittäinen allokaatio voi olla alle 2 GiB. Chrome kieltäytyi
  kloonaamasta 2,1 GiB:n `ArrayBufferia`. Kirjoitetaan oma lyhyt
  "muistibudjetti"-dokumentti sille moottorille, jonka benchmark-sessio valitsee.
- **Työmäärä:** S (dokumentti) + jatkuva.

### 23. Suuren tiedoston suojaus (OOM)

- **Mitä:** Ennen latausta tiedoston koko suhteutetaan
  `navigator.deviceMemory`-arvoon. Tulos on joko hylkäys tai käyttäjän
  suostumusdialogi, ei kaatunut välilehti. Heillä tätä valvoo öinen
  `oom-load-probe.yml`, joka ajaa Chromea cgroup-muistirajalla synteettisellä
  tiheällä IFC:llä.
- **Polku:** `.github/workflows/oom-load-probe.yml`,
  `scripts/perf/oom-load-probe.mjs`, `scripts/perf/gen-dense-ifc.mjs`.
- **Sovellus:** Politiikka (raja + dialogi) otetaan, cgroup-infra ei.
  Generaattorilla voi testata käsin.
- **Työmäärä:** S.

### 24. WebGPU/WebGL-tuen viestintä

- **Mitä:** Selainvaatimussivu ja sovelluksen sisäinen vianetsintäpaneeli
  erottavat kolme syytä: (1) sivu ei ole secure context (HTTP IP-osoitteesta
  näyttää täsmälleen samalta kuin "ei tukea"), (2) selain ei tarjoa
  rajapintaa (webview, MDM, vanha versio), (3) ei käyttökelpoista
  GPU-adapteria (estolista, VM, etätyöpöytä). Lisäksi kerrotaan, mikä toimii
  ilman GPU:ta.
- **Polku:** `docs/guide/browser-requirements.md`,
  `apps/viewer/src/components/viewer/WebGpuTroubleshooting.tsx`,
  `ViewportContainer.webgpuPending.test.tsx`.
- **Sovellus:** Kolmijako ja viestit soveltuvat sellaisinaan, mikä tahansa
  renderöintirajapinta valitaankin. Meillä "mikä toimii ilman GPU:ta" =
  ominaisuustaulukko ja määräluettelo (jos tieto parsitaan erikseen).
  Erillistä vianetsintäpaneelia lippuohjeineen **ei** tehdä. Riittää yksi
  viesti katselualueen paikalla ja linkki dokumentaatioon.
- **Miksi välttämätön:** "Katsele" on ydintoiminto. Kun se ei onnistu,
  käyttäjän on saatava tietää syy ja se, että taulukot ja vienti toimivat
  silti. Muuten sovellus näyttää rikkinäiseltä.
- **Työmäärä:** S.

### 25. GPU-testit CI:ssä

- **Mitä:** GitHubin runnereissa WebGPU toimii vain SwiftShaderilla, ja se on
  epävakaa. Heidän ratkaisunsa: oikea Chrome (`channel: 'chrome'`, ei
  headless shell), liput `--enable-unsafe-webgpu --enable-features=Vulkan
  --use-vulkan=swiftshader --use-angle=swiftshader`, sekä
  `E2E_GPU_STRICT=0`, jolla CPU-puolen tarkistukset portittavat ja
  GPU-riippuvaiset askeleet ohitetaan *vain*, jos laitteen menetyksestä on
  näyttöä konsolissa.
- **Polku:** `playwright.config.ts`, `tests/e2e/gpu-device-loss.ts`.
- **Sovellus:** Liput ja strict/non-strict-malli otetaan. "GPU witness"
  (`apps/viewer/src/e2e/RteGpuWitness*.ts`, erillinen reitti, joka ajaa
  tuotantorendereriä tunnetulla datalla ja julkaisee raportin `window`-olioon)
  on hyvä idea myöhemmin pikselitason regressioihin, mutta ei nyt.
- **Työmäärä:** S.

### 26. Julkaisuprosessi

- **Mitä:** Changesets: jokainen PR lisää `.changeset/*.md`-tiedoston, botti
  ylläpitää "Version Packages" -PR:ää, ja merge julkaisee npm:ään, crates.io:hon
  ja GitHub Releaseen. `RELEASE.md` on 215 riviä erikoistapauksia.
- **Polku:** `RELEASE.md`, `.changeset/config.json`,
  `.github/workflows/release.yml`, `docs/contributing/release.md`.
- **Sovellus:** Emme julkaise npm-paketteja. Meille riittää tagivetoinen
  `release.yml`: `v*`-tagi → `tauri-action` rakentaa asentimet
  (macOS/Windows/Linux) GitHub Releaseen, ja Cloudflare Pages deployaa mainin.
  CHANGELOGiin riittää Changesets ilman npm-julkaisua (`privatePackages:
  { version: true, tag: false }`) tai käsin ylläpidetty CHANGELOG.
- **Työmäärä:** M (Tauri-allekirjoitus mukaan lukien).

### 27. Tauri-alustasilta

- **Mitä:** IFClite ei itse julkaise työpöytäsovellusta, mutta dokumentoi
  "platform bridge" -mallin: sama geometria-API, ja Taurissa reititys natiiviin
  Rustiin IPC:n yli (moniajo, ei 4 GiB:n rajaa, polkupohjainen tiedostojen
  luku).
- **Polku:** `docs/guide/desktop.md`.
- **Sovellus:** Hyvä rajapintamalli, kun työpöytäversio tarvitsee isompia
  malleja kuin selain jaksaa. Suunnitellaan moottorirajapinta alusta asti
  sellaiseksi, että toteutuksen voi vaihtaa.
- **Työmäärä:** arkkitehtuuripäätös, ei heti.

### 28. Tietosuojasivu ja asetukset

- **Mitä:** `docs/guide/privacy.md` taulukoi *jokaisen* selaimeen tallennetun
  säilön (nimi, tausta, tarkoitus, elinikä). Asetuksissa on Privacy-välilehti,
  jossa voi tarkastella ja tyhjentää paikallisen datan. Analytiikka on
  opt-out-tyyppinen (`lib/analytics-consent.ts`), ja ilmoitus näytetään ennen
  kuin tunnistetta luodaan.
- **Sovellus:** Vain dokumentaatiokäytäntö otetaan: tietosuojasivulla
  taulukoidaan jokainen localStorage- ja IndexedDB-avain (esim. kieli,
  viimeisimmät tiedostot) ja kerrotaan, ettei mitään lähetetä.
  Privacy-asetusvälilehteä, lokinäkymiä ja analytiikan kytkintä **ei** tehdä
  (ks. Ohita). Jos tallennamme jotain pysyvästi, asetuksiin riittää yksi
  "Tyhjennä paikallinen data" -painike.
- **Työmäärä:** XS–S.

### 29. Komennot datana (ei komentopalettia)

- **Mitä:** Komennot ovat datataulukoita, joissa on `labelKey` (ei
  `t()`-kutsuja datassa). Samoja taulukoita käyttävät nauhavalikko,
  Ctrl/Cmd+K-paletti ja mobiilinäkymä. `?` avaa pikanäppäinikkunan.
- **Polku:** `apps/viewer/src/lib/commands/`,
  `components/viewer/commandPaletteCommandsCore.ts`,
  `components/viewer/KeyboardShortcutsDialog.tsx`, `hooks/useKeyboardControls.ts`.
- **Sovellus:** Otetaan vain arkkitehtuurimalli: yksi pieni komentorekisteri
  (`id`, `labelKey`, `shortcut`, `run`), josta työkalurivi ja pikanäppäimet
  luetaan. Näin näppäin ja painike eivät voi joutua ristiriitaan, ja
  käännös on yhdessä paikassa. **Komentopalettia, nauhavalikkoa ja
  pikanäppäinikkunaa ei oteta** (ks. Ohita). Pikanäppäimiä on vain
  ydintoiminnoille: kameran sovitus (koko malli / valinta), valinnan
  tyhjennys (Esc) sekä piilota ja eristä valinta. Ne näytetään painikkeiden
  tooltipeissä.
- **Miksi välttämätön:** Valinta ja näkyvyys ovat ydintoimintoja, ja
  näppäimistökäyttö on saavutettavuusvaatimus, ei lisäominaisuus.
- **Työmäärä:** S.

### 30. Dokumentaatiosivusto

- **Mitä:** MkDocs Material (`mkdocs.yml`), joka julkaistaan GitHub Pagesiin
  `docs.yml`-työnkulussa polkusuodatuksella. Navigaatio: *Getting Started*
  (asennus, pikaopas, käyttöliittymän ohjaimet, deploy-konfiguraatio,
  selainvaatimukset) → *User Guide* (ominaisuus per sivu) → *Architecture*
  (yksi suunnitteludokumentti per alijärjestelmä, mittauksin perusteltu) →
  *Tutorials* → *Contributing* (setup, testing, release, CLA). Osa navista
  generoidaan koodista (`# BEGIN GENERATED`).
- **Polku:** `mkdocs.yml`, `docs/`, `.github/workflows/docs.yml`,
  `requirements-docs.txt`.
- **Sovellus:** Rakenne on hyvä malli: `docs/guide/` (käyttäjä),
  `docs/architecture/` (päätökset ja mittaukset), `docs/contributing/`
  (kehittäjä). Kaksikielisyys: `mkdocs-static-i18n` (fi + en). Aluksi
  pelkät Markdown-tiedostot repossa. Sivusto pystytetään, kun sisältöä on
  noin 10 sivua. Cloudflare Pages voi hostata senkin.
- **Työmäärä:** S (rakenne nyt) + M (sivusto myöhemmin).

### 31. Moduulikoon ja TS-pakoluukkujen valvonta

- **Mitä:** `check-module-size.mjs` (yli 400 riviä vain sallituslistalla,
  lista ei saa kasvaa) ja `check-ts-escape-hatches.mjs` (`as any` ja
  `@ts-ignore` kielletty, `as unknown as` ratchetattu).
- **Sovellus:** Samat säännöt lint-konfiguraatiolla: `max-lines`,
  `@typescript-eslint/no-explicit-any`, `ban-ts-comment`. Omia skriptejä ei
  tarvita.
- **Työmäärä:** XS.

---

## Ohita

Nämä ratkaisevat ongelmia, joita meillä ei ole, tai maksavat enemmän kuin
tuottavat pienelle projektille.

| Kohta | IFClite-polku | Miksi ohitetaan |
|---|---|---|
| CLA | `CLA.md`, `.github/workflows/cla.yml`, `scripts/cla-gate.mjs` | CLA on olemassa, jotta LTplus voi lisensoida koodia kaupallisesti. Meille MPL-2.0 "inbound = outbound" riittää, ja CLA karkottaa kontribuuttoreita. Tarvittaessa DCO (`Signed-off-by`). |
| Perf-ratchetien päivittäinen automaattilasku | `.github/workflows/perf-ratchet-lower.yml`, `scripts/perf-ratchet/lower.mjs` | Vaatii PAT-tokenin, merge-queuen ja päivittäisen ajon. Käsin laskettu bundle-raja (kohta 10) riittää. |
| Deterministinen 120 Hz -kehysriggi | `.github/workflows/browser-frames.yml`, `tests/benchmark/frames/` | `HeadlessExperimental.beginFrame` + SwiftShader, mittaa vain pääsäikeen kustannusta. Raskas, ja benchmark-sessio hoitaa moottorivertailun. |
| OOM-probe cgroupilla | `.github/workflows/oom-load-probe.yml` | Politiikka otetaan (kohta 23), systemd/cgroup-infra ei. |
| Testien shardaus kestojen mukaan | `apps/viewer/test-durations.json` (14 shardia), `scripts/viewer-test-shards.mjs`, `ci-e2e-shards.mjs` | Hyödyllinen vasta, kun testiajo kestää yli 5–10 min. Vitestin oma `--shard` riittää silloinkin aluksi. |
| Determinismi- ja pariteettilinjat | `determinism.yml`, `ifcopenshell-parity.yml`, `fuzz.yml`, `geometry-census-heavy.yml` | Koskevat heidän omaa Rust-geometriaydintään. Palataan, jos meillä on oma kernel. |
| Agenttiarvio-, jono- ja merge-botit | `claude-review.yml`, `pr-agent-review.yml`, `queue-bot*.yml`, `issue-queue.yml`, `label-authority.yml`, `.mergify.yml`, `ci-reporting-*.yml` | Iso tiimi ja suuri PR-virta. Meillä ylläpitokuorma ylittäisi hyödyn. |
| Revert-oracle ja "test wiring" -tarkistukset | `scripts/check-test-revert-oracle.mjs`, `check-test-wiring.mjs`, `check-test-glob-coverage.mjs` | Fiksu tapa varmistaa, että testi oikeasti testaa muutosta. Vaatii kuitenkin kypsän CI:n ja on monimutkainen. |
| ~80 `check:*`-skriptiä | `package.json` | Useimmat vartioivat heidän domainiaan (federaatio-id:t, STEP-escaperit, IFC-skeemakorjaukset). Otetaan vain kohdat 10, 13 ja 31. |
| PostHog-analytiikka | `apps/viewer/src/lib/analytics*.ts`, `HostingAnalytics.tsx` | Ristiriidassa lupauksen "mikään ei poistu laitteelta" kanssa. Ei mitään analytiikkaa, ei edes opt-out-mallia. |
| Virheraportit palvelimelle | `apps/viewer/src/components/error-report/`, `lib/error-reports/` | Sama syy. Sen sijaan "kopioi diagnostiikka leikepöydälle" -painike, jonka käyttäjä voi liittää issueen. |
| Vercel-konfiguraatio ja middleware | `vercel.json`, `middleware.js` | Käytämme Cloudflare Pagesia. Otsakkeet käännetään `_headers`-tiedostoon (kohta 8). |
| shadcn/Tailwind | `apps/viewer/components.json` | Oma CSS-teema on jo valittu (ks. kohta 21). |
| Laaja i18n-kattavuusdokumentaatio READMEssä | `apps/viewer/src/i18n/README.md` (osio "Coverage") | Heillä i18n lisättiin jälkikäteen viipaleittain. Me aloitamme kaksikielisinä, joten viipalekirjanpitoa ei tarvita. |
| Kielikohtaiset "startup/workflow"-testit (de/fr/it) | `apps/viewer/src/i18n/*-startup.test.ts`, `*-workflow.test.ts` | Riittää yksi `fi`-kattavuustesti (kohta 2) ja yksi e2e, joka vaihtaa kielen. |

### Käyttöliittymä: ohitetaan kokonaan

IFClite-käyttöliittymästä ei oteta paneeleja, työkaluja eikä
vuorovaikutusmalleja. Painikkeita, paneeleja ja ominaisuuksia on liikaa, ja
käyttökokemus on hajanainen. Ydintoiminnot (avaa, katsele, valitse,
ominaisuudet, näkyvyys, taulukot, vie) suunnitellaan omista tarpeistamme
lähtien. Heidän vastaavia paneelejaan
(`components/viewer/hierarchy/`, `properties/`, `lists/`) **ei käytetä
mallina** ulkoasulle eikä rakenteelle, koska niihinkin on kasautunut
federaatio-, tagi-, ryhmittely- ja editointitoimintoja. Niiden *testeistä* voi
silti poimia reunatapauksia (esim. `hierarchy-names`, `hierarchy-row-selection`
ja `visibility-empty-result` e2e-specit).

| IFClite-UI | Polku (`apps/viewer/src/components/…`) | Miksi ohitetaan |
|---|---|---|
| Kuuden välilehden nauhavalikko, telakka, sivupalkkiryhmät | `viewer/ribbon/`, `viewer/dock/`, `viewer/sidebar/`, `viewer/toolbar/` | Ydintoiminnoille riittää yksi työkalurivi ja kaksi paneelia (rakenne/ominaisuudet ja taulukko). |
| Komentopaletti (Ctrl/Cmd+K) | `viewer/CommandPalette*.tsx` | Tarpeellinen vasta, kun komentoja on liikaa löydettäväksi. Pidetään komentoja niin vähän, ettei sitä tarvita. |
| Pikanäppäinikkuna ja "What's new" -välilehti | `viewer/KeyboardShortcutsDialog*.tsx` | Muutama pikanäppäin näytetään tooltipeissä (kohta 29). |
| Opastetut kierrokset, tervetulonäkymä, Learn-välilehti | `tours/`, `viewer/welcome/` | Käyttöliittymän pitää olla itsestään selvä. Kierros on merkki liiasta monimutkaisuudesta. |
| AI-assistentti, chat, agenttisilta, A2UI | `viewer/assistant/`, `viewer/chat/`, `agent-bridge/`, `a2ui/` | Ei tekoälyä ohjelman sisään. Käyttäjä voi yhdistää oman tekoälynsä työpöytäsovellukseen (`crates/mcp`): kuusi työkalua, ei verkkoporttia, oma valinta. |
| BCF, IDS-studio ja -validointi, törmäystarkastus, vertailu, muutosjoukot | `viewer/bcf/`, `viewer/ids-studio/`, `viewer/validation/`, `viewer/clash/`, `viewer/compare/`, `viewer/change-sets/` | Koordinaatio- ja laadunvarmistustyökaluja, eivät katselua ja määrälaskentaa. |
| Mallinnus ja editointi (bulk-editori, sijoittelu, uudelleensijoitus) | `viewer/BulkPropertyEditor.tsx`, `viewer/placement/`, `viewer/reposition/` | Olemme katseluohjelma. |
| Leikkaustasot, 2D-piirustukset ja -arkit, profiilileikkaus, mittaus, kävely | `viewer/drawing/`, `viewer/plan/`, `viewer/profile-section/`, `viewer/tools/`, `viewer/walk/` | Eivät kuulu ydintoimintoihin. Mittaus tai leikkaus voidaan harkita myöhemmin omana päätöksenään, ei heidän mallillaan. |
| Lens, ulkoasu ja tasot, kohtausesitykset, annotaatiot | `viewer/Lens*.tsx`, `viewer/appearance/`, `viewer/layers/`, `viewer/presentation/`, `viewer/annotations/` | Väritys ja esitykset ovat lisäkerros. Näkyvyys (piilota, eristä, näytä kaikki) riittää. |
| Kustannukset, aikataulu, kaaviot, dokumentit, skriptit, analyysi, rakennesuunnittelu | `viewer/cost/`, `viewer/schedule/`, `viewer/charts/`, `viewer/document/`, `viewer/script-surfaces/`, `viewer/analysis/`, `viewer/structural/` | Määrälaskennan tulos on taulukko ja sen vienti. Raportointi tehdään viedyllä datalla muissa työkaluissa. |
| Paikkatieto (Cesium, maasto, auringonvalo, tulva), pistepilvet, Gaussian splat | `viewer/cesium/`, `viewer/site-context/`, `viewer/scan-detection/` | Eivät kuulu ydintoimintoihin. |
| Reaaliaikainen yhteistyö ja läsnäolo, pilvilähteet, rekisteri, InfluxDB | `viewer/presence/`, `sources/`, `viewer/influx/` | Vaatisivat palvelimen, mikä on ristiriidassa yksityisyyslupauksen kanssa. |
| Laajennukset ja profiilit ("flavors"), toimintoloki | `extensions/` | Laajennusjärjestelmä tuo valtavasti pinta-alaa. Ei tarvetta. |
| Analytiikkailmoitus, Privacy-asetusvälilehti, virheraporttidialogi | `HostingAnalytics.tsx`, `viewer/settings/`, `error-report/` | Ei analytiikkaa, joten ei ilmoitustakaan (ks. kohta 28). |
| Mobiilin erikoisnäkymät (pitkä painallus, mobiilipaneelit) | `viewport-ui/`, e2e `mobile-*.e2e.spec.ts` | Responsiivisuus kyllä, mutta erillistä mobiilikäyttöliittymää ei tehdä. |

**Mitä UI-tasolla otetaan:** vain teknisiä, näkymättömiä käytäntöjä, jotka
palvelevat ydintoimintoja. Näitä ovat lazy-chunkien virheraja (kohta 11,
avaa), puolustava näppäimistön käsittely (kohta 12), saavutettavat
primitiivit (kohta 21), GPU-tuen virheviesti (kohta 24, katsele) ja komennot
datana (kohta 29, valitse ja näkyvyys).

---

## Tiedostot, jotka voi kopioida sellaisenaan

MPL-otsake säilytetään. Brändinimet poistetaan avaimista ja kommenteista
(viittaukset heidän issue-numeroihinsa kannattaa siivota, sillä ne eivät
tarkoita meille mitään). Alkuperä (`LTplus-AG/ifc-lite@6ebc3c9` + polku)
kirjataan commit-viestiin.

| Tiedosto | Rivejä | Muutokset |
|---|---|---|
| `apps/viewer/src/i18n/negotiate-locale.ts` | 73 | ei mitään |
| `apps/viewer/src/i18n/intlFormat.ts` | 64 | ei mitään |
| `apps/viewer/src/i18n/useTranslation.ts` | 25 | ei mitään (olettaa `./registry` ja `./en`) |
| `apps/viewer/src/i18n/types.ts` | 27 | kommentin issue-viittaukset pois |
| `apps/viewer/src/i18n/richInterpolate.tsx` | 27 | import-polku `@/i18n` → omamme |
| `apps/viewer/src/i18n/registry.ts` | 148 | pieni: lazy-englanti voi jäädä tai poistua. Oma `en.ts` vie `en`, `englishCatalogue` ja `TranslationKey` |
| `apps/viewer/src/i18n/catalogue-problems.ts` | 90 | pieni: `lazy-catalogue-shape`-riippuvuus pois |
| `apps/viewer/src/lib/keyboard-event.ts` | 105 | ei mitään |
| `apps/viewer/src/lib/chunk-load-error.ts` | 60 | ei mitään |
| `scripts/lib/count-ratchet.mjs` | 57 | ei mitään |
| `tests/e2e/axe-baseline.ts` | 103 | baseline-tiedoston polku |
| `scripts/fixtures/fetch-fixtures.mjs`, `download-url.mjs`, `zip-member.mjs` | 337 + 45 + 66 | ympäristömuuttujan nimi, LandXML/Gaussian-haarat pois `manifest-validation.mjs`:stä (300 riviä → n. 80) |

Lisäksi heidän testinsä kannattaa kopioida samalla
(`negotiate-locale.test.ts`, `intlFormat.test.ts`, `richInterpolate.test.tsx`,
`useTranslation.test.tsx`, `scripts/fixtures/*.test.mjs`). Ne ajetaan
`node:test`-ajurilla, joten Vitestiin siirrettäessä `node:test`-importit
vaihdetaan (`test`/`assert` → `it`/`expect`). Muutos on mekaaninen.

---

## Kymmenen tärkeintä suositusta

1. **Oma kevyt i18n react-i18nextin sijaan** (kohta 1): tyypitetyt avaimet,
   ei riippuvuuksia, `fi` + `en` heti, uusi kieli on yksi tiedosto. Ydin
   kopioidaan.
2. **`fi`-katalogin muoto- ja kattavuustesti** (kohta 2): puuttuva avain tai
   placeholder kaatuu CI:ssä.
3. **`intlFormat.ts` + `parseLocaleNumber`** (kohta 3): desimaalipilkku ja
   ryhmittely oikein määrälaskennassa ja vienneissä.
4. **Testimallit GitHub Releaseen SHA-256-manifestilla** (kohta 6): ei LFS:ää,
   ja jokaisen mallin lisenssi kirjataan.
5. **Playwright-savutesti oikealla IFC:llä tuotantobuildia vastaan**
   (kohta 7): mesh-määrä toleranssilla, tila luetaan storesta.
6. **Yksityisyyslupaus testiksi ja CSP:ksi** (kohta 8): e2e kaatuu
   ulkoiseen pyyntöön, ja `connect-src 'self'`.
7. **axe-saavutettavuusratchet nollasta** (kohta 9).
8. **Bundle-kokoraja raakatavuina** (kohta 10).
9. **Lazy-chunkien virheraja + deploy-skew-uudelleenlataus** (kohta 11).
10. **Projektin perusdokumentit**: MPL-otsakkeet + tarkistus, SECURITY.md,
    CODE_OF_CONDUCT, PR-pohja "How it was verified", lyhyt AGENTS.md,
    SHA-pinnatut actionit ja Dependabot (kohdat 13–17). Ei CLA:ta.
