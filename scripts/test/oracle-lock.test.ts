/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// One comparison with the oracle at a time (tools/takeoff-oracle/lock.ts), each in a process of its own as they are run.
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const LOCK = new URL("../../tools/takeoff-oracle/lock.ts", import.meta.url).href;
/** A run: takes the folder, then does `then`. */
const code = (folder: string, who: string, then = "") =>
  `const { lock } = await import(${JSON.stringify(LOCK)}); lock(${JSON.stringify(folder)}, "${who}"); ${then}`;
const run = (folder: string) =>
  spawnSync(process.execPath, ["--input-type=module", "-e", code(folder, "second")], { encoding: "utf8" });

describe("the comparison's lock", () => {
  let folder: string;
  let other: ChildProcess | undefined;
  const file = () => join(folder, "run.lock");
  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), "omv-lock-"));
  });
  afterEach(() => {
    other?.kill("SIGKILL");
    other = undefined;
    rmSync(folder, { recursive: true, force: true });
  });
  /** A run that goes on until it is killed. */
  const start = () =>
    new Promise<void>((resolve) => {
      const go = code(folder, "/a/worktree", "console.log('on'); setInterval(() => {}, 1000);");
      other = spawn(process.execPath, ["--input-type=module", "-e", go], { stdio: ["ignore", "pipe", "ignore"] });
      other.stdout?.once("data", () => resolve());
    });

  it("lets a run start, and the next one when it has ended", () => {
    expect(run(folder).status).toBe(0);
    expect(existsSync(file())).toBe(false);
    expect(run(folder).status).toBe(0);
  });

  it("refuses a second run while one is going, and says which", async () => {
    await start();
    const r = run(folder);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain(`Another comparison is running (process ${other?.pid}, /a/worktree)`);
    // and leaves the first one's lock
    expect(existsSync(file())).toBe(true);
    expect(run(folder).status).not.toBe(0);
  });

  it("is not kept by a run that was killed", async () => {
    await start();
    const ended = new Promise((resolve) => other?.once("exit", resolve));
    other?.kill("SIGKILL");
    await ended;
    expect(existsSync(file())).toBe(true);
    expect(run(folder).status).toBe(0);
    expect(existsSync(file())).toBe(false);
  });

  it("refuses when it cannot tell whose the lock is", () => {
    writeFileSync(file(), "");
    expect(run(folder).status).not.toBe(0);
    expect(existsSync(file())).toBe(true);
  });

  it("is of one folder only", async () => {
    await start();
    const elsewhere = mkdtempSync(join(tmpdir(), "omv-lock-"));
    expect(run(elsewhere).status).toBe(0);
    rmSync(elsewhere, { recursive: true, force: true });
  });
});
