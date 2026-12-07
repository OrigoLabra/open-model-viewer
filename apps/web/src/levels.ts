/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The heights the storeys are cut at.

/** A storey and the height it is cut at, in metres from IFC's zero. */
export interface Level {
  key: string;
  cut: number;
}

/** The height above its floor a storey is cut at, as IFClite does: above the window sills, below the door heads. */
const ABOVE_FLOOR = 1.2;
/** Floors nearer than this are parts of one (a structural model's floor is a little below the architect's). */
const APART = 0.5;

/**
 * The storeys' cuts, in their order. A storey's floor is its elevation, if that is where its elements are: it is not
 * when the building is placed higher than its own zero, or the file gives every storey the same. Then the floor is
 * found from the elements: a quarter of them start below it or on it. A low storey is cut half way to the next.
 */
export function storeyLevels(
  storeys: readonly { key: string; ids: readonly number[] }[],
  elevation: (id: number) => number | null,
  heights: (id: number) => readonly [low: number, high: number] | null,
): Level[] {
  const floors: { key: string; floor: number }[] = [];
  for (const { key, ids } of storeys) {
    if (!key) continue;
    const found = ids.flatMap((id) => {
      const h = heights(id);
      return h ? [{ low: h[0], middle: (h[0] + h[1]) / 2, floor: elevation(id) }] : [];
    });
    if (!found.length) continue;
    const there = found.filter((x) => x.floor != null && x.middle > x.floor - 1 && x.middle < x.floor + 5);
    const lows = found.map((x) => x.low).sort((a, b) => a - b);
    const floor =
      there.length * 2 >= found.length
        ? Math.min(...there.map((x) => x.floor ?? 0))
        : lows[Math.floor(lows.length / 4)];
    floors.push({ key, floor });
  }
  return floors.map(({ key, floor }) => {
    const next = Math.min(...floors.map((f) => f.floor).filter((f) => f > floor + APART));
    return { key, cut: floor + Math.min(ABOVE_FLOOR, (next - floor) / 2) };
  });
}
