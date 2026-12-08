# Open Model Viewer for Claude (MCP)

Use the desktop app by talking to Claude: open a model, show parts of it, ask for quantities, export to Excel.
([Suomeksi](#suomeksi))

![Install the desktop app, double-click the Claude extension, choose Install, ask Claude](install.svg)

1. **Install the desktop app** for [Windows, Mac or Linux](https://github.com/OrigoLabra/open-model-viewer/releases/latest)
   (version 0.2 or later) and open it once.
2. **[Download the Claude extension](https://github.com/OrigoLabra/open-model-viewer/releases/latest/download/open-model-viewer.mcpb)**
   (`open-model-viewer.mcpb`) and double-click it. If nothing happens, drag it into Claude Desktop's
   **Settings → Extensions**.
3. **Choose Install** in Claude Desktop.

Then ask: *Open a model in Open Model Viewer.*

**Or as a plugin** (Cowork and Claude Code; needs [Node.js](https://nodejs.org)). On Claude's
[Plugins page](https://claude.ai/customize/plugins), either

- **Add → Upload plugin**: [open-model-viewer-plugin.zip](https://github.com/OrigoLabra/open-model-viewer/releases/latest/download/open-model-viewer-plugin.zip), or
- **Add → Add marketplace**: `OrigoLabra/open-model-viewer`, then install Open Model Viewer from it.

Take one way only: the extension or the plugin.

[What you can ask, and what Claude gets](https://viewer.origolabra.com/docs/guide/claude)

## Suomeksi

Käytä työpöytäsovellusta puhumalla Claudelle: avaa malli, näytä sen osia, kysy määriä, vie Exceliin.

![Asenna työpöytäsovellus, kaksoisnapsauta Claude-laajennusta, valitse Install, kysy Claudelta](install-fi.svg)

1. **Asenna työpöytäsovellus** [Windowsille, Macille tai Linuxille](https://github.com/OrigoLabra/open-model-viewer/releases/latest)
   (versio 0.2 tai uudempi) ja avaa se kerran.
2. **[Lataa Claude-laajennus](https://github.com/OrigoLabra/open-model-viewer/releases/latest/download/open-model-viewer.mcpb)**
   (`open-model-viewer.mcpb`) ja kaksoisnapsauta sitä. Jos mitään ei tapahdu, raahaa se Claude Desktopin kohtaan
   **Settings → Extensions**.
3. **Valitse Install** Claude Desktopissa.

Pyydä sitten: *Avaa malli Open Model Viewerissä.*

**Tai pluginina** (Cowork ja Claude Code; vaatii [Node.js](https://nodejs.org):n). Clauden
[Plugins-sivulla](https://claude.ai/customize/plugins) jompikumpi:

- **Add → Upload plugin**: [open-model-viewer-plugin.zip](https://github.com/OrigoLabra/open-model-viewer/releases/latest/download/open-model-viewer-plugin.zip), tai
- **Add → Add marketplace**: `OrigoLabra/open-model-viewer`, ja asenna siitä Open Model Viewer.

Valitse vain yksi tapa: laajennus tai plugin.

[Mitä voit pyytää ja mitä Claude saa](https://viewer.origolabra.com/fi/docs/guide/claude)

## MCP tools

| Tool | What it does |
|---|---|
| `open_model` | Opens an IFC model in the app |
| `model_overview` | Storeys, kinds of element and their counts, what is selected |
| `show` | Changes the 3D view: show only, hide, select, fade the rest, cut open a storey |
| `quantities` | Counts, lengths, areas and volumes, also in the app's table |
| `properties` | The properties of elements, such as fire rating or material |
| `export_table` | Saves the table to the Downloads folder, never over a file |

## Other programs

<details>
<summary>Claude Code</summary>

Needs [Node.js](https://nodejs.org).

```bash
claude plugin marketplace add OrigoLabra/open-model-viewer
```

```bash
claude plugin install open-model-viewer@open-model-viewer
```

</details>

<details>
<summary>Other assistants (MCP)</summary>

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

</details>
