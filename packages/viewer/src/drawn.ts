/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// Which of a merged mesh's triangles are drawn: the solid elements' first, then the see-through ones', the hidden ones'
// left out. Pure, no three.js: tested on its own.

/** How an element is drawn; null: not at all. */
export type How = "solid" | "faint" | null;

export interface Drawn<T> {
  /** The indexes to draw: the first `solid`, then `faint` more; what is after them is not drawn. */
  index: T;
  solid: number;
  faint: number;
}

/**
 * The indexes a mesh draws. They are its own (`ind`, as they are) while all of it is drawn alike; otherwise a copy, of
 * the same length, written into `copy` when there is one from before. With nothing to draw nothing is written.
 */
export function drawn<T extends Uint16Array | Uint32Array>(
  ind: T,
  parts: readonly { id: number; i0: number; in: number }[],
  how: (id: number) => How,
  copy: T | null = null,
): Drawn<T> {
  let solid = 0;
  let faint = 0;
  for (const p of parts) {
    const h = how(p.id);
    if (h === "solid") solid += p.in;
    else if (h) faint += p.in;
  }
  if (Math.max(solid, faint) === ind.length) return { index: ind, solid, faint };
  if (!solid && !faint) return { index: copy ?? ind, solid, faint };
  const index = copy ?? (ind.slice() as T);
  const at = { solid: 0, faint: solid };
  for (const p of parts) {
    const h = how(p.id);
    if (!h) continue;
    index.set(ind.subarray(p.i0, p.i0 + p.in), at[h]);
    at[h] += p.in;
  }
  return { index, solid, faint };
}
