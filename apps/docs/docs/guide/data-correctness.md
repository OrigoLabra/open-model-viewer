# Data correctness

The takeoff is only as good as what the reader takes from the model. Every change to the reader or the takeoff
runs against checks that count the data independently, so a lost property set, an element read twice or a sum
that does not add up fails a test.

## What is checked on every test run

`pnpm test` runs these against a synthetic IFC model written by the tests themselves (which counts what it writes)
and the hand-written test model in `test-models/`:

- **Every element once**: each element is in the index once and in the spatial tree once, and the two agree.
- **No duplicates**: no element has the same set, system or system type twice, even where the model relates it
  twice.
- **Nothing left out**: the rows are exactly the building elements of the STEP text, also those the model places
  nowhere. They are found with a regular expression and IfcOpenShell's list of classes, so neither the reader nor its
  class tables are asked what there is to find.
- **Nothing counted twice**: the same part in two models, or twice in one, is one row; the same model opened twice has
  the sums of one. Parts with only their GUID in common all stay.
- **Sums against the model's own figures**: length, area, volume and count per storey, per system type and in total,
  and the rooms' floor area, perimeter and walls, equal what the synthetic model was written with. Lengths are in
  millimetres in the file, so the unit conversion is checked too.
- **Groups add up**: grouped by any column, by any two or by all of them, the groups hold exactly the table's rows:
  none missing, none twice, and a row without a value in the empty group. Each group's sums are its rows' and its
  subgroups', and the groups' sums are the table's total.
- **Merging and views**: merged rows (identical items) and hidden columns neither lose nor double a row, and the
  merged lines' sums are the total.
- **Exports**: the CSV's and the Excel workbook's total row is the table's total, and their lines add up to it.
- **Filters**: filters made from each table's own columns (its most common value, the upper half of a figure, empty and
  with a value, these together, a value no row has) keep exactly the rows a separate count keeps; the filtered total is
  those rows' sum, and the filtered table's groups, merged lines and exports add up to it as above.
