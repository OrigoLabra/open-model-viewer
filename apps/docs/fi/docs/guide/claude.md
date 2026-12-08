# Käyttö Claudella

Työpöytäsovellusta voi käyttää puhumalla Claudelle: *avaa malli*, *näytä vain 2. kerroksen seinät*, *paljonko neliöitä
tyypeittäin*, *vie Exceliin*. Näet kaiken tapahtuvan sovelluksen ikkunassa.

## Asenna

**[Lataa Claude-laajennus](https://github.com/OrigoLabra/open-model-viewer/releases/latest/download/open-model-viewer.mcpb)**, kaksoisnapsauta sitä ja valitse **Install**.
[Ohjeet, plugin-zip ja muut tavat GitHubissa](https://github.com/OrigoLabra/open-model-viewer/tree/main/apps/claude-plugin#suomeksi)

![Asenna työpöytäsovellus, kaksoisnapsauta Claude-laajennusta, valitse Install, kysy Claudelta](../../../../claude-plugin/install-fi.svg)

Tarvitset työpöytäsovelluksen version 0.2 tai uudemman ja Claude Desktopin samalle koneelle. Web-sovelluksessa tätä ei
ole.

## Mitä voit pyytää

| Sanot | Mitä tapahtuu |
|---|---|
| Avaa malli | Tiedostonvalinta aukeaa. Voit myös kertoa tiedoston tai hiljattain avatun mallin nimen |
| Mitä mallissa on? | Kerrokset, rakennusosat ja niiden lukumäärät |
| Näytä vain 2. kerroksen seinät | 3D-näkymä. Myös piilota, valitse, himmennä muut, leikkaa kerros auki, näytä kaikki |
| Paljonko neliöitä tyypeittäin? | Taulukko sovelluksessa, ja samat luvut vastauksessa |
| Mikä tämän oven paloluokka on? | Napsauttamasi osan ominaisuudet |
| Vie Exceliin | Taulukko tiedostona Lataukset-kansioon. Olemassa olevaa tiedostoa ei koskaan korvata |

## Ovatko luvut oikein?

Ne ovat sovelluksen omia. Claude ei laske: se kysyy sovellukselta, joka tekee saman taulukon kuin voisit tehdä itse ja
[tarkistaa lukunsa](./data-correctness) samalla tavalla. Jokainen vastaus kertoo ensin, **mistä laskettiin** (koko
mallista, näkyvistä vai valituista). Lopuksi se kertoo, **monelta osalta luku puuttuu** mallista, ja huomiot
laskennasta, kuten osat, jotka ovat useassa mallissa ja laskettu kerran. Katso aina, että ensimmäinen rivi on se, mitä
tarkoitit.

## Mitä Claude saa

Yhdistäminen on oma valintasi, samoin jokainen kysymys.

- **Malli pysyy koneellasi.** Claude saa vastauksen siihen, mitä kysyttiin: nimiä, lukumääriä, määriä ja
  ominaisuuksia. Ne menevät Anthropicille, kuten kaikki muukin, mitä Claudelle kirjoitat. Jos mallista ei saa puhua
  Claudelle, älä kysy siitä. Mallin kansiota ei tarvitse yhdistää Claudeen: sovellus avaa mallin itse, ja yhdistetyn
  kansion tiedostoja Claude voi kopioida pilveen.
- **Sovellus ei avaa verkkoporttia** eikä ota yhteyksiä. Claude puhuu sille koneesi sisällä putken kautta, jota vain
  oma käyttäjätilisi voi käyttää.
- **Jos sovellus on kiinni**, se käynnistyy ilman ikkunaa, kun kysymys sitä vaatii, ja sulkeutuu pian Clauden jälkeen.
- Yhteyden saa pois poistamalla laajennuksen tai pluginin Claudesta.
