# open-model-viewer – suunnitelma (luonnos v0.1, 2026-12-03)

Avoimen lähdekoodin IFC-katselin ja tietojen talteenotto (information takeoff) kaikkien käyttöön:
**web** (staattinen, malli ei lähde koneelta), **desktop** (asennettava, yli 1 Gt mallit) ja **kirjastot** (npm + crates.io).
Lisenssi **MPL-2.0**. Pohjana aiempi sisäinen prototyyppi (web-ifc + three.js, taulukot, ryhmittely, Excel/CSV-vienti),
josta otetaan IFC-logiikka ja käyttöliittymän runko – ei design systemiä (ks. kohta 10).

## 0. Päätökset (päivitetään)

- 2026-12-03 – Käyttöliittymä: React (Vite), oma kevyt teema, react-i18next, suomi ja englanti heti kokonaan.
- 2026-12-03 – UI:n pohja on aiemman prototyypin runko, pidetään kevyenä. IFCliten web-katselimessa on paljon hyvää
  mutta myös liikaa muuta; sieltä poimitaan myöhemmin harkiten yksittäisiä ominaisuuksia.
- 2026-12-03 – Ennen jokaista ominaisuutta tarkistetaan https://ifclite.dev/docs/ ja https://github.com/LTplus-AG/ifc-lite,
  ettei tehdä jo valmista.
- 2026-12-03 – Työtapa: tämä on PM-sessio; jokainen ominaisuus rakennetaan omassa sessiossaan.
- 2026-12-03 – Suunnitteluperiaate: käyttöliittymässä vain olennainen (avaa, katso, valitse, ominaisuudet, näkyvyys,
  taulukot, vienti). Ei nappimerta; harvoin käytetyt toiminnot valikkoon tai pikanäppäimeen. IFClitesta opitaan
  insinöörikäytännöt (testit, CI, suorituskykyvahdit), ei käyttöliittymän ominaisuuksia.
