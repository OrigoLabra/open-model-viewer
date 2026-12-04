/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { describe, expect, it } from "vitest";
import { COMMANDS, createDesktopHost, getDesktopHost, isDesktop, OPEN_REQUESTED_EVENT } from "../src/host.ts";
import type { Ipc, OpenRequest } from "../src/types.ts";

const req = (id: number, name = `m${id}.ifc`): OpenRequest => ({
  id,
  path: `/models/${name}`,
  name,
  size: 10,
  source: "dialog",
  add: false,
});

/** A fake shell: a queue drained by take_open_requests, and a way to fire the nudge event. */
function fakeShell() {
  let queue: OpenRequest[] = [];
  const calls: Array<[string, Record<string, unknown> | undefined]> = [];
  const listeners = new Map<string, () => void>();
  const ipc: Ipc = {
    async invoke<T>(command: string, args?: Record<string, unknown>) {
      calls.push([command, args]);
      if (command === COMMANDS.takeOpenRequests) {
        const out = queue;
        queue = [];
        return out as T;
      }
      if (command === COMMANDS.readModel) return new TextEncoder().encode("ISO-10303-21;").buffer as T;
      return undefined as T;
    },
    async listen(event, handler) {
      listeners.set(event, handler);
      return () => listeners.delete(event);
    },
  };
  return {
    ipc,
    calls,
    listeners,
    push: (...r: OpenRequest[]) => queue.push(...r),
    nudge: () => listeners.get(OPEN_REQUESTED_EVENT)?.(),
  };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("desktop host", () => {
  it("delivers requests queued before subscribing, then later ones once each", async () => {
    const shell = fakeShell();
    shell.push(req(1));
    const seen: number[] = [];
    const host = createDesktopHost(shell.ipc);
    const unsubscribe = await host.onOpenRequest((r) => seen.push(r.id));
    expect(seen).toEqual([1]);

    shell.push(req(2), req(3));
    shell.nudge();
    shell.nudge(); // a duplicate nudge must not deliver anything twice
    await flush();
    expect(seen).toEqual([1, 2, 3]);

    unsubscribe();
    expect(shell.listeners.has(OPEN_REQUESTED_EVENT)).toBe(false);
  });

  it("ignores a request id it has already handled", async () => {
    const shell = fakeShell();
    const seen: number[] = [];
    await createDesktopHost(shell.ipc).onOpenRequest((r) => seen.push(r.id));
    shell.push(req(5), req(4), req(5));
    shell.nudge();
    await flush();
    expect(seen).toEqual([5]);
  });

  it("reads a model into a File named after the request", async () => {
    const shell = fakeShell();
    const file = await createDesktopHost(shell.ipc).readModel(req(1, "talo.ifc"));
    expect(file.name).toBe("talo.ifc");
    expect(await file.text()).toBe("ISO-10303-21;");
    expect(shell.calls.at(-1)).toEqual([COMMANDS.readModel, { path: "/models/talo.ifc" }]);
  });

  it("opens the native dialog in place of the open models or next to them", async () => {
    const shell = fakeShell();
    const host = createDesktopHost(shell.ipc);
    await host.openDialog();
    await host.openDialog(true);
    expect(shell.calls).toEqual([
      [COMMANDS.openDialog, { add: false }],
      [COMMANDS.openDialog, { add: true }],
    ]);
  });

  it("passes the path to open_recent", async () => {
    const shell = fakeShell();
    await createDesktopHost(shell.ipc).openRecent("/a/b.ifc");
    expect(shell.calls).toEqual([[COMMANDS.openRecent, { path: "/a/b.ifc" }]]);
  });

  it("asks the shell's language and sends the user's choice", async () => {
    const shell = fakeShell();
    const answers: Record<string, string> = {};
    const ipc = {
      ...shell.ipc,
      async invoke<T>(command: string, args?: Record<string, unknown>) {
        shell.calls.push([command, args]);
        if (command === COMMANDS.language) return ((args?.lang as string) ?? answers.os) as T;
        return shell.ipc.invoke<T>(command, args);
      },
    };
    const host = createDesktopHost(ipc);
    answers.os = "fi";
    expect(await host.language()).toBe("fi");
    expect(await host.language("en")).toBe("en");
    answers.os = "sv";
    expect(await host.language(null)).toBe("en"); // anything but Finnish is English
    expect(shell.calls.filter(([c]) => c === COMMANDS.language).map(([, a]) => a)).toEqual([
      { lang: null },
      { lang: "en" },
      { lang: null },
    ]);
  });

  it("is absent outside the desktop shell", async () => {
    expect(isDesktop()).toBe(false);
    expect(await getDesktopHost()).toBeNull();
  });
});
