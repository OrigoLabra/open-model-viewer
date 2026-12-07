# Open Model Viewer – web

The browser app: React UI on top of `@open-model-viewer/{core,engine-ifclite,takeoff,viewer}`. A static site; nothing is
uploaded and the page connects to its own origin only.

## Run

```bash
pnpm install          # in the repository root
pnpm dev              # http://localhost:5190
```

IFClite's WASM is bundled by Vite as an asset and served from the app's own origin; nothing is loaded from a CDN. The dev
and preview servers send the cross-origin isolation headers (as `public/_headers` does in production), which give IFClite
its pool of geometry workers.

Open a model with **Open IFC**, by dropping a `.ifc` file on the page, or – for development and tests – by a same-origin
path: `http://localhost:5190/?model=models/x.ifc` reads `public/models/x.ifc`, and `?model=models/a.ifc,models/b.ifc`
opens several together. `?webgl` draws with WebGL 2 even where WebGPU is available. `public/models/` is git-ignored: put your
own models there (or symlinks to them) and they never end up in git.

## Use

| Action | How |
|---|---|
| Select | click in the 3D view, the tree or the table; Ctrl/Shift+click adds |
| Focus | double-click (view, tree, table row) or **F**; **Fit** shows the whole model |
| Hide / isolate / show all | **H** / **I** / **Shift+H**, or the selection badge in the 3D view; eye icons per node, class check boxes |
| Cut the model open | the scissors icon, then click a surface (or **At a storey**); drag the arrow or Ctrl+wheel moves the cut, **Esc** leaves the tool, **Shift+H** removes the cuts too |
| Measure a distance | the ruler icon, then click two points; **Esc** leaves the tool |
| Select all / clear | **Ctrl+A** / **Esc** |
| Panels | **[** structure, **]** properties, **\\** data area; drag their edges to resize |
| Group | the Grouping menu (order = nesting), a column's menu (right-click a header), or drag a header onto Grouping |
| Columns | the Columns menu: show, hide, order; add columns from the model's property sets |
| Export | the Export menu: Excel (groups with sums and Excel's outline), CSV (the language's separator and decimal mark), copy |
| Language, theme, About | the settings menu (⚙) in the top bar |

### Several models

**Add model** (or dropping files while a model is open; Shift+drop replaces) opens more files next to the open ones –
e.g. the architectural, HVAC and electrical models together. They share one coordinate frame, the tree shows each model
under its file name, and the tables cover all of them. Each model has a chip in the top bar; its × closes that model.

### Large files and memory

Measured on an 8 GB machine (`docs/benchmark/2026-12-03.md`): the browser peaks at about 0.6 GB + 23 MB per
IFC megabyte. There is no hard limit: above 300 MB (all open models together) a notice says the browser may be slow and
use a lot of memory, and the user decides: open, or with models open, next to them or in place of them
(`openWarning` and the default in `OPEN_DEFAULTS`, `@open-model-viewer/core`; the user changes it in the settings menu;
`?noticeMB=` overrides it for tests). The size is checked before the file is read. Opening can be cancelled
at any time: IFClite's geometry workers and the index worker are stopped and the half-loaded model is removed.

How a model opens: the index is read in its own worker (IFClite's parser + our reader) while IFClite's geometry streams
into the view in batches – the model is visible before it has finished loading. Nothing is cached: IFClite opens the
Three real pilot models (architectural, HVAC, electrical) together in a few seconds.

Measure with the production build on :5192 (`pnpm build && pnpm preview --port 5192`); `HEADED=1` uses a visible
window with the GPU and WebGPU, as the benchmark did, and several files separated by commas open together:

```bash
node scripts/gen-ifc.mjs apps/web/public/models/gen-100.ifc 100   # from the repository root: a synthetic 100 MB IFC
node scripts/measure-memory.mjs public/models/gen-100.ifc          # from apps/web: peak memory of the browser's processes
HEADED=1 node scripts/measure-memory.mjs a.ifc,b.ifc,c.ifc         # several models together
node scripts/gen-ifc.mjs mep.ifc --mep 120000                       # from the root: an MEP-like model of 120 000 elements
BENCH='{"variant":{}}' HEADED=1 node scripts/measure-memory.mjs mep.ifc  # also the 3D view's frame times
```

`?omvBench=<options JSON>` loads the 3D view's benchmark (`src/bench.ts`; nothing else loads it): it measures the first
model opened and posts its numbers to `window.__omvBench`. The desktop app's benchmark (`apps/bench/README.md`) uses
the same page code in the real webview.

## Build and test

```bash
pnpm build            # dist/: static files with a Content-Security-Policy meta tag (also in public/_headers)
pnpm test:e2e         # Playwright: builds, serves with vite preview on :5192, runs test/*.spec.ts
```

The first Playwright run needs its browser: `pnpm --filter @open-model-viewer/web exec playwright install chromium`.

The end-to-end tests open `test-models/omv-sample.ifc`, select in 3D, from the tree and the table, group, add a property
column, check the CSV and the Excel file's content, hide and isolate, open two models together and close them, check the
size guard, run once with WebGPU removed (WebGL 2), check that settings persist, and that the page made no request to
another origin.

## Languages

Every visible string goes through `t()` from `src/i18n/index.ts` (react-i18next underneath, both languages bundled –
nothing is loaded at run time). The words are in `src/locales/en.json` and `fi.json`; the keys are typed, so a missing or
misspelled key fails `tsc`. Plurals use i18next's `_one` / `_other` suffixes, numbers `Intl` in the active language.
The takeoff's column and class names come from `LABELS` in `@open-model-viewer/takeoff`.

To add a language: copy `en.json` to `<lang>.json`, translate it, add it to `resources` and `LANGS` in
`src/i18n/index.ts` and to `LABELS` in the takeoff package. `test/locales.test.ts` checks that every language has exactly
the English keys, no empty values and the same placeholders. The end-to-end tests run in English and Finnish.

## Structure

| File | What |
|---|---|
| `src/session.ts` | The open models outside React: viewer, merged model index, tables, selection, visibility, opening (size guard → index worker + geometry stream), closing |
| `src/store.ts` | Small UI state (zustand): settings remembered in localStorage, version counters, the selection |
| `src/levels.ts` | The heights the storeys are cut at |
| `src/tree.ts` | The structure tree's nodes, built lazily per mode, and its search |
| `src/i18n/index.ts` | The only module that touches i18next: `useT()`, `t`, `setLang`, `formatNumber`, `setName` |
| `src/locales/*.json` | The interface's words per language (i18next JSON, nested keys) |
| `src/components/` | Top bar, side panels, tree, inspector, data area (virtualized table, menus), dialogs |
| `src/styles/app.css` | Layout and components; colours come from `@open-model-viewer/theme` (one blue accent, no other hues) |

Large data never goes into React state: the 3D view, the index and the tables live in `session`; components re-render on
counters in the store. The tree and the table are virtualized (@tanstack/react-virtual), and tree nodes are built when
their parent opens.
