/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// An AI assistant's questions of two models that have parts in common: a part is counted once, shown and hidden with
// its copies, and what there is to know of the count is told. The view is a stand-in, as in copies.test.ts.
import { readFileSync } from "node:fs";
import { ID_STRIDE, slotOf } from "@open-model-viewer/core";
import type { NativeEngine, NativeModel } from "@open-model-viewer/desktop-bridge";
import { readIndex } from "@open-model-viewer/engine-ifclite";
import type { Viewer } from "@open-model-viewer/viewer";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { type Box, Boxes } from "../../../packages/engine-ifclite/test/boxes.ts";

vi.stubGlobal("requestAnimationFrame", (f: () => void) => setTimeout(f, 0));
vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id));
vi.stubEnv("DEV", false);

const boxes = new Boxes();
async function load(name: string) {
  const bytes = new Uint8Array(readFileSync(new URL(`../../../test-models/${name}.ifc`, import.meta.url)));
  return { data: await readIndex(bytes), at: await boxes.of(bytes, () => true) };
}
const A = await load("omv-copies-a");
const B = await load("omv-copies-b");

const { session } = await import("../src/session.ts");
const { setUi, ui } = await import("../src/store.ts");
const { noteText } = await import("../src/notes.ts");
const { createActions } = await import("../src/actions.ts");
vi.stubGlobal("window", { setTimeout: () => 0 });

/** In both models in the same place. */
const [WALL, FLIGHT_1, FLIGHT_2] = [108, 120, 128];
const inB = (id: number) => id + ID_STRIDE;
const both = (...ids: number[]) => [...ids, ...ids.map(inB)];

function fakeViewer() {
  const at = new Map<number, Box>();
  const off: Record<string, Set<number>> = { hidden: new Set(), class: new Set(), storey: new Set() };
  const mark = (set: Set<number>, ids: Iterable<number>, on: boolean) => {
    for (const id of ids) if (at.has(id)) on ? set.add(id) : set.delete(id);
    v.onVisibility();
  };
  const v = {
    ready: Promise.resolve(),
    ofHiddenClasses: new Set<number>(),
    section: { clear: () => {}, planes: [] },
    measure: { points: [], result: null },
    setTool: () => {},
    addTile: (slot: number) => {
      for (const [id, box] of opening.at) at.set(slot * ID_STRIDE + id, box);
    },
    removeModel: (slot: number) => {
      for (const id of [...at.keys()]) if (slotOf(id) === slot) at.delete(id);
      v.onVisibility();
    },
    fit: async () => {},
    select: async () => {},
    setVisible: async (ids: Iterable<number>, on: boolean) => mark(off.hidden, ids, !on),
    setAside: (ids: Iterable<number>, on: boolean, why = "class") => mark(off[why], ids, on),
    setSeeThrough: () => {},
    isSeeThrough: () => false,
    isAside: (id: number, why?: string) => (why ? off[why].has(id) : off.class.has(id) || off.storey.has(id)),
    isVisible: (id: number) => !Object.values(off).some((set) => set.has(id)),
    ids: () => [...at.keys()],
    boxOf: (id: number) => at.get(id) ?? null,
    has: (id: number) => at.has(id),
    onPick: (_id: number | null, _add: boolean) => {},
    onVisibility: () => {},
  };
  return v;
}

let opening = A;
const engine: NativeEngine = {
  open: async () => {
    const { data } = opening;
    return {
      cached: false,
      async *stream() {
        yield { index: 0, buffer: new ArrayBuffer(64), origin: [0, 0, 0] };
      },
      index: async () => data,
      close: async () => {},
    } as unknown as NativeModel;
  },
  clearCache: async () => 0,
};
async function open(m: typeof A, add = true) {
  opening = m;
  const name = m === A ? "a.ifc" : "b.ifc";
  await session.openNative(engine, { id: 1, path: `/m/${name}`, name, size: 1, source: "dialog", add }, add);
}

/** The app without its window: the models' data, no geometry. */
async function openData(m: typeof A, add = true) {
  opening = m;
  const name = m === A ? "a.ifc" : "b.ifc";
  await session.openData(engine, { id: 1, path: `/m/${name}`, name, size: 1, source: "assistant", add }, add);
}

const shell = {
  reveal: vi.fn(async () => {}),
  open: vi.fn(async () => {}),
  save: vi.fn(async (n: string) => `/d/${n}`),
};
const actions = createActions(shell);
const ask = (tool: string, args: Record<string, unknown> = {}) => actions[tool](args);
const rows = () => session.dataset("elements")?.rows.length ?? 0;
/** The remarks: what is after the total. */
const remarks = (text: string) => text.split(/\nYhteensä.*\n?/)[1].split("\n");
const notes = () => session.notes.map(noteText);

