# Engine benchmark

A browser benchmark of three ways to show IFC models on the web, run against the same models in the same
Chrome:

| Engine | What runs |
|---|---|
| `webifc` | web-ifc 0.0.81 (single-threaded) straight into three.js, one mesh per placed geometry: the plain baseline |
| `fragments` | That Open Fragments 3.6.1: IFC → `.frag` in a worker (`IfcImporter`), then `FragmentsModels` (tiles, levels of detail, its own worker served from this site) |
| `ifclite` | IFClite: `@ifc-lite/parser` `parseColumnar`, `@ifc-lite/geometry` `processAdaptive` (worker pool), `@ifc-lite/renderer` (WebGPU) |
| `ifclite-three` | IFClite's parser and geometry as above, drawn by three.js on WebGL2 (each streamed batch merged, vertex colours): no WebGPU needed |

Each run loads one model, or several at once in shared coordinates (federated), and measures:

- **time**: first triangle on screen, parse, geometry, everything on screen; reading the property sets of every
  element and of one element; picking an element under the pointer
- **memory**: the whole browser's resident memory from the OS (peak, after loading, after disposing: leaks), the
  JS heaps and WASM memories of the page and its workers (`measureUserAgentSpecificMemory`), the engine's WASM
  heap, every GPU buffer the page made (WebGL `bufferData` / WebGPU `createBuffer`, counted by wrapping them)
- **frame rate**: the camera turned around the models for 10 s, a frame drawn on every animation frame (average,
  95th percentile frame time)
- **quality**: elements with geometry per class, triangles, elements one engine misses, whether the engines'
  element boxes have the same size, the same number of property sets per element, whether federated models line
  up the same way; a screenshot of every engine from the same camera
- **download**: every file the page fetched except the models, raw and gzipped

## Run it

The models stay where they are: list them in `models.local.json` (git-ignored), key → path. Copy
`models.example.json` to start. The keys name the scenarios.

```bash
pnpm --filter @open-model-viewer/bench bench
```

This builds the page, serves it (`vite preview`, port 5198) and drives Google Chrome (installed, headed: a real GPU
and WebGPU) with Playwright, a fresh browser per run, three runs each, and writes to `docs/benchmark/`:

- `<date>.md`: the report (medians), with `<date>-suositus.md` (the recommendation) included when it exists
- `<date>.json`: every run, the medians and the comparison
- `<date>/`: the screenshots

Options: `--engines webifc,fragments,ifclite`, `--scenarios sample,ark,lvi,sahko,ark+lvi+sahko` (`+` loads
models together), `--reps 3`, `--fps 10` (seconds of turning), `--out <dir>`, `--no-build`,
`--no-webgpu` (`navigator.gpu` removed before the page starts), `--no-gpu` (also no GPU: Chrome's software WebGL).
`node scripts/report.mjs ../../docs/benchmark/<date>.json` writes the report again from saved runs.

By hand: `pnpm --filter @open-model-viewer/bench dev`, open <http://localhost:5199>, choose an engine and models,
press Run. One engine per page load: reload between runs. `window.__bench.run({ engine, models })` does the same
from the console.

### A model that must leave no trace

`--private` runs without screenshots, per-element data or the file list, for a model whose details must not end
up in the results: list it in `models.local.json` under a key starting with `_` (served, never listed) and send the
output to a scratch directory with `--out`.

### IFClite's own viewer application

`scripts/run-viewer.mjs` measures IFClite's full viewer (apps/viewer of LTplus-AG/ifc-lite, built locally from a
pinned tag; without a PostHog key the build sends no analytics). It picks the files in the app's file input, reads
the app's own load trace (`?perfTrace=1`), drags the camera for 10 s and blocks every request to anywhere but the
local server (and lists any that were tried). Serve the built app, then
`node scripts/run-viewer.mjs --url http://localhost:4173/ --scenarios ark,ark+lvi+sahko`.

## The desktop app's 3D view

`scripts/run-desktop.mjs` measures the desktop app itself, in its real webview (WKWebView on macOS, which has no
WebGPU, so three.js runs on its WebGL 2 backend there; WebView2 on Windows, where the view gets WebGPU if the runtime
offers it), with each model opened by the native engine as a large model is. One command, from the repository root,
the same on macOS and Windows:

