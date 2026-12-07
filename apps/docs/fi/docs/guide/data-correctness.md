# Tietojen oikeellisuus

Tietojen talteenotto on vain niin hyvä kuin se, mitä lukija mallista saa. Jokainen lukijan tai taulukoiden muutos
ajetaan tarkistuksia vasten, jotka laskevat tiedot riippumattomasti: kadonnut ominaisuusjoukko, kahdesti luettu osa
tai summa, joka ei täsmää, kaataa testin.

## Mitä tarkistetaan jokaisella testiajolla

`pnpm test` ajaa nämä testien itse kirjoittamaa synteettistä IFC-mallia (joka laskee, mitä se kirjoittaa) ja
`test-models/`-kansion käsin kirjoitettua testimallia vasten:

- **Jokainen osa kerran**: jokainen osa on indeksissä kerran ja tilarakenteen puussa kerran, ja nämä vastaavat
  toisiaan.
- **Ei tuplia**: millään osalla ei ole samaa joukkoa, järjestelmää tai järjestelmätyyppiä kahdesti, vaikka malli
  liittäisi sen kahdesti.
- **Mitään ei jää pois**: rivit ovat täsmälleen STEP-tekstin rakennusosat, myös ne, joita malli ei sijoita mihinkään.
  Ne haetaan säännöllisellä lausekkeella ja IfcOpenShellin luokkaluettelolla, joten lukijalta tai sen luokkatauluilta ei
  kysytä, mitä tiedostosta pitäisi löytyä.
- **Mitään ei lasketa kahdesti**: sama osa kahdessa mallissa tai kahdesti samassa on yksi rivi; kahteen kertaan avatun
  mallin summat ovat yhden mallin summat. Osat, joilla on yhteistä vain GUID, jäävät kaikki.
- **Summat mallin omia lukuja vasten**: pituus, pinta-ala, tilavuus ja määrä kerroksittain, järjestelmätyypeittäin ja
  yhteensä sekä tilojen lattiapinta-ala, piiri ja seinät vastaavat lukuja, joilla synteettinen malli kirjoitettiin.
  Pituudet ovat tiedostossa millimetreinä, joten myös yksikkömuunnos tarkistetaan.
- **Ryhmät täsmäävät**: ryhmiteltynä millä tahansa sarakkeella, millä tahansa kahdella tai kaikilla ryhmissä ovat
  täsmälleen taulukon rivit: yksikään ei puutu eikä ole kahdesti, ja rivi ilman arvoa on tyhjässä ryhmässä. Ryhmän summat
  ovat sen rivien ja alaryhmien summat, ja ryhmien summat ovat taulukon kokonaissumma.
- **Yhdistäminen ja näkymät**: yhdistetyt rivit (samanlaiset osat) ja piilotetut sarakkeet eivät hukkaa eivätkä
  tuplaa rivejä, ja yhdistettyjen rivien summat ovat kokonaissumma.
- **Viennit**: CSV:n ja Excel-työkirjan yhteensä-rivi on taulukon kokonaissumma, ja niiden rivit summautuvat siihen.
- **Suodattimet**: kunkin taulukon omista sarakkeista tehdyt suodattimet (yleisin arvo, luvun yläpuolisko, tyhjä ja ei
  tyhjä, nämä yhdessä, arvo jota millään rivillä ei ole) jättävät täsmälleen ne rivit, jotka erillinen laskenta jättää;
  suodatettu yhteensä on niiden rivien summa, ja suodatetun taulukon ryhmät, yhdistetyt rivit ja viennit summautuvat
  siihen kuten yllä.
- **Sarakkeet**: jokainen ominaisuus, joka jollakin osalla on, on valittavissa sarakkeeksi, sen lukumäärä on oikein,
  ja sarake saa arvon jokaiselle osalle, jolla arvo on (oma ominaisuusjoukko ennen tyypin samannimistä).
