/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// Starts the installed Open Model Viewer as Claude's MCP server: `open-model-viewer --mcp`. Everything else is in the
// app. OMV_APP: the app's program, when it is somewhere else than its installer puts it.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const { OMV_APP, LOCALAPPDATA, ProgramFiles } = process.env;
const mac = (dir) => join(dir, "Open Model Viewer.app/Contents/MacOS/open-model-viewer");
const windows = (dir) => dir && join(dir, "Open Model Viewer", "open-model-viewer.exe");
const places = {
  darwin: [mac("/Applications"), mac(join(homedir(), "Applications"))],
  win32: [windows(LOCALAPPDATA), windows(ProgramFiles)],
  linux: ["/usr/bin/open-model-viewer"],
};

const app = [OMV_APP, ...(places[process.platform] ?? [])].find((p) => p && existsSync(p));
if (!app) {
  console.error("Open Model Viewer is not installed: https://github.com/OrigoLabra/open-model-viewer/releases");
  process.exit(1);
}
const server = spawn(app, ["--mcp"], { stdio: "pipe", windowsHide: true });
process.stdin.pipe(server.stdin);
server.stdout.pipe(process.stdout);
server.stderr.pipe(process.stderr);
server.stdin.on("error", () => {}); // it ended: the exit below tells
server.on("error", (e) => {
  console.error(e.message);
  process.exit(1);
});
server.on("close", (code) => process.exit(code ?? 1));
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => server.kill());
