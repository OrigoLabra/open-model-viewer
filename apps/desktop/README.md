# Open Model Viewer – desktop

The web UI (`apps/web`) in a [Tauri 2](https://tauri.app) window for macOS, Windows and Linux.

- **Network only on request.** The app connects to the network only when the user picks **Help → Check for
  Updates…** (`src/updater.rs`): it reads `latest.json` from the newest GitHub Release and, if there is a newer
  version, shows its version and release notes and asks *Download and install now?*. Only Yes downloads; the file is
  verified against the minisign public key in `tauri.conf.json` before it is installed, then a restart is offered.
  Up to date or offline: a message says so. No startup or background checks, no telemetry, no crash reporting; the
  page cannot start a check (no command, no updater permission), which `test/desktop-config.test.ts` checks
  statically. **Help → Releases Page** opens GitHub Releases in the system browser. The installers download nothing
  without asking (see *Windows: WebView2* below). The page runs under the web app's CSP plus Tauri IPC only
  (`scripts/csp.mjs`).
- **Opening models:** File → Open… (⌘O / Ctrl+O), double-click an `.ifc` in Finder/Explorer (file association),
  drag and drop onto the window, File → Open Recent, or a path on the command line.
- **Large models (1 GB+)** open with IFClite's native Rust engine: the file is mapped, never read into memory, and
  its geometry streams through a cache on disk, so the machine stays responsive (see *Native engine* below).
- **Claude and other assistants (MCP).** `open-model-viewer --mcp` is a stdio MCP server with six tools
  (see *Assistants* below). No network port: the server talks to the app through a pipe of the same user.
- **Window size and position** are remembered between runs.
- **`freezePrototype` is off**: a frozen `Object.prototype` makes IFClite's parser (decimal.js assigns `toString` on
  its own prototypes) throw on load, and the page would stay empty. The page's limits are the CSP and the capability.
- **Minimal permissions.** The page may listen to events and call the app's own commands (`capabilities/main.json`).
  Dialogs, file reading, links and the update check run in Rust; the page can read back only files the user opened and has no
  http, shell or opener permission.

## Layout

```
apps/desktop/
  package.json          scripts; @tauri-apps/cli
  scripts/csp.mjs       desktop CSP = web CSP + IPC
  scripts/try-mcp.mjs   tries `--mcp` of a built app from end to end (also in CI)
  scripts/prepare-web.mjs  apps/web/dist → web-dist/ (Tauri's frontendDist), drops the <meta> CSP
  src-tauri/
    tauri.conf.json     window, CSP, bundle targets, file association, Windows installers (WebView2: skip), updater endpoint + public key
    capabilities/main.json  what the page may call
    build.rs            the app's commands (each gets an allow-<command> permission)
    src/lib.rs          plugins, menu, drag and drop, file-open events
    src/open.rs         the open queue: every route to opening a file ends here
    src/recent.rs       recent files (recent.json in the app's config folder)
    src/menu.rs         native menu
    src/i18n.rs         the shell's words (menus, dialogs, updater) in Finnish and English
    src/updater.rs      Help → Check for Updates…, the only network access
    src/links.rs        the two links (Releases, WebView2), opened in the system browser on click
    src/webview2.rs     Windows: startup message when the WebView2 Runtime is missing (never downloads)
    windows/hooks.nsh   NSIS .exe: asks before downloading WebView2 from Microsoft, checks its signature
    windows/webview2.wxs  .msi: launch condition, blocks the install without WebView2 (no download)
    src/window.rs       starting in the background and showing the window
    src/mcp.rs          an assistant's questions to the page, and the page's answers back
    src/native_engine.rs  the native IFClite engine as commands (IFClite's host contract + ours)
crates/native-engine/     the engine itself, free of Tauri: mmap, geometry → tile cache, picking, model index, lazy properties
crates/mcp/               the MCP server (`--mcp`), its tools (tools.json) and the pipe to the app, free of Tauri
apps/claude-plugin/       what Claude installs: the .mcpb extension's manifest, the plugin, start.mjs that finds the app
packages/desktop-bridge/  TypeScript side: DesktopHost for the web UI, createNativeEngine() adapter
```

