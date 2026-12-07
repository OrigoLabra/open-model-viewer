/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The cut surfaces of a section: each solid element a plane goes through is filled there, darker than the element, with
// its outline. IFClite finds the outlines (@ifc-lite/drawing-2d: the triangles' lines in the plane, made into polygons
// with holes, a layered wall's layers apart); here they are gathered from the view's meshes, triangulated and drawn.
//
// A few milliseconds a frame at most: a small model's surfaces follow a plane as it moves; a large one's come when it
// rests, and so do those of geometry tiles, whose triangles are read again from the cache. Loaded with the first cut.
import { PolygonBuilder, SectionCutter } from "@ifc-lite/drawing-2d";
import * as THREE from "three/webgpu";
import { type CutMesh, type CutPlane, planeAxes, trianglesOn } from "./section-math.ts";

type Rgb = [number, number, number];

/** Part of an element, with its colour (linear). */
export interface CapPart extends CutMesh {
  rgb: Rgb;
}

/** What the caps need of the view's models. */
export interface CapModel {
  /** The elements drawn solid whose box the plane goes through. */
  crossed(p: CutPlane): number[];
  /** An element's opaque triangles that are here. */
  parts(id: number): CapPart[];
  /** The tiles the rest of them are in. */
  tiles(id: number): readonly object[];
  /** The opaque triangles of these elements in a tile, read again; null: the tile is gone. */
  load(tile: object, ids: ReadonlySet<number>): Promise<Map<number, CapPart[]> | null>;
  drawn(id: number): boolean;
  /** The colour of a selected element; null: it is not selected. */
  highlight(id: number): Rgb | null;
}

/** A cut surface of an element: its triangles and its outline (three numbers a point). */
interface Piece {
  triangles: Float32Array;
  edges: Float32Array;
  area: number;
  rgb: Rgb;
}

/** A plane's cut surfaces. */
interface Layer {
  plane: CutPlane;
  /** Where the plane was when its pieces were made: they are made anew when it moves. */
  normal: THREE.Vector3;
  at: number;
  pieces: Map<number, Piece[]>;
  /** The elements still to cut, and those in tiles, by tile; null: not looked for yet. */
  todo: number[] | null;
  tiles: Map<object, Set<number>>;
  /** The tiles are being read for the plane as it is. */
  reading: boolean;
  /** The models' state it shows (`Caps.version`). */
  shown: number;
  movedAt: number;
  /** How long its pieces took so far; more than a frame's share the last time: the plane's surfaces wait till it rests. */
  ms: number;
  slow: boolean;
  group: THREE.ClippingGroup;
  fill: THREE.Mesh;
  depth: THREE.Mesh;
  lines: THREE.LineSegments;
  /** Whose the triangles drawn are, in their order. */
  owners: { id: number; end: number }[];
}

/** A frame's share for cutting, and how long a plane has been still when it counts as resting. */
const BUDGET_MS = 8;
const REST_MS = 150;

/** Lines a surface is made of at most: the polygons' cost grows with their square. */
const MAX_LINES = 5000;

/** A cut surface's colour, of its element's. */
const SHADE = 0.42;

export class Caps {
  private layers = new Map<CutPlane, Layer>();
  /** Changes when what is drawn of the models, or how, changes. */
  private version = 1;
  private fillMaterial = new THREE.MeshBasicNodeMaterial({ vertexColors: true, depthWrite: false });
  private depthMaterial = new THREE.MeshBasicNodeMaterial({ colorWrite: false });
  private lineMaterial = new THREE.LineBasicNodeMaterial({ color: 0x1c2026, depthWrite: false });

  constructor(
    private scene: THREE.Scene,
    private model: CapModel,
    private redraw: () => void,
  ) {}

