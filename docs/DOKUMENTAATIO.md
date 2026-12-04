# open-model-viewer – dokumentaatiosuunnitelma (luonnos v0.1, 2026-12-03)

Miten projekti dokumentoidaan ensimmäisestä päivästä alkaen: kenelle, mitä, millä työkalulla, miten se pysyy
ajan tasalla ja miten se julkaistaan samaan staattiseen hostaukseen kuin sovellus. Täydentää `SUUNNITELMA.md`:n
kohtaa 8. Avoimet päätökset ovat lopussa (kohta 12).

## 1. Esikuvat: mitä otetaan, mitä ei

**web-ifc (That Open).** README: yksirivinen kuvaus → asennus → pikaesimerkki yhdessä koodilohkossa
(Init → OpenModel → CloseModel) → esimerkkikansio → buildaus lähteestä omana osionaan. API-referenssi generoidaan
TypeDocilla (`typedoc.json`: `entryPoints`, `excludeNotDocumented`, README mukaan), alustan muu dokumentaatio
on Docusaurus-sivustolla (Components / API / Tutorials), ja otsakkeessa on linkki live-demoon ja esimerkkimalleihin.
- Otetaan: pikaesimerkki, joka mahtuu yhteen lohkoon ja näyttää koko elinkaaren; "Build from source" erikseen;
  TypeDoc TSDoc-kommenteista ("sama kuin IDE:ssä näkyy"); live-demo-linkki näkyvälle paikalle.
- Ei oteta: kahta erillistä dokumentaatiosivustoa (TypeDoc + Docusaurus) päällekkäisillä navigaatioilla;
  sivustoa, joka on ilman JavaScriptia tyhjä kuori; READMEta, jossa loppukäyttäjä, kirjaston käyttäjä ja
  WASM-buildaaja ovat samassa pitkässä tiedostossa.

**IFClite.** MkDocs Material, käsin kirjoitettu navigaatio: Getting Started → User Guide → Architecture →
API Reference (TS, Rust, WASM, Python) → Tutorials → Contributing. API-sivut ovat käsin kirjoitettuja
(proosa + lyhennetyt allekirjoitukset), vain englanniksi. Ks. myös `opit-ifclite.md` kohta 30.
- Otetaan: kolmitasoinen rakenne (aloitus / oppaat / referenssi), "valitse polkusi" -taulukko etusivulla,
  "mitä asennan" -pakettikartta, "Seuraavaksi"-linkit sivun lopussa, selainvaatimukset omana sivunaan,
  tietosuojasivu, joka taulukoi jokaisen selaimeen tallennetun säilön (`opit-ifclite.md` kohta 28).
- Ei oteta: arkkitehtuuriosion paisumista (sisäiset muistiot ja "Proposed"-sivut julkisessa navissa),
  samaa pikaesimerkkiä kolmeen paikkaan käsin kopioituna (ajautuu erilleen), CDN:stä ladattavia skriptejä
  (mermaid unpkg:stä), käsin kirjoitettua API-referenssiä.

## 2. Yleisöt

| Yleisö | Tarvitsee | Kieli |
|---|---|---|
| **Loppukäyttäjä, web** (suunnittelija, työmaa, tilaaja) | Miten malli avataan, miten katsellaan, miten taulukko tehdään ja viedään, että malli ei lähde koneelta | fi + en |
| **Loppukäyttäjä, desktop** | Edellisten lisäksi: asennus (myös allekirjoittamaton build), isot mallit, päivitykset | fi + en |
| **Kirjaston käyttäjä** (kehittäjä, joka käyttää `@open-model-viewer/*`-paketteja) | Mikä paketti mihinkin, pikaesimerkki, API-referenssi, rajoitteet (WASM-polku, worker-URL) | en |
| **Osallistuja** (PR:n tekijä, myös agentit) | Kehitysympäristö, testit, käytännöt, MPL-otsake, mitä ei saa commitoida | en |