beforeEach(async () => {
  session.closeAll();
  shell.reveal.mockReset();
  setUi({ lang: "fi", spaces: false, scope: "all", filters: {}, grouping: {}, columns: {}, tab: "elements" });
  session.attach(fakeViewer() as unknown as Viewer);
  await open(A, false);
  await open(B);
});

describe("a part that two models have", () => {
  const shown = () => [...session.visibleIds()].sort((a, b) => a - b);

  it("is counted once", async () => {
    const lines = (await ask("quantities", { classes: ["seinät"] })).split("\n");
    expect(lines[0]).toBe(`Koko malli: seinät, 1 / ${rows()} osaa`);
    expect(lines[2]).toMatch(/^Yhteensä \| 1 \| 4,0/);
    expect((await ask("quantities")).split("\n")[0]).toBe(`Koko malli: ${rows()} / ${rows()} osaa`);
  });

  it("is shown, hidden and selected in both", async () => {
    await ask("show", { action: "only", classes: ["seinät"] });
    expect(shown()).toEqual(both(WALL));
    await ask("show", { action: "everything" });
    await ask("show", { action: "hide", classes: ["seinät"] });
    for (const id of both(WALL)) expect(shown()).not.toContain(id);
    await ask("show", { action: "add", classes: ["seinät"] });
    for (const id of both(WALL)) expect(shown()).toContain(id);
    await ask("show", { action: "select", classes: ["seinät"] });
    expect([...ui().selection.ids].sort((a, b) => a - b)).toEqual(both(WALL));
  });

  it("is shown in both as its parts when it has no geometry", async () => {
    await ask("show", { action: "only", classes: ["portaat"] });
    expect(shown().filter((id) => session.viewer?.has(id))).toEqual(both(FLIGHT_1, FLIGHT_2));
  });

  it("is meant when either of them is selected or visible", async () => {
    session.select({ ids: [inB(WALL)] });
    expect((await ask("properties", { scope: "selected" })).split("\n")[0]).toContain(`1 / ${rows()} osaa`);
    expect((await ask("quantities", { scope: "selected" })).split("\n")[0]).toBe(`Valitut: seinät, 1 / ${rows()} osaa`);
    session.show([WALL], false);
    expect((await ask("properties", { classes: ["seinät"], scope: "visible" })).split("\n")[0]).toContain("1 / ");
    await ask("show", { action: "hide", scope: "selected" });
    expect(shown()).not.toContain(inB(WALL));
  });
});

describe("what there is to know of the count", () => {
  it("is told at the end, as in the app", async () => {
    expect(notes()).toHaveLength(5);
    expect(remarks(await ask("quantities")).slice(-5)).toEqual(
      // the room is not in this table
      notes().map((n) =>
        n.replace("6 osaa on useassa", "5 osaa on useassa").replace("eroavat 2 osalla", "eroavat 1 osalla"),
      ),
    );
    const file = (await ask("export_table", { format: "xlsx" })).split("\n");
    expect(file.slice(-5)).toEqual(remarks(await ask("quantities")).slice(-5));
  });

  it("of what was counted, not of the rest", async () => {
    const once = "1 osa on useassa mallissa. Laskettu kerran. Luvut eroavat 1 osalla: käytetty ensimmäisen lukuja.";
    const said = async (args: object) =>
      remarks(await ask("quantities", { ...args })).filter((l) => !/puuttuu/.test(l));
    expect(await said({ classes: ["seinät"] })).toEqual([once]);
    expect(await said({ table: "rooms" })).toContain(once);
    // the curtain wall's panels without the wall itself: no area twice
    expect((await said({ classes: ["levyt"] })).join()).toBe("");
    expect(await said({ classes: ["levyt", "lasiseinät"] })).toEqual([
      "1 kokonaisuus ja sen osat ovat molemmat summassa.",
    ]);
  });

  it("is nothing when there is nothing", async () => {
    await open(B, false);
    expect(session.notes).toEqual([]);
    expect(remarks(await ask("quantities")).every((l) => !l || l.includes("puuttuu"))).toBe(true);
  });
});

describe("without the window", () => {
  it("the models get their geometry when it is needed to tell the same parts, and the figures are the table's", async () => {
    const same = await ask("quantities", { group_by: ["class"] });
    session.closeAll();
    await openData(A, false);
    await openData(B);
    shell.reveal.mockImplementation(async () => {
      await open(A, false);
      await open(B);
    });
    expect(await ask("quantities", { group_by: ["class"] })).toBe(same);
    expect(shell.reveal).toHaveBeenCalledOnce();
  });

  it("stay unseen when it is not", async () => {
    session.closeAll();
    await openData(B, false);
    await ask("quantities");
    await ask("open_model");
    expect(shell.reveal).not.toHaveBeenCalled();
  });
});