  /** The planes there are now (the same objects as they move). */
  set(planes: readonly CutPlane[]): void {
    for (const [p, l] of this.layers) if (!planes.includes(p)) this.drop(p, l);
    for (const p of planes) if (!this.layers.has(p)) this.layers.set(p, this.layer(p));
    // a plane's surfaces are cut by the others
    for (const [p, l] of this.layers) {
      l.group.clippingPlanes = planes.filter((q) => q !== p).map(() => new THREE.Plane());
      l.group.enabled = planes.length > 1;
    }
  }

  /** What is shown, see-through or selected changed. */
  refresh(): void {
    this.version++;
  }

  /** Models came or went. */
  reset(): void {
    this.version++;
    for (const l of this.layers.values()) this.start(l);
  }

  /** One frame's work, before it is drawn. */
  step(): void {
    const now = performance.now();
    const until = now + BUDGET_MS;
    for (const l of this.layers.values()) {
      const at = l.plane.normal.dot(l.plane.at);
      if (at !== l.at || !l.normal.equals(l.plane.normal)) {
        l.at = at;
        l.normal.copy(l.plane.normal);
        l.movedAt = now;
        l.fill.visible = l.depth.visible = l.lines.visible = false;
        this.start(l);
      }
      const resting = now - l.movedAt >= REST_MS;
      if (l.shown !== this.version && (resting || !l.slow)) this.work(l, until);
      if (resting && l.shown === this.version && l.tiles.size && !l.reading) void this.read(l);
      const others = [...this.layers.keys()].filter((p) => p !== l.plane);
      others.forEach((p, i) => {
        toClip(p, l.group.clippingPlanes[i]);
      });
    }
  }

  /** Whose cut surface is at a point of a plane; null for none. */
  at(p: CutPlane, point: THREE.Vector3): number | null {
    const l = this.layers.get(p);
    if (!l?.fill.visible) return null;
    const pos = l.fill.geometry.getAttribute("position").array;
    const [u, v] = planeAxes(p.normal);
    const x = point.dot(u);
    const y = point.dot(v);
    // the last one there is the one on top
    for (let o = l.owners.length - 1; o >= 0; o--) {
      for (let t = o ? l.owners[o - 1].end : 0; t < l.owners[o].end; t++)
        if (inTriangle(pos, t * 9, u, v, x, y)) return l.owners[o].id;
    }
    return null;
  }

  dispose(): void {
    for (const [p, l] of this.layers) this.drop(p, l);
    this.fillMaterial.dispose();
    this.depthMaterial.dispose();
    this.lineMaterial.dispose();
  }

  private layer(plane: CutPlane): Layer {
    const group = new THREE.ClippingGroup();
    const fill = new THREE.Mesh(new THREE.BufferGeometry(), this.fillMaterial);
    const lines = new THREE.LineSegments(new THREE.BufferGeometry(), this.lineMaterial);
    const depth = new THREE.Mesh(fill.geometry, this.depthMaterial);
    // after the models' opaque meshes: the surfaces in their own order, the outlines on them, and their depth last
    [fill, lines, depth].forEach((o, i) => {
      o.renderOrder = i + 1;
      o.frustumCulled = false;
      o.visible = false;
      group.add(o);
    });
    this.scene.add(group);
    return {
      plane,
      normal: new THREE.Vector3(),
      at: Number.NaN,
      pieces: new Map(),
      todo: null,
      tiles: new Map(),
      reading: false,
      shown: 0,
      movedAt: Number.NEGATIVE_INFINITY,
      ms: 0,
      slow: false,
      group,
      fill,
      depth,
      lines,
      owners: [],
    };
  }

  private drop(p: CutPlane, l: Layer): void {
    this.scene.remove(l.group);
    l.fill.geometry.dispose();
    l.lines.geometry.dispose();
    l.pieces = new Map(); // tiles being read for it are let go
    this.layers.delete(p);
  }

  /** A layer's pieces from the beginning. */
  private start(l: Layer): void {
    if (l.ms) l.slow = l.todo != null || l.ms > BUDGET_MS;
    l.ms = 0;
    l.pieces = new Map(); // a new map: tiles being read for the old one are let go
    l.todo = null;
    l.tiles.clear();
    l.reading = false;
    l.shown = 0;
  }

