# @open-model-viewer/core

Model data types, the compact model index and IFC text helpers shared by every engine and UI of
[Open Model Viewer](https://github.com/OrigoLabra/open-model-viewer). No dependencies; runs anywhere.

> Pre-release (0.x), not yet on npm. The API may change until 1.0.

## What is in it

- **`ModelIndexData`** – everything the viewer and the takeoff need from a model, as plain JSON that can be cached:
  the spatial tree, one `ElementData` per element and the property sets they share. Measures are already converted
  to metres, m² and m³. An engine (IFClite, `@open-model-viewer/engine-ifclite`) produces it.
- **`ModelIndex`** – read access to that data: `get(id)`, `ofClass("IfcWall")`, `classes()`, `parent(id)`,
  `storeyOf(id)`, `attributes(id)`, `propertySets(id)`, `allSets(id)` …
- **Federation** – several models open together: `globalId(slot, expressId)`, `slotOf(id)`, `expressIdOf(id)`;
  `offsetIndex(data, slot)` moves a model's ids to its slot and `mergeIndexes(parts)` makes one index of all open
  models (each model's project under one root, named after its file), so the panels and the takeoff work unchanged.
- **IFC text helpers** – `decodeIfc()` decodes IFC string escapes (`\X2\00E4\X0\` → `ä`), `ifcClassName()` turns
  `IFCWALL` into `IfcWall`, `SPATIAL` lists the spatial classes.

## Example

```ts
import { ModelIndex, type ModelIndexData } from "@open-model-viewer/core";

declare const data: ModelIndexData; // from an engine, e.g. readIndex() of @open-model-viewer/engine-ifclite
const model = new ModelIndex(data);
for (const id of model.ofClass("IfcWall")) {
  console.log(model.name(id), model.propertySets(id).map((s) => s.name));
}
```

## License

MPL-2.0
