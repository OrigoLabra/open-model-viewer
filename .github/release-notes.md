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

- Claude ja komentorivi saavat nyt kaikki osan ominaisuudet, myös sen järjestelmän (esimerkiksi FI_Järjestelmä: 04 Järjestelmätyyppi). Aiemmin vastaus katkesi 40 ominaisuuden jälkeen, ja järjestelmän tiedot ovat viimeisinä.
- Järjestelmän tyyppi on sen Järjestelmätyyppi, ei koskaan NOTDEFINED. Kun mallissa ei ole tyyppiä (kuten monissa MagiCAD-vienneissä), Järjestelmän tyyppi -sarakkeessa näkyy järjestelmän nimi pelkän koodin (esim. LSI001) sijaan.
- Rakennepuun haku löytää osan sen GlobalId:llä.

## In English

- Claude and the command line now get all of an element's properties, its system's too (for example FI_Järjestelmä: 04 Järjestelmätyyppi). The answer used to stop after 40 properties, and a system's come last.
- A system's type is its Järjestelmätyyppi (system type), never NOTDEFINED. Where the model gives none (as in many MagiCAD exports), the System type column shows the system's name instead of only its code (such as LSI001).
- The structure tree's search finds an element by its GlobalId.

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
