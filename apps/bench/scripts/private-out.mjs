/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// Where a private model's bench results may be written: outside the repository, or into a folder git ignores. Never
// into docs/ or any other tracked place, so they cannot be committed by accident. Committed reports use generated
// models only (CONTRIBUTING.md).
import { execFileSync } from "node:child_process";
import { isAbsolute, join, relative } from "node:path";

/** Whether `dir` may hold a private model's results; `ignored(dir)` says whether git ignores a file in it. */
export function privateOutAllowed(dir, repo, ignored) {
  const rel = relative(repo, dir);
  const inside = rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
  return !inside || ignored(dir);
}

/** `ignored` for {@link privateOutAllowed}: asks git whether a results file in the folder would be ignored. */
export const gitIgnores = (repo) => (dir) => {
  try {
    execFileSync("git", ["check-ignore", "-q", "--no-index", join(dir, "desktop-results.json")], {
      cwd: repo,
      stdio: "ignore",
    });
    return true;
  } catch {
    return false;
  }
};
