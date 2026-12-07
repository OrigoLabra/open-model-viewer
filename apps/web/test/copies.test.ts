/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// Parts that two open models have in common, in the app: one row that stands for the part in both, as models are opened
// and closed. The view is a stand-in that keeps what is hidden and knows where the elements are.
import { readFileSync } from "node:fs";
import { ID_STRIDE, slotOf } from "@open-model-viewer/core";
import type { NativeEngine, NativeModel } from "@open-model-viewer/desktop-bridge";
import { readIndex } from "@open-model-viewer/engine-ifclite";
import { totals } from "@open-model-viewer/takeoff";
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
vi.stubGlobal("window", { setTimeout: () => 0 });

/** In both models in the same place: a wall and a room. In the first: a beam twice. */
const [WALL, SPACE] = [108, 137];
const [BEAM, BEAM_AGAIN] = [175, 183];
const inB = (id: number) => id + ID_STRIDE;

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
    section: { clear: () => {} },
    measure: {},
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

const table = (id = "elements") => {
  const d = session.dataset(id);
  if (!d) throw new Error("No table");
  return d;
};
const ids = (id?: string) => session.view(table(id)).rows.map((r) => r.id);
const length = () => totals(session.view(table()).rows, session.view(table()).cols).length;

describe("parts two open models have in common", () => {
  beforeEach(async () => {
    session.closeAll();
    setUi({ spaces: true, scope: "all", filters: {}, grouping: {}, columns: {}, tab: "elements" });
    session.attach(fakeViewer() as unknown as Viewer);
    await open(A, false);
  });

  it("are counted once, and again as models are opened and closed", async () => {
    const alone = [ids().length, length()];
    expect(ids()).not.toContain(BEAM_AGAIN);
    await open(B);
    expect(ids()).toContain(WALL);
    expect(ids()).not.toContain(inB(WALL));
    expect(ids("rooms")).toEqual([SPACE]);
    expect(ui().model).toMatchObject({ elements: ids().length, rooms: 1 });
    // the first model closed: the second one's parts are the rows
    session.closeModel(0);
    expect(ids()).toContain(inB(WALL));
    expect(ids().length).toBe(10); // all of its own
    session.closeAll();
    await open(A, false);
    expect([ids().length, length()]).toEqual(alone);
  });

  it("a model opened twice has the same rows as once, but for what nothing tells the place of", async () => {
    const before = [ids(), length()];
    await open(A);
    const PUMP = 214;
    expect([ids().filter((id) => id !== inB(PUMP)), length()]).toEqual(before);
  });

  it("are visible, and among the selected, while either of them is", async () => {
    await open(B);
    const n = ids().length;
    session.setScope("visible");
    session.show([WALL], false);
    expect(ids()).toContain(WALL);
    expect(session.visibleOf([WALL, BEAM])).toBe(2);
    session.show([inB(WALL)], false);
    expect(ids()).not.toContain(WALL);
    expect(session.visibleOf([WALL, BEAM])).toBe(1);
    session.show([WALL, inB(WALL)], true);
    session.select({ ids: [inB(WALL), inB(SPACE)] });
    session.setScope("selected");
    expect([ids(), ids("rooms")]).toEqual([[WALL], [SPACE]]);
    session.setScope("all");
    expect(ids().length).toBe(n);
  });

  it("their row stands for both", async () => {
    await open(B);
    expect(session.withCopies([WALL, BEAM])).toEqual([WALL, inB(WALL), BEAM, BEAM_AGAIN]);
  });

  it("the user is told of them while they are open", async () => {
    const kinds = () => session.notes.map((n) => n.kind);
    expect(kinds()).toEqual(["model", "apart", "wholes"]);
    await open(B);
    expect(kinds()).toEqual(["models", "model", "apart", "unsure", "wholes"]);
    session.closeModel(0);
    expect(kinds()).toEqual([]);
    session.closeAll();
    expect(kinds()).toEqual([]);
  });
});
