---
"@open-model-viewer/web": patch
---

- Claude and the command line get all of an element's properties, those of its system too (FI_Järjestelmä: "04 Järjestelmätyyppi = Tuloilma"). They were cut off after 40, and a system's sets come last. A long answer now names the sets it leaves out.
- A system's type is its FI_Järjestelmä "Järjestelmätyyppi", never NOTDEFINED. A system without one (as in many MagiCAD exports, whose system name is only its code, e.g. LSI001) gets its FI_Järjestelmä name ("06 Järjestelmän nimi") in the System type column instead of its code.
- The tree's search finds an element by its GlobalId.
