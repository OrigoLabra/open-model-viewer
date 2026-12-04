/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// Every source file starts with the MPL-2.0 header. Lists the files that do not and fails if there are any.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const HEADER = "This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.";
const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { encoding: "utf8" })
  .split("\n")
  .filter((f) => /\.(ts|tsx|mjs|js|css)$/.test(f) && !f.endsWith(".d.ts"));
const missing = files.filter((f) => !readFileSync(f, "utf8").slice(0, 400).includes(HEADER));
if (missing.length) {
  console.error(`MPL-2.0 header missing in:\n  ${missing.join("\n  ")}`);
  process.exit(1);
}
console.log(`MPL-2.0 header: ${files.length} files OK`);