- 2026-12-03 – Moottori: IFClite sekä webissä että desktopissa. Malli aukeaa ilman GPU:ta: käytetään IFCliten
  geometriaa (`@ifc-lite/geometry`, MeshData-puskurit) ja omaa three.js/WebGL-renderöijää, ei WebGPU-only
  `@ifc-lite/renderer`ia (ks. https://ifclite.dev/docs/tutorials/threejs-integration/). GPU:ta käytetään aina kun
  sellainen on: three.js:n WebGPURenderer käyttää WebGPU:ta ja putoaa itse WebGL2:een; ilman GPU:ta selain piirtää
  ohjelmallisesti (hitaampi, mutta malli aukeaa). Web: kokoraja ja ohjaus
  desktopiin isoille malleille. Desktop: IFClite natiivina Rust-koodina Tauri-sovelluksessa
  (tiedosto levyltä, geometria paloina, muistikatto), ei koko mallia muistiin. Tietojen talteenotto (takeoff) säilyy
  omana pakettinaan moottorista riippumattomana; web-ifc- ja Fragments-polku poistuvat, kun IFClite-polku toimii.
- 2026-12-04 – Työpöydän 3D-näkymän suorituskyky: ei siirrytä Fragmentsiin eikä 3D Tilesiin. Pidetään IFCliten
  geometria ja oma three.js-näkymä, ja lisätään siihen suurten mallien tekniikat vaiheittain mittausten perusteella
  (kohta 11). Pääkohde on Windows ja näytönohjain; 8 Gt:n Mac on alaraja, jolla mallin pitää aueta ja olla käytettävä.

## 1. Tavoitteet ja ei-tavoitteet

Tavoitteet
- Nopea: ensimmäinen kolmio < 1 s tyypillisellä 50 Mt mallilla (web), 1–2 Gt malli aukeaa desktopissa ilman muistin loppumista.
- Yksityisyys: web on puhtaasti staattinen, ei palvelinta, ei analytiikkaa, CSP estää verkkoyhteydet (`connect-src 'self'`).
- Sama käyttöliittymä webissä ja desktopissa.
- Tietojen talteenotto samassa sovelluksessa: taulukot, ryhmittely, summat, sarakkeet mallin ominaisuuksista, vienti.
- Dokumentaatio ja testit alusta asti (ks. kohdat 8–9).

Ei-tavoitteet (alkuun)
- Mallin muokkaus, tarkastussäännöt (Solibri-tyyppinen rule checking), pilvipalvelu/jakaminen, käyttäjätilit.
- Muut formaatit kuin IFC (2x3, 4, 4.3). Myöhemmin: BCF, IDS, glTF-vienti.

## 2. Esikuvat (UX)

| Ohjelma | Mitä otetaan |
|---|---|
| **Solibri Anywhere / Office** | Information Takeoff (ITO): taulukot ryhmittelyineen, valinta ↔ 3D, luokitusnäkymät |
| **Dalux BIM Viewer** | Nopeus, kevyt käyttöliittymä, leikkaukset, mobiilikäytettävyys |
| **BIMcollab Zoom** (ilmainen) | Smart Views (sääntöpohjainen värjäys/suodatus), nopea suurten mallien avaus |
| **BIMvision** (ilmainen) | Ominaisuuspaneeli, mittaus, vertailu |
| **xBIM Xplorer / Open IFC Viewer** | Rakennepuu, IFC-entiteettien selaus |
| **Trimble Connect / usBIM.viewer+** | Leikkaustasot, mittaus, näkymien tallennus |

Ehdotus: perusnäkymä Dalux/Zoom-tyylinen (nopea, selkeä), data-alue Solibri ITO -tyylinen. Käyttöliittymän runko prototyypistä, ulkoasu uusi.

## 3. Moottorivaihtoehdot

| Kirjasto | Kieli | Lisenssi | Web | Desktop natiivi | Huom. |
|---|---|---|---|---|---|
| **IFClite** (`louistrue/ifc-lite`) | Rust → WASM | MPL-2.0 | ✓ (WebGPU, ~260 kt gz) | ✓ natiivi Rust, oma Tauri-sovellus | Nuori (2025–), nopea, yksi pääkehittäjä → riski |
| **web-ifc** (That Open) | C++ → WASM | MPL-2.0 | ✓ (nykyinen pohja) | WASM myös Nodessa → 4 Gt muistiraja | Kypsä, laaja käyttö |
| **@thatopen/fragments** | TS | MIT | ✓ striimattu .frag-formaatti | – | IFC → .frag kerran, sitten erittäin suuret mallit sujuvasti |
| **IfcOpenShell** | C++/Python | LGPL-3.0 | (Pyodide, hidas) | ✓ | Täydellisin geometria (OCCT), hitaampi; hyvä vertailukohta testeissä |
| **IfcPlusPlus** | C++ | MIT | – | ✓ | Vähemmän aktiivinen |
| xeokit | JS | AGPL-3.0 | ✓ | – | **Ei sovi** (AGPL tartuttaa koko sovelluksen) |
| xBIM | .NET | CDDL | – | Windows | Ei ristiinalustainen |

> Korvattu: moottoriksi valittiin IFClite myös webiin (kohta 0); web-ifc- ja Fragments-polku on poistettu (2026-12-04).
> Alla alkuperäinen päätös historian vuoksi.

**Päätös (2026-12-03): web-ifc webissä, IFClite (natiivi Rust) desktopissa.**
- Web käyttää prototyypissä toimivaksi todettua web-ifc-lukulogiikkaa; desktop jäsentää natiivisti ilman 4 Gt WASM-rajaa.
- Molemmat yhteisen `ModelEngine`-rajapinnan takana → UI, katselin ja talteenotto ovat samat.
- Sama sopimustestisarja ajetaan molemmille: tulosten (entiteetit, Pset/Qto-arvot, hierarkia) on täsmättävä,
  jotta web ja desktop eivät näytä samasta mallista eri lukuja.
- Benchmark tehdään silti desktopin hyväksymistestinä (1–2 Gt mallit).
- **Yhteinen esitysmuoto ja renderöinti: That Open Fragments** (`@thatopen/fragments`, MIT). IFC muunnetaan kerran
  Fragments-muotoon (FlatBuffers, julkaistu skeema), ja sekä web että desktop renderöivät ja kyselevät sitä samalla koodilla.
  - Web: Fragmentsin oma `IfcImporter` (web-ifc) Web Workerissa → `.frag`.
  - Desktop: IFClite jäsentää natiivisti → Rust kirjoittaa `.frag`-tiedoston suoraan FlatBuffers-skeemasta generoidulla
    koodilla → sama Fragments-renderöinti WebView'ssa. Varalla: Fragmentsin IfcImporter natiivissa Node-sivuprosessissa.
  - Skeeman versio lukitaan, ja Rust-kirjoittimen tuottama `.frag` testataan Fragmentsin omalla lukijalla CI:ssä.
- Molemmat MPL-2.0 → yhteensopiva projektin lisenssin kanssa.

## 4. Nopeus ja muistinkäyttö (myös > 1 Gt mallit)

> Webin osalta kohdat 3–8 (Fragments, `.frag`, OPFS-välimuisti) on korvattu IFClite-toteutuksella: ks. kohta 5,
> "Web-toteutus". Työpöydän osalta ne on korvattu kohdalla 11 (2026-12-04): `.frag`-muotoa ei käytetä sielläkään.
> Alla oleva teksti on historiaa; mittarit ja budjetit ovat yhä voimassa.

Periaate: **IFC jäsennetään kerran, sen jälkeen käytetään vain kompaktia `.frag`-muotoa.** Raskas IFC-teksti ja
jäsennyksen välirakenteet vapautetaan heti muunnoksen jälkeen.

Muunnos
1. Desktop: natiivi, monisäikeinen jäsennys (IFClite, Rust) → ei 4 Gt WASM-muistirajaa. Tiedosto luetaan muistikartoitettuna
   (mmap) eikä kopioida kokonaan muistiin; geometria kirjoitetaan `.frag`-tiedostoon paloittain (streaming), jolloin
   huippumuisti pysyy kaukana mallin koosta.
2. Web: muunnos Web Workerissa, pääsäie ei jumitu; edistymispalkki.
3. Geometrian deduplikointi: sama tyyppi/geometria tallennetaan kerran ja sijoitetaan instansseina (Fragmentsin oma malli).

Välimuisti
4. Valmis `.frag` tallennetaan: desktopissa mallin viereen tai sovelluksen välimuistiin (tunnisteena tiedoston hash + koko +
   muokkausaika), webissä selaimen OPFS:ään (pysyy laitteella). Toinen avaus ohittaa IFC-jäsennyksen kokonaan.

Renderöinti (Fragments + three.js)
5. Fragmentsin tiilitys, LOD ja näkyvyyden perusteella tapahtuva lataus/purku: vain näkyvä geometria GPU:lla.
6. FlatBuffers-luku ilman purkuvaihetta (zero-copy), raskas työ (säteenheitto, rajauslaatikot, ominaisuuskyselyt) workerissa.
7. Valinta, korostus ja piilotus Fragmentsin rajapinnalla – ei kopioida meshejä eikä luoda materiaaleja per osa.

Tietojen talteenotto
8. Ominaisuudet haetaan laiskasti Fragmentsista (`getData`) vain tarvittaville osille/sarakkeille; taulukko on virtualisoitu
   (vain näkyvät rivit DOMissa). Desktopissa iso ominaisuusindeksi voi olla levyllä (SQLite) muistin sijaan.
9. Ryhmittely ja summat lasketaan workerissa sarakkeittaisista typed arrayista, ei objektirivistä per osa.

Mittarit ja budjetit (tarkennetaan benchmarkissa, valvotaan CI:ssä – ks. kohta 9)
| Mitta | Tavoite |
|---|---|
| Web, 50 Mt IFC: ensimmäinen kuva | < 2 s (välimuistista < 0,5 s) |
| Web, 300 Mt IFC: huippumuisti | < 2 Gt |
| Desktop, 1,5 Gt IFC: muunnos | < 60 s 8-ytimisellä koneella |
| Desktop, 1,5 Gt IFC: huippumuisti muunnoksessa | < 4 Gt |
| Desktop, 1,5 Gt malli välimuistista | ensimmäinen kuva < 3 s, muisti < 1,5 Gt |
| Kierto/zoomaus | ≥ 30 fps integroidulla näytönohjaimella |

## 5. Arkkitehtuuri (monorepo, pnpm + Cargo workspace)

```
open-model-viewer/
  packages/
    core/        TS: ModelIndex (kompakti, sarjallistettava tietomalli), tyypit, federoinnin id:t ja indeksien yhdistäminen
    engine-ifclite/  IFClite: parseri → ModelIndex workerissa, geometria virtana WASM-workereista, kokorajat
    viewer/      three.js (WebGPURenderer, WebGL2-varapolku): erät yhdistetyiksi verkoiksi, valinta, korostus, näkyvyys
    desktop-bridge/  työpöytäsovelluksen ja web-käyttöliittymän välinen rajapinta
    takeoff/     talteenotto: taulukot, ryhmittely, summat, CSV/XLSX (laskentalogiikka prototyypistä)
    ui/          yhteinen käyttöliittymä – runko prototyypistä, oma teema ja ikonit
  apps/
    web/         Vite, staattinen build, PWA (toimii offline), CSP
    desktop/     Tauri 2 (Rust): natiivi jäsennys, tiedostodialogit, tiedostoassosiaatio .ifc, auto-update
  crates/        Rust: desktop-backend, IFClite → .frag -kirjoitin, välimuisti
  docs/          dokumentaatio (VitePress) → julkaistaan samaan staattiseen hostaukseen /docs
  test-models/   julkiset testimallit (buildingSMART, IfcOpenShell-testit) – ei asiakasdataa
```

Kirjastot julkaistaan npm:ään (`@open-model-viewer/core`, `/viewer`, `/takeoff` …) ja Rust-osat crates.io:hon.

### Web-toteutus (IFClite, 2026-12-04)

Avaus (`apps/web/src/session.ts`):
1. Kokohuomautus ennen lukemista (`SIZE_LIMITS` / `sizeVerdict` paketissa engine-ifclite): ei kovaa rajaa. Yli 300 Mt
   (avoimet mallit yhteensä) näytetään huomautus, että selain voi olla hidas, ja käyttäjä päättää (päätös 2026-12-04).
   Työpöytäsovellus ohjaa ≥ 100 Mt:n tiedostot natiivimoottorille.
2. Tiedot ja geometria rinnakkain: tavuista kopio omaan workeriinsa, jossa IFCliten `parseColumnar` + oma lukija
   tuottavat `ModelIndexData`:n (sama muoto kuin ennen, takeoff ei muuttunut); alkuperäiset tavut IFCliten
   `processAdaptive`-geometriaan (WASM-workerpooli, kun sivu on cross-origin isolated; muuten yksi striimaava worker).
   `enableInstancing: false`, koska IFCliten instansointi toimii vain ensimmäiselle federoidulle mallille.
3. Jokainen geometriaerä yhdistetään viewerissä yhdeksi verkoksi läpinäkyvyyttä kohden (verteksivärit, kaksipuolinen).
   Valinta: kolmio → elementti -välitaulukko; korostus värittää verteksit; piilotus litistää kolmiot.
4. Peruutus (`AbortSignal`) pysäyttää IFCliten workerit ja indeksiworkerin; keskeneräisen mallin verkot poistetaan.

Federointi: jokaisella mallilla on paikka (slot), elementin id on `slot × 2^28 + express id` (paikka 0 = alkuperäiset
id:t). Mallien indeksit yhdistetään yhdeksi (`mergeIndexes`), joten paneelit ja taulukot toimivat sellaisinaan.
Ensimmäisen mallin RTC-siirtymä annetaan myöhemmille (`sharedRtcOffset`), ja verteksit tallennetaan ensimmäisen verkon
origon suhteen (float32 pysyy tarkkana). Malleja voi lisätä ja sulkea yksitellen.

Välimuisti poistettiin: IFClite avaa mallit niin nopeasti, ettei muunnetun mallin tallentaminen selaimeen kannata.
Mitattu (M3 8 Gt, Chrome, tuotantobuild, `apps/web/scripts/measure-memory.mjs`, näkyvä ikkuna + WebGPU):
kolme oikeaa pilottimallia (ARK, LVI, SÄHKÖ) aukeavat yhdessä muutamassa sekunnissa ja pyörivät federoituna sujuvasti
sekä WebGPU:lla että WebGL2:lla. Yksityisten mallien lukuja ei julkaista.

**Miksi Tauri eikä Electron:** asennuspaketti ~10 Mt vs ~100 Mt, Rust-backend ajaa natiivin IFClite-jäsennyksen suoraan,
MIT/Apache-lisenssi. Electron olisi varavaihtoehto (Node + web-ifc native), mutta raskaampi.

## 6. Jakelu

**Web (staattinen):**
- **Päätös: Cloudflare Pages** (ilmainen, rajaton kaista, `_headers`-tiedosto → CSP ja COOP/COEP, jotka tarvitaan
  monisäikeiseen WASMiin / SharedArrayBufferiin). Oma domain mahdollinen.
- Vaihtoehto **GitHub Pages** (sama repo, ei erillistä tiliä), mutta ei omia otsakkeita → monisäikeisyys vaatii
  `coi-serviceworker`-kiertotien.
- Ei analytiikkaa, ei ulkoisia fontteja/CDN:ää, kaikki itse hostattuna. Tietosuojaseloste: "malli ei lähde laitteelta".

**Desktop (kuten CADcraft yms.):**
- GitHub Actions + `tauri-action`: tagi `v*` → buildaa macOS (universal .dmg), Windows (.msi/.exe), Linux (.AppImage/.deb)
  → lataukset **GitHub Releases** -sivulle. Päivitys vain käyttäjän napista: *Check for Updates…* lukee
  saman releasen `latest.json`in ja kysyy ennen latausta; muuta verkkoliikennettä ei ole. Windowsissa `.msi` on ensisijainen paketti (Intune/GPO), NSIS `.exe` toissijainen.
- Allekirjoitus: **päätös – alkuun ilman**. README ohjeistaa ohittamaan Gatekeeper/SmartScreen-varoituksen.
  Myöhemmin Apple Developer (99 $/v) ja Azure Trusted Signing (~10 $/kk); CI valmistellaan niin, että allekirjoitus on vain salaisuuksien lisäys.

## 7. Vaiheet

| Vaihe | Sisältö | Valmis kun |
|---|---|---|
| **0. Runko** (vk 1) | Monorepo, prototyypin IFC-logiikka ja UI-runko siivottuna pakkauksiksi, uusi teema, MPL-otsakkeet, CI (lint, typecheck, testit), docs-runko, CONTRIBUTING, CODE_OF_CONDUCT | `pnpm test` vihreä CI:ssä, web build toimii |
| **1. Benchmark-spike** (vk 1–2) | IFClite vs web-ifc: avausaika, muisti, geometrian oikeellisuus 10–2000 Mt malleilla | Moottoripäätös dokumentoitu (`docs/adr/0001-engine.md`) |
| **2. Web MVP** (vk 2–4) | Katselin + rakenne + ominaisuudet + talteenotto + vienti, PWA, julkaisu staattisesti | Julkinen URL, Lighthouse/CSP-tarkistus |
| **3. Desktop MVP** (vk 4–7) | Tauri, natiivi jäsennys, striimaus, välimuisti, installerit Releasesiin | 1,5 Gt malli aukeaa 16 Gt koneella, installerit 3 alustalle |
| **4. Työkalut** | Leikkaustasot, mittaus, Smart Views -värjäys, näkymien tallennus, BCF | |
| **5. Kirjastot 1.0** | Vakaa API, npm/crates-julkaisu, esimerkit | semver 1.0 |

## 8. Dokumentaatio (heti alusta)

- `README.md` (EN + FI): mitä, kuvakaappaus, linkit web-versioon ja latauksiin.
- `docs/` VitePressillä: käyttöohje, kirjastojen API (TypeDoc / rustdoc generoidaan), arkkitehtuuri, suorituskykyvinkit.
- `docs/adr/`: arkkitehtuuripäätökset (moottori, Tauri, hostaus).
- `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md`, `CHANGELOG.md` (changesets), `THIRD_PARTY_LICENSES.md`.
- Jokainen PR päivittää dokumentaation, jos käytös muuttuu (PR-pohjassa ruksi).

## 9. Testaus (heti alusta)

| Taso | Työkalu | Mitä |
|---|---|---|
| Yksikkö | Vitest | yksikkömuunnokset, IFC-merkkijonojen dekoodaus, ryhmittely/summat, CSV/XLSX-kirjoitin |
| Moottori | Vitest + julkiset testimallit | jokaiselle moottorille sama sopimustestisarja (`ModelEngine` contract tests): entiteettimäärät, Pset/Qto-arvot, hierarkia |
| Rust | `cargo test`, `cargo clippy` | desktop-backend, välimuisti |
| E2E | Playwright | avaa malli → valitse → taulukko → vienti; web ja Tauri (WebDriver) |
| Visuaalinen | Playwright-kuvavertailu | referenssimallien renderöinti ei muutu huomaamatta |
| Suorituskyky | oma benchmark-skripti CI:ssä | avausaika, huippumuisti, .frag-koko ja fps referenssimalleilla (kohdan 4 budjetit), regressio > 20 % kaataa |
| Formaatti | Vitest + cargo test | Rustin kirjoittama `.frag` aukeaa Fragmentsin lukijalla ja antaa samat osat/ominaisuudet kuin web-muunnos |
| Yksityisyys | Playwright | malli avattuna: nolla verkkopyyntöä ulos |

Kattavuustavoite core/takeoff ≥ 80 %. CI GitHub Actionsissa jokaiselle PR:lle; isot mallit (Git LFS / erillinen lataus) yöajona.

## 10. Mitä prototyypistä otetaan – ja mitä ei

Otetaan (luetaan, siivotaan ja kirjoitetaan tarvittaessa uudelleen, testit samalla):
- IFC-luku: avaus, verkot, sijaintihierarkia, Pset/Qto-indeksi, relaatiot, yksikkömuunnokset, merkkijonojen dekoodaus.
- 3D-näkymän perusrunko: valinta, korostus, näkyvyys.
- Talteenoton laskenta: rivit, ryhmittely, summat, samojen osien yhdistäminen, CSV/TSV, pieni XLSX-kirjoitin.
- **Käyttöliittymän runko**: asettelu (rakenne vasemmalla, 3D keskellä, ominaisuudet oikealla, data-alue alhaalla,
  pienennettävät paneelit), toiminnot ja pikanäppäimet, taulukon ryhmittely-, sarake- ja vientivalikot.
  Koodi pilkotaan komponenteiksi; design systemin luokat korvataan omilla.

Ei oteta:
- **Ei mitään design systemistä**: ei CSS:ää, tokeneita, komponenttiluokkia, värejä, ikoneita eikä niihin viittaavia kommentteja.
- **Ei prototyypin ulkoasua**: tyylitiedostot tehdään alusta. Uusi teema: CSS-muuttujat (vaalea/tumma),
  avoimet ikonit (esim. Lucide, ISC), avoimet fontit (esim. Inter, OFL) itse hostattuna.
- **Ei muiden repojen sisältöä, nimiä, polkuja eikä viittauksia** (sisäiset projektit, asiakkaat, tuotenimet).
- **Ei salaisuuksia**: ei avaimia, tokeneita, .env-tiedostoja, sisäisiä URL-osoitteita tai paikallisia polkuja.
- **Ei asiakasmalleja**: testeissä vain julkiset mallit.
- **Ei git-historiaa**: puhdas aloitus.

Varmistus ennen jokaista committia ja CI:ssä:
- Salaisuusskannaus (gitleaks) pre-commit-hookina ja GitHub Actionsissa.
- Kieltolistatarkistus (sisäiset nimet ja polut) CI:ssä – lista pidetään repon ulkopuolella CI-salaisuutena.
- MPL-2.0-otsake jokaiseen lähdetiedostoon, tarkistetaan CI:ssä.

Brändäys: yläpalkissa GitHub-logo ja linkki https://github.com/OrigoLabra/open-model-viewer; Tietoja-ikkunassa ja
alatunnisteessa "by OrigoLabra", versio ja lisenssi.

## 11. Työpöydän 3D-näkymän suorituskyky (2026-12-04)

Lähtökohta: työpöytäsovelluksen 3D-näkymä on hidas isoilla malleilla. Kuormitusta on kokeiltu paikallisesti isolla
oikealla LVI-mallilla; siitä johdettuja lukuja ei kirjata repoon. Tämän kohdan luvut ovat generoiduista malleista
(`node scripts/gen-ifc.mjs <tiedosto> --mep <elementtejä>`), ja oikeasta mallista sanotaan vain laadullisesti.

**Päätös: ei Fragmentsia eikä 3D Tilesia.** Hitaus johtuu siitä, miten geometria säilytetään ja piirretään, ei
formaatista. Pidetään IFCliten geometria ja oma three.js-näkymä (`packages/viewer`), ja lisätään siihen samat
tekniikat, jotka IFCliten omassa WebGPU-renderöijässä on.

**Kohdealusta:** ensisijaisesti Windows ja näytönohjain (WebView2). 8 Gt:n Mac integroidulla näytönohjaimella
(macOS 15: WKWebView ilman WebGPU:ta, eli WebGL 2) on alaraja. Mitään ei valita vain alarajan takia; jokaiseen
suositukseen merkitään, auttaako se Windowsilla, alarajalla vai molemmilla.

### Miksi hidas (koodista luettuna)

- Kaikki kolmiot piirretään joka ruudulla: ei instansointia, ei tasoja (LOD). Erät ovat tiedostojärjestyksessä,
  eivät sijainnin mukaan, joten näkymän ulkopuolisten karsinta eräkohtaisesti ei juuri auta.
- Muisti: ennen muutosta `f26b94f` sivu piti kaikki taulukot sekä JS-muistissa että näytönohjaimella (36 tavua per
  verteksi kummassakin; isolla mallilla 8 Gt:n koneen muisti loppui). Sen jälkeen normaalit ja värit ovat tavuina,
  indeksit 16-bittisiä ja ne vapautetaan sivulta, kun näytönohjain on saanut ne. Sijainnit ovat yhä Float32-lukuina
  sekä sivulla (valintaa ja uudelleenpiirtoa varten) että näytönohjaimella.
- macOS 15:ssä näkymä pyörii three.js:n WebGPURendererin WebGL 2 -varapolulla, joka on tunnetusti hitaampi kuin
  WebGLRenderer, kun meshejä on paljon (three.js issue #30560).

### Vaihtoehdot (tutkittu 2026-12-04)

| Vaihtoehto | Mitä antaisi | Ratkaisu |
|---|---|---|
| That Open Fragments 3.6 (MIT) | Valmis tiilitys, valinta, piilotus | **Ei.** `.frag`-geometria ei ole kolmioita vaan monikulmiokuoria ja putkiekstruusioita, joten IFCliten kolmiot pitäisi kirjoittaa Rustissa uuteen muotoon; formaatti ei ole standardi ja muuttuu. Toinen tie olisi web-ifc-muunnos (WASM, kaatuu noin 2 Gt:n tiedostoissa), joka poistettiin. WebGL 2 -varapolulla avoin piirtobugi (engine_fragment #359), isoilla malleilla raportoitu muistiongelmia (#228). |
| 3D Tiles + 3DTilesRendererJS (Apache-2.0) | Muistibudjetti, valmis lataus ja purku | **Ei.** Tiilet pitäisi tuottaa itse: sopivaa offline-työkalua ei löytynyt (Java, AGPL tai arkistoitu). Karkeat tasot sopivat pintoihin, eivät tuhansiin ohuisiin putkiin. Elementin piilotus ja värjäys pitäisi silti tehdä itse. |
| IFCliten `@ifc-lite/renderer` | Kaikki tekniikat valmiina | **Ei renderöijänä, kyllä mallina.** Vaatii WebGPU:n (ei macOS 15:n eikä Linuxin webview'ssa), ja siitä tulisi toinen rinnakkainen näkymä. MPL-2.0: yksittäisiä tiedostoja voi siirtää otsake säilyttäen (`chunk-grid.ts`, `contribution-cull.ts`, `quantize.ts`, `lod-simplify.ts`, `residency.ts`). |
| Oma three.js + samat tekniikat | Yksi näkymä, toimii myös ilman WebGPU:ta | **Kyllä.** |

IFClitesta lisäksi: natiivin `ProcessingRequest.instancing` vaatii koko tuloksen muistiin (`retain_meshes`), ja
natiivisilta (packed shard) kuljettaa vain litteitä meshejä. `ifc-lite-cache` (`.ifclite`, 32 m:n palat ja palojen
rajauslaatikot) on olemassa, mutta sitä ei julkaista crates.io:ssa eikä siinä ole instansointia.

### Mittauksen tulos (vaihe 0, `docs/benchmark/2026-12-04.md`)

Mitattu Rustissa välimuistin geometriasta ja kahdella ajolla 8 Gt:n Macin omassa webview'ssa. Windowsin luvut
puuttuvat kokonaan, ja Macin 3D-ajoista valmistui vain kaksi pientä mallia. Luvut alla ovat generoidusta mallista
`mep-120000` (48,0 M kolmiota), ellei toisin sanota.

- **Suurin osa piirretystä ei näy.** Koko mallin näkymässä 71 % elementeistä (83 % kolmioista) on alle 2 pikselin
  kokoisia. Oikealla isolla LVI-mallilla tulos on samaa luokkaa. Pienten osien karsinta ja liikkeen aikainen budjetti
  on suurin piirtohyöty.
- **Toistoa on oikeassa mallissa vähän.** Generoitu malli toistuu 89-prosenttisesti, mutta oikeassa mallissa vain
  pieni osa kolmioista kuuluu toistuviin muotoihin (putkilla ja kanavilla on omat pituutensa). Instansointi säästäisi
  siinä vähän muistia eikä vähennä piirrettäviä kolmioita; generoidun mallin instansointilukuja ei pidä käyttää
  päätösten perusteena.
- **Erät eivät ole oikeassa mallissa tilallisia.** IFClite täyttää erät tiedostojärjestyksessä, ja oikean mallin
  erät kattavat suuria osia mallin laatikosta. Karsinta vaatii ensin ryhmittelyn sijainnin mukaan (32 m:n ruudut).
- Kaikki verkot mahtuvat 16-bittisiin indekseihin. Matalampi tessellaation laatu vie generoidusta mallista 65 %
  kolmioista, oikeasta selvästi vähemmän; natiivi IFClite tottelee asetusta, mutta meidän siltamme ei vielä välitä
  sitä.
- Ruudun hinta 8 Gt:n Macilla (WebGL 2, pikselisuhde 2): 5 ms / 2,0 M kolmiota ja 15 ms / 12,0 M kolmiota, eli noin
  1,1 ms miljoonaa kolmiota kohden. Piirtokutsut (25 ja 143) eivät ole ongelma.

Raportin suositusjärjestys: 1) tiivis, paloiteltu välimuisti ilman JS-kopioita, 2) ryhmittely sijainnin mukaan,
karsinta ja liikkeen aikainen budjetti, 3) lataus näkyvyyden mukaan, 4) instansointi viimeisenä ja vain, jos oikeat
mallit toistuvat selvästi enemmän. Alla olevan taulukon järjestys on rakennussession alkuperäinen; ehdotus sen
muuttamisesta on annettu rakennussessiolle.