## Build and run

Requirements: Node 22+, pnpm 10, Rust (stable), and the
[Tauri prerequisites](https://tauri.app/start/prerequisites/) for your OS (Xcode Command Line Tools on macOS;
WebView2 and the MSVC build tools on Windows; `libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf` on
Debian/Ubuntu).

```bash
pnpm install
```

```bash
pnpm --filter @open-model-viewer/desktop dev
```

`dev` starts the web dev server (port 5190) and opens it in the desktop window with hot reload. If port 5190 is
taken (e.g. `pnpm dev` already running), `dev` stops with an error instead of loading another server's page.

```bash
pnpm --filter @open-model-viewer/desktop build
```

`build` builds the web app, copies it to `web-dist/` and makes the installers for the current OS in
`target/release/bundle/` (repository root, the Rust workspace's target folder). Add `--no-bundle` for the app only.
A macOS universal build needs both Rust targets (`rustup target add aarch64-apple-darwin x86_64-apple-darwin`) and
`--target universal-apple-darwin`.

The cargo feature `bench` (`src/bench.rs`) builds the benchmark of the 3D view in the real webview; it is never in a
release. `pnpm bench:desktop` builds and runs it (apps/bench/README.md).

Tests: `pnpm test` (TypeScript, from the root) and `cargo test` (Rust, from the root). `cargo test` includes a memory
test that generates a ~50 MB model in a temporary folder and meshes it under a 512 MiB budget (about 10 s).

## Release

The desktop app is released together with the web app under one version: see [RELEASING.md](../../RELEASING.md)
(Finnish details in [docs/JULKAISUT.md](../../docs/JULKAISUT.md)). In short: `pnpm release:version`, commit, tag
`vX.Y.Z`. `.github/workflows/release.yml` checks the tag against the version, creates a **draft** release and calls
`.github/workflows/release-desktop.yml`, which attaches:

- macOS: `Open.Model.Viewer_<v>_universal.dmg` (Apple Silicon and Intel)
- Windows: `…_x64_en-US.msi`, the **primary** package (per machine; silent install and clean uninstall for
  Intune/GPO: `msiexec /i <file>.msi /qn`, `msiexec /x <file>.msi /qn`), and `…_x64-setup.exe` (NSIS, per user,
  for users without admin rights). WiX accepts only numeric pre-release identifiers, so betas get the setup.exe only.
- Linux: `…_amd64.AppImage` and `…_amd64.deb`
- `SHA256SUMS.txt`, and when the signing key is set, `latest.json` with `.sig` files

Only a **published, non-pre-release** release is seen by Check for Updates (`…/releases/latest/download/latest.json`),
so betas never reach users of the stable version. A release built without the key has no `latest.json`: installed
apps then simply find no update.

Pull requests that touch the app run `.github/workflows/desktop-ci.yml`: `cargo fmt`, `clippy`, `cargo test`, and a
debug build on all three platforms.

### Updater key pair

Updates are verified with a minisign key pair: the **public** key is in `tauri.conf.json`
(`plugins.updater.pubkey`), the **private** key signs the update files in CI. **The private key is never
committed.**

Generate a pair once, on the maintainer's machine (the current public key belongs to the pair made this way):

```bash
pnpm --filter @open-model-viewer/desktop tauri signer generate -w ~/.tauri/open-model-viewer-updater.key
```

Put the printed public key in `tauri.conf.json` (`plugins.updater.pubkey`). To enable updates in releases, add the
private key as repository secrets; it goes only there, never into the repository:

| Secret | Value |
|---|---|
| `TAURI_SIGNING_PRIVATE_KEY` | contents of `~/.tauri/open-model-viewer-updater.key` |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | its password (empty if none) |

```bash
gh secret set TAURI_SIGNING_PRIVATE_KEY < ~/.tauri/open-model-viewer-updater.key
```

Back the private key up (e.g. a password manager). If it is lost, installed apps cannot verify new updates: users must
download the next version by hand. To replace the pair: generate a new one, put the new public key in
`tauri.conf.json`, update the secrets. Without the secret the release still builds, just without `latest.json`.

### Signing (later: add secrets, no code changes)

| Platform | Secrets | Effect |
|---|---|---|
| macOS | `APPLE_CERTIFICATE` (base64 .p12), `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_PASSWORD` (app-specific), `APPLE_TEAM_ID` | Developer ID signed and notarised `.dmg`, no Gatekeeper warning |
| Windows | secrets `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`, `AZURE_TENANT_ID`; variables `AZURE_SIGNING_ENDPOINT`, `AZURE_SIGNING_ACCOUNT`, `AZURE_CERTIFICATE_PROFILE` | Azure Trusted Signing via `trusted-signing-cli`, fewer SmartScreen warnings |

The workflow exports each group only when its secrets exist, so an unset group means unsigned, not a failed build.
On macOS that is an ad-hoc signature (`bundle.macOS.signingIdentity`: `-`; `APPLE_SIGNING_IDENTITY` overrides it):
without any, the app's signature is broken and a downloaded app can show as damaged.

## Installing unsigned builds

Releases are not yet signed with Apple or Microsoft certificates, so the OS warns on first launch. Verify the
download first if you like: `shasum -a 256 <file>` (macOS/Linux) or `Get-FileHash <file>` (PowerShell), compared with
`SHA256SUMS.txt` in the release.

**macOS.** Open the `.dmg` and drag Open Model Viewer to Applications. On first launch macOS says it cannot verify the
app: click **Done**, open **System Settings → Privacy & Security**, scroll down and click **Open Anyway** next to
Open Model Viewer, then confirm. Needed once. (Alternative in Terminal:
`xattr -dr com.apple.quarantine "/Applications/Open Model Viewer.app"`.)

**Windows.** Run the `.msi` (recommended, installs for all users) or, without admin rights, the `-setup.exe` (installs
for the current user). If SmartScreen shows "Windows protected your PC", click **More info → Run anyway**.

### Windows: WebView2

The app needs the Microsoft Edge WebView2 Runtime (preinstalled on Windows 11 and on most Windows 10 machines). Both
installers are built with `webviewInstallMode: skip`, so Tauri's own bootstrapper download is not in them. Instead:

- **`.msi`: no downloads at all.** If the runtime is missing, a launch condition (`windows/webview2.wxs`) stops the
  install with a fi/en message and Microsoft's page, <https://developer.microsoft.com/microsoft-edge/webview2/>.
  Install the runtime (for managed machines: Microsoft's Evergreen standalone installer, deployed like any other
  package) and run the `.msi` again. Uninstall and repair are never blocked.
- **`-setup.exe`: asks first.** If the runtime is missing, the installer (`windows/hooks.nsh`) asks *"Microsoft Edge
  WebView2 Runtime puuttuu. Ladataanko ja asennetaanko se Microsoftilta nyt?"* (and the same in English). **Yes**
  downloads Microsoft's Evergreen bootstrapper from Microsoft (`https://go.microsoft.com/fwlink/p/?LinkId=2124703`)
  over HTTPS, keeps it only if its Authenticode signature is valid and signed by Microsoft Corporation, runs it, and
  continues. **No** downloads nothing: the app is installed and the installer shows the manual link. A silent install
  (`/S`) always answers No.
- **App startup:** if the runtime is still missing, the app shows the same message with the link (it can open the
  page in the browser) and exits. It never downloads anything (`src/webview2.rs`).

Detection is Microsoft's documented check: the `pv` value under
`EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}` in HKLM (`WOW6432Node` on 64-bit Windows) or HKCU;
empty or `0.0.0.0` means not installed. The app itself asks WebView2's loader. `apps/desktop/test/desktop-config.test.ts`
runs both installers' detection against the same registry cases and checks that nothing else downloads.

**Linux.** `.deb`: `sudo apt install ./Open.Model.Viewer_<v>_amd64.deb`. AppImage: `chmod +x` it and run.

## Native engine

Models opened with the native engine never pass through the page as bytes, and their geometry is never held in
memory as a whole. Measured on an 8 GB Mac with a ~1 GB MEP model (docs/benchmark/2026-12-03.md): IFClite's
native pass keeps its memory flat while it makes more geometry than the IFC file's own size, more than the renderer
could keep, so the geometry goes to disk and the page takes it a piece at a time.

```
 page (WebView)                         Rust (src-tauri/src/native_engine.rs → crates/native-engine)
 ───────────────                         ─────────────────────────────────────────────────────────────
 native_model_open(path) ─────────────▶  allowed_path → mmap the file, cache key (size, mtime, head/tail hash)
                         ◀─────────────  { cacheKey, cached, size }
 cached?  get_native_geometry_cache_manifest → tile count; pull the tiles (a second open: no meshing)
 else     get_geometry_streaming_from_path ─▶ worker pool (size from the memory budget) runs
                                              ifc_lite_processing::process over the mmapped bytes
                                              batches → geometry tiles → bounded queue → writer → cache dir
          event native-shard-ready     ◀────  after each tile is on disk
          get_native_geometry_cache_stream_status / native_geometry_tile(i) ─▶ raw bytes (ArrayBuffer, no JSON)
 native_pick(cacheKey, ray, candidates) ─▶  the nearest triangle of the candidate elements, from the tiles on disk
 native_model_index(cacheKey) ─────────▶  the full model index (compact JSON, raw bytes), from <cacheKey>/ if
                                          cached, else built from the mapped file and cached there
 native_index_status(cacheKey)  ◀───────  its progress while it is built (polled)
 native_spatial_tree(cacheKey), native_storeys ─▶ lazy, from the mapped file
 native_cancel(cacheKey)                   stops meshing between chunks (removes the half-made cache entry) and
                                          a running index build
```

- **Meshing follows IFClite's contract** (<https://ifclite.dev/docs/guide/desktop/>, `NativeBridge` in
  `@ifc-lite/geometry`): the path-and-cache commands and the `native-shard-ready` event keep its names and shapes
  (its "shards" are our tiles). The geometry itself is not IFClite's packed shard but our tile format, so IFClite's
  own JS does not read this cache. Its byte-based commands (`get_geometry`, `get_geometry_from_path`,
  `get_geometry_streaming`) are **not registered**: they move the whole file or all geometry through IPC.
