# Releasing

The full process, the reasoning and the support policy are in Finnish in [docs/JULKAISUT.md](docs/JULKAISUT.md).

**Versions.** SemVer. The app (web + desktop) has one version, tagged `vX.Y.Z`; betas are `vX.Y.Z-beta.N`. Library
packages (`packages/*`) are versioned independently. The app version lives in `apps/web/package.json`;
`scripts/app-version.mjs` copies it to `apps/desktop/package.json` (read by `tauri.conf.json`), the root
`package.json`, `Cargo.toml` and `Cargo.lock`. `pnpm release:check` fails if any copy differs, or if the takeoff's
calculation has changed since it was last checked against real models (`pnpm test:oracle`, which writes
`tools/takeoff-oracle/attestation.json`).

**Changes.** Every user-visible pull request adds a changeset: `pnpm changeset` (app changes go on
`@open-model-viewer/web`). Tool: [Changesets](https://github.com/changesets/changesets), run locally, no bot.

**Branches.** `main` (and `release/*`) change only through squash-merged pull requests with the required checks
green: **Tests** and **E2E** (`ci.yml`) and **Nothing leaks, licences OK** (`pnpm check:publish`,
`publish-check.yml`). No direct pushes, no force pushes, no bypass. Only admins create `v*` tags, which are never moved
or deleted. The settings are code in `.github/rulesets/`; apply them after the first push with
`scripts/github/apply-settings.sh --apply` (dry run without `--apply`).

**Release.**

1. `main` green (unit, e2e, desktop CI) and `pnpm check:publish` passes.
2. On a branch `release-vX.Y.Z`: `pnpm release:version` (bumps versions, writes `CHANGELOG.md` for the app and
   `packages/*/CHANGELOG.md`). Review, commit, open the pull request `Release vX.Y.Z`, squash-merge it.
3. On the updated `main`: `git tag -a vX.Y.Z -m "Open Model Viewer X.Y.Z" && git push origin vX.Y.Z`.
4. `.github/workflows/release.yml` verifies the tag, creates a draft GitHub Release with bilingual notes
   (`.github/release-notes.md`) and calls `release-desktop.yml` for the installers (Windows: `.msi` first, NSIS
   `-setup.exe` second), the signed update files (`latest.json` + `.sig`, only when the `TAURI_SIGNING_PRIVATE_KEY`
   secret is set) and `SHA256SUMS.txt`. The app reads `latest.json` only when a user clicks Check for Updates.
5. Smoke-test the installers, write the fi/en summary in the draft, **publish**.
6. Publishing deploys the docs site and web app from the same tag to Cloudflare Pages (if configured) and, once
   enabled with the repository variable `NPM_PUBLISH=true`, publishes the libraries to npm.
7. Stable releases: update Homebrew and winget from `packaging/`.

**Betas.** `pnpm changeset pre enter beta`, then release as above (`0.3.0-beta.0`, `-beta.1`…); GitHub marks them
pre-release, so `releases/latest` and Check for Updates skip them. `pnpm changeset pre exit` for the final version.

**Hotfix.** Fix on `main` first (PR). An admin creates `release/X.Y` from the tag; a PR into it cherry-picks the fix
and runs `pnpm release:version`; tag the merge commit; bring the changelog back to `main` with a PR.

**Support.** Only the latest minor gets fixes. Deprecated library APIs are marked `@deprecated` and removed in a later
major (in 0.x: no sooner than the minor after next). IFClite is pinned to exact versions; an engine upgrade that
changes results is a minor release.