### Toteutus

Rakentaminen tehdään yhdessä sessiossa (isojen mallien 3D, haara `claude/big-model-render-13f650`), jotta
`packages/viewer` ja `crates/native-engine` eivät saa kahta kirjoittajaa. Sen askeleet:

| Askel | Sisältö | Tila 2026-12-04 illalla (ajantasainen tila: git-historia) |
|---|---|---|
| Muisti sivulla | Normaalit ja värit tavuina, 16-bittiset indeksit, vapautus kun näytönohjain on saanut ne; natiivi-indeksi puretaan workerissa | Tehty (`f26b94f`, mainissa) |
| Tiiliformaatti ja muistibudjetti | Oma tiilitiedosto, jako sijainnin mukaan, LOD ja LRU-pohja (`tile-format.ts`, `residency.ts`) | Mainissa (`25ff32a`), ei vielä kytketty näkymään |
| Toisto ja instansointi | Toistuva geometria tunnistetaan välimuistia kirjoitettaessa ja piirretään instansseina | Web-polulla mainissa (`feea05a`); natiivipolku jonossa |
| Sijaintiin perustuvat tiilet | Natiivivälimuistin tiilet 32 m:n kuutioista (`OMV_TILE_CELL_M`), näkymän ulkopuoliset tiilet pois | C2: mainissa |
| Tiivis verteksi | Kvantisoidut sijainnit (u16), normaalit tavuina, väri osaa kohden; ei JS-kopioita | C1: mainissa |
| Kevennetyt tasot ja karsinta | Alle pikselin osat pois (levossa 0,5 px, liikkeessä 2 px) ja liikkeen aikainen kolmiobudjetti; LOD myöhemmin | C2: karsinta mainissa, LOD jonossa |
| Muistibudjetti | LRU; oletus 12 % koneen muistista, asetus, ei kovakoodattu | Jonossa |

