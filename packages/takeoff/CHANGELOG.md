# @open-model-viewer/takeoff

## 0.2.0

### Minor Changes

- Checked against a second calculation with IfcOpenShell. **Figures may differ from 0.1**: an element's own figure comes before its type's, a system's quantities are not its elements', figures in different units are not added up, equal sizes are one group, and the CSV file rounds like the table.
- `findCopies()`, `takeoffNotes()`: the same part in several models, or twice in one, is counted once.
- `takeoffTables()`, `takeoffElements()`, `tableView()`: from a model to its tables as shown.
- The elements table has the layers as a column.