  /** Cuts elements until the time is up; with the last one, draws them. */
  private work(l: Layer, until: number): void {
    const t0 = performance.now();
    if (!l.todo) {
      l.todo = [];
      for (const id of this.model.crossed(l.plane)) {
        if (l.pieces.has(id)) continue;
        const tiles = this.model.tiles(id);
        for (const t of tiles) {
          let ids = l.tiles.get(t);
          if (!ids) l.tiles.set(t, (ids = new Set()));
          ids.add(id);
        }
        if (!tiles.length) l.todo.push(id);
      }
    }
    const cut = cutter(l.plane);
    for (let id = l.todo.pop(); id != null; id = l.todo.pop()) {
      l.pieces.set(id, cut(this.model.parts(id)));
      if (performance.now() > until && l.todo.length) {
        l.ms += performance.now() - t0;
        return;
      }
    }
    l.todo = null;
    l.shown = this.version;
    this.draw(l);
    l.ms += performance.now() - t0;
  }

  /** Reads the tiles a layer's elements are in, one at a time, and draws the elements when the last one is in. */
  private async read(l: Layer): Promise<void> {
    const pieces = l.pieces;
    l.reading = true;
    const cut = cutter(l.plane);
    for (const [tile, ids] of [...l.tiles]) {
      const want = new Set(ids);
      const found = await this.model.load(tile, want).catch((e) => {
        console.warn(`open-model-viewer: a geometry tile could not be read for the section (${e})`);
        return null;
      });
      if (l.pieces !== pieces) return; // the plane moved on, or is gone
      // an element in several tiles: a piece of each
      for (const id of want) {
        pieces.set(id, [...(pieces.get(id) ?? []), ...cut(found?.get(id) ?? [])]);
        ids.delete(id);
      }
      if (!ids.size) l.tiles.delete(tile);
    }
    l.reading = false;
    this.draw(l);
  }

  /** Draws a layer's pieces: the large ones first, what is inside them on top. */
  private draw(l: Layer): void {
    const all: { id: number; piece: Piece }[] = [];
    for (const [id, pieces] of l.pieces) if (this.model.drawn(id)) for (const piece of pieces) all.push({ id, piece });
    all.sort((a, b) => b.piece.area - a.piece.area);
    const n = all.reduce((s, { piece }) => s + piece.triangles.length, 0);
    const m = all.reduce((s, { piece }) => s + piece.edges.length, 0);
    const position = new Float32Array(n);
    const color = new Float32Array(n);
    const edges = new Float32Array(m);
    l.owners = [];
    let i = 0;
    let j = 0;
    for (const { id, piece } of all) {
      position.set(piece.triangles, i);
      const [r, g, b] = this.model.highlight(id) ?? piece.rgb.map((x) => x * SHADE);
      for (const end = i + piece.triangles.length; i < end; i += 3) {
        color[i] = r;
        color[i + 1] = g;
        color[i + 2] = b;
      }
      l.owners.push({ id, end: i / 9 });
      edges.set(piece.edges, j);
      j += piece.edges.length;
    }
    l.fill.geometry.dispose();
    l.lines.geometry.dispose();
    l.fill.geometry = l.depth.geometry = geometry({ position, color });
    l.lines.geometry = geometry({ position: edges });
    l.fill.visible = l.depth.visible = n > 0;
    l.lines.visible = m > 0;
    this.redraw();
  }
}

/** three's plane for a cut: it keeps the side its own normal points to. */
export function toClip(p: CutPlane, out: THREE.Plane): THREE.Plane {
  out.normal.copy(p.normal).negate();
  out.constant = p.normal.dot(p.at);
  return out;
}