- **Tiles are the GPU's layout** (`crates/tiles/src/format.rs`, read by `decodeTile` in `packages/viewer`): metres,
  Y up (the same Z-up → Y-up swap as IFClite's WASM build), positions as u16 fractions of the tile's cube with the
  vertex's part in the fourth component, normals in 4 bytes – 12 bytes a vertex – u16 indexes, one colour a part.
  That is about half of IFClite's f32 meshes, on disk and through IPC. The page uploads a tile as it is and lets it
  go: it keeps no copy of the geometry. A click or a turn asks Rust for the triangle under the pointer
  (`native_pick`: the page sends the elements whose box the ray meets, Rust tries their triangles on the tiles on
  disk); a tile is read again when the GPU drops the view. The model's frame offset is in the stats and manifest
  (`originShift`) for lining up federated models.
- **Tiles follow space, not the file.** Elements go to 32 m cubes by their box's centre
  (`crates/native-engine/src/cells.rs`; `OMV_TILE_CELL_M` sets the size). A full cube is written as a tile at once.
  The cubes still filling are held up to 1/16 of the memory budget. At the end, neighbouring part-filled cubes are
  packed together in Morton order. A tile's elements are largest first, so the view can drop a tile that is out of
  sight and stop a tile's draw at the elements too small to see. A new cell size applies to models meshed after
  **File → Clear Geometry Cache**.
- **Back-pressure both ways.** Rust meshes into a bounded queue that a writer thread drains to disk, so a slow disk
  slows meshing, not memory. The page pulls tiles one by one when it wants the next, so it is never flooded.
- **Memory budget:** `OMV_NATIVE_MEMORY_MB` (default 2048) sets worker threads, chunk and tile size and the queue
  length (`crates/native-engine/src/budget.rs`). The memory test checks peak RSS stays under the budget while the
  geometry written is larger than it.
- **Geometry cache:** `<app cache dir>/geometry/<cacheKey>/` (macOS `~/Library/Caches/<identifier>/geometry`), one
  folder per model with the tiles and `manifest.json` written last; unfinished folders are removed at start. Capped at
  `OMV_GEOMETRY_CACHE_MB` (default 8192), least recently opened first. **File → Clear Geometry Cache** empties it
  (models open at the time keep theirs).
- **Language:** the menus, dialogs and the updater's messages follow the page's FI | EN switch (`app_language`
  command, `src/i18n.rs`); the choice is kept in the app's config folder (`language`). Until the user picks one, the
  operating system's language decides (Finnish → Finnish, anything else → English). A test checks both languages
  have the same keys and placeholders and that every key the code uses exists.
- **The model index** (`crates/native-engine/src/index.rs`) is the same `ModelIndexData` the web reader builds
  (`packages/engine-ifclite/src/reader.ts`), ported line by line: elements, shared sets, the synthetic Type /
  Material / Classification / System / Group / Relations sets, unit conversion, FI_Järjestelmä system types. So the
  takeoff tables (quantities, types, systems) and the Columns menu work the same for a 1 GB model. Parity is tested:
  `crates/native-engine/tests/index.rs` keeps the native output for the test models in `test-models/native-index/`,
  and `packages/engine-ifclite/test/native-parity.test.ts` checks it equals the TS reader's, byte for byte; the
  takeoff tests run against both. It goes to the page in a compact format (every text once, equal prop lists once,
  sets once; `expandIndex` in `packages/core`), as raw bytes. The page asks for it after the geometry (at once when
  the geometry is cached), so meshing and indexing never hold memory together; the 3D view is in use meanwhile and
  the status bar shows the progress. It is cached next to the geometry (`model-index-<version>.json`), so a reopen is
  instant. `tests/index_memory.rs` checks a generated 120 000-element model (own sets per element) stays within its
  budget; `cargo run --release -p omv-native-engine --example model_index -- model.ifc out.json` prints time, size
  and peak memory for any file. `--example geometry_stats -- model.ifc` meshes a file into a temporary cache and reports what
  the 3D view's design depends on (repeated geometry, element sizes on screen, bytes per vertex, tile spread;
  apps/bench/README.md).
