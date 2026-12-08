# Open Model Viewer for Claude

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

[Mitä voit pyytää ja mitä Claude saa](https://viewer.origolabra.com/fi/docs/guide/claude)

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
