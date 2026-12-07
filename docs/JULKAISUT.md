# Versiointi ja julkaisuprosessi

Tämä dokumentti päättää, miten Open Model Viewer versioidaan ja julkaistaan. Lyhyt englanninkielinen ohje:
[RELEASING.md](../RELEASING.md). Muutokset kirjataan [CHANGELOG.md](../CHANGELOG.md):hen.

## 1. Päätökset lyhyesti

| Asia | Päätös |
|---|---|
| Ensimmäinen julkaisu | **0.1.0** (päätetty 2026-12-04), ilman betaa; kirjastot npm:ään myöhemmin |
| Versiomuoto | [SemVer](https://semver.org/lang/fi/): `X.Y.Z`, esiversiot `X.Y.Z-beta.N` |
| Sovelluksen versio | **Yksi** tuoteversio web- ja työpöytäsovellukselle; tagi `vX.Y.Z` |
| Kirjastojen versiot | **Itsenäiset**: jokainen `packages/*` saa oman versionsa ja oman `CHANGELOG.md`:nsä |
| Työkalu | [Changesets](https://github.com/changesets/changesets) (sama kuin IFClitellä), ajetaan paikallisesti, ei bottia |
| Haarat | `main` aina julkaisukelpoinen ja muuttuu **vain pull requestilla** (squash, vihreät tarkistukset); korjausjulkaisut haarasta `release/X.Y`, joka tehdään tagista |
| Beta | Changesetsin pre-tila: `X.Y.Z-beta.N`, GitHubissa pre-release, web `beta`-esikatseluun |
| Muutosloki | Changeset-tiedostoista generoitu `CHANGELOG.md` (en); julkaisutiedotteessa suomi + englanti |
| npm | Valmisteltu, **pois päältä** kunnes päätetään (repomuuttuja `NPM_PUBLISH`) |

## 2. Miksi Changesets eikä release-please

Molemmat kävivät läpi; IFClite (LTplus-AG/ifc-lite) käyttää Changesetsiä itsenäisin pakettiversioin.

- **Changesets**: muutoksen tekijä kirjoittaa PR:ään pienen tiedoston (`pnpm changeset`): mitkä paketit, minkä
  kokoinen muutos ja yksi rivi muutoslokiin. Rivi kirjoitetaan *käyttäjälle*, ei commit-viestinä. Tukee suoraan pnpm
  workspacea, itsenäisiä versioita, yhteen sidottuja paketteja (`fixed`) ja betaa (pre-tila). Toimii paikallisesti
  ilman GitHub-bottia ja julkaisee npm:ään ohittaen jo julkaistut versiot.
- **release-please** päättelee version commit-viesteistä (Conventional Commits). Se vaatii kaikilta tarkan
  commit-kurin, muutoslokista tulee commit-viestien lista, toimii vain GitHub-botin release-PR:n kautta, ja
  esiversiot sekä Cargo/Tauri-tiedostot vaativat lisäkonfiguraatiota. Hylätty.

IFClitestä **ei** otettu: automaattista "Version Packages" -PR-bottia, merge queueta, tuoreustarkistuksia eikä
crates.io-julkaisua. Ne ratkaisevat monen kehittäjän ja kymmenien pakettien ongelmia. Meillä ylläpitäjä ajaa
`pnpm release:version` itse. Botti (`changesets/action`) on helppo lisätä myöhemmin.

## 3. Mihin versio kirjoitetaan

**Lähde on `apps/web/package.json`.** Changesets nostaa sen ja `apps/desktop/package.json`:n aina yhdessä (`fixed`
-ryhmä `.changeset/config.json`:ssa). `scripts/app-version.mjs sync` kopioi version muualle:

| Paikka | Miten |
|---|---|
| `apps/web/package.json` | lähde, Changesets kirjoittaa |
| `apps/desktop/package.json` | Changesets (fixed-ryhmä) |
| `apps/desktop/src-tauri/tauri.conf.json` | `"version": "../package.json"`: Tauri lukee desktopin package.jsonin; asennuspakettien nimet ja työpöydän *About*-valikko |
| `apps/desktop/src-tauri/Cargo.toml`, `Cargo.lock` | skripti |
| `package.json` (juuri) | skripti |
| `apps/claude-plugin/manifest.json`, `apps/claude-plugin/.claude-plugin/plugin.json` | skripti; `.claude-plugin/marketplace.json`:ssa ei ole versiota |
| Web-sovelluksen *About*-ikkuna | `__APP_VERSION__`, Viten `define` lukee `apps/web/package.json`:n (`apps/web/vite.config.ts`) |
| Dokumentaatiosivuston yläpalkki | `apps/docs/.vitepress/config.mts` lukee `apps/web/package.json`:n |

`pnpm release:check` (ja testi `scripts/test/release.test.ts`) kaatuu, jos yksikin kopio poikkeaa. Julkaisuworkflow
tarkistaa lisäksi, että tagi on täsmälleen `v` + versio.

Käsin asettaminen (esim. hätätilanteessa): `node scripts/app-version.mjs set 0.3.1`. Muutoslokimerkintä tehdään
silloin käsin.

## 4. SemVer käytännössä

**Sovellus** (käyttäjän näkökulma):

- **patch** `0.2.1`: virhekorjaus, ei uutta toimintoa, tulokset eivät muutu (paitsi korjattu virhe).
- **minor** `0.3.0`: uusi toiminto, uusi IFC-skeeman tuki, moottoripäivitys joka muuttaa laskettuja tuloksia.
- **major** `2.0.0`: jotain poistuu tai muuttuu niin, että vanha työtapa ei enää toimi (esim. tallennettujen
  listojen muoto vaihtuu ilman siirtoa, käyttöjärjestelmätuki putoaa).

**Kirjastot** (API:n käyttäjän näkökulma): tavallinen SemVer julkiselle API:lle (`exports`). Version 0.x aikana
rikkova muutos on **minor** ja muutoslokirivi alkaa sanalla `BREAKING:`.

**1.0** kun: web ja työpöytä ovat olleet käytössä oikeilla malleilla, asennuspaketit allekirjoitettu, ja
kirjastojen API on tarkoitus pitää vakaana. Sovellus ja kirjastot voivat siirtyä 1.0:aan eri aikaan.

Kun kirjaston versio nousee ja sovellus käyttää sitä, Changesets nostaa sovellukseen patchin ("Updated
dependencies"). Juuren `CHANGELOG.md`:hen tällaisesta tulee vain rivi *Library updates only*.

## 5. Haarat ja tagit

- **`main` on aina julkaisukelpoinen ja muuttuu vain pull requestilla**, myös ylläpitäjältä: ei suoria pusheja eikä
  paikallisia mergejä. PR yhdistetään *squash*-tavalla (lineaarinen historia), kun pakolliset tarkistukset ovat
  vihreitä: **Tests** (typecheck + yksikkötestit, `ci.yml`), **E2E** (Playwright, `ci.yml`) ja **Nothing leaks,
  licences OK** (`pnpm check:publish`, `publish-check.yml`). Force push ja haaran poisto on estetty. Sama koskee
  `release/*`-haaroja. Keskeneräinen työ odottaa omassa haarassaan. GitHub-asetukset: §11.
- **Tagi `vX.Y.Z`** tehdään julkaisu-PR:n squash-kommittiin (`git tag -a vX.Y.Z -m "Open Model Viewer X.Y.Z"`),
  joko `main`:ssa tai korjaushaarassa. `v*`-tageja voi luoda vain ylläpitäjä (admin), eikä niitä voi siirtää tai
  poistaa. Tagi on julkaisun ainoa käynnistin. Kirjastojen tagit (`@open-model-viewer/core@0.2.0`) syntyvät
  npm-julkaisussa automaattisesti.
- **Beta**: `pnpm changeset pre enter beta` (PR:nä) → `pnpm release:version` → `0.3.0-beta.0` → tagi. Lisäkorjaukset →
  `beta.1`, … Valmis: `pnpm changeset pre exit` → `pnpm release:version` → `0.3.0`. Pre-tilassa *kaikki* `main`:n
  julkaisut ovat betoja, joten beta-jakso pidetään lyhyenä. Halutessa samalla tavalla `rc`.
- **Korjausjulkaisu (hotfix)** vanhaan versioon, kun `main` on jo edennyt:
  1. Korjaus ensin `main`:iin tavallisena PR:nä (changesetin kanssa).
  2. Ylläpitäjä luo haaran tagista, jos sitä ei vielä ole: `git push origin v0.2.0^{commit}:refs/heads/release/0.2`.
  3. Haara `fix/0.2.1` haarasta `release/0.2`, `git cherry-pick <korjaus>`, `pnpm release:version` → `0.2.1`,
     PR kohteeseen `release/0.2`. Yhdistämisen jälkeen tagi `v0.2.1` sen kommittiin.
  4. Takaisin `main`:iin PR:llä (haara `main`:sta, johon `0.2.1`:n `CHANGELOG.md`-osio ja poistettu changeset), jotta
     changeset ei näy uudelleen seuraavassa julkaisussa. Versioista pidetään `main`:n versio.

## 6. Muutosloki ja julkaisutiedote

- Jokainen käyttäjälle tai kirjaston käyttäjälle näkyvä PR lisää changesetin: `pnpm changeset` (tai
  `pnpm changeset --minor @open-model-viewer/web -m "…"`). Sovelluksen muutos merkitään paketille
  `@open-model-viewer/web`. Rivi kirjoitetaan englanniksi, käyttäjän kielellä.
- `pnpm release:version` kuluttaa changesetit: kirjastoille `packages/*/CHANGELOG.md`, sovellukselle
  juuren `CHANGELOG.md` (skripti siirtää sinne Changesetsin `apps/*/CHANGELOG.md`:t, poistaa riippuvuusrivit ja
  lisää päivämäärän).
- Julkaisutiedotteen pohja on `.github/release-notes.md`: suomi ja englanti, latausohjeet, tarkistussummat ja
  version muutokset `CHANGELOG.md`:stä. Julkaisu-PR:ssä pohjaan kirjoitetaan version tärkeimmät muutokset kummallakin
  kielellä; workflow täyttää sen luonnokseen. Esikatselu: `pnpm release:notes 0.3.0`.

## 7. Julkaisun tarkistuslista

Ennen tagia:

1. [ ] `main`:n CI vihreä: yksikkötestit, typecheck, e2e (`pnpm test:e2e`), desktop-ci.
2. [ ] Julkaisun turvatarkistus `pnpm check:publish` vihreä (salaisuudet, asiakasaineisto, lisenssit; tehdään
   omassa sessiossaan). Siihen asti tarkistus käsin.
3. [ ] `pnpm changeset status`: oikeat paketit ja bumpit.
4. [ ] Haara `release-vX.Y.Z` `main`:sta, `pnpm release:version`, luetaan `CHANGELOG.md` ja
   `packages/*/CHANGELOG.md` läpi, korjataan sanamuodot.
5. [ ] Jos laskenta on muuttunut edellisen ajon jälkeen: `pnpm test:oracle` omilla malleilla vihreä ja
   `tools/takeoff-oracle/attestation.json` mukaan kommittiin (`release:check` vaatii sen). Sitten
   `pnpm release:check && pnpm test && cargo test`, commit, PR otsikolla `Release vX.Y.Z`; squash-merge kun
   tarkistukset ovat vihreitä.
6. [ ] `git switch main && git pull`, sitten `git tag -a vX.Y.Z -m "Open Model Viewer X.Y.Z"` ja
   `git push origin vX.Y.Z`. Workflow kaatuu, jos tagi osuu kommittiin, jonka versio ei ole `X.Y.Z`.

Automaattisesti (`.github/workflows/release.yml`):

7. [ ] *verify*: tagi = versio kaikkialla, ei käsittelemättömiä changesetejä, `check:publish`, typecheck, testit, e2e.
8. [ ] *draft*: GitHub Release -luonnos tiedotteineen (beta → pre-release).
9. [ ] *desktop* (`release-desktop.yml`): macOS-, Windows- (`.msi` ensisijainen, NSIS `-setup.exe` toissijainen) ja
   Linux-asennuspaketit, `open-model-viewer.mcpb`, `latest.json` + allekirjoitukset (vain jos päivitysavain on asetettu)
   ja `SHA256SUMS.txt`. Jos GitHub ei anna macOS-konetta (työ odottaa 15 min ja kaatuu, kuten
   0.1.0:ssa ja 0.1.1:ssä), muut paketit ja summat tulevat silti. Silloin Mac-paketti tehdään omalla Macilla **tagista** ja
   lisätään luonnokseen uusien summien kanssa **ennen julkaisua**: komennot [RELEASING.md](../RELEASING.md), *The macOS
   installer by hand*.
   Sovellus lukee `latest.json`in vain, kun käyttäjä valitsee *Check for Updates…*.

Käsin ennen julkaisua:

10. [ ] Savutesti jokaisella käyttöjärjestelmällä: asennus, `test-models/`-malli aukeaa, listat ja vienti toimivat,
    *About* näyttää oikean version, edellisestä versiosta *Help → Check for Updates…* tarjoaa tämän version ja asentaa
    sen vasta Kyllä-vastauksella, *Help → Releases Page* avaa julkaisusivun selaimessa. Windows ilman WebView2:ta: `.msi` pysähtyy ilmoitukseen, `-setup.exe` kysyy ennen latausta.
11. [ ] Tarkistussummat: `shasum -a 256 -c SHA256SUMS.txt` ladatuille tiedostoille.
12. [ ] Luonnoksen teksti luettu läpi → **Publish release**. Tämä on päätös julkaista.

Julkaisun jälkeen (automaattisesti, kun luonnos julkaistaan):

13. [ ] *web*: dokumentaatio ja web-sovellus samasta tagista Cloudflare Pagesiin (`/` ja `/app/`). Vakaa versio
    tuotantoon, beta `beta`-esikatseluosoitteeseen. Tarkista `/app/`:n *About* ja dokumentaation versio.
14. [ ] Päivitys: `releases/latest/download/latest.json` osoittaa nyt tähän versioon (vain vakaat versiot).
15. [ ] *npm* (kun käytössä): kirjastot npm:ään, tagit `@open-model-viewer/<paketti>@X.Y.Z`.

Käsin julkaisun jälkeen (vain vakaat versiot):

16. [ ] Homebrew cask ja winget-manifestit `packaging/README.md`:n ohjeella.

**Perääntyminen**: web → Cloudflare Pagesissa edellinen deployment takaisin tuotantoon. Työpöytä → julkaisu takaisin
luonnokseksi (Check for Updates palaa edelliseen versioon) ja korjausversio perään. npm → `npm deprecate`, ei koskaan
`unpublish`.

## 8. npm-julkaisu (valmisteltu, pois päältä)

`release.yml`:n `npm`-työ ajetaan vasta kun repomuuttuja `NPM_PUBLISH` = `true`. Se käyttää npm:n trusted
publishingia (OIDC, provenance), joten `NPM_TOKEN`-salaisuutta ei tarvita. Ennen päälle kytkemistä:

- Paketit viittaavat nyt TypeScript-lähteeseen (`"exports": "./src/index.ts"`): tarvitaan build `dist/`-hakemistoon,
  `exports`/`types` siihen, `files`-kenttä ja `publishConfig`.
- `@open-model-viewer`-scope npm:ssä ja trusted publisher -asetus jokaiselle paketille, GitHub-ympäristö `npm`.
- `engine-webifc` on poistettu (IFClite-siirto); sen tilalla julkaistaan `engine-ifclite`.

## 9. Tukikäytäntö

- **Sovellus**: korjauksia saa vain **uusin minor**-versio. Web-sovelluksesta on aina tarjolla vain uusin versio;
  työpöytäsovellus ei tarkista päivityksiä itse: käyttäjä valitsee *Help → Check for Updates…*, ja vain se
  ottaa verkkoyhteyden. Tietoturvakorjaus tehdään 1.0:n jälkeen myös edellisen
  majorin viimeiseen minoriin 6 kuukauden ajan uuden majorin julkaisusta.
- **Betat** eivät saa korjauksia: seuraava beta tai vakaa versio korvaa ne.
- **Kirjastot**: uusin minor saa korjaukset. Vanhentuva API merkitään TSDocin `@deprecated`-tagilla, ilmoitetaan
  muutoslokissa ja poistetaan aikaisintaan seuraavassa majorissa (0.x:ssä aikaisintaan seuraavaa seuraavassa
  minorissa, eli vähintään yhden minorin varoitusaika). Vialliset julkaisut merkitään `npm deprecate`lla.
- **Tuetut alustat**: macOS 11+, Windows 10+ (x64), Linux x64 (AppImage, deb), selaimista kahden viimeisimmän
  version Chrome, Edge, Firefox ja Safari.

### IFC-skeemat ja moottori (IFClite)

- IFClite-paketit **lukitaan tarkkaan versioon** (ei `^`), koska uusi versio voi muuttaa geometriaa tai laskettuja
  määriä.
- Moottorin päivitys tehdään omana PR:nään changesetin kanssa, ja `test-models/`-mallien tulokset (elementtimäärät,
  pinta-alat, tilavuudet) ja benchmark ajetaan ennen/jälkeen.
  - Tulokset eivät muutu → **patch**.
  - Tulokset muuttuvat tai tulee uusi IFC-skeema (esim. IFC4X3) → **minor**, ja muutoslokiin rivi "Quantities may
    differ from earlier versions for …".
  - IFC-skeeman tuen poisto → **major**.
- Stable-julkaisuun ei oteta IFClitesta esiversiota; betaan saa.

## 10. Mitä tiedostoja tämä koskee

| Tiedosto | Tehtävä |
|---|---|
| `.changeset/config.json` | Changesets: fixed-ryhmä web+desktop, docs ja bench ohitetaan, julkinen npm-scope |
| `scripts/app-version.mjs` | versio kaikkiin paikkoihin, tarkistus, juuren muutosloki, julkaisutiedote |
| `scripts/test/release.test.ts` | versiot täsmäävät, muutosloki, tiedote, workflow-rakenne |
| `.github/release-notes.md` | julkaisutiedotteen pohja (fi/en) |
| `.github/workflows/release.yml` | tagi → tarkistus → luonnos → desktop; julkaisu → web + (npm) |
| `.github/workflows/release-desktop.yml` | asennuspaketit, päivittäjän tiedostot ja tarkistussummat (kutsutaan release.yml:stä) |
| `packaging/` | Homebrew- ja winget-pohjat |
| `.github/workflows/ci.yml` | pakolliset tarkistukset **Tests** ja **E2E** jokaiseen PR:ään |
| `.github/rulesets/*.json`, `scripts/github/apply-settings.sh` | GitHubin suojaussäännöt (§11) |

Repon asetukset: `vars.WEB_URL`, `vars.CLOUDFLARE_PAGES_PROJECT` + `secrets.CLOUDFLARE_API_TOKEN` +
`secrets.CLOUDFLARE_ACCOUNT_ID` (web), `vars.NPM_PUBLISH` (npm), allekirjoitusavaimet `apps/desktop/README.md`:n
mukaan. Cloudflare Pages -projektin tuotantohaaran nimen pitää olla `main`.

## 11. GitHub-asetukset ensimmäisen pushin yhteydessä

Asetukset ovat koodina, eikä niitä ole vielä viety GitHubiin. Ylläpitäjä tekee nämä kerran:

1. Push `main` (pre-push-tarkistus ajetaan). Tämä on ainoa suora push `main`:iin.
2. Katso, mitä tapahtuisi: `scripts/github/apply-settings.sh` (kuiva-ajo, ei muuta mitään).
3. Ota käyttöön: `scripts/github/apply-settings.sh --apply`. Tarvitsee `gh auth login` -tunnuksen, jolla on
   admin-oikeus repoon. Skripti:
   - sallii vain squash-mergen ja poistaa yhdistetyt haarat
   - luo tai päivittää säännön `.github/rulesets/main.json`: `main` ja `release/*` vain PR:llä, pakolliset
     tarkistukset Tests, E2E ja Nothing leaks, licences OK (GitHub Actionsin raportoimina), haara ajan tasalla
     ennen yhdistämistä, keskustelut ratkaistu, lineaarinen historia, ei force pushia eikä poistoa, ei
     ohitusoikeuksia kenellekään
   - luo tai päivittää säännön `.github/rulesets/release-tags.json`: `v*`-tagin luonti vain adminille, ei siirtoa
     eikä poistoa
4. Tarkista GitHubissa *Settings → Rules → Rulesets*, että molemmat ovat tilassa *Active*.

Hyväksyviä katselmointeja vaaditaan 0, koska ylläpitäjä ei voi hyväksyä omaa PR:äänsä. Kun ylläpitäjiä on
useampi, `required_approving_review_count` nostetaan arvoon 1. Jos tarkistuksen (jobin) nimi muuttuu, sääntö
päivitetään samassa PR:ssä; testi `scripts/test/release.test.ts` vertaa nimiä workflow-tiedostoihin.