## 3. Tietoarkkitehtuuri

Yksi sivusto, kaksi kieltä. Englanti on juuressa, suomi `/fi/`-polussa. Käyttäjäopas on molemmilla kielillä,
kirjasto-, API- ja osallistujasivut vain englanniksi (suomenkielinen sivupalkki linkittää niihin merkinnällä "(en)").

```
/                         Laskeutumissivu (kohta 9)
/docs/getting-started     Aloitus: avaa selaimessa / lataa / käytä kirjastona – "valitse polkusi"
/docs/guide/viewing       Katselu: avaus, navigointi, valinta, ominaisuudet, näkyvyys, rakennepuu
/docs/guide/takeoff       Tietojen talteenotto: taulukot, sarakkeet ominaisuuksista, ryhmittely, summat, vienti
/docs/guide/desktop       Desktop: asennus macOS/Windows/Linux, allekirjoittamaton build, isot mallit, päivitys
/docs/guide/privacy       Tietosuoja: "malli ei lähde laitteeltasi", säilötaulukko, CSP, miten sen voi itse todentaa
/docs/guide/faq           UKK: tuetut IFC-versiot, selainvaatimukset, muistiraja, miksi luku eroaa toisesta ohjelmasta
/docs/libraries/          Kirjastot: pakettikartta, pikaesimerkki (koko elinkaari)
/docs/libraries/core      ┐
/docs/libraries/engine-ifclite │ paketin README (sama tiedosto kuin npm:ssä, ks. kohta 6)
/docs/libraries/takeoff   │
/docs/libraries/viewer    ┘
/docs/api/                API-referenssi, generoidaan TypeDocilla (ei versionhallinnassa)
/docs/contributing        Osallistuminen (= juuren CONTRIBUTING.md)
/fi/ ja /fi/docs/…        Samat käyttäjäsivut suomeksi, samoilla poluilla (kielivalitsin osuu vastaavaan sivuun)
```

Repossa sivuston ulkopuolelle jäävät: `docs/SUUNNITELMA.md`, `docs/DOKUMENTAATIO.md`, `docs/opit-ifclite.md`
ja tulevat `docs/adr/*.md` (sisäisiä, suomeksi). Arkkitehtuurisivu julkiseen dokumentaatioon tehdään vasta,
kun moottoripäätös on tehty, ja siihen tulee vain päätös ja mittaukset, ei muistioita.

Repon juuren tiedostot:

| Tiedosto | Sisältö |
|---|---|
| `README.md` | Mikä tämä on · kokeile selaimessa · lataa · kirjastot · tietosuoja · lisenssi · osallistuminen. Lyhyt, linkit dokumentaatioon. |
| `CONTRIBUTING.md` | Kehitysympäristö, komennot, testit, käytännöt (MPL-otsake, ei asiakasmalleja, TSDoc, "How it was verified"). Näytetään myös sivustolla. |
| `SECURITY.md` | Raportointi GitHub Security Advisoryn kautta, scope (epäluotettava IFC-syöte), ei asiakasmalleja raporttiin. |
| `packages/*/README.md` | Paketin npm-sivu ja sivuston kirjastosivu samasta tiedostosta. |
| Myöhemmin | `CODE_OF_CONDUCT.md`, `CHANGELOG.md` (changesets), `THIRD_PARTY_LICENSES.md`, `.github/PULL_REQUEST_TEMPLATE.md` |

## 4. Kielet

- **fi + en** käyttäjäoppaalle ja laskeutumissivulle alusta asti. Englanti on lähdekieli: uusi sivu kirjoitetaan
  ensin englanniksi, suomennos samassa PR:ssä (tai erillinen issue, jos kirjoittaja ei osaa suomea).
- **Vain en**: kirjastot, API-referenssi, osallistuminen, SECURITY.
- Käyttöliittymän termit (painikkeiden nimet) kopioidaan oppaaseen sovelluksen i18n-katalogista, ei keksitä
  uudelleen. Kun web-käyttöliittymä vakiintuu, tehdään pieni tarkistus, että oppaassa mainitut termit löytyvät
  katalogista (ks. kohta 7).
