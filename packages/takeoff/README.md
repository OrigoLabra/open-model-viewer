# @open-model-viewer/takeoff

Information takeoff for [Open Model Viewer](https://github.com/OrigoLabra/open-model-viewer): tables of a model's
rooms and elements, columns from its property sets, grouping with sums, Excel and CSV export. Works on a
`ModelIndex` of `@open-model-viewer/core`, so it is engine-independent. Runs in the browser and in Node.

> Pre-release (0.x), not yet on npm. The API may change until 1.0.

## Building blocks

| Step | Functions |
|---|---|
| Tables | `roomsDataset(model, labels)`, `elementsDataset(model, ids, labels)` – a `Dataset` of columns and rows; columns with no value in the model are left out |
| Property columns | `catalogOf(model, ids)` lists the sets and properties the elements have; `propCol(set, prop, agg?)` + `fillProp()` add one as a column, `agg` `"value"` or `"sum"` (quantity sets are summed by default, other figures are values); `setPropCols()` keeps a dataset's chosen property columns |
| Value/sum choices | `storeAggregate()` / `loadAggregate()` – the user's choices by set and property name in a versioned form (`{ "version": 1, "columns": [{ "set", "property", "as" }] }`) |
| View | `viewOf(dataset, order, hidden, groupKeys)` – column order and visibility; `mergeRows()` merges identical items with counts |
| Filters | `filterRows(rows, cols, filters, except?)` / `filterDataset()` – the rows every column's filter keeps (values, a range compared as shown, empty / with a value), the same array when none is on; `filterKind(col)` (a summed figure by its range, a value by its values), `valueCounts()` / `numberRange()` for a column's filter list, `withFilter()` |
| Grouping | `groupTree()`, `sortGroups()`, `sortRows()`, `tableLines()` (flat lines for a virtualised table), `sums()` |
| Export | `delimited()` (CSV/TSV), `workbook()` (`.xlsx` with groups as Excel outline levels), `xlsx()` (the small writer underneath) |
| Labels | `LABELS.en`, `LABELS.fi` – column names, class names, units, CSV separator and number format per language |

## Example

```ts
import { ModelIndex } from "@open-model-viewer/core";
import { LABELS, elementsDataset, viewOf, workbook } from "@open-model-viewer/takeoff";

declare const model: ModelIndex;
const L = LABELS.en;
const walls = elementsDataset(model, model.ofClass("IfcWall"), L);
const view = viewOf(walls, [], walls.hidden ?? [], ["storey"]); // grouped by storey
const xlsxBytes = workbook(view, ["storey"], { key: null, dir: 1 }, L);
```

## License

MPL-2.0
