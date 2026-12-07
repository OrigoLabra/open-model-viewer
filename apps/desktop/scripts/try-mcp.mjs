/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// @ts-nocheck: a script to run, not a module
// Tries a built app as an assistant's MCP server: what Claude does, without Claude. It starts the app without its
// window, asks about a test model, and checks that no network port was opened and that nothing is left running.
//   node apps/desktop/scripts/try-mcp.mjs <open-model-viewer> [--plugin]     --plugin: as Claude's extension starts it
// Only on Windows can this find what unit tests cannot: a release build there has no console, and stdio is not a given.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { basename, join, resolve } from "node:path";
import { createInterface } from "node:readline";

const [exe, ...flags] = process.argv.slice(2);
const program = resolve(exe);
const model = resolve(join(import.meta.dirname, "../../../test-models/omv-synthetic.ifc"));
const windows = process.platform === "win32";
const run = (cmd, ...args) => {
  try {
    return execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch (e) {
    return e.stdout ?? ""; // pgrep and lsof fail when they find nothing
  }
};
/** The processes of the program. */
const pids = () =>
  (windows
    ? [
        ...run("tasklist", "/FI", `IMAGENAME eq ${basename(program)}`, "/FO", "CSV", "/NH").matchAll(
          /^"[^"]+","(\d+)"/gm,
        ),
      ]
    : [...run("pgrep", "-f", `${program} --`).matchAll(/^(\d+)$/gm)]
  ).map((m) => m[1]);
/** The network sockets of a process. */
const sockets = (pid) =>
  windows
    ? run("netstat", "-ano")
        .split(/\r?\n/)
        .filter((l) => l.trim().split(/\s+/).at(-1) === pid)
    : run("lsof", "-nP", "-a", "-p", pid, "-i").split("\n").filter(Boolean);
const until = async (what, ok, seconds = 30) => {
  for (let i = 0; i < seconds * 4; i++) {
    if (ok()) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  assert.fail(`${what} (waited ${seconds} s)`);
};

assert.deepEqual(pids(), [], "close the app first");
const start = resolve(join(import.meta.dirname, "../../claude-plugin/start.mjs"));
const [command, ...args] = flags.includes("--plugin") ? [process.execPath, start] : [program, "--mcp"];
const server = spawn(command, args, { stdio: ["pipe", "pipe", "inherit"], env: { ...process.env, OMV_APP: program } });
const waiting = new Map();
createInterface({ input: server.stdout }).on("line", (l) => {
  const m = JSON.parse(l);
  waiting.get(m.id)?.(m);
});
server.on("exit", (code) => code && assert.fail(`--mcp exited with ${code}`));
let id = 0;
const send = (method, params) =>
  new Promise((done, fail) => {
    const n = ++id;
    const late = setTimeout(() => fail(new Error(`no answer to ${method} ${JSON.stringify(params)}`)), 60_000);
    waiting.set(n, (m) => {
      clearTimeout(late);
      m.error ? fail(new Error(JSON.stringify(m.error))) : done(m.result);
    });
    server.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: n, method, params })}\n`);
  });
const ask = async (name, args = {}) => {
  const t0 = performance.now();
  const r = await send("tools/call", { name, arguments: args });
  const { text } = r.content[0];
  console.log(`\n> ${name} ${JSON.stringify(args)} (${Math.round(performance.now() - t0)} ms)\n${text}`);
  assert.equal(r.isError, false, text);
  return text;
};

const hello = await send("initialize", {
  protocolVersion: "2025-11-25",
  capabilities: {},
  clientInfo: { name: "try" },
});
console.log(hello.serverInfo);
const { tools } = await send("tools/list");
assert.equal(tools.length, 6);

assert.equal(pids().length, 1, "the app is not started before it is asked something");
assert.match(await ask("model_overview"), /No model is open/);
assert.match(await ask("open_model", { file: model }), /67 elements, 6 rooms/);
assert.match(await ask("quantities", { classes: ["walls"], storeys: ["2"], group_by: ["type"] }), /6 (\/|of) 67/);
const running = pids();
assert.equal(running.length, 2, "the server and the app");
for (const pid of running) assert.deepEqual(sockets(pid), [], "no network");
console.log("\nNo network sockets.");
server.stdin.end();
// the app had no window: it ends with the assistant
await until("the program is still running", () => !pids().length);
console.log("All ended.");
