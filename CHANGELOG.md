# Changelog

Changes to the Open Model Viewer app. Web and desktop are one product and share the version
([docs/JULKAISUT.md](docs/JULKAISUT.md)). The library packages keep their own changelogs in `packages/*/CHANGELOG.md`.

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
