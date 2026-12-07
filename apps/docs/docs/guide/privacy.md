# Privacy

**Your model never leaves your device.** Open Model Viewer is a static website: there is no server that could
receive your file, no account, no analytics, no cookies and no third-party fonts or scripts.

## How you can check it

- The site sends a Content-Security-Policy that only allows connections to its own address
  (`connect-src 'self'`). Your browser enforces it: even a bug could not send the model elsewhere.
- Open your browser's developer tools, **Network** tab, then open a model: no request leaves the site.
- The source is public and every release is built by GitHub Actions.

## What is stored on your device

| Where | What | Why | How to remove |
|---|---|---|---|
| Browser storage for this site (local storage) | Settings: language, theme and limits, panel sizes and choices (the opened and closed property sets too), table columns, grouping and value/sum choices | Remembered next time | Clear the site's data in the browser settings |

The table is updated whenever the app stores something new. The desktop app stores the same settings, and besides them
the paths of the last 10 models opened and its window's place, in your system's folder for the app, and the data of large
models in its cache folder (**File → Clear Geometry Cache** empties it).

## The desktop app

The desktop app makes no network connections of its own, with one exception you start yourself: **Help → Check for
Updates…** reads the newest release's `latest.json` from GitHub and downloads an update only if you say yes. No
checks at startup or in the background, no telemetry. On Windows the `-setup.exe` installer can download Microsoft's
WebView2 Runtime, again only if you answer yes; the `.msi` downloads nothing.

**If you connect an assistant** such as [Claude](./claude), it gets the answers to what you ask it about the model, and
those go to the assistant's provider. Nothing is connected until you do it yourself, and the app still opens no network
port: the assistant runs on your computer and talks to the app through a local pipe.

## This website

The documentation pages follow the same rules: search runs in your browser, nothing is loaded from other sites.
