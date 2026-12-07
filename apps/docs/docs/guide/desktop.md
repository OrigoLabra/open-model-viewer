# Desktop app

The desktop app has the same interface as the web app, but reads the IFC file natively: no browser memory limit,
so models of 1–2 GB open on an ordinary laptop.

## Download

Get the installer for your system from the [latest release](https://github.com/OrigoLabra/open-model-viewer/releases/latest):

| System | File |
|---|---|
| macOS 11+ | `.dmg` (`_universal`: every Mac; `_aarch64`: Apple silicon only) |
| Windows 10/11 | `.msi` (recommended; also for Intune/GPO) or `-setup.exe` (no admin rights needed) |
| Linux | `.AppImage` or `.deb` |

## The builds are not signed yet

The installers are not yet signed with Apple or Microsoft certificates, so your system warns about them the first
time. The source and the build are public: every installer is built by GitHub Actions from a tagged commit.

**macOS.** Open the `.dmg` and drag the app to Applications. On first launch macOS says it cannot verify the
developer. Choose **Done**, then open **System Settings → Privacy & Security**, scroll down and choose
**Open Anyway** next to Open Model Viewer. You only need to do this once.

**Windows.** SmartScreen shows "Windows protected your PC". Choose **More info → Run anyway**.

**Linux.** Make the AppImage executable (`chmod +x Open.Model.Viewer*.AppImage`) and run it, or install the
`.deb` with `sudo apt install ./Open.Model.Viewer*.deb`.

## Opening models

**File → Open…** (⌘O / Ctrl+O), **Open Recent** and double-clicking a file in Finder or Explorer open a model in
place of the open ones. **File → Add Model…** (⇧⌘O / Ctrl+Shift+O) and the **Add model** button open it next to them.
Several files chosen or dropped at once open together. A file dropped on the window is added when models are open;
hold **Shift** to replace them instead.

Large models open with the native engine, which keeps the geometry on disk; smaller ones as in the web app. Both kinds
can be open together, also two large models. Nothing is forbidden: when the models together would be above the
warning limit, the app tells you their total size and the computer's memory and you decide – **open next to them**,
**replace the open models** or cancel. Both limits are settings: **Settings → Large models → Warn above … MB** and
**Native engine from … MB** (100 MB by default; untick it to open every model as in the web app).

The menus and dialogs follow the app's language (**FI | EN** in the top bar); until you choose, the system's language.

## Large models

The first opening converts the IFC file into a compact format and keeps it in a cache. The next opening of the
same, unchanged file skips the conversion.

**WebView2 (Windows).** The app needs the Microsoft Edge WebView2 Runtime, which Windows 10/11 usually already
has. The `.msi` stops with a message if it is missing: install it from
[Microsoft's page](https://developer.microsoft.com/microsoft-edge/webview2/) first. The `-setup.exe` asks whether to
download it from Microsoft and does so only if you answer yes.

## Updates

Download the new version from the [releases page](https://github.com/OrigoLabra/open-model-viewer/releases) and install
it over the old one.

The app connects to the network only when you choose **Help → Check for Updates…**. The releases do not have the files
it looks for yet, so for now it only says that it could not check. When they do: if a newer version exists, it shows
the version and its release notes and asks whether to download and install it; the download is checked against the
project's signature before it is installed. Nothing is checked at startup or in the background, and the app sends
nothing else anywhere.
