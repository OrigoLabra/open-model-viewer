# Command line

The desktop app can also be used from the command line: by an AI agent such as Claude Code, by a script or in CI.
It answers the same questions as [through Claude](./claude), with the same figures: the app's own table's.

```bash
open-model-viewer overview talo.ifc
open-model-viewer quantities talo.ifc --class walls --group-by storey --group-by type
open-model-viewer quantities talo.ifc --format csv > table.csv
open-model-viewer properties talo.ifc --id 2O2Fr$t4X7Zf8NOew3FLOH --search fire
open-model-viewer export talo.ifc --table rooms --out rooms.xlsx
```

You need the desktop app, version 0.3 or later. The web app does not have this.

## Where the program is

| System | Program |
|---|---|
| macOS | `/Applications/Open Model Viewer.app/Contents/MacOS/open-model-viewer` |
| Windows, `.msi` | `C:\Program Files\Open Model Viewer\open-model-viewer.exe` |
| Windows, `-setup.exe` | `%LOCALAPPDATA%\Open Model Viewer\open-model-viewer.exe` |
| Linux, `.deb` | `/usr/bin/open-model-viewer` |

On macOS, an alias saves typing:
`alias open-model-viewer='"/Applications/Open Model Viewer.app/Contents/MacOS/open-model-viewer"'`.

## Commands

| Command | What it gives |
|---|---|
| `overview` | What is in the model: storeys, kinds of element with counts, the table's columns |
| `quantities` | Counts, lengths, areas and volumes: the app's quantities table |
| `properties` | The elements' properties and their values |
| `export` | The quantities table as an Excel or CSV file |

Give one or more model files after the command. Several are opened together, as in the app.

**Which elements** (`quantities`, `properties`, `export`). Each can be given many times.

| Option | Example |
|---|---|
| `--class <kind>` | `--class walls`, `--class ovet`, `--class IfcDuctSegment` |
| `--storey <storey>` | `--storey "2. kerros"`, `--storey 2` |
| `--id <GlobalId>` | `--id 2O2Fr$t4X7Zf8NOew3FLOH` |
| `--where <condition>` | `--where FireRating=EI60`, `--where Area>=10`, `--where Area<=20`, or a text in the type, system or name: `--where "cold water"` |

Without them the whole model is counted.

**Quantities and export:** `--group-by <column>` (outermost first: `type`, `storey`, `FireRating`), `--column <property>`
for a property as an extra column, `--table rooms` for the rooms instead of the elements.

**Properties:** `--search <word>` for only the properties whose name or value has the word. Property names are often
the English IFC ones, so give both languages: `--search palo --search fire`.

## Output

- **Text** by default, as the app answers Claude: the first line says what was counted, the last ones how many
  elements lack a figure and what to know about the count.
- `--format csv` (quantities) prints the table as the app exports it. What it is counted from goes to stderr.
- `--out <file>` writes to the file instead, and replaces one that is there. `export` without `--out` saves in the
  Downloads folder, as through Claude.
- `--json` prints one line of JSON: `{"ok": true, "text": …}`, with `file` or `csv` when there is one; or
  `{"ok": false, "error": …, "exit": …}`.

The CSV and the column names are in the app's language. Data goes to stdout, how it went to stderr.

## Exit codes

| Code | Meaning |
|---|---|
| 0 | Done |
| 1 | The app could not do it: it says why (no such storey, no such property…) |
| 2 | Wrong arguments, or no such model file |
| 3 | The app did not start or did not answer |

## Good to know

- **If the app is closed**, it starts without a window for the command and quits after it. If it is open, the model
  opens in it in place of the open ones, as when you open a file. Run one command at a time.
- **A large model** takes a while: the command waits. If the model is larger than the size in the app's settings, the
  app asks on its screen whether to open it, and the command ends with code 1.
- **Nothing goes to the network.** The command talks to the app inside your computer, through a pipe only your own user
  account can use.
- **Windows:** the app is a window program, so in a console you type into, the prompt can come back before the output
  does. Programs that read the output (agents, scripts, `> file`, `| more`) are not affected.