Tavoite: webview-prosessi enintään 2–2,5 Gt ja kierto vähintään 30 fps isolla mallilla. Askelten järjestystä
ohjaavat mittaukset: erillisellä näytönohjaimella pullonkaula voi olla piirto eikä muisti, joten Windowsin luvut
ratkaisevat, tehdäänkö muisti- vai piirtotyö ensin.

Muistisession ilmoituksen mukaan (ei raporttia repossa) geometriavaiheen muisti putosi muutoksella `f26b94f` alle
puoleen, mutta indeksin lukuvaihe vie yhä selvästi eniten. Suurin muistinkuluttaja on siis mallin indeksi ja
taulukot, ei geometria; se on oma tehtävänsä (ks. Avoimet tehtävät).

### Toistomittaus: instansoinnin (C4) ehto

Päätetty 2026-12-04, koska toiston mitannut sessio on jo suljettu. Instansointi rakennetaan natiivipolulle vain,
jos toisto on mitattu ja sitä on selvästi.

- **Työkalu:** `cargo run --release -p omv-native-engine --example geometry_stats -- <malli.ifc | välimuistin kansio>`.
  Sen `reuse`-rivi kertoo toistuvien kolmioiden osuuden kahdella avaimella:
  - `moved_shape_key`: täsmälleen sama muoto siirrettynä;
  - `turned_shape_key`: sama muoto kierrettynä tai peilattuna. Tämä on yläraja, joka sallii myös kierron ja peilauksen.
