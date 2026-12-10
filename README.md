# Open Model Viewer

Open-source IFC viewer and information takeoff. Open a model, look around, select elements, read their properties
and turn the model into tables with groups and sums – then export to Excel or CSV.
**In your browser or on your desktop. The model never leaves your device.**

> Status: early development (0.x). Free and provided **as is, without warranty** – use it at your own risk. The
> information takeoff is still being refined: check the figures against the model before you rely on them.

The app and its documentation are available in English and Finnish.

## What it does

- Opens IFC 2x3 / 4 / 4.3 files (button, drag and drop), several models together.
- 3D view: orbit about the point under the pointer, zoom to the cursor, a view cube for top / front / side views,
  pan with the wheel pressed, pick (Ctrl adds to the selection, Shift selects a range in the lists), double-click to focus, hide / isolate / show all,
  spaces on and off, parts see-through, level and upright section cuts at a surface or a storey, the distance between
  two points.
- Structure tree by location, storey, class and type, material, system type, layer or model, with a search and
  visibility per row.
- Properties of an element (attributes, type, material, classification, systems, layers, property and quantity sets) with a search, a summary
  of many selected elements, the sums of a table group.
- Tables of rooms and elements, of the whole model or what is visible or selected: grouping in several levels with sums, identical items merged into one row, columns from
  the model's own properties, filters, sorting, export to Excel (.xlsx with outline) and CSV, copy to the clipboard.
- Desktop app for large models (1 GB and more): the file is read from disk, not loaded into memory. No size limits
  anywhere – above a size you can change in the settings, the app warns and you decide.
- The desktop app can be used by talking to Claude or another AI assistant (MCP), if you connect one:
  [install](apps/claude-plugin).
- The desktop app also works from the command line, for agents, scripts and CI: overview, quantities, properties and
  export, with the same figures ([command line](#command-line)).
- English and Finnish (FI | EN in the top bar), light and dark theme.

<!-- Screenshot: docs/DOKUMENTAATIO.md, section 9 -->

## Try it

- **In the browser** – nothing to install: [viewer.origolabra.com/app/](https://viewer.origolabra.com/app/)
- **Desktop app** for macOS, Windows and Linux, for models of 1 GB and more:
  [GitHub Releases](https://github.com/OrigoLabra/open-model-viewer/releases/latest). The installers are not signed
  yet; the [install guide](apps/docs/docs/guide/desktop.md) shows how to open them.
- **With Claude** – the desktop app and a small extension (MCP): [how to install](apps/claude-plugin).
- **Documentation** – [viewer.origolabra.com/docs/](https://viewer.origolabra.com/docs/getting-started) *(source in [`apps/docs`](apps/docs))*

### Command line

The desktop app answers on the command line too, for AI agents such as Claude Code, scripts and CI. The figures are the
app's own table's, as through Claude; the app opens the model without its window if it is not running, and nothing goes
to the network.

```bash
open-model-viewer overview talo.ifc
open-model-viewer quantities talo.ifc --class walls --group-by storey --group-by type
open-model-viewer quantities talo.ifc --format csv > table.csv
open-model-viewer properties talo.ifc --id 2O2Fr$t4X7Zf8NOew3FLOH --search fire
open-model-viewer export talo.ifc --table rooms --out rooms.xlsx
```

`--json` gives one line of JSON; exit codes: 0 done, 1 the app could not do it (it says why), 2 wrong arguments or no
such file, 3 the app did not answer. `open-model-viewer --help` lists the options; the
[guide](apps/docs/docs/guide/cli.md) says where the program is on each system.

### Desktop downloads

1. Open the **[latest release](https://github.com/OrigoLabra/open-model-viewer/releases/latest)** and expand
   **Assets** at the bottom.
2. Download the file for your computer from the table below.
3. Install it: on macOS open the `.dmg` and drag the app to Applications; on Windows run the `.msi`.

| OS | File |
|---|---|
| macOS 11+ | `Open.Model.Viewer_<version>_universal.dmg`, or `_aarch64.dmg` (Apple silicon only) |
| Windows 10/11 | `Open.Model.Viewer_<version>_x64_en-US.msi` (or `_x64-setup.exe` without admin rights) |
| Linux | `.AppImage` or `.deb` |

The builds are not yet signed, so macOS and Windows warn on first launch. How to open them, and how to check the
download against `SHA256SUMS.txt`: [apps/desktop/README.md](apps/desktop/README.md#installing-unsigned-builds).
The app connects to the network **only when you click Help → Check for Updates…** (no background checks, no
telemetry); it then asks before downloading. The Windows `-setup.exe` downloads WebView2 from Microsoft only if you
say yes; the `.msi` downloads nothing.
Homebrew (`brew install --cask origolabra/tap/open-model-viewer`) and winget are coming later.

## Libraries

The app is built from small TypeScript packages you can use in your own app (MPL-2.0, not yet on npm):

| Package | What it does |
|---|---|
| [`@open-model-viewer/core`](packages/core) | Model data types, the compact model index, IFC text helpers |
| [`@open-model-viewer/engine-ifclite`](packages/engine-ifclite) | IFC → model index ([IFClite](https://ifclite.dev) parser, in a worker) and streamed geometry (IFClite WASM) |
| [`@open-model-viewer/takeoff`](packages/takeoff) | Tables, grouping, sums, CSV and Excel export |
| [`@open-model-viewer/viewer`](packages/viewer) | 3D view on three.js: WebGPU, WebGL 2 fallback, several models at once |
| [`@open-model-viewer/theme`](packages/theme) | Colour tokens (CSS variables, light and dark) shared by the web app, docs and desktop |

```ts
import { ModelIndex } from "@open-model-viewer/core";
import { readIndex } from "@open-model-viewer/engine-ifclite/reader";
import { LABELS, delimited, elementsDataset, viewOf } from "@open-model-viewer/takeoff";

const model = new ModelIndex(await readIndex(ifcBytes));
const walls = elementsDataset(model, model.ofClass("IfcWall"), LABELS.en);
const csv = delimited(viewOf(walls, [], walls.hidden ?? [], []), [], { key: null, dir: 1 }, ",", LABELS.en);
```

The tested version of this example is [`apps/docs/examples/quickstart.ts`](apps/docs/examples/quickstart.ts).

## Privacy

The web app is a static site: no server receives your file, no accounts, no analytics, no cookies, no third-party
fonts or scripts. Its Content-Security-Policy only allows connections to its own origin, so your browser itself
blocks anything else. See [Privacy](apps/docs/docs/guide/privacy.md).

## Build from source

Node.js 22+, pnpm 10.

```sh
pnpm install
pnpm dev          # web app
pnpm test         # unit tests (Vitest)
pnpm test:e2e     # end-to-end tests (Playwright)
pnpm docs:dev     # documentation site
```

More in [CONTRIBUTING.md](CONTRIBUTING.md).

## Contributing and security

Contributions are welcome: read [CONTRIBUTING.md](CONTRIBUTING.md). Bugs and wishes: [GitHub Issues](https://github.com/OrigoLabra/open-model-viewer/issues)
or email [origolabra@proton.me](mailto:origolabra@proton.me). Report vulnerabilities privately as described in
[SECURITY.md](SECURITY.md). Please never attach customer models to issues or emails.

## License

[Mozilla Public License 2.0](LICENSE).

Open Model Viewer by [OrigoLabra](https://github.com/OrigoLabra) · made by
[Kerkko Niemi](https://www.linkedin.com/in/kerkko-niemi-21a28ba0/).
