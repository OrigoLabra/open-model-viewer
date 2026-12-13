# What the takeoff tables must show

The rules both sides implement: the app (`packages/core`, `packages/engine-ifclite`, `packages/takeoff`,
`crates/native-engine`) and, independently, the oracle (`oracle.py`, on IfcOpenShell). Written from IFC and the user
guide, not from the code. Where the two disagree, this file decides; a rule is changed here first.

We report what the model says. No figure is measured from geometry, nothing is estimated, and a wrong value in the model
stays wrong.

## 1. Rows

1. A *building element* is an `IfcElement` of any kind, except `IfcFeatureElement` (openings and the like, which are
   holes or bumps of an element) and `IfcVirtualElement` (a boundary, nothing built). **Every building element and every
   `IfcSpace` in the file is a row, exactly once**, wherever the model places it and also when it places it nowhere.
   (The same part more than once is one row: 7.)
2. An object has one parent: the first of
   - the whole it is a part of (`IfcRelAggregates`),
   - the spatial element that contains it (`IfcRelContainedInSpatialStructure`),
   - what it is nested in (`IfcRelNests`; only a building element: a port is no part)

   that leads to `IfcProject`, and where none does, the first of them. (A part of an assembly that the model places
   nowhere, but which itself is contained in a storey, is in that storey.) Within one relation the first one in the
   file counts, where a model breaks IFC's rule of one.
3. The model's structure is everything that has `IfcProject` above it by these parents. A building element or an
   `IfcSpatialStructureElement` left outside is added to it directly under the project, its own parts and contents under
   it: the topmost such object above it, so that a storey not tied to the building is still its elements' storey. Where
   an element is is never worked out from anything else (what it is referenced from, its group, the opening it fills,
   its geometry): what the model does not place in a storey has no storey.
4. **Elements** table: every object of the structure that is not spatial (`IfcProject`, and every kind of
   `IfcSpatialElement` / `IfcSpatialStructureElement`). One row each. A whole and its parts are all rows.
5. **Rooms** table: every `IfcSpace` of the structure. One row each.
6. Several models open together: the rows of each, one after another. Storeys with the same name are one group and
   storeys with different names (the spelling counts: `Level 1`, `LEVEL 1`) are two.
7. *Copies.* Objects of the open models that have the same GlobalId, the same class and the same place are one part,
   in one model or in several: **one row, counted once**. The row is the first one's, of the model opened first and in
   it of the smallest STEP id; its cells, storey and figures are that one's alone.
   - Its place is the box around its geometry in the world's axes. Places are the same when each of the box's six sides
     is within a millimetre. Of an object without geometry the place is the box around everything under it in the
     structure (a stair of flights); where that has no geometry either, the place is not known.
   - Not known to be the same part is not the same part. With the GlobalId alone in common (another place, another
     class, a place not known) each is a row, and nothing is left out.
   - Closing or opening a model counts again: the copy is the row once the first one's model is closed.

   (Where geometry is used, it is only to tell whether two objects are one: no figure comes from it.)
8. *Notes.* The user is told, each with the number of objects it is about:
   - copies: how many parts are counted once, those with a copy in another model and those only within one, and of how
     many the figures differ: the table's own figures, or a figure in a quantity set;
   - rows that share their GlobalId with another row: in different places (the same class, every place known), or not
     sure;
   - wholes: rows with a figure in a summed column of the table where a part of theirs (`IfcRelAggregates`, to any
     depth) has one too. Both are in the sum.

## 2. Figures and units

1. A figure is converted to SI units and given a unit only when the model states its unit, and which unit counts
   depends on the figure:
   - a length (m), an area (m²), a volume (m³), a mass (kg) or a time (s): the property's or quantity's own `Unit` when
     it has one, else the project's unit (`UnitsInContext`) for that kind of measure;
   - every other figure (a flow, a power, a pressure, a U-value, an angle, a temperature …): only its own `Unit`. The
     project's unit is not used: in practice the figures are not always in it.

   A unit the model does not state is not guessed – not from another unit, not from the figure, not from the
   property's name: such a figure is shown as it is, without a unit.
