/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// Installs the git pre-push hook that runs `scripts/check-publish.mjs` (called by `pnpm install` via `prepare`).
// Never fails the install: in CI, outside a git checkout, or when another hook is already in place it only says so.
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

const MARKER = "# open-model-viewer: installed by scripts/install-hooks.mjs";
const HOOK = `#!/bin/sh
${MARKER}
# Checks what is about to be pushed for secrets, customer material and licences. See CONTRIBUTING.md.
# Skip once (not recommended): git push --no-verify
if [ ! -f scripts/check-publish.mjs ]; then
  echo "pre-push: scripts/check-publish.mjs is missing in this checkout: merge main first (or git push --no-verify)" >&2
  exit 1
fi
exec node scripts/check-publish.mjs --pre-push "$1" "$2"
`;

function main() {
  if (process.env.CI) return "CI: git hooks not installed";
  let path;
  try {
    path = execFileSync("git", ["rev-parse", "--git-path", "hooks/pre-push"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "not a git checkout: git hooks not installed";
  }
  path = resolve(path);
  if (existsSync(path)) {
    const current = readFileSync(path, "utf8");
    if (current === HOOK) return null;
    if (!current.includes(MARKER))
      return `${path} exists and is not ours: left as is (add \`node scripts/check-publish.mjs --pre-push "$1" "$2"\` to it)`;
  }
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, HOOK);
  chmodSync(path, 0o755);
  return `pre-push hook installed: ${path}`;
}

try {
  const msg = main();
  if (msg) console.log(`install-hooks: ${msg}`);
} catch (e) {
  console.log(`install-hooks: skipped (${e.message})`);
}
