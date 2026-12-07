---
"@open-model-viewer/web": minor
"@open-model-viewer/takeoff": minor
"@open-model-viewer/engine-ifclite": minor
"@open-model-viewer/core": patch
---

The takeoff's figures are checked against a second calculation with IfcOpenShell, and what it found is fixed: feet and
other units a model defines are converted, a figure without a unit is no longer taken as a length or an area, an element
no longer gets its type's figure when it has its own, a system's quantities are not added up as the elements', equal
sizes are one group, figures in different units are not added up, and the CSV file rounds like the table.