2. What kind of measure a figure is: a quantity's class; a property's value type (`IfcLengthMeasure`,
   `IfcPositiveLengthMeasure`, `IfcNonNegativeLengthMeasure`, `IfcAreaMeasure`, `IfcVolumeMeasure`); its own `Unit`,
   whatever the value's type. A figure that is a length, an area or a volume by its class or type and whose own unit is
   of another kind is a bare number; so is an `IfcReal` without a unit. A text with a unit is a text.
3. Units that are understood: `IfcSIUnit` (with any prefix, raised to the unit's power: a square millimetre is
   10⁻⁶ m²), `IfcConversionBasedUnit` of one that is understood (feet, hours, bars …), `IfcDerivedUnit` of these. Not
   understood, so that the figure stays as it is: a unit with an offset, a conversion-based unit of temperature (its
   zero is not stated), a context-dependent or monetary unit, a unit whose `UnitType` is not that of the SI unit it is
   or is converted to, a derived unit that has a part not understood, or that comes to nothing (m/m) or to a kelvin.
4. The label of a derived unit is its SI units' symbols in one order, whatever the order in the model: first those
   named after a quantity (W J N Pa kg mol A V C F Ω S Wb T H cd lm lx Hz Bq Gy Sv), then m s K rad sr; the same symbol
   once, with its power; those with a negative power after a slash, several of them in brackets: `m³/s`, `W/(m²·K)`,
   `N·m`, `1/s`. A degree Celsius in it is a kelvin.
5. An angle is in degrees: radians × 180/π; a conversion-based unit that is π/180 radians to six digits is a degree.
   A temperature is in °C: a degree Celsius as it is, a kelvin less 273.15 when the figure is an absolute temperature
   (`IfcThermodynamicTemperatureMeasure`); any other figure in kelvins may be a difference and stays in K.
6. A count (`IfcQuantityCount`) is in pcs. A time (`IfcQuantityTime`) is in s where its unit is the second, else as it
   is; a property is no time, whatever its unit.
