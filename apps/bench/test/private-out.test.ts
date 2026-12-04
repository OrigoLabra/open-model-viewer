/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
// @ts-expect-error: a plain .mjs script without types
import { gitIgnores, privateOutAllowed } from "../scripts/private-out.mjs";

const repo = "/r/omv";
const none = () => false;
const all = () => true;

describe("privateOutAllowed", () => {
  it("allows folders outside the repository", () => {
    expect(privateOutAllowed("/elsewhere/results", repo, none)).toBe(true);
    expect(privateOutAllowed("/r/omv-other", repo, none)).toBe(true);
  });
  it("refuses tracked folders inside it, the root included", () => {
    expect(privateOutAllowed("/r/omv/docs/benchmark", repo, none)).toBe(false);
    expect(privateOutAllowed(repo, repo, none)).toBe(false);
  });
  it("allows git-ignored folders inside it", () => {
    expect(privateOutAllowed("/r/omv/apps/bench/results/desktop", repo, all)).toBe(true);
  });
});

describe("gitIgnores", () => {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
  it("knows the bench's results folder is ignored and docs/ is not", () => {
    const ignored = gitIgnores(root);
    expect(ignored(join(root, "apps/bench/results/desktop"))).toBe(true);
    expect(ignored(join(root, "docs/benchmark"))).toBe(false);
  });
});