- Myöhemmin muita kieliä vain, jos joku sitoutuu ylläpitämään niitä.

## 5. Työkalu: VitePress (suositus)

| | **VitePress 1.6** | Starlight (Astro) | Docusaurus 3 |
|---|---|---|---|
| Staattinen tulos | ✓ | ✓ | ✓ |
| Haku ilman kolmatta osapuolta | ✓ sisäänrakennettu `local` (MiniSearch, indeksi buildissa) | ✓ Pagefind | ✗ oletus Algolia; paikallinen vain kolmannen osapuolen pluginilla |
| Fontit ja ikonit ilman CDN:ää | ✓ Inter paketoitu teemaan | ✓ | ✓ |
| i18n | ✓ `locales`, kielivalitsin | ✓ paras (käännöspuutteiden varasivut) | ✓ mutta raskas (oma build per kieli) |
| TypeDoc-integraatio | ✓ `typedoc-plugin-markdown` + `typedoc-vitepress-theme` (sivupalkki generoidaan) | ✓ `starlight-typedoc` | ✓ `docusaurus-plugin-typedoc` |
| Riippuvuudet / buildaus | pieni, Vite, < 5 s | keskikokoinen, Astro | suuri (webpack/rspack, React, MDX) |
| Tiedostojen sisällytys (`<!--@include-->`, koodinpätkät tiedostosta) | ✓ sisäänrakennettu | osittain (MDX-import) | osittain (MDX-import) |
| Sopii repoon | Vite on jo käytössä; teema Vue, mutta sisältö on pelkkää Markdownia | uusi kehys | toinen React-buildi, raskas |

**Suositus: VitePress.** Perustelut: (1) haku toimii täysin paikallisesti, joten sivusto ei tee yhtään ulkoista
pyyntöä, sama periaate kuin sovelluksen CSP:ssä; (2) pienin ja nopein, Vite-pohjainen kuten web-sovellus;
(3) `<!--@include-->` ja `<<< @/…`-koodinpätkät mahdollistavat yhden lähteen (README → sivu, testattu
esimerkki → sivu); (4) kuolleet sisäiset linkit kaatavat buildin oletuksena; (5) `SUUNNITELMA.md` kohta 5
mainitsee jo VitePressin. Starlight on varteenotettava vaihtoehto, jos i18n:n varasivut (puuttuva käännös →
näytä englanninkielinen) osoittautuvat tärkeiksi; vaihto on halpa, koska sisältö on Markdownia.

Huomiot: VitePress 2 on alpha-vaiheessa, käytetään 1.6:ta ja päivitetään, kun 2 on vakaa. VitePress
käyttää omaa Vite 5:tään (web-sovelluksella on Vite 8), mikä on pnpm-workspacessa harmitonta.
TypeDoc 0.28 tukee TypeScriptiä 6.0:aan asti, joten `apps/docs` käyttää TypeScript 6.0:aa omana
riippuvuutenaan (muu repo TS 7).

## 6. API-referenssi TSDoc-kommenteista

- **TypeDoc** + `typedoc-plugin-markdown` + `typedoc-vitepress-theme` generoi Markdownin kansioon
  `apps/docs/docs/api/` ja sivupalkin `typedoc-sidebar.json`. Molemmat ovat `.gitignore`ssa ja syntyvät jokaisessa
  buildissa (`pnpm --filter @open-model-viewer/docs build` = `typedoc` + `vitepress build`).
- Konfiguraatio `apps/docs/typedoc.json`: `entryPointStrategy: packages`, jokaisesta paketista `src/index.ts`,
  joten referenssi on jaettu paketeittain (`/docs/api/core/…`) ja paketin nimi tulee sen `package.json`:sta.
