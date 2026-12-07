/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ALL_COMMANDS } from "../../../packages/desktop-bridge/src/host.ts";
import { desktopCsp, IPC_SOURCES, stripCspMeta, webCspFrom } from "../scripts/csp.mjs";

const app = join(import.meta.dirname, "..");
const read = (...p: string[]) => readFileSync(join(app, ...p), "utf8");
const conf = JSON.parse(read("src-tauri", "tauri.conf.json"));
const webCsp = webCspFrom(read("..", "web", "vite.config.ts"));

describe("desktop CSP", () => {
  it("is the web app's policy plus Tauri IPC, nothing more", () => {
    expect(conf.app.security.csp).toBe(desktopCsp(webCsp));
    const connect = conf.app.security.csp.split("; ").find((d: string) => d.startsWith("connect-src "));
    expect(connect.split(" ").slice(1)).toEqual(["'self'", "blob:", "data:", ...IPC_SOURCES]);
  });

  it("does not freeze Object.prototype: IFClite's parser (decimal.js) assigns toString on its own prototypes", () => {
    expect(conf.app.security.freezePrototype).toBe(false);
  });

  it("allows no remote origin anywhere", () => {
    expect(conf.app.security.csp).not.toMatch(/https:|wss?:|\*/);
  });

  it("removes the web build's <meta> CSP so only one policy applies", () => {
    const html = `<head>\n    <meta http-equiv="Content-Security-Policy" content="${webCsp}" />\n    <meta charset="UTF-8" /></head>`;
    expect(stripCspMeta(html)).toBe(`<head>\n    <meta charset="UTF-8" /></head>`);
  });
});

describe("desktop permissions", () => {
  it("grants the page exactly the app's own commands plus event listening", () => {
    const capability = JSON.parse(read("src-tauri", "capabilities", "main.json"));
    const allowed = ALL_COMMANDS.map((c) => `allow-${c.replaceAll("_", "-")}`);
    expect([...capability.permissions].sort()).toEqual(
      ["core:event:allow-listen", "core:event:allow-unlisten", ...allowed].sort(),
    );
  });

  it("declares the same commands in build.rs as the TypeScript bridge", () => {
    const declared = [...read("src-tauri", "build.rs").matchAll(/^\s+"([a-z_]+)",$/gm)].map((m) => m[1]);
    expect(declared.sort()).toEqual([...ALL_COMMANDS].sort());
  });

  it("registers the same commands in lib.rs", () => {
    const handler = read("src-tauri", "src", "lib.rs").split("generate_handler![")[1].split("]")[0];
    const registered = [...handler.matchAll(/::([a-z_]+),/g)].map((m) => m[1]);
    expect(registered.sort()).toEqual([...ALL_COMMANDS].sort());
  });
});

describe("bundle", () => {
  it("associates .ifc files with the app", () => {
    expect(conf.bundle.fileAssociations[0].ext).toContain("ifc");
  });
});

const tree = (dir: string): string[] =>
  readdirSync(join(app, dir), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? tree(join(dir, e.name)) : [join(dir, e.name)],
  );
