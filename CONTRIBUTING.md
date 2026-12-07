# Contributing

Thanks for helping. Open Model Viewer is a small project and wants to stay one: a fast viewer, information takeoff
and the libraries underneath. Before a larger change, open an issue so we can agree on the scope.

## Set up

Requirements: Node.js 22 or newer and pnpm 10 (`corepack enable`).

```sh
git clone https://github.com/OrigoLabra/open-model-viewer.git
cd open-model-viewer
pnpm install
pnpm dev          # web app at http://localhost:5190
pnpm docs:dev     # this documentation site
```

## Commands

| Command | What it does |
|---|---|
| `pnpm test` | Unit and engine tests (Vitest) against the public sample model, data correctness checks on a synthetic model |
| `pnpm test:golden` | The reader and the takeoff against golden summaries of your own models, kept in `.local/` (user guide: Data correctness) |
| `pnpm test:oracle` | The takeoff calculated a second time with IfcOpenShell and compared, on the test models and your own (needs [uv](https://docs.astral.sh/uv/)). Run it when you change what the tables show and commit `tools/takeoff-oracle/attestation.json` |
| `pnpm typecheck` | TypeScript in every package |
| `pnpm lint` | Biome + license header check |
| `pnpm check:publish` | Before you push: secrets, models, confidential names, licences (see below) |
| `pnpm build` | Static web app build |
| `pnpm docs:build` | Documentation site: API reference, pages, check that nothing loads from other sites |
| `pnpm changeset` | Describe a user-visible change for the changelog (see [RELEASING.md](https://github.com/OrigoLabra/open-model-viewer/blob/main/RELEASING.md)) |

## Repository layout

| Folder | Content |
|---|---|
| `packages/core` | Model data types and the model index |
| `packages/engine-ifclite` | IFC → model index and streamed geometry with IFClite |
| `packages/takeoff` | Tables, grouping, export |
| `packages/viewer` | 3D view |
| `tools/takeoff-oracle` | The takeoff calculated a second time with IfcOpenShell, for checking (developer tool, never shipped) |
| `apps/web` | The web app |
| `apps/desktop` | The desktop app (Tauri) |
| `apps/docs` | This website and documentation |
| `test-models` | Public test models only |

## Rules

- **License header.** Every source file starts with the MPL-2.0 header:
  ```ts
  /* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
   * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
  ```
- **No private models.** Never commit, attach or name a customer's or any non-public model, not even in an issue.
  Tests use `test-models/` only; a new test model needs its source and license in `test-models/README.md`.
- **No secrets, no internal names.** No keys, tokens, `.env` files, local paths or names of private projects.
- **Nothing leaves the device.** No analytics, no CDN, no third-party fonts or requests. Everything the app needs
  is served from its own origin.
- **Essentials only.** The core is: open, view, select, properties, visibility, tables, export. New UI must serve one
  of these.
- **Tests with the change.** Behaviour changes come with a test; bugs with a test that failed before the fix.

## Before you push

This repository is public. `pnpm install` installs a git `pre-push` hook that runs `pnpm check:publish`; CI runs the
same check (`publish-check` workflow) on every push and pull request. It scans the files of the commits you push
**and every file and commit message in history that is not on the remote yet** – a file deleted in a later commit
is still published. It makes no network requests.

| Fails on | Notes |
|---|---|
| Secrets | Private keys, Tauri/minisign secret keys, GitHub/npm/AWS/Azure/Slack/Google tokens, passwords in config files, high-entropy values in `.env`-like files; `.env*`, `*.pem`, `*.p12`, `*.key`, keystores, `*.local.json` |
| Material | `*.ifc`, `*.ifczip`, `*.ifcxml`, `*.frag` and other model files, IFC content pasted elsewhere, binaries over 1 MiB, any file over 5 MiB. Only listed public fixtures pass |
| Confidential names | Terms from your **local** denylist in file contents, file names, commit messages and author names. The report shows only the line number of the term, never the term |
| Licences | Every npm and Cargo dependency (installed packages are read: run `pnpm install` and `cargo fetch` first), our own packages and crates (MPL-2.0), the MPL-2.0 header in our source files, SPDX tags and licence files. Allowed: MPL-2.0, MIT, Apache-2.0, BSD-2/3-Clause, ISC, 0BSD, OFL-1.1, CC0-1.0, Unlicense, Zlib |

Warnings do not block a push but need a look: images under `docs/benchmark/` (they may show a non-public model; reports there use public or generated models only, never figures of a private one),
other 3D files, commit emails that are not a GitHub noreply address, a missing denylist.

**The denylist** holds the names of customers, projects and models that must never appear here. It never goes into
the repository: copy `scripts/publish-denylist.example.txt` to `.git/info/publish-denylist.txt` (this clone) or
`~/.config/open-model-viewer/denylist.txt` (all clones). In CI it comes from the `OMV_PUBLISH_DENYLIST` secret.

**Exceptions** go to `scripts/publish-allowlist.json`, each with a `reason`: `publicFixtures` (test models),
`reviewed` (a file checked by hand, pinned to its blob hash so a changed file is flagged again), `licences` and
`packages` (licences reviewed as compatible), `thirdPartyFiles` (copied files: they keep their original licence
header and are listed with licence and source), `ignore` (false positives) and `authorEmails`. This file is public:
never write a confidential name into it.

If the check finds something that is already in a commit, deleting the file is not enough: the history must be
rewritten before pushing (ask the maintainers). `git push --no-verify` skips the hook; CI still runs the check.

## Documentation

- Public functions, classes and types get a TSDoc comment (`/** … */`, `@param`, `@returns`, `@example`).
  The API reference on the documentation site is generated from them by TypeDoc (`pnpm docs:build`).
- A change in what users see updates the user guide in `apps/docs/docs/guide/` (English) and
  `apps/docs/fi/docs/guide/` (Finnish). If you do not write Finnish, say so in the PR and we translate.
- A package's `README.md` is also its page on the documentation site: keep links in it absolute.
- Code shown in the docs lives in `apps/docs/examples/` and is type-checked and tested; do not paste code into pages.

## Pull requests

- One topic per PR, a short description of **why**.
- **How it was verified**: what you ran and what you saw (commands, browser, model), not "should work".
- Tick whether the docs were updated or not needed.
- A user-visible change adds a changeset (`pnpm changeset`; app changes on `@open-model-viewer/web`).

## License

By contributing you agree that your contribution is licensed under the
[Mozilla Public License 2.0](https://github.com/OrigoLabra/open-model-viewer/blob/main/LICENSE).