```bash
pnpm bench:desktop -- --models gen:mep:30000,gen:mep:120000 --variants default,webgl2,classic,lambert,no-aa+pr1 --quality medium,low
```

- **Build.** It builds the app with the cargo feature `bench` (`apps/desktop/src-tauri/src/bench.rs`) under its own
  identifier (`io.github.origolabra.openmodelviewer.bench`), so its geometry cache, settings, window state and recent
  files are apart from an installed app's. `--no-build` reuses the last build. A normal build has none of this.
- **How the page is driven.** macOS has no WebDriver for WKWebView, so nothing drives the page from outside, on any
  OS: with `OMV_BENCH` set, the bench build reloads the page with `?omvBench=<options>` (and `?nativeMB=0`, so any
  size opens natively), opens the model when the page asks for it and drains the page's messages with
  `eval_with_callback` (no IPC command, no permission) into a log file the runner reads (a Windows release build is a
  GUI program without a console). The page measures itself (`apps/web/src/bench.ts`, loaded only with the flag) and
  the app quits when it is done.
- **What a run records.** The platform: OS, CPU and memory size, the webview and its version, the view's backend
  (`host.dataset.backend`: `webgpu` or `webgl2`), the GPU it drew on (WebGPU adapter or WebGL's unmasked renderer,
  integrated or discrete guessed from the name) and whether the page offers WebGPU at all. Then: time to the first
  picture and to everything on screen, counted from the open; frame times while the camera turns at the display's
  pace for `--turn` seconds (the view draws only when something changed, so the camera is turned every frame: mean
  and 95th percentile); each frame's own cost, drawn and waited for on the GPU one at a time (a frame that takes less
  than the display's interval shows only here); draw calls and triangles per frame; the bytes the view keeps in JS for
  its merged meshes; and the operating system's memory of the app (the Rust side, native engine included), the
  webview's page process and its GPU process, at each phase and at their peak:
  - macOS: physical footprint (`footprint`, what Activity Monitor shows, GPU allocations included). WebKit's
    processes are launchd's children, so the app's own are those that appeared after it started: start no other app
    with a web view during a run.
  - Windows: working set now and at peak and private commit at peak (`Win32_Process`, the app and every
    `msedgewebview2.exe` under it), and GPU memory, dedicated and shared, from Windows' GPU counters
    (`Win32_PerfFormattedData_GPUPerformanceCounters_GPUProcessMemory`; empty where the counters are missing).
  - Elsewhere: no OS figures; the page's own numbers still come.
- **Models.** Keys of `models.local.json` (a key starting with `_` is private: no path, name or exact size in the
  results), paths to `.ifc` files, or `gen:mep:<elements>`: an MEP-like model from `scripts/gen-ifc.mjs --mep`
  (long thin pipes and ducts, elbows, valves, hangers, sprinklers and air terminals sharing mapped representations),
  written to `<out>/models`. The generator is deterministic: the same count gives the same file on every OS.
  Generated files are never committed.
- **Runs.** Each model × quality starts with an empty geometry cache: its first run meshes ("cold"), the rest replay
  the cache ("warm"); `--reps` runs per variant (default 2).
- **Variants** (benchmark only, `ViewerVariant` in `packages/viewer/src/debug.ts`): `default` (three's
  `WebGPURenderer`: WebGPU where there is one, else WebGL 2); `webgl2` (`WebGPURenderer` held to WebGL 2 with
  `forceWebGL`; the same as `default` on macOS); `classic` (`THREE.WebGLRenderer`; it has no node materials, so the
  byte colours are drawn without the sRGB decode, and the page keeps its normals and colours instead of letting them
  go: compare its frame times, not its page memory); `lambert`
  (`MeshLambertMaterial`); `no-aa` (no multisampling); `pr1` (device pixel ratio 1); `no-aa+pr1`. `--quality` meshes
  at IFClite's `TessellationQuality` (`lowest`, `low`, `medium`, `high`, `highest`).
