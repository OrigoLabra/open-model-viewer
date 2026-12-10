# Komentorivi

Työpöytäsovellusta voi käyttää myös komentoriviltä: tekoälyagentti kuten Claude Code, skripti tai CI. Se vastaa
samoihin kysymyksiin kuin [Clauden kautta](./claude), samoin luvuin: sovelluksen oman taulukon.

```bash
open-model-viewer overview talo.ifc
open-model-viewer quantities talo.ifc --class seinät --group-by kerros --group-by tyyppi
open-model-viewer quantities talo.ifc --format csv > taulukko.csv
open-model-viewer properties talo.ifc --id 2O2Fr$t4X7Zf8NOew3FLOH --search palo --search fire
open-model-viewer export talo.ifc --table rooms --out tilat.xlsx
```

Tarvitset työpöytäsovelluksen version 0.3 tai uudemman. Web-sovelluksessa tätä ei ole.

## Missä ohjelma on

| Järjestelmä | Ohjelma |
|---|---|
| macOS | `/Applications/Open Model Viewer.app/Contents/MacOS/open-model-viewer` |
| Windows, `.msi` | `C:\Program Files\Open Model Viewer\open-model-viewer.exe` |
| Windows, `-setup.exe` | `%LOCALAPPDATA%\Open Model Viewer\open-model-viewer.exe` |
| Linux, `.deb` | `/usr/bin/open-model-viewer` |

macOS:ssä alias säästää kirjoittamista:
`alias open-model-viewer='"/Applications/Open Model Viewer.app/Contents/MacOS/open-model-viewer"'`.

## Komennot

| Komento | Mitä se antaa |
|---|---|
| `overview` | Mitä mallissa on: kerrokset, rakennusosat lukumäärineen, taulukon sarakkeet |
| `quantities` | Lukumäärät, pituudet, pinta-alat ja tilavuudet: sovelluksen määrätaulukko |
| `properties` | Osien ominaisuudet ja niiden arvot |
| `export` | Määrätaulukko Excel- tai CSV-tiedostona |

Anna komennon jälkeen yksi tai useampi mallitiedosto. Useampi avataan yhdessä, kuten sovelluksessa.

**Mitkä osat** (`quantities`, `properties`, `export`). Kunkin voi antaa monta kertaa.

| Valinta | Esimerkki |
|---|---|
| `--class <laji>` | `--class seinät`, `--class walls`, `--class IfcDuctSegment` |
| `--storey <kerros>` | `--storey "2. kerros"`, `--storey 2` |
| `--id <GlobalId>` | `--id 2O2Fr$t4X7Zf8NOew3FLOH` |
| `--where <ehto>` | `--where FireRating=EI60`, `--where Area>=10`, `--where Area<=20`, tai teksti tyypissä, järjestelmässä tai nimessä: `--where "kylmä vesi"` |

Ilman niitä lasketaan koko malli.

**Määrät ja vienti:** `--group-by <sarake>` (uloin ensin: `tyyppi`, `kerros`, `FireRating`), `--column <ominaisuus>`
ominaisuudelle omana sarakkeenaan, `--table rooms` tiloille osien sijaan.

**Ominaisuudet:** `--search <sana>` vain niille ominaisuuksille, joiden nimessä tai arvossa sana on. Ominaisuuksien
nimet ovat usein englanninkielisiä IFC-nimiä, joten anna molemmat kielet: `--search palo --search fire`.

## Tuloste

- **Tekstinä** oletuksena, kuten sovellus vastaa Claudelle: ensimmäinen rivi kertoo, mistä laskettiin, viimeiset monelta
  osalta luku puuttuu ja huomiot laskennasta.
- `--format csv` (quantities) tulostaa taulukon niin kuin sovellus sen vie. Mistä laskettiin, menee stderriin.
- `--out <tiedosto>` kirjoittaa tiedostoon ja korvaa jo olemassa olevan. `export` ilman `--out`-valintaa tallentaa
  Lataukset-kansioon, kuten Clauden kautta.
- `--json` tulostaa yhden JSON-rivin: `{"ok": true, "text": …}`, ja `file` tai `csv`, kun sellainen on; tai
  `{"ok": false, "error": …, "exit": …}`.

CSV ja sarakkeiden nimet ovat sovelluksen kielellä. Tieto menee stdoutiin, miten meni stderriin.

## Paluuarvot

| Koodi | Merkitys |
|---|---|
| 0 | Valmis |
| 1 | Sovellus ei voinut tehdä sitä: se kertoo miksi (ei sellaista kerrosta, ei sellaista ominaisuutta…) |
| 2 | Väärät argumentit, tai mallitiedostoa ei ole |
| 3 | Sovellus ei käynnistynyt tai ei vastannut |

## Hyvä tietää

- **Jos sovellus on kiinni**, se käynnistyy komentoa varten ilman ikkunaa ja sulkeutuu sen jälkeen. Jos se on auki,
  malli avautuu siihen avoinna olevien tilalle, kuten tiedostoa avatessa. Aja yksi komento kerrallaan.
- **Suuri malli** vie aikansa: komento odottaa. Jos malli on suurempi kuin sovelluksen asetuksissa oleva koko, sovellus
  kysyy näytöllään, avataanko se, ja komento päättyy koodiin 1.
- **Mitään ei mene verkkoon.** Komento puhuu sovellukselle koneesi sisällä putken kautta, jota vain oma käyttäjätilisi
  voi käyttää.
- **Windows:** sovellus on ikkunaohjelma, joten konsolissa, johon kirjoitat itse, kehote voi palata ennen tulostetta.
  Ohjelmat, jotka lukevat tulosteen (agentit, skriptit, `> tiedosto`, `| more`), eivät tästä kärsi.