- **Columns**: every property any element has is a column, its count is right, and filling the column gives a value
  to every element that has one (an own property set before the type's set of the same name).
- **The display shows the whole index**: for the synthetic model and for every test model as the desktop app's
  native engine reads it, every set and property of every element is in the Columns menu (counted once per
  element), the inspector shows every set of every element with all its properties (the sets of its systems and
  groups too), and every column's values are the index's. A check that hides a system's set or drops a property is
  itself tested to fail.
- **Checksum**: a normalised summary of the model (below) is the same on every read and changes with any value.

## The takeoff calculated twice

`pnpm test:oracle` calculates the tables a second time with other software and compares them with the app's. The
second calculation (`tools/takeoff-oracle`) reads the models with IfcOpenShell, adds up with exact decimal numbers and
follows written rules (`SPEC.md` there), not the app's code. The app's side is the app's own code from the model file
to the exported files, with both the web app's and the desktop app's reader.

- **What is compared**: which elements are rows; every cell; every property as a column (its unit, its values); for
  each grouping which elements are in each group, how many, and every sum; the merged rows; the total; the CSV file's
  and the workbook's cells.
- **The cases**: each model alone, every pair and all together; without grouping, by every column, by every pair of
  columns, by three; by every property as a value, and summed; filtered.
- **Does it notice?** Every run also puts faults in on purpose (a wrong unit, an element twice, an element missing, a
  figure a millimetre off) and fails if the comparison does not find them.

It needs [uv](https://docs.astral.sh/uv/), which installs Python and IfcOpenShell into the tool's own folder. The app
itself does not use them. CI runs it on the public test models (`pnpm test:oracle --public`). On real models you run it
yourself, with your own models listed as for the [golden runs](#golden-runs-on-your-own-models); a worktree uses the
main checkout's list. When everything agrees, it writes `tools/takeoff-oracle/attestation.json`: a hash of the
calculation's source code and how many models there were, nothing of the models themselves. A release
is refused when the calculation has changed since.

### What this does not promise

- **A wrong figure in the model stays wrong.** The app shows what the model says. It does not measure geometry, so a
  length the modelling software wrote wrong is wrong in the table too.
- **A missing figure stays missing**: an element without a length adds nothing to the sum. Filter by *Empty* to see
  which ones.
- **Both calculations follow the same rules.** If a rule itself is not what you need (say, which of several areas is an
  element's area), they agree on it. The rules are in `SPEC.md`.
- **Every building element is a row**, once: any kind of `IfcElement`, except openings and other features, and virtual
  elements. One the model places in no storey is in the group without a storey, and in the structure tree under the
  project. A part that is nested in an element (`IfcRelNests`) or assembled into one is in that element's storey.
- **The same part is counted once**, also when several models have it: the same GUID, class and place
  ([how](./takeoff.md#parts-that-are-in-the-models-more-than-once)). The place is the box around the part's shape; a
  part without a shape, whose parts have none either, is counted every time, and you are told.
- **A whole and its parts are all rows.** If a model gives quantities to both (a curtain wall and its panels), the total
  has both.
- **Other models can have something these do not.** The comparison proves the models it was run on, and every case the
  test models were written for.

## How figures are calculated

- **Units**: a figure is converted to SI units only when the model states its unit. Feet, litres per second, bars and
  other units the model defines count.
  - Lengths (m), areas (m²), volumes (m³) and masses (kg): by the property's or quantity's own unit, else by the
    project's.
  - Everything else – flow (m³/s), power (W), pressure (Pa), velocity (m/s), U-value (W/(m²·K)) and so on: only by the
    property's or quantity's own unit. The project's unit is not always the one its figures are in. Angles are shown
    in degrees and temperatures in °C.
  - A figure whose unit is not stated so is shown as it is, without a unit, and is not taken as a length, area or volume.
- **Length, area and volume** come from the element's own sets; from its type's only when it has none. A system's
  quantities are never an element's.
- **Several units in one column**: the column is text, each figure with its unit. They are not added up.
- **Equal values**: two figures are the same value for grouping, merging and filtering when they agree to six decimals
  (below 1: six significant digits).
- **Rounding**: sums are calculated with full precision and rounded when shown, halves up (1.45 → 1.5). The table, the
  CSV file and the filters round alike; the workbook has the figure itself. A figure below 1 is shown with three
  significant digits where its column's decimals would lose them (0.0155 m³/s, not 0.02).

## How the reader reads a model

- **Attributes**: the element's *Attributes* set has every direct attribute of its IFC class that has a value, in
  the schema's order (GlobalId, Name, Tag, PredefinedType, OperationType, Elevation …). The list comes from the IFC
  schema, not from a list per class. References to other entities are left out: they are sets of their own (type,
  material, classification, systems). Lists are joined with commas, logical values are yes or no, and lengths are
  converted to metres.
- **Type**: the *Type* set has the type object's name, its IFC class and every direct attribute of the type with a
  value (Tag, PredefinedType, OperationType, PartitioningType, AssemblyPlace …).
- **The same set related twice**: when the model relates the same set to an element twice (one set entity in two
  relationships), the element has it once: in the inspector, in the table and in the sums. The same holds for a
  system, group, classification or covering assigned twice. When the type's set is also related to the element
  directly, the element has it once, as its own.
- **Two different sets with the same name** (for example the element's own `Pset_WallCommon` and its type's
  `Pset_WallCommon`): the inspector shows both, the own set before the type's. The table has one column per set name
  and property, and every element counts once in it. Its value is the first set with a value for the property: the
  own set before the type's, a quantity set before a property set, and then in the order the model relates them. A column holds one value per element,
  so nothing is summed twice.
- **Systems and groups**: an element has the *System* set (the names, codes, types and IFC classes of all its systems,
  distinct values joined with " / ") and the systems' own sets, such as `FI_Järjestelmä`. An element in several
  systems (an air handling unit in the supply, extract, outdoor and exhaust air systems) has one set per name: a
  property all its systems give the same value keeps that value, different values are joined with " / " in the
  order the model assigns the systems (`06 Järjestelmän nimi`: "Tuloilma (T7) / Poistoilma (P7)"). Groups that are
  not systems work the same way. A set that a system and a group of the element both have is the element's once.
- **Systems above systems**: a system or group can itself be in another one (a ventilation system in a building
  services group, a product group in a product code tree). The *System* and *Group* sets name the ones above,
  nearest first (*Part of*: "Ilmanvaihto › Kaikki"), to any depth (a loop in a model ends where it meets one already
  named). Their own sets are shown last, marked *parent group*, and are columns of their own: never mixed with the
  element's own system's set of the same name.
- **Layers**: an element is on the layers (`IfcPresentationLayerAssignment`) its shape is assigned to: one of its
  representations, an item of one, or the shared shape an item draws. Each layer is there once, in the order of their
  names; layers of the same name are one, and one without a name is left out.
- **Through a host**: what the element a covering covers (an insulation's pipe), the wall a door or window is in
  (through its opening), the element a part is nested in, or the assembly a part belongs to says of it, and those
  hosts' hosts in turn, nearest first. The index keeps only the references (element, relation, host); the host's
  sets are looked up when the inspector or a column asks. The inspector shows each host after the element's own
  sets, with the relations to it; the Columns menu has them as sets marked *via host*. What a host says is never
  summed in the element's rows (an insulation's row would add its pipe's length) and never fills the element's own
  columns. The spatial structure (storey, building, site) is not a host: select it in the tree.

## Golden runs on your own models

To check the reader against real models, run the golden suite on models of your own. Nothing of them goes into
the repository: the paths and the results stay in `.local/`, which git ignores.

1. List your models in `.local/golden.json`:

   ```json
   { "models": { "office": "/path/to/office.ifc", "hvac": "/path/to/hvac.ifc" } }
   ```

   or in the environment: `OMV_GOLDEN_MODELS="office=/path/to/office.ifc;hvac=/path/to/hvac.ifc"`.

2. Run the suite. The first run writes each model's golden summary to `.local/golden/<name>.golden.json`; later
   runs must match it field by field.

   ```bash
   pnpm test:golden
   ```

3. After a change you have checked and want to keep, rewrite the golden files:

   ```bash
   OMV_GOLDEN_UPDATE=1 pnpm test:golden
   ```

The summary holds: elements per class and the STEP text's instance counts, the GlobalIds (count and SHA-256),
how many values every property set and property has, the system sets' coverage (for example how many elements have
`FI_Järjestelmä`), systems and system types, the storeys and spaces, the takeoff's sums per class, storey,
system type and system, and a SHA-256 of every element's normalised data, sorted by GlobalId. When the element hash
differs, the test names the first elements that differ and the values that differ.

The suite also checks the invariants above on each model, and that the display shows its whole index (the Columns
menu, the inspector and the columns' values, as above), its hosts' and the systems above's sets included. Without models it is skipped.

### Another engine against the same golden

Any engine that produces the same model index (for example the desktop app's native engine) can be measured
against the golden summary: write its index as JSON to `.local/golden/<name>.<engine>.index.json` (a ModelIndexData,
or the native engine's compact format: `cargo run --release -p omv-native-engine --example model_index -- model.ifc
.local/golden/<name>.native.index.json`) and run `pnpm test:golden`. It must read to the same summary and be shown
whole too. To compare one model by hand:

```bash
node packages/takeoff/test/golden/run.ts /path/to/model.ifc .local/golden/office
node packages/takeoff/test/golden/run.ts --diff .local/golden/office.golden.json .local/golden/office.ours.json
```
