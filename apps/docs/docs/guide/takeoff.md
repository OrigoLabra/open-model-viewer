# Information takeoff

::: warning Free, as is, at your own risk
Open Model Viewer is free and provided as is, without any warranty (MPL-2.0). The information takeoff is still being
refined: check the figures against the model before you rely on them.
:::

The data area under the 3D view turns the model into tables, in the spirit of quantity takeoff tools.

## Tables

- **Rooms**: each space with its storey, name, floor area and wall area. Where a model has no wall area, it is
  computed from perimeter × height (marked in the table).
- **Elements**: building elements with class, storey, type, system, count, length, area and volume.
  Identical elements (same type and dimensions) can be merged into one row with their count and sums.

Columns with no value in the model are left out: an MEP model has no areas, an architectural one no systems.

## Parts that are in the models more than once

Two models often have the same part: an architect's and a structural engineer's model the same wall. A part with the
same GUID, the same class and the same place (within a millimetre) is **one row and counted once**; the row has the
figures of the model opened first. Parts with the same GUID in different places are all counted, and so are those whose
place is not known: rather a part too many, with a note, than one missing.

When there is something to know, a warning button with a number is at the top of the data area. It opens a list: how
many parts were counted once (and whether their figures differ between the models), how many have the same GUID but
were all counted, and how many wholes have a figure in the sum beside their parts. **Show** selects those parts. When
you open or close a model, everything is counted again.

## All, visible or selected

The switch at the top of the data area chooses which elements the tables are made of:

- **All** (at first): every element of the open models, whatever the 3D view shows.
- **Visible**: the elements the 3D view shows, so nothing hidden and only the storeys shown. See-through elements are
  visible. An element without a shape of its own, such as a stair made of flights, is in the table while one of its
  parts is visible. Rooms are there when spaces are shown.
- **Selected**: the elements selected in the 3D view or in the structure tree. A click on a table row selects it and
  leaves the other rows in the table; click **Selected** again to keep only what is selected now.

Groups, counts, sums, filters and exports are then of these elements. The table follows as you hide, show and select.
A section cut does not change it. The choice is not saved: the app starts with All.

## Columns from the model's properties

Add any property or quantity the selected elements have as a column (Pset_WallCommon, Qto_…, material,
classification …).

### Value or sum

A column of figures is shown as a value or summed:

- **Value**: every row shows its value, and a group or the total row shows it when all its rows have the same one
  (otherwise it is empty). You can group by it, and identical items with the same value are one row with their count
  in the Count column (how many DN 20 valves, how many pipes of each size).
- **Sum**: every row shows its value, and groups, merged rows and the total row show the sum with its unit (a pipe
  run's total length). A summed column has **Σ** after its name in the header and in the column list. It cannot be
  grouped by: choosing Sum takes it out of the grouping and the table is grouped and summed again at once (a grouped
  column is in the first column, whose menu has **Sum, ungrouped**). Choosing Value again does not group by it again;
  group by it yourself.

Quantity sets (Qto_…, `IfcElementQuantity`) are summed and everything else is a value until you choose otherwise in
the column's header menu (**Value** / **Sum**). The choice follows the property set and property name, so it applies to
every model that has the same property, and it is remembered on your device. The unit is the one the model
states, in SI units (m, m², m³, kg, m³/s, W, Pa …; [how](./data-correctness.md#how-figures-are-calculated)); a figure without one is shown as
it is. A property that has different units in the open models is a text column: its figures are not added up. Text columns are values as before.

The exports follow the table: a summed column has its sums in the CSV and the workbook, a value column its values.

## Group, sort and sum

Group by one or more columns (for example class → storey → type). Every group shows its count and sums;
groups can be opened and closed. Selecting rows selects the elements in 3D, and the other way round. Ctrl + click (Cmd on a Mac) adds or removes a row and
Shift + click selects a range, group rows too; double-click focuses on the row's elements
([selecting](./viewing#select-and-read-properties)).

The model's layers are the **Layers** column of the elements table, hidden until you show it or group by it. An element
on several layers is one row in the group of them all (`A / B`), so nothing is counted twice.

## Filter

Filter a table by any column from its header menu (**Filter…**, or right-click the header):

- **A value column** (text, or a figure kept as a value): tick the values to keep from the list. Each value shows how
  many rows have it, and the list can be searched; **Choose N hits** ticks every value the search finds (all `DN50 …`).
  The list counts the rows the other columns' filters leave.
- **A summed column**: give a range (min – max, ends included, either may be left empty). It is compared as the table
  shows it, rounded to the column's decimals: 1.96 m is shown as 2.0 and is kept by "min 2".
- **Every column**: **All**, **Has a value** or **Empty**, each with its row count.

Filters on several columns are combined: a row is shown when it passes every one (for example system type L01, DN50,
length at least 2 m). They filter the elements before grouping and merging, so the groups, their sums, the Count
column, the total row and the visible count in the table's foot are those of the filtered rows, and the CSV, the
workbook and the clipboard copy are the filtered table as shown. The foot shows the filtered total beside all rows
(`Total 120 / 4 660`).

A column with a filter has a small filter mark in its header (click it to change the filter). The table's head shows
how many filters are on, **Select rows** and **Clear filters**. Filtering does not hide anything in the 3D view by itself:
**Select rows** selects the filtered elements, and **Show only these (I)** then shows only them in 3D. Filters are kept
per table while the app is open; they are not saved on your device.

## Export

- **Excel (.xlsx)**: groups become Excel outline levels, numbers stay numbers.
- **CSV**: separator and decimal mark follow the language (`,` and `.` in English, `;` and `,` in Finnish).

The file is written in your browser and saved with your browser's download dialog.
