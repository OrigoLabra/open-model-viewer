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
- **Työpöytäsovellus:** lataa alta macOS (`.dmg`), Windows (`.msi`; ilman järjestelmänvalvojan oikeuksia `-setup.exe`) tai Linux (`.AppImage` tai `.deb`). Tarkista lataus `SHA256SUMS.txt`-tiedostolla.
- **Päivitys:** asennetussa sovelluksessa *Help → Check for Updates…* (vain sovelluksen julkaisemilla allekirjoitetuilla versioilla), tai lataa uusi versio täältä ja asenna vanhan päälle. Sovellus ottaa verkkoyhteyden vain, kun valitset Check for Updates.

## In English

**Open Model Viewer {{VERSION}}**: <1–3 sentences on what matters most to users in this version.>

- **In the browser:** {{WEB_URL}}/app/ (nothing to install, the model never leaves your device).
- **Desktop app:** download below for macOS (`.dmg`), Windows (`.msi`; without admin rights `-setup.exe`) or Linux (`.AppImage` or `.deb`). Verify downloads with `SHA256SUMS.txt`.
- **Updating:** in the installed app, *Help → Check for Updates…*, or download the new version here and install it over the old one. The app connects to the network only when you choose Check for Updates.

## Changes / Muutokset

{{CHANGES}}

Full changelog: [CHANGELOG.md](https://github.com/OrigoLabra/open-model-viewer/blob/v{{VERSION}}/CHANGELOG.md) ·
unsigned installers: [how to open them](https://github.com/OrigoLabra/open-model-viewer/blob/v{{VERSION}}/apps/desktop/README.md)