function geometry(attributes: Record<string, Float32Array>): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  for (const [name, array] of Object.entries(attributes)) g.setAttribute(name, new THREE.BufferAttribute(array, 3));
  return g;
}

/** Cuts an element's parts with a plane. */
export function cutter(p: CutPlane): (parts: readonly CapPart[]) => Piece[] {
  const [u, v] = planeAxes(p.normal);
  const xyz = (w: THREE.Vector3) => ({ x: w.x, y: w.y, z: w.z });
  const section = new SectionCutter({
    axis: "y", // not used with a plane of its own
    position: 0,
    flipped: false,
    customPlane: {
      normal: xyz(p.normal),
      distance: p.normal.dot(p.at),
      origin: xyz(p.at),
      tangent: xyz(u),
      bitangent: xyz(v),
    },
  });
  const builder = new PolygonBuilder();
  return (parts) => {
    const meshes = parts.flatMap((part) => {
      const positions = trianglesOn(p, part);
      if (!positions.length) return [];
      const color: [number, number, number, number] = [...part.rgb, 1];
      const indices = Uint32Array.from({ length: positions.length / 3 }, (_, k) => k);
      return [{ expressId: 1, positions, normals: positions, indices, color }];
    });
    if (!meshes.length || meshes.reduce((s, m) => s + m.indices.length / 3, 0) > MAX_LINES) return [];
    const { polygons, segments } = section.cutMeshes(meshes);
    // of several layers: the whole first, so nothing between them is left open
    return [...builder.buildBasePolygons(segments), ...polygons].map((found) => {
      const [r, g, b] = found.color ?? found.sourceColor ?? meshes[0].color;
      const { outer, holes } = found.polygon;
      return piece([outer, ...holes], p, u, v, [r, g, b]);
    });
  };
}

type Point = { x: number; y: number };

/** A polygon (its outline, then its holes; in the plane's own axes from its handle) as a piece. */
function piece(rings: Point[][], p: CutPlane, u: THREE.Vector3, v: THREE.Vector3, rgb: Rgb): Piece {
  const flat = rings.map((ring) => ring.map((q) => new THREE.Vector2(q.x, q.y)));
  const points = flat.flat();
  const faces = THREE.ShapeUtils.triangulateShape(flat[0], flat.slice(1));
  const triangles = new Float32Array(faces.length * 9);
  const lift = (q: Point, out: Float32Array, at: number) => {
    out[at] = p.at.x + u.x * q.x + v.x * q.y;
    out[at + 1] = p.at.y + u.y * q.x + v.y * q.y;
    out[at + 2] = p.at.z + u.z * q.x + v.z * q.y;
  };
  faces.flat().forEach((k, n) => {
    lift(points[k], triangles, n * 3);
  });
  const edges = new Float32Array(points.length * 6);
  let e = 0;
  for (const ring of flat)
    ring.forEach((q, k) => {
      lift(q, edges, e);
      lift(ring[(k + 1) % ring.length], edges, e + 3);
      e += 6;
    });
  const area = flat.reduce((s, ring, k) => s + Math.abs(THREE.ShapeUtils.area(ring)) * (k ? -1 : 1), 0);
  return { triangles, edges, area, rgb };
}

/** Whether (x, y) along u and v is in the triangle at `i` of a position array. */
function inTriangle(pos: ArrayLike<number>, i: number, u: THREE.Vector3, v: THREE.Vector3, x: number, y: number) {
  const px = (k: number) => pos[i + k] * u.x + pos[i + k + 1] * u.y + pos[i + k + 2] * u.z - x;
  const py = (k: number) => pos[i + k] * v.x + pos[i + k + 1] * v.y + pos[i + k + 2] * v.z - y;
  const side = (a: number, b: number) => px(a) * py(b) - px(b) * py(a);
  const s = side(0, 3);
  const t = side(3, 6);
  const w = side(6, 0);
  return (s >= 0 && t >= 0 && w >= 0) || (s <= 0 && t <= 0 && w <= 0);
}
