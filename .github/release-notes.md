<!-- Template for the GitHub Release notes, filled in by `node scripts/app-version.mjs notes X.Y.Z` (release.yml).
     {{VERSION}}, {{CHANGES}} (the version's CHANGELOG.md section), {{WEB_URL}} (repo variable WEB_URL; lines with it
     are dropped when unset), {{#PRERELEASE}}…{{/PRERELEASE}} (kept only for -beta.N / -rc.N).
     Before publishing the draft, replace the two <…> summaries by hand. -->
{{#PRERELEASE}}
> [!WARNING]
> **Beta.** Testiversio, ei vielä tuotantokäyttöön: palaute GitHub Issuesiin. Asenna beta vain, jos haluat testata.
> **Beta.** A test release, not for production work yet: please report issues on GitHub. Install it only if you want to test.

{{/PRERELEASE}}
## Suomeksi

**Open Model Viewer {{VERSION}}**: <1–3 lausetta tämän version tärkeimmistä muutoksista käyttäjän kannalta.>

- **Selaimessa:** {{WEB_URL}}/app/ (ei asennusta, malli ei lähde laitteeltasi).
- **Työpöytäsovellus** isoille malleille: valitse alta (kohta *Assets*) koneellesi sopiva tiedosto.

| Kone | Lataa tämä | Huom. |
|---|---|---|
| **Windows** | `….msi` | Tavallinen asennus. Jos koneella ei ole järjestelmänvalvojan oikeuksia, ota `…-setup.exe`. |
| **Mac** | `….dmg` | Avaa ja vedä sovellus Ohjelmat-kansioon. |
| **Linux** (Ubuntu, Debian) | `….deb` | Muut Linuxit: `….AppImage`, ei asennusta. |

- **Claudella:** `open-model-viewer.mcpb` yhdistää työpöytäsovelluksen Claudeen, jos haluat. [Ohje]({{WEB_URL}}/fi/docs/guide/claude).

Paketteja ei ole vielä allekirjoitettu, joten Windows tai macOS varoittaa ensimmäisellä avauskerralla. [Näin avaat sen silti]({{WEB_URL}}/fi/docs/guide/desktop). `SHA256SUMS.txt` on latauksen tarkistamiseen, sitä ei tarvitse ladata.
- **Päivitys:** asennetussa sovelluksessa *Help → Check for Updates…* (vain sovelluksen julkaisemilla allekirjoitetuilla versioilla), tai lataa uusi versio täältä ja asenna vanhan päälle. Sovellus ottaa verkkoyhteyden vain, kun valitset Check for Updates.

## In English

**Open Model Viewer {{VERSION}}**: <1–3 sentences on what matters most to users in this version.>

- **In the browser:** {{WEB_URL}}/app/ (nothing to install, the model never leaves your device).
- **Desktop app** for large models: pick the file for your computer below (under *Assets*).

| Computer | Download | Note |
|---|---|---|
| **Windows** | `….msi` | The usual installer. Without admin rights, take `…-setup.exe`. |
| **Mac** | `….dmg` | Open it and drag the app to Applications. |
| **Linux** (Ubuntu, Debian) | `….deb` | Other distributions: `….AppImage`, nothing to install. |

- **With Claude:** `open-model-viewer.mcpb` connects the desktop app to Claude, if you want. [How]({{WEB_URL}}/docs/guide/claude).

The installers are not signed yet, so Windows or macOS warns the first time you open the app: [how to open it anyway]({{WEB_URL}}/docs/guide/desktop). `SHA256SUMS.txt` is for verifying downloads; you don't need it.
- **Updating:** in the installed app, *Help → Check for Updates…*, or download the new version here and install it over the old one. The app connects to the network only when you choose Check for Updates.

## Changes / Muutokset

{{CHANGES}}

Full changelog: [CHANGELOG.md](https://github.com/OrigoLabra/open-model-viewer/blob/v{{VERSION}}/CHANGELOG.md) ·
unsigned installers: [how to open them](https://github.com/OrigoLabra/open-model-viewer/blob/v{{VERSION}}/apps/desktop/README.md)