- **Repossa ja raporteissa** käytetään vain generoituja malleja (`node scripts/gen-ifc.mjs <tiedosto> --mep <N>`).
  Niiden toisto on keinotekoisen suurta, joten ne testaavat työkalun eivätkä päätä mitään.
- **Oikeat mallit** mitataan paikallisesti samalla työkalulla. Lukuja ei kirjata repoon, commit-viesteihin eikä
  haaraan; päätökseen merkitään vain "ylittyi" tai "ei ylittynyt".
- **Raja:** C4 aloitetaan, jos kierron ja peilauksen sallivan toiston osuus oikean ison mallin kolmioista on
  vähintään 30 %. Lisäksi jäykän sovituksen (SVD, toleranssi 0,5 mm) on vahvistettava, että muodot ovat todella samoja
  eivätkä vain saman avaimen saaneita. Muuten C4 jätetään pois.

### Karsinta (C2)

- **Natiivivälimuisti:** jakaa elementit 32 m:n kuutioihin rajauslaatikon keskipisteen mukaan
  (`crates/native-engine/src/cells.rs`).
  - Täysi kuutio lähtee tiileksi heti.
  - Kesken olevien kuutioiden muisti on rajattu (1/16 tiilibudjetista).
  - Lopuksi vierekkäiset vajaat kuutiot pakataan yhteen Morton-järjestyksessä.
  - Tiilen osat ovat suurimmasta pienimpään.
