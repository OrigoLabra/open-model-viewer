/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// Copies web-ifc's WASM and the Fragments worker into public/vendor (git-ignored): served by the bench itself, never
// from a CDN, so the comparison measures the engines and not the network.
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const app = join(dirname(fileURLToPath(import.meta.url)), "..");
const nm = (...p) => join(app, "node_modules", ...p);
const out = join(app, "public", "vendor");
const files = [
  [nm("web-ifc", "web-ifc.wasm"), join(out, "web-ifc", "web-ifc.wasm")],
  [nm("web-ifc", "web-ifc-mt.wasm"), join(out, "web-ifc", "web-ifc-mt.wasm")],
  [nm("@thatopen", "fragments", "dist", "Worker", "worker.min.mjs"), join(out, "fragments", "worker.mjs")],
];
for (const [from, to] of files) {
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(from, to);
}
console.log(`vendor: ${files.length} files → public/vendor`);
