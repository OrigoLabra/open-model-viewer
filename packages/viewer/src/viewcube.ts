/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The view cube in the 3D view's corner: a CSS 3D box of buttons, not a second WebGL/WebGPU scene, so it costs no draw
// call and turning it is one style write per frame the view draws anyway. Each face is a 3 × 3 grid: the middle is the
// face, the sides are the cube's edges and the corners its corners – 26 directions to look from. The same edge reached
// from either of its faces is the same direction (one key, lit together on hover).
//
// The world here is the view's: Y up, +Z front (south), +X right (east), as IFC models arrive (Z up turned to Y up).
import { Matrix4, type Quaternion, Vector3 } from "three";

export type CubeFace = "top" | "bottom" | "front" | "back" | "left" | "right";
export type Dir = readonly [number, number, number];

/** Each face's outward normal and, seen from outside, its right and up; `css` places it on a cube of half-size h. */
export const FACES: Record<CubeFace, { n: Dir; right: Dir; up: Dir; css: (h: number) => string }> = {
  front: { n: [0, 0, 1], right: [1, 0, 0], up: [0, 1, 0], css: (h) => `translateZ(${h}px)` },
  back: { n: [0, 0, -1], right: [-1, 0, 0], up: [0, 1, 0], css: (h) => `translateZ(${-h}px) rotateY(180deg)` },
  right: { n: [1, 0, 0], right: [0, 0, -1], up: [0, 1, 0], css: (h) => `translateX(${h}px) rotateY(90deg)` },
  left: { n: [-1, 0, 0], right: [0, 0, 1], up: [0, 1, 0], css: (h) => `translateX(${-h}px) rotateY(-90deg)` },
  // seen from above, north (−Z) is up; from below, south
  top: { n: [0, 1, 0], right: [1, 0, 0], up: [0, 0, -1], css: (h) => `translateY(${-h}px) rotateX(90deg)` },
  bottom: { n: [0, -1, 0], right: [1, 0, 0], up: [0, 0, 1], css: (h) => `translateY(${h}px) rotateX(-90deg)` },
};

export const CUBE_FACES = Object.keys(FACES) as CubeFace[];

export interface CubeZone {
  /** The same for every cell, on any face, that looks from the same direction. */
  key: string;
  dir: Dir;
  kind: "face" | "edge" | "corner";
  /** The cell on its face: column −1…1 left to right, row −1…1 top to bottom. */
  col: number;
  row: number;
}

export const dirKey = (d: Dir) => `${d[0] + 0},${d[1] + 0},${d[2] + 0}`; // + 0: −0 and 0 are one key

/** The nine cells of a face, row by row from the top left. */
export function zonesOf(face: CubeFace): CubeZone[] {
  const { n, right, up } = FACES[face];
  const out: CubeZone[] = [];
  for (const row of [-1, 0, 1])
    for (const col of [-1, 0, 1]) {
      const dir = [0, 1, 2].map((i) => n[i] + col * right[i] - row * up[i]) as unknown as Dir;
      const axes = Math.abs(dir[0]) + Math.abs(dir[1]) + Math.abs(dir[2]);
      out.push({ key: dirKey(dir), dir, kind: axes === 1 ? "face" : axes === 2 ? "edge" : "corner", col, row });
    }
  return out;
}

/** The one to three faces a direction looks at (for a zone's name), in cube order. */
export function facesOf(d: Dir): CubeFace[] {
  return CUBE_FACES.filter((f) => FACES[f].n[0] * d[0] + FACES[f].n[1] * d[1] + FACES[f].n[2] * d[2] > 0);
}

/**
 * Where the camera goes for a zone, as a unit vector from the target. Straight above or below is tipped a hair to the
 * south: the camera cannot look along its own up axis, and that keeps north at the top of a plan view.
 */
export function viewDirection(d: Dir): Vector3 {
  const v = new Vector3(d[0], d[1], d[2]).normalize();
  if (v.x === 0 && v.z === 0) v.z = 1e-3;
  return v.normalize();
}

const _m = new Matrix4();

/**
 * The cube's CSS transform for the camera's orientation: the view's rotation (the camera's inverse), with Y flipped on
 * both sides because CSS has Y down. The cube then shows the model's sides as the camera sees them.
 */
export function cubeMatrix(q: Quaternion): string {
  _m.makeRotationFromQuaternion(q).transpose(); // a rotation's inverse is its transpose
  const e = _m.elements;
  // S·M·S with S = diag(1, −1, 1): negate where exactly one of row and column is Y
  const out = e.map((v, k) => {
    const row = k % 4;
    const col = (k / 4) | 0;
    const flip = (row === 1) !== (col === 1);
    const x = flip ? -v : v;
    return Math.abs(x) < 1e-9 ? 0 : Number(x.toFixed(6));
  });
  return `matrix3d(${out.join(",")})`;
}