- **Näyttö näyttää koko indeksin**: synteettisessä mallissa ja jokaisessa testimallissa sellaisena kuin
  työpöytäsovelluksen natiivi moottori sen lukee jokaisen osan jokainen joukko ja ominaisuus on Sarakkeet-valikossa
  (laskettuna kerran osaa kohden), tarkastelija näyttää jokaisen osan jokaisen joukon kaikkine ominaisuuksineen (myös
  sen järjestelmien ja ryhmien joukot), ja jokaisen sarakkeen arvot ovat indeksin arvot. Myös itse tarkistus
  testataan: järjestelmän joukon piilottava tai ominaisuuden pudottava näyttö kaataa sen.
- **Tarkistussumma**: mallin normalisoitu yhteenveto (alla) on sama joka lukukerralla ja muuttuu, kun mikä tahansa
  arvo muuttuu.

## Taulukot lasketaan kahteen kertaan

`pnpm test:oracle` laskee taulukot toiseen kertaan eri ohjelmistolla ja vertaa niitä sovelluksen taulukoihin. Toinen
laskenta (`tools/takeoff-oracle`) lukee mallit IfcOpenShellillä, laskee tarkoilla desimaaliluvuilla ja noudattaa
kirjoitettuja sääntöjä (kansion `SPEC.md`), ei sovelluksen koodia. Sovelluksen puolella ajetaan sovelluksen oma koodi
mallitiedostosta vientitiedostoihin asti, sekä selainversion että työpöytäversion lukijalla.

- **Mitä verrataan**: mitkä osat ovat riveinä; jokainen solu; jokainen ominaisuus sarakkeena (yksikkö ja arvot);
  jokaisesta ryhmittelystä, mitkä osat kussakin ryhmässä ovat, montako niitä on ja jokainen summa; yhdistetyt rivit;
  yhteensä-rivi; CSV-tiedoston ja työkirjan solut.
- **Tapaukset**: jokainen malli yksin, jokainen pari ja kaikki yhdessä; ilman ryhmittelyä, jokaisen sarakkeen mukaan,
  jokaisen sarakeparin mukaan ja kolmella sarakkeella; jokainen ominaisuus arvona ja summattuna; suodatettuna.
- **Huomaako se virheen?** Jokainen ajo tekee myös virheitä tahallaan (väärä yksikkö, osa kahdesti, osa puuttuu, luku
  millimetrin pielessä) ja epäonnistuu, jos vertailu ei löydä niitä.