- **Properties** of one element come from IFClite's own decoders (`PropertyDecoder`, `decode_quantity_set`) on demand: the first
  request scans the file once for record positions (bulk geometry records left out) and the relations; quantities
  are converted to m, m², m³ with the project's units.
- **Pinned:** `ifc-lite-core` and `ifc-lite-processing` `=31.3.0` (MPL-2.0). Bump them together with
  `@ifc-lite/geometry` and run `cargo test`; the frame and sample tests fail if IFClite's output moved.

In TypeScript (`@open-model-viewer/desktop-bridge`):

```ts
import { engineFor, OPEN_DEFAULTS } from "@open-model-viewer/core";
import { getDesktopHost } from "@open-model-viewer/desktop-bridge";

const host = await getDesktopHost();
const native = host ? await host.nativeEngine() : null;
if (host && engineFor(request.size, !!native?.available, settings ?? OPEN_DEFAULTS) === "native") {
  const model = await host.native.open(request); // by path, nothing is read in the page
  const source = { origin: [0, 0, 0], load: (i: number) => model.tile(i), pick: model.pick };
  for await (const tile of model.stream({ signal, onProgress }))
    viewer.addTile(slot, tile.index, tile.buffer, { ...source, origin: tile.origin });
  const data = expandIndex((await model.index({ signal, onProgress })) as CompactIndex); // ModelIndexData
}
```

