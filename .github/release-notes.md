<!-- Template for the GitHub Release notes, filled in by `node scripts/app-version.mjs notes X.Y.Z` (release.yml).
     {{VERSION}}, {{CHANGES}} (the version's CHANGELOG.md section), {{WEB_URL}} (repo variable WEB_URL; lines with it
     are dropped when unset), {{#PRERELEASE}}…{{/PRERELEASE}} (kept only for -beta.N / -rc.N).
     The two lists at the top, in Finnish and in English, are what is new in one version: write them anew for each
     release, one line a change, in words any user understands. -->
{{#PRERELEASE}}
> [!WARNING]
> **Beta.** Testiversio, ei vielä tuotantokäyttöön: palaute GitHub Issuesiin. Asenna beta vain, jos haluat testata.
> **Beta.** A test release, not for production work yet: please report issues on GitHub. Install it only if you want to test.

{{/PRERELEASE}}
## Suomeksi

- Käytä ohjelmaa puhumalla Claudelle: avaa malli, kysy määriä, vie Exceliin (työpöytäsovellus).
- Määrät on tarkistettu toisella ohjelmalla ja virheet korjattu. Luvut voivat poiketa versiosta 0.1.
- Jokainen rakennusosa on taulukossa, ja useassa mallissa oleva sama osa lasketaan vain kerran.
- Taulukon voi tehdä kaikista, näkyvistä tai valituista osista.
- Leikkaa malli auki pinnan tai kerroksen kohdalta.
- Mittaa kahden pisteen etäisyys.
- Tee osia läpinäkyviksi ja katso niiden taakse.
- Hae osia rakennepuusta ja ryhmittele ne myös materiaalin, tason tai mallin mukaan.
- Hae osan ominaisuuksista: tiedot ovat kolmessa lyhyessä näkymässä.
- Valitse monta riviä Ctrl- ja Shift-näppäimillä, ja siirrä näkymää hiiren rulla pohjassa.

## In English

- Use the app by talking to Claude: open a model, ask for quantities, export to Excel (desktop app).
- The quantities are checked with another program and the errors fixed. Figures may differ from 0.1.
- Every building element is in the table, and the same part in several models is counted only once.
- Make the table of all elements, the visible ones or the selected ones.
- Cut the model open at a surface or a storey.
- Measure the distance between two points.
- Make parts see-through and look behind them.
- Search the structure tree, and group it also by material, layer or model.
- Search an element's properties: they are in three short views.
- Select many rows with Ctrl and Shift, and pan with the mouse wheel pressed.

## Lataa

- **Selaimessa:** {{WEB_URL}}/app/ (ei asennusta, malli ei lähde laitteeltasi).
- **Työpöytäsovellus** isoille malleille ja Claudelle: valitse alta (kohta *Assets*) koneellesi sopiva tiedosto.

| Kone | Lataa tämä | Huom. |
|---|---|---|
| **Windows** | `….msi` | Tavallinen asennus. Jos koneella ei ole järjestelmänvalvojan oikeuksia, ota `…-setup.exe`. |
| **Mac** | `….dmg` | Avaa ja vedä sovellus Ohjelmat-kansioon. `…_aarch64.dmg` toimii vain Apple-sirulla (M1 ja uudemmat). |
| **Linux** (Ubuntu, Debian) | `….deb` | Muut Linuxit: `….AppImage`, ei asennusta. |

- **Claude:** asenna ensin työpöytäsovellus, sitten Claude-laajennus `open-model-viewer.mcpb`. [Näin asennat](https://github.com/OrigoLabra/open-model-viewer/tree/main/apps/claude-plugin#suomeksi).
- **Ensimmäinen avaus:** paketteja ei ole vielä allekirjoitettu, joten Windows tai macOS varoittaa. [Näin avaat sovelluksen silti]({{WEB_URL}}/fi/docs/guide/desktop).
- **Päivitys:** lataa uusi versio täältä ja asenna se vanhan päälle.
- `SHA256SUMS.txt` on latauksen tarkistamiseen, sitä ei tarvitse ladata.

Ilmainen ja sellaisenaan, ilman takuuta: tarkista luvut mallista ennen kuin luotat niihin.

## Download

- **In the browser:** {{WEB_URL}}/app/ (nothing to install, the model never leaves your device).
- **Desktop app** for large models and Claude: pick the file for your computer below (under *Assets*).

| Computer | Download | Note |
|---|---|---|
| **Windows** | `….msi` | The usual installer. Without admin rights, take `…-setup.exe`. |
| **Mac** | `….dmg` | Open it and drag the app to Applications. `…_aarch64.dmg` is for Apple silicon (M1 and later) only. |
| **Linux** (Ubuntu, Debian) | `….deb` | Other distributions: `….AppImage`, nothing to install. |

- **Claude:** install the desktop app first, then the Claude extension `open-model-viewer.mcpb`. [How to install](https://github.com/OrigoLabra/open-model-viewer/tree/main/apps/claude-plugin).
- **The first launch:** the installers are not signed yet, so Windows or macOS warns. [How to open the app anyway]({{WEB_URL}}/docs/guide/desktop).
- **Updating:** download the new version here and install it over the old one.
- `SHA256SUMS.txt` is for verifying downloads; you don't need it.

Free and provided as is, without warranty: check the figures against the model before you rely on them.

## All changes

{{CHANGES}}

Full changelog: [CHANGELOG.md](https://github.com/OrigoLabra/open-model-viewer/blob/v{{VERSION}}/CHANGELOG.md)
