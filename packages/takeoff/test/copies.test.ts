/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The same part more than once in the open models: counted once where it is surely the same (GlobalId, class, place),
// and never left out where it is not. The models are read and meshed by the web app's engine.
import { readFileSync } from "node:fs";
import { expressIdOf, ID_STRIDE, ModelIndex, mergeIndexes, offsetIndex, slotOf } from "@open-model-viewer/core";
import { readIndex } from "@open-model-viewer/engine-ifclite/reader";
import { describe, expect, it } from "vitest";
import { type Box, Boxes } from "../../engine-ifclite/test/boxes.ts";
import { findCopies, LABELS, NO_COPIES, type Note, takeoffNotes, takeoffTables, totals } from "../src/index.ts";

const L = LABELS.en;
const boxes = new Boxes();
const loaded = new Map<string, Promise<{ data: Awaited<ReturnType<typeof readIndex>>; at: Map<number, Box> }>>();
const load = (name: string) => {
  let m = loaded.get(name);
  if (!m) {
    const bytes = new Uint8Array(readFileSync(new URL(`../../../test-models/${name}.ifc`, import.meta.url)));
    m = (async () => ({ data: await readIndex(bytes), at: await boxes.of(bytes, () => true) }))();
    loaded.set(name, m);
  }
  return m;
};

/** Models open together, in the order opened. */
async function open(...names: string[]) {
  const models: Awaited<ReturnType<typeof load>>[] = [];
  for (const n of names) models.push(await load(n));
  const m = new ModelIndex(
    mergeIndexes(models.map(({ data }, i) => ({ data: offsetIndex(data, i), label: names[i] }))),
  );
  const copies = findCopies(m, (id) => models[slotOf(id)].at.get(expressIdOf(id)) ?? null);
  const tables = takeoffTables(m, L, copies);
  const [rooms, elements] = tables;
  return {
    m,
    copies,
    rooms,
    elements,
    notes: takeoffNotes(m, copies, tables, L),
    names: (id: number) => `${slotOf(id)}:${m.get(id)?.name}`,
    rows: (name: string) => elements.rows.filter((r) => r.name === name).map((r) => slotOf(r.id)),
    sums: () => tables.map((d) => totals(d.rows, d.cols)),
  };
}
const [A, B] = ["omv-copies-a", "omv-copies-b"];
const noteOf = (notes: readonly Note[], kind: Note["kind"]) => notes.find((n) => n.kind === kind);

describe("a part in two models", () => {
  it("in the same place is one row, the first opened model's, in the rooms too", async () => {
    const ab = await open(A, B);
    expect(ab.rows("Seina")).toEqual([0]);
    expect(ab.elements.rows.find((r) => r.name === "Seina")?.length).toBe(4);
    expect(ab.rooms.rows.map((r) => [slotOf(r.id), r.floor])).toEqual([[0, 12]]);
    const ba = await open(B, A);
    expect(ba.elements.rows.find((r) => r.name === "Seina")?.length).toBe(4.1);
    expect(ba.rooms.rows.map((r) => r.floor)).toEqual([12.5]);
  });

  it("is in the same place within a millimetre, not further", async () => {
    const { rows } = await open(A, B);
    expect(rows("Pilari 0,4 mm")).toEqual([0]);
    expect(rows("Pilari 2 mm")).toEqual([0, 1]);
  });

  it("in different places is two rows", async () => {
    const { rows, copies, names } = await open(A, B);
    expect(rows("Pilari")).toEqual([0, 1]);
    expect(copies.apart.map(names)).toContain("1:Pilari");
  });

  it("without geometry is where its parts are", async () => {
    const { rows, copies, names } = await open(A, B);
    expect(rows("Porras")).toEqual([0]);
    expect(rows("Syoksy 1")).toEqual([0]);
    expect([...copies.counted.keys()].map(names)).toContain("1:Porras");
  });

  it("whose place is not known, or of another class, is not left out", async () => {
    const { rows, copies, names } = await open(A, B);
    expect(rows("Pumppu")).toEqual([0, 1]);
    expect(rows("Laite")).toEqual([0, 1]);
    expect(copies.unsure.map(names).sort()).toEqual(["0:Laite", "0:Pumppu", "1:Laite", "1:Pumppu"]);
  });

  it("counts again when a model is closed or opened", async () => {
    const before = (await open(B)).sums();
    expect((await open(A, B)).sums()).not.toEqual(before);
    expect((await open(B)).sums()).toEqual(before);
    expect((await open(B)).rows("Seina")).toEqual([0]);
  });
});

