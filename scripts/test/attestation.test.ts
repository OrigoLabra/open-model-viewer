/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// tools/takeoff-oracle/attestation.ts: a release asks for the takeoff's calculation to be the one that was compared
// with IfcOpenShell on real models; any change of it makes the attestation old.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { attest, problem } from "../../tools/takeoff-oracle/attestation.ts";

let root: string;
const put = (file: string, text: string) => {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), text);
};
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "omv-attest-"));
  execFileSync("git", ["init", "-q"], { cwd: root });
  for (const p of ["core", "engine-ifclite", "takeoff"]) {
    put(`packages/${p}/src/a.ts`, "1");
    put(`packages/${p}/package.json`, '{"version": "0.1.0", "dependencies": {"x": "1.0.0"}}');
  }
  put("crates/native-engine/src/lib.rs", "1");
  put("Cargo.lock", '[[package]]\nname = "ifc-lite-core"\nversion = "1.0.0"\n');
  put("tools/takeoff-oracle/oracle.py", "1");
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

it("wants an attestation, of these sources", () => {
  expect(problem(root)).toMatch(/missing/);
  attest(3, root);
  expect(problem(root)).toBeNull();
});

it("stays current over a version bump and other files' changes", () => {
  put("packages/takeoff/package.json", '{"version": "0.2.0", "dependencies": {"x": "1.0.0"}}');
  put("apps/web/src/a.ts", "1");
  put("tools/takeoff-oracle/SPEC.md", "1");
  expect(problem(root)).toBeNull();
});

it("is old once the calculation, a dependency or the oracle changes", () => {
  const changes: [string, string, string][] = [
    ["packages/takeoff/src/a.ts", "2", "1"],
    ["packages/core/src/new.ts", "", ""],
    ["crates/native-engine/src/lib.rs", "2", "1"],
    ["tools/takeoff-oracle/oracle.py", "2", "1"],
    ["packages/core/package.json", '{"dependencies": {"x": "2.0.0"}}', '{"dependencies": {"x": "1.0.0"}}'],
    ["Cargo.lock", '[[package]]\nname = "ifc-lite-core"\nversion = "2.0.0"\n', ""],
  ];
  for (const [file, text, back] of changes) {
    attest(3, root);
    put(file, text);
    expect(problem(root), file).toMatch(/changed/);
    put(file, back);
  }
});

it("is nothing without models", () => {
  attest(0, root);
  expect(problem(root)).toMatch(/no models/);
});

it("says nothing of the models but how many", () => {
  attest(3, root);
  const a = JSON.parse(readFileSync(join(root, "tools/takeoff-oracle/attestation.json"), "utf8"));
  expect(a).toEqual({ sources: expect.stringMatching(/^[0-9a-f]{64}$/), models: 3 });
});