- Kommenttityyli: TSDoc (`/** … */`, `@param`, `@returns`, `@example`, `@remarks`). Juuren `tsdoc.json`
  kertoo editorille ja TypeDocille saman tagijoukon.
- Kattavuus kiristetään vaiheittain: nyt `excludeNotDocumented: false` ja `validation.notDocumented: false`
  (kaikki julkinen näkyy, vaikka kommentti puuttuisi). Kun alla luetellut kommentit on lisätty,
  `notDocumented: true`; Kirjastot 1.0 -vaiheessa (SUUNNITELMA kohta 7) `treatWarningsAsErrors: true`,
  jolloin dokumentoimaton julkinen symboli kaataa CI:n.
- Paketin README on sekä npm-sivu että dokumentaation kirjastosivu (`<!--@include: …/packages/x/README.md-->`).
  READMEssa ei siksi käytetä suhteellisia linkkejä repon muihin tiedostoihin.
- Rust-osat (desktop, crates): `cargo doc` / docs.rs, kun crateja julkaistaan. Sivustolla vain linkki.

Nykytila (2026-12-03): `core`-tyypeillä ja `engine-ifclite`:n julkisilla funktioilla on kommentit.
TSDoc-kommentti puuttuu mm. näiltä julkisilta symboleilta (lisätään erillisessä PR:ssä, koska tämä työ ei koske
`packages/*/src`:tä): `ModelIndex`-luokka ja sen metodit `get`/`has`/`ofClass`, `takeoff`-paketin
`roomsDataset`, `elementsDataset`, `catalogOf`, `propCol`, `fillProp`, `viewOf`, `groupTree`, `sortGroups`,
`sortRows`, `tableLines`, `sums`, `mergeRows`, `delimited`, `workbook`, `xlsx`, `Labels`/`LABELS` sekä
`viewer`-paketin `Viewer`-luokka. Lisäksi TypeDoc varoittaa nyt yhdestä asiasta: `takeoff`-paketin `xlsx.ts`:n
`Cell`-tyyppiä ei ole viety (`SheetRow.cells` viittaa siihen), ja sen nimi törmää `tables.ts`:n `Cell`-tyyppiin.

## 7. Ajan tasalla pitäminen ja testaus

| Tarkistus | Miten | Milloin |
|---|---|---|
| Sisäiset kuolleet linkit | VitePress kaataa buildin (`ignoreDeadLinks` vain `/app/`-polulle) | jokainen PR (docs build) |
| Ulkoiset linkit | `lychee` GitHub Actionissa | viikoittain + julkaisun yhteydessä, ei PR:ää kaatavana |
| Esimerkit kääntyvät | Esimerkit ovat `.ts`-tiedostoja (`apps/docs/examples/`), jotka `tsc` tarkistaa (`pnpm typecheck`); sivut sisällyttävät ne `<<< @/examples/x.ts` -syntaksilla, joten sivulla ei ole käsin kopioitua koodia | jokainen PR |
| Esimerkit toimivat | Sama esimerkki ajetaan Vitestissä julkista `omv-sample.ifc`:tä vastaan (`apps/docs/test/`) | jokainen PR |
| API-kommentit | TypeDoc-varoitukset, myöhemmin virheet | jokainen PR |
| Ei ulkoisia pyyntöjä | `apps/docs/scripts/check-dist.mjs` käy läpi buildin HTML/CSS/JS:n ja kaatuu, jos sivu lataa jotain toisesta originista tai mainitsee tunnetun CDN-, fontti-, haku- tai analytiikkapalvelun; samalla se kirjoittaa CSP-otsakkeen (`_headers`) VitePressin kahden inline-skriptin SHA-256-hasheilla (ei `unsafe-inline`a skripteille). Todennettu 2026-12-03: CSP:n kanssa tarjoiltuna jokainen pyyntö meni omaan originiin, haku toimi, konsolissa ei virheitä. Huom: teeman sosiaali-ikonit annetaan inline-SVG:nä, koska nimetty ikoni (`"github"`) putoaa vanhoissa selaimissa `api.iconify.design`-osoitteeseen. | jokainen PR (docs build) |
| Käytös muuttui → dokumentaatio | PR-pohjassa ruksi "Docs updated / not needed"; CODEOWNERS voi myöhemmin vaatia katselmoinnin `apps/docs/`-muutoksille | jokainen PR |
| UI-termit | Pieni testi: oppaassa lihavoidut painikkeiden nimet löytyvät sovelluksen i18n-katalogista | kun web-UI vakiintuu |
| Kuvakaappaukset | Playwright ottaa ne julkisella mallilla samasta e2e-ajosta (kuvat eivät vanhene huomaamatta) | julkaisun yhteydessä |