- **Näkymä:**
  - Tiili piirretään vain, jos se on näkymässä.
  - Tiilestä piirretään vain osat, jotka näkyvät vähintään `stillPx` (0,5) pikselin kokoisina. Koska osat ovat
    kokojärjestyksessä, tämä on yksi indeksiväli.
  - Kameran liikkuessa raja on `movingPx` (2). Lisäksi rajaa kasvatetaan, kunnes kolmioita on enintään
    `movingTriangles` (4 M).
  - `settleMs` (150) ms liikkeen jälkeen piirretään kerran täysi kuva.
- **Oletusarvot:** kaikki ovat `CULLING_DEFAULTS`-vakiossa (`packages/viewer/src/cull.ts`). Sovellus tallentaa ne
  asetuksiin, eikä niille ole säädintä käyttöliittymässä.

### Avoimet tehtävät

- [ ] **Windows-ajo** (käyttäjä, Windows-kone näytönohjaimella): `apps/bench/README.md`, kohta "Running it on
      Windows". Komento:
      `pnpm bench:desktop -- --models gen:mep:30000,gen:mep:120000 --variants default,webgl2,classic,lambert,no-aa+pr1 --quality medium,low`
      (noin tunti ensimmäisen käännöksen kanssa). Tulos: `apps/bench/results/desktop/desktop-win32-<päivä>.json` ja
      `.md`. Ajo kertoo myös, saako WebView2 WebGPU:n ja kumpaa näytönohjainta se käyttää.