`engineFor()` (`packages/core/src/open-policy.ts`, the one place for the defaults) sends files from the user's
threshold on (100 MB by default, the browser engine's practical limit; a setting, which can also turn the native
engine off) to the native engine; smaller ones keep the web engine. Both give the takeoff tables the same full model
index. `model.stream()` yields the model's geometry tiles, each with its model's frame as `origin` (the same frame the
web engine's meshes carry), so models of both engines line up.

**Several models.** Each open request says whether it goes next to the open models (`add`, see `src/open.rs`):
Add Model… and the Add button do, Open…/Recent/Finder replace, a drop leaves it to the page (added when models are
open, Shift replaces); of several files at once the rest are added. Rust counts opens per file, so the same file can be
open next to itself. Nothing is refused for its size: `openWarning()` decides when the user is warned (the models
together above their threshold) and the user chooses next to, in place of, or cancel. The warning shows the total size
and the machine's memory (`NativeEngineStatus.memory`).

## Assistants (MCP)

```
assistant ── stdio ── open-model-viewer --mcp ── pipe ── the running app ── event, commands ── page
                      crates/mcp                         src/mcp.rs                            apps/web/src/mcp.ts → actions.ts
```

- **The server is a messenger.** It answers `initialize` and `tools/list` itself (`crates/mcp/tools.json`) and passes a
  tool call on as one JSON line. The first call starts the app if it is not running: `--background`, no window.
- **The answers are made in the page** (`apps/web/src/actions.ts`) with the code of the table, so the figures are the
  table's. The actions know nothing of MCP. `apps/web/test/actions.test.ts` compares them with the table.
- **The pipe:** a Unix socket in a folder only the user may open (0700), on Windows a named pipe whose access list has
  only its owner and which refuses remote clients (`crates/mcp/src/pipe.rs`).
- **Without a window** the app reads only the model's data, no geometry. `show`, or the user opening the app, brings the
  window up and opens the models again with their geometry. So does a question about models with the same GlobalId twice:
  only their geometry tells whether it is the same part. Such an app quits when the assistant has gone.
- **Files:** `open_model` takes an `.ifc` path or asks the user in the file dialog; `export_table` writes a new file to
  the Downloads folder and never over an old one.

**The command line** (`crates/mcp/src/cli.rs`): `open-model-viewer quantities talo.ifc …` is the same questions asked
through the same pipe, one command at a time: `open_model` for each file, then the tool, printed as answered. `lib.rs`
takes the arguments as a command when the first one is a command's name, `--help` or `--version`; anything else is still
files to open. `quantities --format csv` and `export --out` take the file `export_table` saved in Downloads and move it.
A Windows release build is a window program: `mcp.rs` attaches it to the console it was started in when it has no
stdout. Against a real app: `OMV_APP=<the app> cargo test -p omv-mcp --test cli -- --ignored`.

Try a built app, with a config folder and pipe of its own if you give it another `identifier`:

```bash
node apps/desktop/scripts/try-mcp.mjs target/release/open-model-viewer
```

Add `--plugin` to go through `apps/claude-plugin/start.mjs` (it finds the installed app; `OMV_APP` names another one).

## Web UI integration (`@open-model-viewer/desktop-bridge`)

The web app needs one small hook to use the desktop features. In a browser `getDesktopHost()` resolves to `null` and
nothing changes:

```ts
import { getDesktopHost } from "@open-model-viewer/desktop-bridge";

const host = await getDesktopHost();
if (host) {
  await host.onOpenRequest(async (request) => session.openFile(await host.readModel(request)));
  // optional: an Open button can call host.openDialog(); a start screen can list host.recentFiles()
}
```