- **Results** go to `results/desktop/desktop-<os>-<date>.json` and `.md` (git-ignored; `--out` elsewhere). They hold
  no machine name, user name or path outside the repository. A run with a private model (`--private` or a `_` key)
  refuses an `--out` inside the repository that git does not ignore (`scripts/private-out.mjs`), so its results
  cannot reach `docs/`. Reports committed under `docs/benchmark/` use generated or public models only, never figures
  of a private one (`CONTRIBUTING.md`). The window is kept in front and on every desktop space
  while it runs: a covered or hidden window gets no animation frames, and the run stops with "no animation frame"
  rather than report wrong numbers. The runner keeps the display awake while it runs (a power assertion that ends
  with it: `caffeinate` on macOS, `SetThreadExecutionState` on Windows; no setting changes), but a locked screen
  hides the window too: leave the machine alone and unlocked meanwhile.

The same page measurement runs in Chrome with `BENCH='{"variant":{}}' node apps/web/scripts/measure-memory.mjs <file>`
(apps/web/README.md), for comparing the webview with Chrome.

### Running it on Windows

For a Windows machine with nothing on it yet. The aim is the same models and variants as on the Mac, so the numbers
compare.

1. **Install** (once):
   - [Git for Windows](https://git-scm.com/download/win).
   - [Node.js 22 LTS](https://nodejs.org/), then in PowerShell `corepack enable` (gives the pnpm 10 the repository
     pins).
   - [Rust](https://rustup.rs/) (stable, the default `x86_64-pc-windows-msvc` toolchain).
   - [Visual Studio Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/) with the workload
     "Desktop development with C++" (the MSVC compiler and the Windows SDK).
   - The Microsoft Edge WebView2 Runtime: already on Windows 11 and most Windows 10 machines (see
     `apps/desktop/README.md`, "Windows: WebView2").
2. **Get the code.** Until the repository is pushed, carry it over as a git bundle. On the Mac, in the repository:

   ```bash
   git bundle create omv.bundle main
   ```

   Copy `omv.bundle` to the Windows machine (USB stick, network share) and, in PowerShell there:

   ```bash
   git clone -b main omv.bundle open-model-viewer
   ```

   ```bash
   cd open-model-viewer
   ```

   ```bash
   pnpm install
   ```

3. **Run** the one command above, in the repository folder. It builds the app (the first build takes several
   minutes), makes the test models (a 120 000-element model is about 48 MB) and runs every model × quality ×
   variant. Plug the laptop in, keep the screen on and leave the app's window in view until it ends. On a laptop with
   two GPUs, Windows picks which one the webview uses; the result records the one it got.
4. **Send back** the two files it names at the end: `apps\bench\results\desktop\desktop-win32-<date>.json` and
   `.md`. They hold no machine name, user name or path outside the repository; the test models in
   `results\desktop\models` need not be sent (they can be made again with the same command).

### Facts about a model's geometry

`crates/native-engine/examples/geometry_stats.rs` reads a geometry cache entry, or meshes an IFC file into a temporary
cache as the app does (optionally at another quality), and reports what the view's design depends on: how much of the
geometry repeats (shapes equal when moved, and when moved or turned; triangles and bytes saved if each were stored
once), how many elements and triangles fall under 1, 2, 4, 8, 16 px at the viewer's fit-all view of 1280 × 720, bytes
per vertex and index today, and how much of the model's box a cache tile spans (with a 32 m grid for comparison).
It reads the tiles' parts (one element's meshes of one colour), which its report calls meshes and its JSON "shards"
the tiles:

```bash
cargo run --release -p omv-native-engine --example geometry_stats -- model.ifc --quality low --json out.json
```

## Rules of the bench

- One engine per fresh browser: no engine pays for another's leftovers.
- The page is cross-origin isolated (COOP/COEP): IFClite's worker pool needs `SharedArrayBuffer`, and Chrome
  measures memory exactly only on such pages.
- Nothing is fetched from elsewhere: web-ifc's WASM and the Fragments worker are copied to `public/vendor/`
  (`scripts/vendor.mjs`); the models are served from the paths in `models.local.json`.
- The same view for every engine: 1280 × 720, pixel ratio 1, field of view 45°, the camera from the south-east and
  above, the models' bounding sphere filling the view.
- Elements are keyed `model:expressId` in every engine, so the engines' models can be compared element by element.
- Model files are never committed (`*.ifc` is git-ignored outside `test-models/`).
