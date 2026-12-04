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
- **Mitään ei jää pois**: osien määrä IFC-luokittain on sama kuin STEP-tekstin instanssien määrä, laskettuna
  säännöllisellä lausekkeella ilman parseria. Tämä koskee kaikkia luokkia, joiden instanssit kuuluvat tilarakenteeseen
  (rakennusosat ja tilarakenne; ei aukkoja eikä virtuaalisia osia).
- **Summat mallin omia lukuja vasten**: pituus, pinta-ala, tilavuus ja määrä kerroksittain, järjestelmätyypeittäin ja
  yhteensä sekä tilojen lattiapinta-ala, piiri ja seinät vastaavat lukuja, joilla synteettinen malli kirjoitettiin.
  Pituudet ovat tiedostossa millimetreinä, joten myös yksikkömuunnos tarkistetaan.
- **Ryhmät täsmäävät**: useilla ryhmittelyillä jokainen rivi on tasan yhdessä ryhmässä, ryhmän summat ovat sen
  rivien ja alaryhmien summat, ja ryhmien summat ovat taulukon kokonaissumma.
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
  ennen tyypin joukkoa, ja omat joukot siinä järjestyksessä, jossa malli ne liittää. Sarakkeessa on yksi arvo osaa
  kohden, joten mitään ei summata kahdesti.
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
