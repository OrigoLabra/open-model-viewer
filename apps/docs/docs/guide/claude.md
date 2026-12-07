# Using it with Claude

The desktop app can be used by talking to Claude: *open a model*, *show only the walls of the 2nd floor*, *how many
square metres by type*, *export it to Excel*. You see everything happen in the app's window.

You need the **[desktop app](./desktop), version 0.2 or later**, and Claude on the same computer. Open the app once
yourself before you connect it: your system asks about a new app the first time. The web app does not have this.

## Connect it

### Claude Desktop

1. Download `open-model-viewer.mcpb` from the
   [latest release](https://github.com/OrigoLabra/open-model-viewer/releases/latest).
2. Double-click it, or drag it into Claude's **Settings → Extensions**.
3. Choose **Install**.

Then ask, for example: *Open a model in Open Model Viewer.*

### Cowork

Cowork uses the same extension: install it as above. New Cowork tasks run in the cloud and reach your computer through
Claude Desktop, so keep it open. If Cowork does not find Open Model Viewer, add it as a plugin: **Plugins → Add → Add
marketplace**, write `OrigoLabra/open-model-viewer` (needs [Node.js](https://nodejs.org)). Or ask in an ordinary chat.

There is no need to connect the model's folder to Cowork: the app opens the model itself. Claude can copy files of a
connected folder to the cloud.

### Other assistants

Any assistant that speaks [MCP](https://modelcontextprotocol.io) can start the app itself with `--mcp`:

```json
{
  "mcpServers": {
    "open-model-viewer": {
      "command": "/Applications/Open Model Viewer.app/Contents/MacOS/open-model-viewer",
      "args": ["--mcp"]
    }
  }
}
```

| System | `command` |
|---|---|
| macOS | `/Applications/Open Model Viewer.app/Contents/MacOS/open-model-viewer` |
| Windows, `.msi` | `C:\\Program Files\\Open Model Viewer\\open-model-viewer.exe` |
| Windows, `-setup.exe` | `C:\\Users\\YOU\\AppData\\Local\\Open Model Viewer\\open-model-viewer.exe` |
| Linux, `.deb` | `/usr/bin/open-model-viewer` |

### Claude Code

```bash
claude plugin marketplace add OrigoLabra/open-model-viewer
```

```bash
claude plugin install open-model-viewer@open-model-viewer
```

## What you can ask

| You say | What happens |
|---|---|
| Open a model | The file dialog opens. You can also name a file or a recently opened model |
| What is in the model? | Storeys, kinds of element and their counts |
| Show only the walls of the 2nd floor | The 3D view. Also hide, select, fade the rest, cut open a storey, show everything |
| How many square metres by type? | The table in the app, and the same figures in the answer |
| What is the fire rating of this door? | The properties of what you have clicked |
| Export it to Excel | The table as a file in your Downloads folder. No file is ever overwritten |

## Are the figures right?

They are the app's own. Claude does not calculate: it asks the app, which makes the same table you could make yourself
and [checks its figures](./data-correctness) the same way. Every answer says first **what was counted** (the whole
model, what is visible or what you have selected). Last it says **how many elements lack the figure** in the model, and
what to know about the count, such as parts that are in several models and counted once. Check that the first line is
what you meant.

## What Claude gets

Connecting is your own choice, and so is every question.

- **The model stays on your computer.** Claude gets the answer to what was asked: names, counts, quantities and
  properties. Those do go to Anthropic, as everything you write to Claude does. If a model must not be discussed with
  Claude, do not ask about it.
- **The app opens no network port** and makes no connection. Claude talks to it inside your computer, through a pipe
  only your own user account can use.
- **If the app is closed**, it starts without a window when a question needs it, and quits soon after Claude does.
- To disconnect, remove the extension or plugin in Claude.