## 8. Domain ja polut

Domain on `viewer.origolabra.com` (päätetty 2026-12-04; DNS Namecheapissa, CNAME `viewer` → Cloudflare Pages). Yksi Cloudflare Pages -projekti, yksi origin:

| Polku | Sisältö | Lähde |
|---|---|---|
| `/` ja `/fi/` | Laskeutumissivu | `apps/docs` (VitePressin `layout: home`) |
| `/docs/…`, `/fi/docs/…` | Dokumentaatio | `apps/docs` |
| `/app/` | Web-sovellus | `apps/web` (sillä on jo suhteellinen `base: "./"`, toimii alipolussa) |

- Yksi origin tarkoittaa yhtä CSP:tä ja tietosuojasivua. `_headers` rajataan polkukohtaisesti: COOP/COEP vain
  `/app/*`:lle (monisäikeinen WASM), docs-sivuille oma CSP ilman `wasm-unsafe-eval`ia.
- Deploy: CI buildaa `apps/docs` → `dist/` ja `apps/web` → `dist/app/` ja yhdistää `_headers`-tiedostot.
  Tämä lisätään, kun web-MVP julkaistaan (vaihe 2); nyt molemmat buildautuvat erikseen.
- Linkit sivustolla ovat polkuja (`/app/`), joten domain ei ole kovakoodattuna missään. Sitemap ja
  kanoninen URL lisätään, kun domain on päätetty (yksi vakio `apps/docs/.vitepress/config.mts`:ssä).
- Vaihtoehto: sovellus juuressa ja dokumentaatio `/docs`issa (käyttäjä pääsee suoraan työhön). Suositus on silti
  laskeutumissivu juuressa: uusi kävijä näkee ensin, mitä tämä on ja että malli pysyy koneella, ja
  "Avaa selaimessa" on yksi klikkaus.

## 9. Laskeutumissivu

Tehdään VitePressin kotisivuasettelulla (ei erillistä sovellusta). Sisältö ylhäältä alas:

1. **Hero**: nimi, yksi lause ("Avaa IFC-malli ja tee siitä taulukko – selaimessa tai työpöydällä. Malli ei lähde
   koneeltasi."), painikkeet **Avaa selaimessa** (`/app/`) ja **Lataa työpöytäsovellus** (GitHub Releases),
   toissijaisena **Dokumentaatio**.
2. **Kuvakaappaus** (tai 60–90 s video, kohta 10): malli 3D:nä ja talteenottotaulukko alla.
3. **Kolme ominaisuutta**: Katsele (nopea, isot mallit desktopissa) · Talteenotto (taulukot, ryhmittely, summat,
   Excel/CSV) · Yksityinen (ei palvelinta, ei analytiikkaa, avoin lähdekoodi MPL-2.0).
4. **Lataukset**: macOS / Windows / Linux -painikkeet suoraan uusimman releasen tiedostoihin + linkki
   asennusohjeeseen (allekirjoittamaton build). Painikkeet osoittavat aluksi
   `github.com/OrigoLabra/open-model-viewer/releases/latest`; käyttöjärjestelmän tunnistus voidaan lisätä myöhemmin
   pienellä paikallisella skriptillä (ei ulkoista API-kutsua).
5. **Kirjastot**: yksi rivi + `npm install @open-model-viewer/core` + linkki kirjastosivulle.
6. **Alatunniste**: GitHub, lisenssi, tietosuoja, "by OrigoLabra".

Ei: uutiskirjettä, analytiikkaa, evästebanneria (ei evästeitä), ulkoisia upotuksia (video hostataan itse,
ei YouTube-upotusta).

## 10. Demovideo (~75 s)

Periaatteet: vain julkinen malli; ei ääntä pakollisena (tekstitykset fi + en `.vtt`-tiedostoina); itse
hostattu `.mp4` (H.264) + `.webm`, < 10 Mt, `poster`-kuva; tallennus 1920×1080, selain ilman laajennuksia ja
kirjanmerkkejä, oma testikäyttäjäprofiili.

**Malli.** `test-models/omv-sample.ifc` on tarkoituksella pieni (kaksi seinää, tila, putki), joten videoon
tarvitaan näyttävämpi **julkinen** malli, jonka lisenssi sallii uudelleenjakelun (esim. buildingSMARTin
avoimet näytemallit tai IfcOpenShellin testimallit). Malli lisätään ensin `test-models/`-kansioon
lähde- ja lisenssitietoineen (ks. `opit-ifclite.md` kohta 6). Ei koskaan asiakasmallia, ei edes sumennettuna.

| # | Aika | Kuva | Teksti / tekstitys |
|---|---|---|---|
| 1 | 0–5 s | Laskeutumissivu, klikkaus "Avaa selaimessa" | "Avaa IFC-malli selaimessa – ilman asennusta." |
| 2 | 5–15 s | Tiedosto raahataan ikkunaan, edistymispalkki, malli ilmestyy | "Malli avataan laitteellasi. Mitään ei lähetetä." |
| 3 | 15–28 s | Kierto, zoomaus, klikkaus seinään → ominaisuuspaneeli | "Valitse osa ja näe sen ominaisuudet." |
| 4 | 28–38 s | Rakennepuu: kerros piiloon, osa eristetään | "Piilota ja eristä kerroksia ja osia." |
| 5 | 38–55 s | Talteenotto: seinät → sarake ominaisuudesta → ryhmittely tyypin mukaan → summat | "Tee taulukko mallin tiedoista: ryhmittele ja laske yhteen." |
| 6 | 55–62 s | Vienti Exceliin, tiedosto aukeaa | "Vie Exceliin tai CSV:ksi." |
| 7 | 62–70 s | DevToolsin Network-välilehti tyhjänä mallin avauksen jälkeen | "Todenna itse: nolla verkkopyyntöä." |
| 8 | 70–75 s | Lopputekstit: osoite, GitHub, "Lataa työpöytäversio isoille malleille" | – |

Desktop-versiosta tehdään oma lyhyt (~30 s) video, kun 1 Gt:n avaus on näytettävissä julkisella mallilla.
Video tallennetaan uudelleen jokaisessa isossa UI-muutoksessa; käsikirjoitus pidetään tässä tiedostossa.

## 11. Mitä tehtiin nyt (runko)

- `apps/docs`: VitePress-sivusto, navigaatio ja tynkäsivut (en + fi), laskeutumissivu, TypeDoc-integraatio,
  testattu esimerkki (`examples/quickstart.ts` + `test/quickstart.test.ts`), `scripts/check-dist.mjs`
  (ei ulkoisia pyyntöjä + CSP-otsake).
- Juuressa: `README.md` uudelleen, `CONTRIBUTING.md`, `SECURITY.md`, `tsdoc.json`, skriptit `docs:dev` ja
  `docs:build`.
- `packages/*/README.md`: oikea sisältö olemassa olevasta koodista.
- Ei tehty: CI-työnkulkuja (tulevat CI-vaiheessa: docs build + check-dist + lychee), kuvakaappauksia,
  videota, deploy-yhdistämistä, sitemapia (odottaa domainia).

## 12. Päätettävät asiat

1. **Dokumentaatiotyökalu**: VitePress (suositus, runko tehty) vai Starlight.
2. **Domain**: nimi, sekä polkujako `/` = laskeutumissivu, `/app/` = sovellus, `/docs/` = dokumentaatio
   (suositus) vai sovellus juuressa.
3. **Videon malli**: mikä julkinen, uudelleenjaettava malli lisätään `test-models/`-kansioon.
4. **Suomenkielinen lähdekieli?** Nyt englanti on lähde ja suomi käännös; jos pääyleisö on suomalainen, voidaan
   kääntää toisinpäin käyttäjäoppaan osalta.

## 13. Värit (teema)

Käyttäjän linjaus 2026-12-03: **vain sininen ja valkoinen**, ei turkoosia, petrooleja eikä syaania. Yksi sininen
korostusväri valkoisella / vaaleanharmaalla pohjalla, tekstit neutraaleilla harmailla, tekstivärit vähintään
WCAG AA (4,5:1).

**Lähdetotuus on web-sovelluksen `packages/theme/theme.css`** (haara `claude/silly-brahmagupta-18e212`, commit
`3c853e0`). Dokumentaatiosivusto kopioi arvot tiedostoon `apps/docs/.vitepress/theme/colors.css`, kunnes haara on
yhdistetty; sen jälkeen `colors.css` tuo `theme.css`:n suoraan ja vain kuvaa `--vp-*`-muuttujat sen tokeneihin.
Väriä ei muuteta dokumentaatiossa, vaan `theme.css`:ssä.

| Token (`theme.css`) | Vaalea | Tumma | Käyttö | Kontrasti (vaalea / tumma) |
|---|---|---|---|---|
| `--accent` | `#1a5dcc` | `#5b9bff` | linkit, ensisijainen painike, aktiivinen kohta | 6,0:1 valkoisella / 6,7:1 `#111418`:lla |
| `--accent-strong` | `#154ba8` | `#84b4ff` | hover ja painettu tila | 8,1:1 / 8,8:1 |
| `--accent-soft` | `#e8f0fd` | `#1b2a44` | sävytetyt taustat (vihjelaatikot) | `--accent` sen päällä 5,3:1 / 5,2:1 |
| `--accent-text` | `#ffffff` | `#0d1626` | teksti korostusvärin päällä | 6,0:1 / 6,5:1 |
| `--text` | `#1a1f29` | `#e6e9ee` | leipäteksti | 16,5:1 |
| `--text-2` | `#4a5363` | `#b3bac5` | toissijainen teksti | 7,8:1 / 8,8:1 |
| `--muted` | `#676f7d` | `#8b93a1` | selitteet | 5,1:1 / 6,0:1 (vaalea `--accent-soft`illa vain 4,4:1 – ei käytetä sen päällä) |
| `--surface`, `--surface-2`, `--surface-3` | `#ffffff`, `#f7f8fa`, `#eceff3` | `#181c22`, `#1d2128`, `#252a32` | taustat | – |
| `--line`, `--line-strong` | `#e1e5eb`, `#c9cfd8` | `#2b3039`, `#3a414c` | viivat | – |

- Dokumentaatiosivusto: VitePressin oletusvärit (indigo ja vihreä "success") korvataan näillä. Tumma tila on
  käytössä samoilla arvoilla kuin sovelluksessa (VitePressin kielivalitsimen vieressä oleva kytkin); sivun tausta on
  vaaleassa tilassa valkoinen, tummassa `#111418`.
- Koodiesimerkkien syntaksiväritys (github-light / github-dark) on poikkeus: se on luettavuuden apuväline, ei teemaväri.
- Varoitusväri (`--warn`) on ainoa ei-sininen signaali; VitePressin varoituslaatikot pysyvät keltaisina.
- 3D-valinnan väri on `--highlight-3d` (`#1f6bff` / `#4d8dff`), ei tekstiväri.