Ajo tarvitsee [uv](https://docs.astral.sh/uv/)-työkalun, joka asentaa Pythonin ja IfcOpenShellin työkalun omaan
kansioon. Sovellus itse ei käytä niitä. CI ajaa vertailun julkisilla testimalleilla (`pnpm test:oracle --public`).
Oikeilla malleilla ajat sen itse; mallit luetellaan samoin kuin [golden-ajossa](#golden-ajo-omilla-malleilla), ja
worktree käyttää päähakemiston luetteloa. Kun kaikki täsmää, ajo kirjoittaa tiedoston
`tools/takeoff-oracle/attestation.json`: laskennan lähdekoodin tiivisteen ja mallien lukumäärän, ei
mitään itse malleista. Julkaisu estyy, jos laskenta on muuttunut sen jälkeen.

### Mitä tämä ei lupaa

- **Mallin väärä luku pysyy vääränä.** Sovellus näyttää, mitä malli sanoo. Se ei mittaa geometriaa, joten
  mallinnusohjelman väärin kirjoittama pituus on väärin myös taulukossa.
- **Puuttuva luku puuttuu**: osa, jolla ei ole pituutta, ei lisää summaan mitään. Suodattimella *Tyhjä* näet, mitkä ne
  ovat.
- **Molemmat laskennat noudattavat samoja sääntöjä.** Jos sääntö itsessään ei ole se, mitä tarvitset (esimerkiksi mikä
  monesta pinta-alasta on osan pinta-ala), ne ovat siitä yhtä mieltä. Säännöt ovat tiedostossa `SPEC.md`.
- **Jokainen rakennusosa on rivi**, tasan kerran: kaikki `IfcElement`-lajit paitsi aukot ja muut piirteet sekä
  virtuaaliset osat. Osa, jota malli ei sijoita mihinkään kerrokseen, on ryhmässä ilman kerrosta, ja rakennepuussa
  projektin alla. Toiseen osaan liitetty osa (`IfcRelNests`) tai kokoonpanon osa on saman kerroksen osa kuin se.
- **Sama osa lasketaan kerran**, myös kun se on usean mallin osa: sama GUID, luokka ja paikka
  ([miten](./takeoff.md#osat-jotka-ovat-malleissa-useaan-kertaan)). Paikka on osan muotoa ympäröivä laatikko. Osa, jolla
  ei ole muotoa ja jonka osillakaan ei ole, lasketaan joka kerta, ja siitä kerrotaan.
- **Kokonaisuus ja sen osat ovat kaikki rivejä.** Jos malli antaa määrät molemmille (lasiseinälle ja sen paneeleille),
  yhteensä-rivillä ovat molemmat.
- **Muissa malleissa voi olla jotain, mitä näissä ei ole.** Vertailu todistaa ne mallit, joilla se on ajettu, ja ne
  tapaukset, joita varten testimallit on kirjoitettu.

## Miten luvut lasketaan

- **Yksiköt**: luku muunnetaan SI-yksikköön vain, kun malli kertoo sen yksikön. Jalat, litrat sekunnissa, baarit ja muut
  mallin määrittelemät yksiköt kelpaavat.
  - Pituudet (m), alat (m²), tilavuudet (m³) ja massat (kg): ominaisuuden tai määrän oman yksikön mukaan, muuten
    projektin yksikön mukaan.
  - Kaikki muu – virtaama (m³/s), teho (W), paine (Pa), nopeus (m/s), U-arvo (W/(m²·K)) ja niin edelleen: vain
    ominaisuuden tai määrän oman yksikön mukaan. Projektin yksikkö ei ole aina se, jossa luvut ovat.
    Kulmat näytetään asteina ja lämpötilat °C:na.
  - Luku, jonka yksikköä ei ole kerrottu näin, näytetään sellaisenaan ilman yksikköä, eikä sitä oteta pituudeksi, alaksi
    tai tilavuudeksi.
- **Pituus, ala ja tilavuus** tulevat osan omista joukoista; tyypin joukoista vain, kun osalla ei ole omaa.
  Järjestelmän määrät eivät ole koskaan osan määriä.
- **Monta yksikköä samassa sarakkeessa**: sarake on tekstiä, jokaisessa luvussa oma yksikkönsä. Niitä ei lasketa yhteen.
- **Sama arvo**: kaksi lukua on ryhmittelyssä, yhdistämisessä ja suodatuksessa sama arvo, kun ne ovat samat kuuden
  desimaalin tarkkuudella (alle 1: kuuden merkitsevän numeron).
- **Pyöristys**: summat lasketaan täydellä tarkkuudella ja pyöristetään näytettäessä, puolikkaat ylöspäin (1,45 → 1,5).
  Taulukko, CSV-tiedosto ja suodattimet pyöristävät samoin; työkirjassa on luku itse. Alle 1:n luku näytetään kolmella
  merkitsevällä numerolla, jos sarakkeen desimaalit hukkaisivat ne (0,0155 m³/s, ei 0,02).

## Miten lukija lukee mallin

- **Attribuutit**: osan *Attribuutit*-joukossa on jokainen sen IFC-luokan suora attribuutti, jolla on arvo,
  skeeman järjestyksessä (GlobalId, Name, Tag, PredefinedType, OperationType, Elevation …). Luettelo tulee
  IFC-skeemasta, ei luokkakohtaisesta listasta. Viittaukset muihin entiteetteihin jätetään pois: ne ovat omia
  joukkojaan (tyyppi, materiaali, luokitus, järjestelmät). Listat yhdistetään pilkuilla, totuusarvot ovat kyllä tai
  ei, ja pituudet muunnetaan metreiksi.
- **Tyyppi**: *Tyyppi*-joukossa on tyyppiobjektin nimi, sen IFC-luokka ja jokainen tyypin suora attribuutti, jolla on
  arvo (Tag, PredefinedType, OperationType, PartitioningType, AssemblyPlace …).
- **Sama joukko liitetty kahdesti**: kun malli liittää saman joukon osaan kahdesti (yksi joukkoentiteetti kahdessa
  relaatiossa), osalla on se kerran: tarkastelijassa, taulukossa ja summissa. Sama koskee kahdesti liitettyä
  järjestelmää, ryhmää, luokitusta ja verhousta. Kun tyypin joukko on liitetty myös suoraan osaan, osalla on se
  kerran, omana joukkonaan.
- **Kaksi eri joukkoa samalla nimellä** (esimerkiksi osan oma `Pset_WallCommon` ja sen tyypin `Pset_WallCommon`):
  tarkastelija näyttää molemmat, oman ennen tyypin joukkoa. Taulukossa on yksi sarake joukon nimeä ja ominaisuutta
  kohden, ja jokainen osa lasketaan siinä kerran. Arvo on ensimmäisen joukon, jossa ominaisuudella on arvo: oma joukko
  ennen tyypin joukkoa, määräjoukko ennen ominaisuusjoukkoa ja muuten siinä järjestyksessä, jossa malli ne liittää.
  Sarakkeessa on yksi arvo osaa kohden, joten mitään ei summata kahdesti.
- **Järjestelmät ja ryhmät**: osalla on *Järjestelmä*-joukko (kaikkien sen järjestelmien nimet, koodit, tyypit ja
  IFC-luokat, eri arvot yhdistettynä " / ") ja järjestelmien omat joukot, kuten `FI_Järjestelmä`. Usean järjestelmän
  osalla (ilmanvaihtokone tulo-, poisto-, ulko- ja jäteilmajärjestelmässä) on yksi joukko nimeä kohden: ominaisuus,
  jolle kaikki sen järjestelmät antavat saman arvon, pitää sen arvon, ja eri arvot yhdistetään " / " siinä
  järjestyksessä, jossa malli järjestelmät liittää (`06 Järjestelmän nimi`: "Tuloilma (T7) / Poistoilma (P7)").
  Ryhmät, jotka eivät ole järjestelmiä, toimivat samoin. Joukko, joka on sekä osan järjestelmällä että ryhmällä, on
  osalla kerran.
- **Järjestelmät järjestelmissä**: järjestelmä tai ryhmä voi itse kuulua toiseen (ilmanvaihtojärjestelmä
  talotekniikan ryhmään, tuoteryhmä tuoteosakoodiston puuhun). *Järjestelmä*- ja *Ryhmä*-joukot nimeävät ylemmät,
  lähin ensin (*Part of*: "Ilmanvaihto › Kaikki"), mihin syvyyteen tahansa (mallin silmukka päättyy, kun se kohtaa jo
  nimetyn). Niiden omat joukot näytetään viimeisinä merkinnällä *ylempi ryhmä*, ja ne ovat omia sarakkeitaan: niitä ei
  koskaan sekoiteta osan oman järjestelmän samannimiseen joukkoon.
- **Tasot**: osa on niillä tasoilla (`IfcPresentationLayerAssignment`), joille sen muoto on liitetty: jokin sen
  esityksistä, esityksen kappale tai jaettu muoto, jonka kappale piirtää. Jokainen taso on kerran, nimien järjestyksessä;
  samannimiset tasot ovat yksi, ja nimetön jätetään pois.
- **Isännän kautta**: mitä sanoo osa, jota pinnoite tai eriste peittää (eristeen putki), seinä, jonka aukossa ovi tai
  ikkuna on, osa, johon osa on liitetty (nests), tai kokoonpano, johon osa kuuluu, ja edelleen näiden isännät, lähin
  ensin. Indeksiin tallennetaan vain viitteet (osa, relaatio, isäntä); isännän joukot haetaan, kun tarkastelija tai
  sarake niitä pyytää. Tarkastelija näyttää jokaisen isännän osan omien joukkojen jälkeen relaatioineen, ja
  Sarakkeet-valikossa ne ovat joukkoja merkinnällä *isännän kautta*. Isännän tietoa ei koskaan summata osan riveillä
  (eristeen rivi summaisi putken pituuden), eikä se täytä osan omia sarakkeita. Tilarakenne (kerros, rakennus,
  tontti) ei ole isäntä: valitse se rakenteesta.

## Golden-ajo omilla malleilla

Lukijan voi tarkistaa oikeita malleja vasten ajamalla golden-testit omilla malleillasi. Malleista ei mene mitään
repositorioon: polut ja tulokset jäävät `.local/`-kansioon, jonka git ohittaa.

1. Luettele mallisi tiedostoon `.local/golden.json`:

   ```json
   { "models": { "toimisto": "/polku/toimisto.ifc", "lvi": "/polku/lvi.ifc" } }
   ```

   tai ympäristömuuttujaan: `OMV_GOLDEN_MODELS="toimisto=/polku/toimisto.ifc;lvi=/polku/lvi.ifc"`.

2. Aja testit. Ensimmäinen ajo kirjoittaa kunkin mallin golden-yhteenvedon tiedostoon
   `.local/golden/<nimi>.golden.json`; myöhempien ajojen on vastattava sitä kenttä kentältä.

   ```bash
   pnpm test:golden
   ```

3. Kun olet tarkistanut muutoksen ja haluat pitää sen, kirjoita golden-tiedostot uudelleen:

   ```bash
   OMV_GOLDEN_UPDATE=1 pnpm test:golden
   ```

Yhteenvedossa on: osat luokittain ja STEP-tekstin instanssimäärät, GlobalId:t (määrä ja SHA-256), kuinka monta arvoa
kullakin ominaisuusjoukolla ja ominaisuudella on, järjestelmien joukkojen kattavuus (esim. kuinka monella osalla on
`FI_Järjestelmä`), järjestelmät ja järjestelmätyypit, kerrokset ja tilat, taulukon summat luokittain, kerroksittain,
järjestelmätyypeittäin ja järjestelmittäin sekä SHA-256 jokaisen osan normalisoiduista tiedoista GlobalId:n
mukaan lajiteltuna. Jos osien tarkistussumma eroaa, testi nimeää ensimmäiset eroavat osat ja arvot.

Testit tarkistavat jokaisesta mallista myös yllä luetellut invariantit ja sen, että näyttö näyttää koko indeksin
(Sarakkeet-valikko, tarkastelija ja sarakkeiden arvot, kuten yllä), myös isäntien ja ylempien järjestelmien joukot.
Ilman malleja ne ohitetaan.

### Toinen moottori samaa golden-yhteenvetoa vasten

Mitä tahansa moottoria, joka tuottaa saman mallin indeksin (esimerkiksi työpöytäsovelluksen natiivia moottoria), voi
mitata golden-yhteenvetoa vasten: kirjoita sen indeksi JSONina tiedostoon `.local/golden/<nimi>.<moottori>.index.json`
(ModelIndexData tai natiivin moottorin kompakti muoto: `cargo run --release -p omv-native-engine --example
model_index -- malli.ifc .local/golden/<nimi>.native.index.json`) ja aja `pnpm test:golden`. Sen on tuotettava sama
yhteenveto, ja myös se on näytettävä kokonaan. Yhden mallin vertailu käsin:

```bash
node packages/takeoff/test/golden/run.ts /polku/malli.ifc .local/golden/toimisto
node packages/takeoff/test/golden/run.ts --diff .local/golden/toimisto.golden.json .local/golden/toimisto.ours.json
```
