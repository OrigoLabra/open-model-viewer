/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// One comparison at a time. The worktrees share the main checkout's .local/oracle: runs at the same time would read
// each other's results.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM"; // another user's
  }
}

/** Takes the folder for this process until it ends. Throws while another run has it; one that was killed does not. */
export function lock(folder: string, who: string): void {
  mkdirSync(folder, { recursive: true });
  const file = join(folder, "run.lock");
  const take = () => writeFileSync(file, `${process.pid}\n${who}\n`, { flag: "wx" });
  try {
    take();
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    const [pid, where] = readFileSync(file, "utf8").split("\n");
    // a lock that does not say whose it is may be one being written just now
    if (!(Number(pid) > 0) || alive(Number(pid)))
      throw new Error(
        `Another comparison is running (process ${pid || "?"}, ${where || "?"}). Run this one when it has ended.\n` +
          `If it is not running, remove ${file}`,
      );
    rmSync(file, { force: true });
    take();
  }
  process.on("exit", () => {
    rmSync(file, { force: true });
  });
}
