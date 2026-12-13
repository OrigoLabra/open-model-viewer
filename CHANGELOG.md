# Changelog

Changes to the Open Model Viewer app. Web and desktop are one product and share the version
([docs/JULKAISUT.md](docs/JULKAISUT.md)). The library packages keep their own changelogs in `packages/*/CHANGELOG.md`.

## 0.3.1 (2026-12-13)

### Fixes

- Claude and the command line get all of an element's properties, its system's too (FI_Järjestelmä: "04 Järjestelmätyyppi = Tuloilma"). They were cut off after 40, and a system's sets come last. A long answer now names the sets it leaves out.
- A system's type is its FI_Järjestelmä "Järjestelmätyyppi", never NOTDEFINED. A system without one (as in many MagiCAD exports, whose system name is only its code, e.g. LSI001) gets its FI_Järjestelmä name ("06 Järjestelmän nimi") in the System type column instead of its code.
- The structure tree's search finds an element by its GlobalId.

## 0.3.0 (2026-12-10)

### Use it from the command line (desktop app)

- For AI agents such as Claude Code, scripts and CI: `open-model-viewer overview|quantities|properties|export model.ifc`, as text or `--json`, the table also as `--format csv` or a file of its own with `--out`, and exit codes that tell what went wrong. The figures are the app's own table's, as through Claude, and nothing goes to the network.

### Fixes

- The transparency slider also fades what is behind a see-through part, not only the background.
- The camera stays put when a structure tree row's eye or arrow, or a table group's arrow, is clicked twice quickly. A double click of the name still brings the camera to it.

## 0.2.0 (2026-12-07)

### Use it by talking to Claude (desktop app)

- Open a model, show parts of it, ask for quantities and properties, and export to Excel by asking Claude. The figures are the app's own: Claude does not calculate them. You connect it yourself, and the app opens no network port.

### Right quantities

- The tables are checked against a second calculation with IfcOpenShell, and the errors it found are fixed. **Quantities may differ from 0.1**: units such as feet are converted, a figure without a unit is not taken as a length or an area, an element's own figure comes before its type's, a system's quantities are not added to its elements', and figures in different units are not added up.
- Nothing is left out: every building element is in the table and the structure tree, also one the model places in no storey.
- Nothing is counted twice: the same part in several models, or twice in one, is counted once. A warning button above the table tells what to know about the count.
- Tables of all elements, the visible ones or the selected ones.
- Flow, power, pressure, U-value and other figures are in SI units when the model states their unit, and small figures keep their digits (0.0155, not 0.02).

### Tools and panels

- Section: click a surface, or choose a storey, and the model is cut open there, always level or upright. Drag the cut's arrow to move it.
- Measure: the distance between two points, straight, horizontal and vertical. Points catch corners and edges, and can be dragged.
- Transparency: make any part see-through from the tree or the selection; a slider sets how faint.
- Structure tree: search, grouping also by material, layer and model, storey elevations, and a top row for everything at once. The class list under it is gone: group the tree by class and type instead.
- Properties: three short views (info, quantities, properties) with a search; an element's layers, and its systems with the ones they are in. With nothing selected: who made the model's file, with what and when.
- The model's layers are also a column of the elements table, to show and to group by.
- An icon bar at the left edge: Structure, Transparency, Section, Measure. A click on an element opens its properties at the right, and Esc closes them.
- Mouse and selection as in other programs: drag with the wheel pressed to pan; in the tree and the tables, Ctrl (Cmd) + click adds a row and Shift + click selects a range. The status bar always tells how many elements are selected.
- Show all also makes everything solid and uncut, but leaves the spaces as they are.

## 0.1.1 (2026-12-04)

### Patch Changes

- The web app and the documentation are published to viewer.origolabra.com with each release (the 0.1.0 deploy step failed).

## 0.1.0

### First release

- Opens IFC 2x3, IFC4 and IFC4.3 models in the browser and in the desktop app (Windows, macOS, Linux), several models at once (File → Add Model…, the Add button, or drop files). Nothing is refused for its size: above the warning limit in the settings the app shows the total size and the computer's memory, and you decide.
- 3D view: drag turns about the point under the pointer, the wheel zooms toward the cursor, and a view cube turns the camera to a face, edge or corner. Select, hide, isolate and focus. Repeated elements are drawn instanced. The view is drawn again if the GPU drops its context.
- Desktop app, large models: a native engine reads the file from disk, caches compact geometry tiles and a full model index, and answers picking from the tiles; elements are grouped into 32 m cubes and the 3D view skips tiles out of view and elements under half a pixel (thresholds are defaults in `CULLING_DEFAULTS`), so models of a gigabyte and more open with quantities, types and systems in the tables.
- Structure tree by location, storey, type or system type.
- Properties: every direct attribute of an element and its type, property and quantity sets, type, material, classification and every system's sets. An element's hosts (an insulation's pipe, a door's wall, the element a part is nested in, a part's assembly) and the systems above its own are shown after its own sets, marked, never summed with them; the Columns menu offers their sets "via host".
- Takeoff tables for spaces and elements: multi-level grouping, sums, columns from the model's own properties (type sets included), column filters, and Value or Sum for every number column. Export to Excel (.xlsx with grouping), CSV or the clipboard.
- Finnish and English (FI | EN switch in the top bar), light and dark theme.
- Your model stays on your device: no uploads, accounts, analytics or cookies; the desktop app connects to the network only when you choose Check for Updates.
- Free and provided as is, without warranty. The information takeoff is still being refined: check the figures against the model before you rely on them.