- [ ] **Koodin siirto Windows-koneelle:** ensimmäinen push GitHubiin vai paikallinen paketti; käyttäjän päätös.
- [ ] **Päätös askelten järjestyksestä** Windowsin lukujen perusteella (muisti vai piirto ensin; instansointi
      viimeiseksi?).
- [ ] **Macin puuttuvat 3D-ajot** (variantit, 60 000 ja 120 000 elementtiä, matala laatu; oma iso malli vain
      paikallisesti, tulokset repon ulkopuolelle): komennot raportin kohdassa 7. Mac tavallisella työpöydällä, lukitsematta, laturissa, noin tunti. Raskaat ajot 8 Gt:n
      Macilla yksi kerrallaan.
- [ ] **Mittaus uudestaan nykyisellä mainilla:** raportin muistiluvut ovat ajalta ennen muutosta `f26b94f`.
- [ ] **Indeksin muisti** (indeksin lukuvaihe on isolla mallilla suurin muistinkuluttaja): oma tehtävänsä, ei osa
      3D-työtä.
- [ ] **Laatuasetus sillan läpi:** `TessellationQuality` asetukseksi (oletus yhdessä paikassa), kun siitä päätetään.

### Varmistamatta

- Onko WebGPU oletuksena päällä Windowsin WebView2:ssa: Microsoftin lähteistä ei löytynyt vahvistusta; Windows-ajo
  näyttää sen koneella.
- Renderöijän (WebGLRenderer / WebGPURenderer), materiaalin, reunanpehmennyksen ja pikselisuhteen vaikutus: ei mitattu.
- Aukeaako 48 M kolmion generoitu malli 8 Gt:n Macilla nykyisellä mainilla ja millä ruutuajalla: ei mitattu
  (arvio noin 20 fps, jos aukeaa).