/** URLs in a file, without the MPL licence link in its header and XML namespaces. */
const urls = (text: string) =>
  [...text.matchAll(/https?:\/\/[^\s"'`<>)]+/g)]
    .map((m) => m[0])
    .filter((u) => !/^https:\/\/mozilla\.org\/MPL\/|^http:\/\/schemas\.microsoft\.com\//.test(u));

const WV2_KEY = "Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}";
const BOOTSTRAPPER = "https://go.microsoft.com/fwlink/p/?LinkId=2124703";
const MANUAL = "https://developer.microsoft.com/microsoft-edge/webview2/";
const RELEASES = "https://github.com/OrigoLabra/open-model-viewer/releases";

describe("network access only on Check for Updates", () => {
  const src = (f: string) => read("src-tauri", "src", f);
  const rustFiles = () => tree(join("src-tauri", "src")).map((f) => ({ f: f.split("/").pop() ?? f, text: read(f) }));

  it("has a signed updater that reads GitHub Releases and nothing else", () => {
    const updater = conf.plugins.updater;
    expect(Object.keys(updater).sort()).toEqual(["endpoints", "pubkey", "windows"]);
    expect(updater.endpoints).toEqual([
      "https://github.com/OrigoLabra/open-model-viewer/releases/latest/download/latest.json",
    ]);
    expect(Buffer.from(updater.pubkey, "base64").toString()).toMatch(/^untrusted comment: minisign public key/);
    // CI switches update files on only with the private key (release-desktop.yml)
    expect(conf.bundle.createUpdaterArtifacts).toBe(false);
    const cargo = read("src-tauri", "Cargo.toml");
    expect(cargo).toMatch(/tauri-plugin-updater/);
    expect(cargo).not.toMatch(/tauri-plugin-(http|shell|opener|upload|websocket)|reqwest|ureq/);
  });

  it("checks only from the Help menu: no startup or background check, no command for the page", () => {
    // the updater API appears only in updater.rs (and the plugin registration in lib.rs)
    for (const { f, text } of rustFiles()) {
      if (f === "updater.rs") continue;
      expect(text, f).not.toMatch(/UpdaterExt|\.updater\(|download_and_install/);
      expect(text.replaceAll(".plugin(tauri_plugin_updater::Builder::new().build())", ""), f).not.toMatch(
        /tauri_plugin_updater/,
      );
    }
    // its one entry point is called once, from the menu item
    const calls = rustFiles().flatMap(({ f, text }) =>
      [...text.matchAll(/(?<!\w)updater::(\w+)/g)].map((m) => `${f}:${m[1]}`),
    );
    expect(calls).toEqual(["menu.rs:check_from_menu"]);
    expect(src("menu.rs")).toMatch(/CHECK_UPDATES => updater::check_from_menu\(app\)/);
    expect(src("menu.rs")).toMatch(/MenuItemBuilder::with_id\(CHECK_UPDATES, t\("menu.checkUpdates"\)\)/);
    expect(src("i18n.rs")).toMatch(/\("menu.checkUpdates", "Check for Updates…"\)/);
    expect(src("i18n.rs")).toMatch(/\("menu.checkUpdates", "Tarkista päivitykset…"\)/);
    expect(src("updater.rs")).not.toMatch(/#\[tauri::command\]/);
    expect(src("lib.rs").split(".setup(")[1].split(".invoke_handler(")[0]).not.toMatch(/updater|check/i);
    expect(ALL_COMMANDS.join()).not.toMatch(/update/);
    const capability = JSON.parse(read("src-tauri", "capabilities", "main.json"));
    expect(capability.permissions.join()).not.toMatch(/updater|process/);
  });

  it("builds update files only when the signing key is set", () => {
    const workflow = readFileSync(join(app, "..", "..", ".github", "workflows", "release-desktop.yml"), "utf8");
    expect(workflow).toMatch(
      /if \[ -n "\$TAURI_SIGNING_PRIVATE_KEY" \]; then\n\s+export_if_set TAURI_SIGNING_PRIVATE_KEY TAURI_SIGNING_PRIVATE_KEY_PASSWORD\n\s+overlay=\$\(jq -c '\.bundle\.createUpdaterArtifacts = true'/,
    );
    expect(workflow).toMatch(/includeUpdaterJson: \$\{\{ steps\.signing\.outputs\.updater == 'true' \}\}/);
  });

  it("gives the page no http, shell or opener permission", () => {
    const capability = JSON.parse(read("src-tauri", "capabilities", "main.json"));
    expect(capability.permissions.join()).not.toMatch(/http|shell|opener|fs:/);
  });

  it("has only the Releases and WebView2 links in Rust, opened on click", () => {
    const rust = tree(join("src-tauri", "src")).map((f) => read(f));
    // string literals only (comments may cite docs)
    const found = new Set(rust.flatMap((r) => [...r.matchAll(/"(https?:\/\/[^"]+)"/g)].map((m) => m[1])));
    expect([...found].sort()).toEqual([MANUAL, RELEASES]);
    expect(rust.join()).not.toMatch(/TcpStream|UdpSocket|reqwest|hyper::|ureq/);
  });

  it("opens no network port for an assistant: stdio and a local pipe", () => {
    const rust = [...tree(join("src-tauri", "src")), ...tree(join("..", "..", "crates", "mcp", "src"))];
    expect(rust.map((f) => f.split("/").pop())).toContain("pipe.rs");
    for (const f of rust)
      expect(read(f), f).not.toMatch(/(?<!unix::)\bnet::|Tcp(Listener|Stream)|UdpSocket|SocketAddr/);
    const deps = read("..", "..", "crates", "mcp", "Cargo.toml")
      .split(/^\[.*dependencies\]$/m)
      .slice(1)
      .join("");
    expect([...deps.matchAll(/^([\w-]+)\s*=/gm)].map((m) => m[1]).sort()).toEqual([
      "interprocess",
      "serde_json",
      "tempfile",
      "widestring",
    ]);
    // only the user's own account: the folder of the socket, the access list of the named pipe
    const pipe = read("..", "..", "crates", "mcp", "src", "pipe.rs");
    expect(pipe).toMatch(/mode\(0o700\)/);
    expect(pipe).toContain("D:P(A;;GA;;;OW)");
  });

  it("skips Tauri's WebView2 download in both Windows installers", () => {
    expect(conf.bundle.windows.webviewInstallMode).toEqual({ type: "skip" });
    expect(conf.bundle.windows.nsis.installerHooks).toBe("windows/hooks.nsh");
    expect(conf.bundle.windows.wix.fragmentPaths).toEqual(["windows/webview2.wxs"]);
    const wxs = read("src-tauri", "windows", "webview2.wxs");
    for (const ref of conf.bundle.windows.wix.componentRefs) expect(wxs).toContain(`<Component Id="${ref}"`);
  });
});

/** Registry contents: "HKLM\\SOFTWARE\\…" → pv. */
type Registry = Record<string, string>;
const machine = (path: string) => `HKLM\\SOFTWARE\\${path}`;
const CASES: Array<{ name: string; x64: boolean; reg: Registry; installed: boolean }> = [
  { name: "nothing installed", x64: true, reg: {}, installed: false },
  {
    name: "per machine, 64-bit",
    x64: true,
    reg: { [machine(`WOW6432Node\\${WV2_KEY}`)]: "131.0.2903.70" },
    installed: true,
  },
  { name: "per machine, 32-bit", x64: false, reg: { [machine(WV2_KEY)]: "131.0.2903.70" }, installed: true },
  { name: "per user", x64: true, reg: { [`HKCU\\Software\\${WV2_KEY}`]: "131.0.2903.70" }, installed: true },
  { name: "removed (0.0.0.0)", x64: true, reg: { [machine(`WOW6432Node\\${WV2_KEY}`)]: "0.0.0.0" }, installed: false },
  {
    name: "removed per machine, present per user",
    x64: true,
    reg: { [machine(`WOW6432Node\\${WV2_KEY}`)]: "0.0.0.0", [`HKCU\\Software\\${WV2_KEY}`]: "130.0.1" },
    installed: true,
  },
];

/** Runs hooks.nsh's OmvWebView2Installed: ReadRegStr, StrCpy and LogicLib ${If}/${OrIf}/${Else}/${EndIf}. */
function nsisDetects(nsh: string, reg: Registry, x64: boolean): boolean {
  const defines = Object.fromEntries([...nsh.matchAll(/^!define (\w+) "(.*)"$/gm)].map((m) => [m[1], m[2]]));
  const expand = (t: string) => t.replace(/\$\{(\w+)\}/g, (all, k) => defines[k] ?? all);
  const body = nsh.split("Function OmvWebView2Installed")[1].split("FunctionEnd")[0];
  const vars: Record<string, string> = {};
  const frames: Array<{ run: boolean; taken: boolean }> = [];
  const outerRuns = () => frames.slice(0, -1).every((f) => f.run);
  const test = (cond: string) => {
    if (/^\$\{RunningX64\}$/.test(cond)) return x64;
    const m = cond.match(/^(\$\d) (==|!=) "?([^"]*)"?$/);
    if (!m) throw new Error(`unknown condition ${cond}`);
    return ((vars[m[1]] ?? "") === m[3]) === (m[2] === "==");
  };
  for (const line of body.split("\n").map((l) => l.trim())) {
    const top = frames[frames.length - 1];
    const ifCond = line.match(/^\$\{If\} (.+)$/)?.[1];
    const orCond = line.match(/^\$\{OrIf\} (.+)$/)?.[1];
    const read = line.match(/^ReadRegStr (\$\d) (HKLM|HKCU) "(.+)" "pv"$/);
    const copy = line.match(/^StrCpy (\$\d) "?([^"]*)"?$/);
    if (ifCond) {
      const run = frames.every((f) => f.run) && test(ifCond);
      frames.push({ run, taken: run });
    } else if (orCond && top) {
      if (!top.taken && outerRuns() && test(orCond)) Object.assign(top, { run: true, taken: true });
    } else if (/^\$\{Else\}$/.test(line) && top) {
      Object.assign(top, { run: !top.taken, taken: true });
    } else if (/^\$\{EndIf\}$/.test(line)) {
      frames.pop();
    } else if (frames.every((f) => f.run)) {
      if (read) vars[read[1]] = reg[`${read[2]}\\${expand(read[3])}`] ?? "";
      if (copy) vars[copy[1]] = copy[2];
    }
  }
  return vars.$0 === "1";
}

/** Runs webview2.wxs's launch condition: AppSearch fills the properties (Win64="no" reads the 32-bit view, which is
 * WOW6432Node on 64-bit Windows), then the MSI condition is evaluated. */
function msiAllows(wxs: string, reg: Registry, x64: boolean, installed = false): boolean {
  const props: Record<string, string> = { Installed: installed ? "1" : "" };
  for (const m of wxs.matchAll(/<Property Id="(\w+)"[^>]*>\s*<RegistrySearch ([^>]+)\/>/g)) {
    const attr = (n: string) => m[2].match(new RegExp(`${n}="([^"]*)"`))?.[1];
    let key = attr("Key") ?? "";
    if (x64 && attr("Root") === "HKLM" && attr("Win64") === "no")
      key = key.replace(/^SOFTWARE\\/, "SOFTWARE\\WOW6432Node\\");
    if (!x64 && key.includes("WOW6432Node")) continue; // no such key on 32-bit Windows
    props[m[1]] = reg[`${attr("Root")}\\${key}`] ?? "";
  }
  const cond = wxs.match(/<Condition Message="[^"]*"><!\[CDATA\[(.+)\]\]><\/Condition>/)?.[1] ?? "false";
  const js = cond
    .replace(/"([^"]*)"/g, (_, v) => JSON.stringify(`=${v}`))
    .replace(/\b(OR|AND)\b/g, (op) => (op === "OR" ? "||" : "&&"))
    .replace(/<>/g, "!==")
    .replace(/\b([A-Za-z_]\w*)\b/g, (id) => JSON.stringify(props[id] ? `=${props[id]}` : ""));
  return new Function(`return Boolean(${js})`)();
}

describe("WebView2 detection (Windows installers)", () => {
  const nsh = read("src-tauri", "windows", "hooks.nsh");
  const wxs = read("src-tauri", "windows", "webview2.wxs");

  for (const c of CASES) {
    it(`${c.name}: ${c.installed ? "installed" : "missing"} for both installers`, () => {
      expect(nsisDetects(nsh, c.reg, c.x64)).toBe(c.installed);
      expect(msiAllows(wxs, c.reg, c.x64)).toBe(c.installed);
    });
  }

  it("never blocks uninstall or repair of the .msi", () => {
    expect(msiAllows(wxs, {}, true, true)).toBe(true);
  });

  it(".msi: no downloads, only the manual link in the message", () => {
    expect([...new Set(urls(wxs))]).toEqual([MANUAL]);
    expect(wxs).not.toMatch(/CustomAction|ExeCommand|BinaryKey|FileKey/);
    expect(wxs).toContain("WebView2 Runtime puuttuu");
    expect(wxs).toContain("WebView2 Runtime is missing");
  });

  it(".exe: downloads only Microsoft's bootstrapper, only after Yes, and only with Microsoft's signature", () => {
    expect(nsh.charCodeAt(0)).toBe(0xfeff); // UTF-8 BOM: makensis reads the Finnish text as UTF-8
    expect([...new Set(urls(nsh))].sort()).toEqual([MANUAL, BOOTSTRAPPER].sort());
    expect(nsh).toContain("Microsoft Edge WebView2 Runtime puuttuu. Ladataanko ja asennetaanko se Microsoftilta nyt?");
    // the download label is reached only from the Yes answer; silent installs answer No
    const jumps = [...nsh.matchAll(/omv_wv2_download\b/g)].length;
    expect(jumps).toBe(2);
    expect(nsh).toMatch(/MessageBox MB_YESNO\|MB_ICONQUESTION "\$\{OMV_WV2_ASK\}" \/SD IDNO IDYES omv_wv2_download\n/);
    const [before, after] = nsh.split("omv_wv2_download:");
    expect(before).not.toMatch(/Invoke-WebRequest|NSISdl|inetc|ExecWait/);
    expect(after).toMatch(/Invoke-WebRequest -UseBasicParsing -Uri '\$\{OMV_WV2_BOOTSTRAPPER_URL\}'/);
    expect(after).toMatch(/Get-AuthenticodeSignature/);
    expect(after).toMatch(
      /\$\$s\.Status -ne 'Valid' -or \$\$s\.SignerCertificate\.Subject -notmatch '\(\^\|, \)O=Microsoft Corporation/,
    );
    // the bootstrapper runs only when the check passed
    const check = after.search(/Pop \$0\n {2}\$\{If\} \$0 != 0/);
    expect(check).toBeGreaterThan(0);
    expect(after.indexOf("ExecWait")).toBeGreaterThan(check);
    expect(nsh).toMatch(/!macro NSIS_HOOK_PREINSTALL\s+Call OmvEnsureWebView2\s+!macroend/);
  });
});
