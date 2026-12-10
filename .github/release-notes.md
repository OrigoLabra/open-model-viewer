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

- Käytä työpöytäsovellusta komentoriviltä, esimerkiksi tekoälyagentin tai skriptin kanssa: mallin yleiskuva, määrät, ominaisuudet ja vienti Exceliin tai CSV:ksi. [Ohje]({{WEB_URL}}/fi/docs/guide/cli)
- Läpinäkyvyyden liukusäädin himmentää nyt myös läpinäkyvän osan takana olevat osat, ei vain taustaa.
- Kamera pysyy paikallaan, kun rakennepuun silmää tai nuolta klikkaa nopeasti kahdesti.

## In English

- Use the desktop app from the command line, for example with an AI agent or a script: a model's overview, quantities, properties and export to Excel or CSV. [Guide]({{WEB_URL}}/docs/guide/cli)
- The transparency slider now also fades what is behind a see-through part, not only the background.
- The camera stays put when a structure tree row's eye or arrow is clicked twice quickly.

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
