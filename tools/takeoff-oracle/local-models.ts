/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// Your own models for the golden and oracle runs. Their paths are in .local/golden.json (ignored by git) of this
// checkout, or of the main checkout when this is a worktree, or in OMV_GOLDEN_MODELS. Never in the repository.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = fileURLToPath(new URL("../../", import.meta.url));

export interface LocalModel {
  name: string;
  path: string;
}

/** The checkout whose .local/ is used: this one if it has a golden.json, else the main checkout if that has one. */
function home(): string {
  if (existsSync(join(ROOT, ".local/golden.json"))) return ROOT;
  try {
    const git = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], {
      cwd: ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    const main = dirname(git);
    if (existsSync(join(main, ".local/golden.json"))) return main;
  } catch {
    // not a git checkout (a source archive)
  }
  return ROOT;
}

/** Where local results go: never committed. */
export const localDir = (): string => join(home(), ".local");

/** OMV_GOLDEN_MODELS ("name=path" or a bare path per line, or separated by ";"), else .local/golden.json:
 *  {"models": {name: path}}. */
export function localModels(): LocalModel[] {
  const name = (p: string) =>
    basename(p)
      .replace(/\.ifc$/i, "")
      .replace(/[^\w.-]+/g, "_");
  const env = process.env.OMV_GOLDEN_MODELS;
  if (env)
    return env
      .split(/[\n;]/)
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => {
        const i = s.indexOf("=");
        return i > 0 ? { name: s.slice(0, i), path: s.slice(i + 1) } : { name: name(s), path: s };
      });
  const at = home();
  const cfg = join(at, ".local/golden.json");
  if (!existsSync(cfg)) return [];
  const m = JSON.parse(readFileSync(cfg, "utf8")).models ?? {};
  const list: [string, string][] = Array.isArray(m) ? m.map((p: string) => [name(p), p]) : Object.entries(m);
  return list.map(([n, p]) => ({ name: n, path: isAbsolute(p) ? p : resolve(at, p) }));
}
