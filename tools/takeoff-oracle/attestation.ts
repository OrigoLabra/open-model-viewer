/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The attestation that the takeoff's calculation was compared with the oracle on real models, which are not in the
// repository: a hash of the calculation's sources and how many models, nothing of the models themselves. Written by
// `pnpm test:oracle` when everything agrees.
//
//   node tools/takeoff-oracle/attestation.ts check          exit 1 when the sources are not the attested ones
//   node tools/takeoff-oracle/attestation.ts check --warn   only a warning (pull requests)
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const FILE = "tools/takeoff-oracle/attestation.json";
/** What decides the figures: the model data, both readers, the tables, and the oracle itself. */
const SOURCES = [
  "packages/core/src",
  "packages/engine-ifclite/src",
  "packages/takeoff/src",
  "crates/native-engine/src",
  "tools/takeoff-oracle",
];
/** Their dependencies' pinned versions. Not whole files: a release bumps the packages' own versions in them. */
const MANIFESTS = [
  "packages/core/package.json",
  "packages/engine-ifclite/package.json",
  "packages/takeoff/package.json",
];

/** The SHA-256 of the calculation's sources as they are now. */
export function sourcesHash(root = ROOT): string {
  const files = execFileSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ...SOURCES],
    {
      cwd: root,
      encoding: "utf8",
    },
  )
    .split("\0")
    .filter((f) => f && f !== FILE && !f.endsWith(".md") && existsSync(join(root, f)))
    .sort();
  const h = createHash("sha256");
  for (const f of new Set(files)) h.update(`${f}\0${readFileSync(join(root, f), "utf8").replace(/\r\n/g, "\n")}\0`);
  for (const f of MANIFESTS)
    h.update(`${f}\0${JSON.stringify(JSON.parse(readFileSync(join(root, f), "utf8")).dependencies ?? {})}\0`);
  const lock = readFileSync(join(root, "Cargo.lock"), "utf8").replace(/\r\n/g, "\n");
  for (const [, name, version] of lock.matchAll(/^name = "(ifc-lite-[^"]+)"\nversion = "([^"]+)"/gm))
    h.update(`${name} ${version}\0`);
  return h.digest("hex");
}

/** Writes the attestation of the sources as they are now. */
export function attest(models: number, root = ROOT): void {
  const a = { sources: sourcesHash(root), models };
  writeFileSync(join(root, FILE), `${JSON.stringify(a, null, 2)}\n`);
}

/** What is wrong with the attestation, or null. */
export function problem(root = ROOT): string | null {
  if (!existsSync(join(root, FILE))) return `${FILE} is missing`;
  const a = JSON.parse(readFileSync(join(root, FILE), "utf8"));
  if (!(a.models > 0)) return `${FILE} is of no models`;
  return a.sources === sourcesHash(root) ? null : "the takeoff's calculation has changed since it was checked";
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const warn = process.argv.includes("--warn");
  const p = problem();
  if (!p) console.log("Takeoff oracle: the calculation is the one checked against real models.");
  else {
    const text = `Takeoff oracle: ${p}. Run pnpm test:oracle with your own models and commit ${FILE}.`;
    console[warn ? "log" : "error"](warn && process.env.GITHUB_ACTIONS ? `::warning::${text}` : text);
    if (!warn) process.exitCode = 1;
  }
}
