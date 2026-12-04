/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// Copies the web build (apps/web/dist) to apps/desktop/web-dist for Tauri, removing the <meta> CSP (Tauri sends the
// desktop policy as a header) and checking that tauri.conf.json's policy still matches the web app's.
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { desktopCsp, stripCspMeta, webCspFrom } from "./csp.mjs";

const app = join(dirname(fileURLToPath(import.meta.url)), "..");
const web = join(app, "..", "web");
const out = join(app, "web-dist");

const expected = desktopCsp(webCspFrom(readFileSync(join(web, "vite.config.ts"), "utf8")));
const conf = JSON.parse(readFileSync(join(app, "src-tauri", "tauri.conf.json"), "utf8"));
if (conf.app.security.csp !== expected) {
  console.error(
    `tauri.conf.json app.security.csp is out of date with apps/web/vite.config.ts. Set it to:\n${expected}`,
  );
  process.exit(1);
}

rmSync(out, { recursive: true, force: true });
// _headers and robots.txt are for the static host only
cpSync(join(web, "dist"), out, { recursive: true, filter: (p) => !/[\\/](_headers|robots\.txt)$/.test(p) });
const index = join(out, "index.html");
writeFileSync(index, stripCspMeta(readFileSync(index, "utf8")));
console.log("prepare-web: apps/web/dist → apps/desktop/web-dist");