7. Figures are kept to 12 significant digits (a 64-bit float's own noise is beyond them).

## 3. The tables' own columns

`first(…)` is the first non-empty one. *Own* sets are those related to the element; *type* sets those of its type
object, which IFC gives to every occurrence that does not override them.

| Column | Elements table |
|---|---|
| Class | the IFC class's plural name in the language, else the class |
| IFC class | the class |
| Storey | the name (else long name) of the nearest storey above it in the structure |
| Name | `Name` |
| Type | first(a property `WallType`, `ObjectType`, the type object's name) |
| System | the names of the systems (`IfcSystem` and below) it is assigned to, distinct, " / " between |
| Layers | the names of the layers it is on (§6), " / " between |
| System type | their types, distinct: first(a property of the system's called Järjestelmätyyppi / SystemType / System Type, with or without a number before it; `PredefinedType` unless NOTDEFINED or USERDEFINED; `ObjectType`; a property of the system's called Järjestelmän nimi, with or without a number before it; the name; the last two without a code in brackets) |
| Count | 1 |
| Length, m | a length (not of doors and windows) called Length, Pituus |
| Area, m² | an area called NetSideArea, NetArea, NetFloorArea, Area, GrossSideArea, GrossArea, GrossFloorArea, Pinta-ala, Ala |
| Volume, m³ | a volume called NetVolume, GrossVolume, Tilavuus |

| Column | Rooms table |
|---|---|
| Storey, Name | as above |
| Long name | `LongName`, where it is not the name |
| Finish | a property Finish or Pintakäsittely |
| Count | 1 |
| Floor, m² | an area called NetFloorArea, GrossFloorArea, Area, NetArea |
| Walls, m² | an area called NetWallArea, GrossWallArea, WallArea; else perimeter × height |
| Perimeter, m | a length called GrossPerimeter, NetPerimeter, Perimeter |
| Height, m (not summed) | a length called Height, FinishCeilingHeight, NetHeight |

A quantity column takes **one** figure of the element's own sets; only when they have none, one of its type's sets;
never one of a system's, a group's or a host's. Among the sets: the first name of the list that any has, letter case
ignored; for that name first the quantity sets, then the property sets, and of each first the standard base quantities
(a set whose name ends in `BaseQuantities`, for rooms one that begins with `Qto_Space`). Only a figure with the column's
unit counts (§2): a bare number called Pituus is not a length.

## 4. Property columns

1. A property of an element has one value in a column: of the sets with the column's set name, in this order, the
   first that has a value for the property: what the app says of the element itself (Attributes, Type, Material,
   Classification, System, Group, Relations), its own sets, its type's, those of its systems and groups; of each first
   the quantity sets, then the property sets (the order of the two in the file means nothing).
   The Type of a system or group (in the System and Group sets): a system's property called Järjestelmätyyppi /
   SystemType / System Type (as in System type, §3), else `PredefinedType` unless NOTDEFINED or USERDEFINED, else
   `ObjectType`.
2. The sets of one name of several systems (or groups) of an element are one: each property's distinct values joined
   with " / ". One value keeps its kind and unit.
3. Sets of systems and groups further up (*parent group*) and of hosts (*via host*: what a covering covers, what a
   door's opening is in, what a part is nested in or a part of; nearest first) are columns of their own.
4. A column is one of figures when every value it could show is a number with the same unit (or none). A property
   with several units in the open models is a text column, each figure with its own unit: figures in different units
   are never added up.
5. Figures that a quantity set of the elements has are summed and others are values, until the user chooses. What others say of the element
   (its systems, groups, hosts) is never summed.
6. A complex property or quantity is its parts, named `Complex.Part`. A bounded value is its set point, else
   "lower – upper" with their unit; a list is its values with commas.

## 5. Grouping, merging, filters, sums

1. Every row is in exactly one group per level; a group's path is its columns' values. Rows without a value are one
   (empty) group.
2. Two figures of a value column are the same value when they agree to 6 decimals (below 1: to 6 significant digits).
   Grouping, merging and value filters all use that.
3. Identical items (the same values in the shown ones of class, IFC class, storey, type, system type, system, layers,
   and in every shown property column that is not summed) of one group are one line. Rooms are never merged.
4. A summed column's group, line and total is the sum of its rows' figures to 12 significant digits; empty when no row
   has one. A value column's is the value when every row has the same one, else empty.
5. A filter keeps the rows whose value is one of the chosen, or whose figure as shown is in the range, or that are
   (not) empty. Filters of several columns all apply, before grouping.
6. A shown figure is rounded to its column's decimals, halves away from zero, as the decimal number it is (1.45 → 1.5).
   Count 0, length and area 1, volume 2, height 2; a property in m 3, m² 2, m³ 3, pcs 0, others 2.
   A figure below 1 has as many more as its first three significant digits need (0.0155, not 0.02; 0.2, not 0.200),
   down to 10⁻¹². The table, the CSV file and the filters' ranges show the same figure. The workbook has the figure
   itself and displays it with these decimals.

## 6. Layers

1. A layer is an `IfcPresentationLayerAssignment` (an `IfcPresentationLayerWithStyle` is one too), known by its `Name`:
   assignments with the same name (the spelling counts), in one model or in several, are one layer. An assignment
   without a name is no layer.
2. An element is on a layer that is assigned to one of its representations (`Representation.Representations`, whichever
   they are: body, axis, footprint …) or to an item of one (`Items`). Where an item is an `IfcMappedItem`, the element is
   also on the layers of the shared representation it draws and of that one's items, to any depth. Nothing else puts an
   element on a layer: not what an item is made of, not its parts or the whole it is a part of, not its type or host.
3. An element's layers are each once, in the order of their names (by UTF-16 code units), whatever the order in the model.
4. In the table an element on several layers is still one row. Its value is all of them together, `A / B`: grouped by
   layers it is in the group `A / B`, not in `A` and not in `B`, and a filter takes it by that value. Its figures are in
   one group only, so the groups add up to the total and nothing is counted twice.
5. The structure tree has no sums: there an element has a row under each of its layers.
