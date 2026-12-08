# Using it with Claude

The desktop app can be used by talking to Claude: *open a model*, *show only the walls of the 2nd floor*, *how many
square metres by type*, *export it to Excel*. You see everything happen in the app's window.

## Install

**[Download the Claude extension](https://github.com/OrigoLabra/open-model-viewer/releases/latest/download/open-model-viewer.mcpb)**, double-click it and choose **Install**.
[Instructions, the plugin zip and other ways on GitHub](https://github.com/OrigoLabra/open-model-viewer/tree/main/apps/claude-plugin)

![Install the desktop app, double-click the Claude extension, choose Install, ask Claude](../../../claude-plugin/install.svg)

You need the desktop app, version 0.2 or later, and Claude Desktop on the same computer. The web app does not have this.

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
  Claude, do not ask about it. There is no need to connect the model's folder to Claude: the app opens the model itself,
  and Claude can copy files of a connected folder to the cloud.
- **The app opens no network port** and makes no connection. Claude talks to it inside your computer, through a pipe
  only your own user account can use.
- **If the app is closed**, it starts without a window when a question needs it, and quits soon after Claude does.
- To disconnect, remove the extension or plugin in Claude.