/** The cube's words: a name per face (the zones are named after the faces they touch) and the cube's own. */
export type CubeLabels = Record<CubeFace, string> & { cube: string };

const DEFAULT_LABELS: CubeLabels = {
  top: "Top",
  bottom: "Bottom",
  front: "Front",
  back: "Back",
  left: "Left",
  right: "Right",
  cube: "View cube",
};

/** Edge length of the cube and width of its edge and corner bands, in CSS pixels. */
const SIZE = 64;
const BAND = 14;

/**
 * The view cube's buttons. `onPick` gets the direction of the face, edge or corner clicked. Colours come from the page's
 * stylesheet (classes `viewcube`, `viewcube-face`, `viewcube-zone`, `lit`); only the 3D layout is set here.
 */
export class ViewCube {
  readonly el: HTMLDivElement;
  private body: HTMLDivElement;
  private zones: { button: HTMLButtonElement; zone: CubeZone; face: CubeFace }[] = [];
  private labels: CubeLabels = { ...DEFAULT_LABELS };
  private last = "";

  constructor(
    parent: HTMLElement,
    private onPick: (dir: Dir) => void,
  ) {
    const doc = parent.ownerDocument;
    this.el = doc.createElement("div");
    this.el.className = "viewcube";
    this.el.dataset.testid = "viewcube";
    this.el.setAttribute("role", "group");
    Object.assign(this.el.style, { width: `${SIZE}px`, height: `${SIZE}px`, perspective: `${SIZE * 4}px` });
    this.body = doc.createElement("div");
    this.body.className = "viewcube-body";
    Object.assign(this.body.style, {
      position: "relative",
      width: "100%",
      height: "100%",
      transformStyle: "preserve-3d",
    });
    this.el.appendChild(this.body);
    for (const face of CUBE_FACES) {
      const f = doc.createElement("div");
      f.className = "viewcube-face";
      f.dataset.face = face;
      Object.assign(f.style, {
        position: "absolute",
        inset: "0",
        display: "grid",
        gridTemplate: `${BAND}px 1fr ${BAND}px / ${BAND}px 1fr ${BAND}px`,
        transform: FACES[face].css(SIZE / 2),
        backfaceVisibility: "hidden",
      });
      for (const zone of zonesOf(face)) {
        const b = doc.createElement("button");
        b.type = "button";
        b.className = "viewcube-zone";
        b.dataset.dir = zone.key;
        b.dataset.kind = zone.kind;
        // the face's button spans the face; the edges and corners lie on top of it in the outer band
        if (zone.kind === "face") b.style.gridArea = "1 / 1 / -1 / -1";
        else {
          Object.assign(b.style, { gridColumn: String(zone.col + 2), gridRow: String(zone.row + 2), zIndex: "1" });
          b.tabIndex = -1; // the keyboard gets the six faces; twenty more stops would bury them
        }
        f.appendChild(b);
        this.zones.push({ button: b, zone, face });
      }
      this.body.appendChild(f);
    }
    this.el.addEventListener("click", this.click);
    this.el.addEventListener("pointerover", this.hover);
    this.el.addEventListener("pointerleave", this.unhover);
    this.setLabels({});
    parent.appendChild(this.el);
  }

  private click = (e: MouseEvent) => {
    const b = (e.target as Element).closest<HTMLElement>("[data-dir]");
    if (!b?.dataset.dir) return;
    this.onPick(b.dataset.dir.split(",").map(Number) as unknown as Dir);
  };

  /** Lights the zone under the pointer and its twins on the neighbouring faces. */
  private hover = (e: PointerEvent) => {
    const key = (e.target as Element).closest<HTMLElement>("[data-dir]")?.dataset.dir ?? "";
    for (const { button, zone } of this.zones) button.classList.toggle("lit", zone.key === key);
  };

  private unhover = () => {
    for (const { button } of this.zones) button.classList.remove("lit");
  };

  /** The words, in the interface's language. */
  setLabels(labels: Partial<CubeLabels>): void {
    Object.assign(this.labels, labels);
    this.el.setAttribute("aria-label", this.labels.cube);
    for (const { button, zone, face } of this.zones) {
      const name = facesOf(zone.dir)
        .map((f) => this.labels[f])
        .join(" / ");
      button.setAttribute("aria-label", name);
      if (zone.kind === "face") button.textContent = this.labels[face];
    }
  }

  /** Turns the cube with the camera; a no-op while the camera has not turned. */
  orient(q: Quaternion): void {
    const m = cubeMatrix(q);
    if (m === this.last) return;
    this.last = m;
    this.body.style.transform = m;
  }

  dispose(): void {
    this.el.remove();
  }
}
