# Käyttö Claudella

Työpöytäsovellusta voi käyttää puhumalla Claudelle: *avaa malli*, *näytä vain 2. kerroksen seinät*, *paljonko neliöitä
tyypeittäin*, *vie Exceliin*. Näet kaiken tapahtuvan sovelluksen ikkunassa.

Tarvitset **[työpöytäsovelluksen](./desktop) version 0.2 tai uudemman** ja Clauden samalle koneelle. Avaa sovellus kerran
itse ennen yhdistämistä: järjestelmä kysyy uudesta sovelluksesta ensimmäisellä kerralla. Web-sovelluksessa tätä ei ole.

## Yhdistä

### Claude Desktop

1. Lataa `open-model-viewer.mcpb` [uusimmasta julkaisusta](https://github.com/OrigoLabra/open-model-viewer/releases/latest).
2. Kaksoisnapsauta sitä tai raahaa se Clauden kohtaan **Settings → Extensions**.
3. Valitse **Install**.

Pyydä sitten vaikka: *Avaa malli Open Model Viewerissä.*

### Cowork

Cowork käyttää samaa laajennusta: asenna se kuten yllä. Uudet Cowork-tehtävät ajetaan pilvessä, ja ne pääsevät koneellesi
Claude Desktopin kautta, joten pidä se auki. Jos Cowork ei löydä Open Model Vieweriä, lisää se pluginina: **Plugins →
Add → Add marketplace**, kirjoita `OrigoLabra/open-model-viewer` (vaatii [Node.js](https://nodejs.org):n). Tai kysy
tavallisessa keskustelussa.

Mallin kansiota ei tarvitse yhdistää Coworkiin: sovellus avaa mallin itse. Yhdistetyn kansion tiedostoja Claude voi
kopioida pilveen.

### Muut tekoälyohjelmat

Mikä tahansa [MCP](https://modelcontextprotocol.io):tä tukeva ohjelma voi käynnistää sovelluksen itse valitsimella
`--mcp`:

```json
{
  "mcpServers": {
    "open-model-viewer": {
      "command": "/Applications/Open Model Viewer.app/Contents/MacOS/open-model-viewer",
      "args": ["--mcp"]
    }
  }
}
```

| Järjestelmä | `command` |
|---|---|
| macOS | `/Applications/Open Model Viewer.app/Contents/MacOS/open-model-viewer` |
| Windows, `.msi` | `C:\\Program Files\\Open Model Viewer\\open-model-viewer.exe` |
| Windows, `-setup.exe` | `C:\\Users\\NIMI\\AppData\\Local\\Open Model Viewer\\open-model-viewer.exe` |
| Linux, `.deb` | `/usr/bin/open-model-viewer` |

### Claude Code

```bash
claude plugin marketplace add OrigoLabra/open-model-viewer
```

```bash
claude plugin install open-model-viewer@open-model-viewer
```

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
  Claudelle, älä kysy siitä.
- **Sovellus ei avaa verkkoporttia** eikä ota yhteyksiä. Claude puhuu sille koneesi sisällä putken kautta, jota vain
  oma käyttäjätilisi voi käyttää.
- **Jos sovellus on kiinni**, se käynnistyy ilman ikkunaa, kun kysymys sitä vaatii, ja sulkeutuu pian Clauden jälkeen.
- Yhteyden saa pois poistamalla laajennuksen tai pluginin Claudesta.