describe("a part twice in one model", () => {
  it("is one row in the same place, two in different places", async () => {
    const { rows } = await open(A);
    expect(rows("Palkki")).toEqual([0]);
    expect(rows("Kanava")).toEqual([0, 0]);
  });

  it("is the one of the smallest STEP id", async () => {
    const { copies } = await open(A);
    expect([...copies.of]).toEqual([[175, [183]]]);
  });
});

describe("a model opened twice", () => {
  it("counts as once", async () => {
    const once = await open("omv-sample");
    const twice = await open("omv-sample", "omv-sample");
    expect(twice.sums()).toEqual(once.sums());
    expect([twice.rooms, twice.elements]).toEqual([once.rooms, once.elements]);
    expect(twice.notes.map((n) => n.kind)).toEqual(["models"]);
    expect(noteOf(twice.notes, "models")).not.toHaveProperty("differ");
  });

  it("has an element twice only where nothing tells its place, and the user is told", async () => {
    const { m, rooms, elements, notes } = await open("omv-unplaced", "omv-unplaced");
    const twice = [...rooms.rows, ...elements.rows].filter((r) => slotOf(r.id) === 1).map((r) => r.id);
    const told = noteOf(notes, "unsure")?.ids ?? [];
    expect(twice.length).toBeGreaterThan(0);
    expect(told.filter((id) => slotOf(id) === 1).sort()).toEqual(twice.sort());
    expect(m.elements().length).toBeGreaterThan(twice.length);
  });
});

describe("what the user is told", () => {
  it("is nothing of a model without any of this", async () => {
    const { notes, copies } = await open("omv-sample");
    expect(notes).toEqual([]);
    expect(copies).toBe(NO_COPIES);
  });

  it("is one line a kind, with the parts it is about", async () => {
    const { notes, names } = await open(A, B);
    expect(notes.map(({ kind, count }) => [kind, count])).toEqual([
      ["models", 6],
      ["model", 1],
      ["apart", 6],
      ["unsure", 4],
      ["wholes", 1],
    ]);
    for (const n of notes) expect(new Set(n.ids).size).toBe(n.ids.length);
    expect(noteOf(notes, "models")).toMatchObject({ ids: expect.arrayContaining([108, 108 + ID_STRIDE]) });
    expect(noteOf(notes, "wholes")?.ids.map(names)).toEqual(["0:Lasiseina", "0:Lasi 1", "0:Lasi 2"]);
  });

  it("is how many of those counted once have other figures in the other model", async () => {
    // the wall's length and the room's area
    expect(noteOf((await open(A, B)).notes, "models")).toMatchObject({ differ: 2 });
    expect(noteOf((await open(A, A)).notes, "models")).not.toHaveProperty("differ");
  });

  it("is a whole and its parts in the same sum, which both stay in", async () => {
    const { elements, sums } = await open(A);
    expect(elements.rows.filter((r) => String(r.name).startsWith("Lasi")).map((r) => r.area)).toEqual([6, 3, 3]);
    expect(sums()[1].area).toBe(12);
  });
});

describe("findCopies", () => {
  it("takes places a millimetre apart as one wherever in the world they are, a further one never", async () => {
    const { data } = await load("omv-sample");
    const m = new ModelIndex(mergeIndexes([0, 1].map((i) => ({ data: offsetIndex(data, i), label: String(i) }))));
    const found = (off: number): number =>
      findCopies(m, (id) => {
        const x = 6_678_901 + expressIdOf(id) + (slotOf(id) ? off : 0);
        return [x, 0, 0, x + 1, 1, 1];
      }).counted.size;
    expect(found(0)).toBeGreaterThan(0);
    expect(found(0.001)).toBe(found(0));
    expect([found(0.0011), found(0.5), found(-5)]).toEqual([0, 0, 0]);
  });

  it("without any geometry leaves every row", async () => {
    const { data } = await load("omv-sample");
    const m = new ModelIndex(mergeIndexes([0, 1].map((i) => ({ data: offsetIndex(data, i), label: String(i) }))));
    const none = findCopies(m, () => null);
    expect(none.counted.size).toBe(0);
    expect(takeoffTables(m, L, none).map((d) => d.rows.length)).toEqual(takeoffTables(m, L).map((d) => d.rows.length));
  });
});
