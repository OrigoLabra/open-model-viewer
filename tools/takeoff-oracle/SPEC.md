# What the takeoff tables must show

The rules both sides implement: the app (`packages/core`, `packages/engine-ifclite`, `packages/takeoff`,
`crates/native-engine`) and, independently, the oracle (`oracle.py`, on IfcOpenShell). Written from IFC and the user
guide, not from the code. Where the two disagree, this file decides; a rule is changed here first.

We report what the model says. Nothing is measured from geometry, nothing is estimated, and a wrong value in the model
stays wrong.

## 1. Rows

1. The model's structure is everything reached from `IfcProject` through `IfcRelAggregates` and
   `IfcRelContainedInSpatialStructure`. An object has one parent: the whole it is aggregated into, else the spatial
   element that contains it (the first one, where a model breaks IFC's rule of one).
2. **Elements** table: every object of the structure that is not spatial (`IfcProject`, and every kind of
   `IfcSpatialElement` / `IfcSpatialStructureElement`). One row each. A whole and its parts are all rows. Objects
   outside the structure (openings, unplaced elements) are no rows.
3. **Rooms** table: every `IfcSpace` of the structure. One row each.
4. Several models open together: the rows of each, one after another. Nothing is matched between models: an object
   with the same GlobalId in two models is two rows, storeys with the same name are one group and storeys with
   different names (the spelling counts: `Level 1`, `LEVEL 1`) are two.

## 2. Figures and units

1. A figure is converted and given a unit only when the model states its unit: a length to m, an area to m², a volume
   to m³, a mass (`IfcQuantityWeight`) to kg. The unit is the property's or quantity's own `Unit` when it has one, else
   the project's unit (`UnitsInContext`) for that kind of measure. `IfcSIUnit` with any prefix and
   `IfcConversionBasedUnit` (feet, inches …) count. A unit the model does not state is not guessed – not from another
   unit, not from the figure: such a figure is shown as it is, without a unit.
2. What kind of measure a property is: its value's type (`IfcLengthMeasure`, `IfcPositiveLengthMeasure`,
   `IfcNonNegativeLengthMeasure`, `IfcAreaMeasure`, `IfcVolumeMeasure`), or its own `Unit` being a length, area, volume
   or mass unit whatever the value's type. A bare `IfcReal` without a unit is a bare number.
3. A count (`IfcQuantityCount`) is in pcs. A time (`IfcQuantityTime`) is in s where its unit is the second, else as it
   is. Every other figure is as the model gives it, without a unit.
4. Figures are kept to 12 significant digits (a 64-bit float's own noise is beyond them).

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
| System type | their types, distinct: first(a property of the system's called Järjestelmätyyppi / SystemType / System Type, with or without a number before it; `PredefinedType` unless NOTDEFINED or USERDEFINED; `ObjectType`; the name without a code in brackets) |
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
   "lower – upper"; a list is its values with commas.

## 5. Grouping, merging, filters, sums

1. Every row is in exactly one group per level; a group's path is its columns' values. Rows without a value are one
   (empty) group.
2. Two figures of a value column are the same value when they agree to 6 decimals (below 1: to 6 significant digits).
   Grouping, merging and value filters all use that.
3. Identical items (the same values in the shown ones of class, IFC class, storey, type, system type, system, and in
   every shown property column that is not summed) of one group are one line. Rooms are never merged.
4. A summed column's group, line and total is the sum of its rows' figures to 12 significant digits; empty when no row
   has one. A value column's is the value when every row has the same one, else empty.
5. A filter keeps the rows whose value is one of the chosen, or whose figure as shown is in the range, or that are
   (not) empty. Filters of several columns all apply, before grouping.
6. A shown figure is rounded to its column's decimals, halves away from zero, as the decimal number it is (1.45 → 1.5).
   Count 0, length and area 1, volume 2, height 2; a property in m 3, m² 2, m³ 3, pcs 0, others 2.
   The table, the CSV file and the filters' ranges show the same figure. The workbook has the figure to 6 decimals and
   displays it with its column's decimals.
