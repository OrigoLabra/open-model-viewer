/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The 3D view: three.js on WebGPU, or on WebGL 2 where WebGPU is missing (three's WebGPURenderer falls back by
// itself), so models open without WebGPU and even without a GPU (software WebGL).
//
// Meshes arrive in batches while a model is still being meshed. Every batch becomes merged meshes per transparency
// (vertex colours, double-sided: IFC's triangle winding is unreliable), and each element knows its triangles' range
// there, so a pick tests only the triangles of the elements whose box the ray meets. Selection recolours an element's
// vertices; hiding leaves its triangles out of the indexes drawn (a copy of them, kept only for meshes that have hidden
// elements). The scene is drawn only when something changed – an idle view costs no GPU time.
//
// See-through elements (`setSeeThrough`) are drawn faint and the ray passes them. Only a mesh that has some gets a
// faint twin, so the normal view costs nothing: the twin shares the mesh's geometry – a merged mesh's indexes are put
// solid ones first, then the faint ones, and each of the two draws its share; an instanced mesh's twin has matrices of
// its own; a tile's twin finds its parts in the colour table. The faint ones are drawn after the solid ones, as glass
// is: what is behind one shows through it as much as the slider says, solid or not. Each twin has a child that draws
// only the faint ones' depth, before any of them is coloured, so a pixel blends only the nearest faint surface: the
// look does not depend on which mesh happens to be drawn first (an outer wall's far side over its near one).
//
// Repeated geometry (IFClite gives a batch's repeated elements once, with each occurrence's place) is drawn instanced:
// a template is uploaded once – found again by its contents when a later batch brings it too – and one instanced mesh
// per template and transparency draws its occurrences. Selection rewrites an occurrence's instance colour; hiding
// collapses its matrix; the ray tries the template's triangles placed by the occurrence's matrix.
//
// Memory decides how large a model a machine opens. A vertex costs 20 bytes on the GPU (normals and colours a byte
// per component, attributes.ts) and an index 2 (merged meshes of at most 65 536 vertices); the page keeps only what
// the ray and hiding need – positions and indexes, 12 and 2 bytes – and lets the normals and colours go once the
// GPU has them.
//
// Several models can be open together. Each has a slot, and its elements' ids are slot × ID_STRIDE + express id (see
// @open-model-viewer/core federation). Every vertex is stored relative to the first mesh's origin: float32 stays
// precise however far from IFC's origin the models are.
//
// The camera turns about the point under the pointer and zooms toward the point under the cursor. Both find that point
// with one ray, cast on press and at the start of a wheel gesture (never per move): the elements' boxes cull, then only
// the triangles of the boxes the ray meets are tried. The view cube in the corner is CSS, not a second scene.
//
// A section cut (section.ts) takes away part of what is drawn: the meshes are in its group, and the ray starts and ends
// where its planes do.
//
// The desktop app's large models come as geometry tiles (tile-format.ts): the GPU's own layout – positions as u16
// fractions of the tile's cube with the vertex's part in the fourth component, normals in 4 bytes, 12 bytes a vertex –
// uploaded as they come, one draw per tile and transparency. The parts' colours are a small table (a texture, 4 bytes a
// part) the vertex shader looks its part up in: selection writes the part's colour there, hiding its alpha (a hidden
// part's vertices collapse). Once the GPU has a tile the page lets its bytes go: the ray tries the element boxes here
// and the triangles in Rust, on the tiles on disk (`TileSource.pick`), and a tile is read again when the GPU drops it.
//
// The GPU can drop the view's context: WebKit (the desktop app's webview) does when a reply from its GPU process times
// out, as it does under heavy memory pressure while a large model's index is read. three.js never draws again after
// that, so the view makes a new renderer on a new canvas and uploads the meshes anew: their positions and indexes are
// still here, their colours are made again from the elements' and their normals from the triangles (see `restore`).
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import * as THREE from "three/webgpu";
import { packNormal, srgb8, vertexNormals } from "./attributes.ts";
import { pivotShift, type RayHit, raycastElements, wheelPixels, wheelScale, zoomStep } from "./camera.ts";
import { type Culling, type CullTile, cullingFrom, planCull, type SizeOrder, sizeOrder } from "./cull.ts";
import {
  type ChunkBytes,
  chunkBytes,
  DEFAULT_VARIANT,
  frameCounts,
  type GpuInfo,
  gpuKind,
  type HeldArrays,
  type ViewerVariant,
} from "./debug.ts";
import { drawn } from "./drawn.ts";
import { Measure } from "./measure.ts";
import { Section } from "./section.ts";
import type { CapModel, CapPart } from "./section-caps.ts";
import { type CutMesh, crosses } from "./section-math.ts";
import { decodeTile } from "./tile-format.ts";
import { type CubeLabels, type Dir, ViewCube, viewDirection } from "./viewcube.ts";

/** Express ids per model: the same stride as @open-model-viewer/core's ID_STRIDE. */
const ID_STRIDE = 2 ** 28;

/** One mesh of an element as IFClite gives it (metres, Y up): world position = origin + position. */
export interface MeshInput {
  expressId: number;
  ifcType?: string;
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  /** RGBA, 0–1. */
  color: [number, number, number, number] | number[];
  origin?: [number, number, number] | number[];
}

/**
 * A geometry repeated in a model (metres, Y up): its triangles once, and where each occurrence is. A point of the
 * template is origin + position; the occurrence's point is `transform` applied to it.
 */
export interface InstancedInput {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  origin: [number, number, number] | number[];
  occurrences: readonly {
    expressId: number;
    /** RGBA, 0–1. */
    color: [number, number, number, number] | number[];
    /** Row-major 3 × 4 (the first three rows of a 4 × 4 do): the template's points to this occurrence's. */
    transform: ArrayLike<number>;
  }[];
}

/** A ray in a model's frame (metres, Y up), its direction unit length. */
export interface TileRay {
  origin: [number, number, number];
  dir: [number, number, number];
}

/** Where a model's geometry tiles come from (the desktop app's cache): the view keeps no copy once the GPU has one. */
export interface TileSource {
  /** The model's frame (metres, Y up): the tiles' positions are relative to it. */
  origin: readonly number[];
  /** Tile `index` again (the GPU dropped the view: it is uploaded anew). */
  load(index: number): Promise<ArrayBuffer>;
  /**
   * The nearest triangle the ray meets farther than `near`, of the candidates (elements: their box's distance along
   * the ray and their parts as [tile, part]), nearest box first, and its normal (unit, either way); null for none.
   */
  pick(
    ray: TileRay,
    candidates: { boxDistance: number; parts: [number, number][] }[],
    near: number,
  ): Promise<{ candidate: number; distance: number; normal: [number, number, number] } | null>;
}

export interface ViewerOptions {
  /** Colour of selected elements. */
  highlight?: THREE.ColorRepresentation;
  /** IFC classes set aside when they arrive (spaces cover the rooms' contents; see `setAside`). Upper or schema case. */
  hiddenClasses?: string[];
  /** How opaque see-through elements are, 0–1. */
  seeThroughOpacity?: number;
  /** WebGL 2 even where WebGPU is available. */
  forceWebGL?: boolean;
  /** How much of a geometry tile is drawn (cull.ts); what is not given keeps its default (`CULLING_DEFAULTS`). */
  culling?: Partial<Culling>;
  /** Drawing variants for measurements only (see debug.ts); without it the view draws as it always does. */
  debug?: ViewerDebug;
}

/** What the view's clicks go to while a tool is on, instead of selecting. */
export interface ViewTool {
  /** A click: the face under the pointer, or null. */
  click(hit: RayHit | null): void;
  /** The pointer moves with no button down: the face under it, or null (also when it leaves). */
  hover(hit: RayHit | null): void;
}

/** Benchmarks' variants of the view. */
export interface ViewerDebug {
  variant: ViewerVariant;
  /** Makes the classic renderer (`variant.renderer` "classic"): THREE.WebGLRenderer, given by the caller so the
   *  view's own bundle does not carry it. It must offer `init()` and `backend` like WebGPURenderer. */
  classicRenderer?: (opts: { antialias: boolean; alpha: boolean }) => THREE.WebGPURenderer;
}

/** What one frame and the view's arrays cost (benchmarks). */
export interface ViewerDebugStats {
  /** Merged meshes, a geometry tile's meshes included. */
  chunks: number;
  elements: number;
  vertices: number;
  triangles: number;
  /** Typed arrays the view keeps in JS for its meshes (the GPU holds its own copy). */
  jsBytes: ChunkBytes;
  /** Repeated geometries uploaded once, and their occurrences. */
  templates: number;
  instances: number;
  /** Bookkeeping per element and per merged mesh: element parts and triangle ranges. */
  records: { parts: number; ranges: number };
  /** The last frame drawn. */
  drawCalls: number;
  frameTriangles: number;
  pixelRatio: number;
  /** The canvas in device pixels. */
  canvas: [number, number];
  /** The geometry tiles' culling the last frame: the pixel size it left out below, and the triangles it kept. */
  cull: { px: number; triangles: number };
}

/**
 * A merged mesh: one batch of one model, one transparency. Its positions and indexes stay here (the ray needs them);
 * its normals and colours only until the GPU has them (see `release`).
 */
interface Chunk {
  slot: number;
  mesh: THREE.Mesh;
  /** Draws its see-through elements (null: it has none). */
  ghost: THREE.Mesh | null;
  material: THREE.Material;
  /** Its indexes and positions (for the ray). The geometry draws these indexes, or a copy without the hidden elements
   *  and with the see-through ones last (drawn.ts). */
  ind: Uint16Array | Uint32Array;
  pos: Float32Array;
  /** Its normals and colours while the GPU does not have them yet; null after. */
  nor: Int8Array | null;
  col: Uint8Array | null;
  /** Its elements' shares, in vertex order. */
  parts: Part[];
  /** Triangle ranges by element, in triangle order. */
  ranges: { id: number; start: number; count: number }[];
}

/** Vertices a merged mesh takes at most where it can: its indexes then fit in 16 bits (half the bytes of 32). */
const MESH_VERTICES = 65536;

/** An element's share of a chunk: its vertices and its indexes there. */
interface Part {
  id: number;
  chunk: Chunk;
  v0: number;
  vn: number;
  i0: number;
  in: number;
  /** Its own colour as stored (sRGB bytes, see `srgb8`). */
  rgb: [number, number, number];
}

/**
 * A repeated geometry of a model, uploaded once: positions relative to the base, as the merged meshes' (the ray reads
 * them). The same template coming again in a later batch is found by its contents and used again.
 */
interface Template {
  slot: number;
  /** The origin it came with (with `pos` and `ind`, tells a hash collision from the same geometry). */
  origin: [number, number, number];
  pos: Float32Array;
  ind: Uint16Array | Uint32Array;
  geom: THREE.BufferGeometry;
  box: THREE.Box3;
  /** Its occurrences: one instanced mesh per transparency. */
  groups: Map<number, InstGroup>;
}

/** A template's occurrences of one transparency: one draw. */
interface InstGroup {
  template: Template;
  alpha: number;
  /** Null until its first write; made anew (larger) when its occurrences outgrow it. */
  mesh: THREE.InstancedMesh | null;
  /** Draws its see-through occurrences (null: it has none). */
  ghost: THREE.InstancedMesh | null;
  /** In instance order. */
  parts: InstPart[];
  box: THREE.Box3;
}

/** An element's occurrence of a template. */
interface InstPart {
  id: number;
  group: InstGroup;
  index: number;
  template: Template;
  /** Where it is: three's column-major Matrix4 elements, relative to the base. */
  matrix: Float32Array;
  /** Its own colour, linear (instance colours are floats, not the merged meshes' sRGB bytes). */
  rgb: [number, number, number];
}

/** A geometry tile in the view: one mesh per transparency, and its parts' colour table. */
interface TileMesh {
  slot: number;
  index: number;
  source: TileSource;
  meshes: THREE.Mesh[];
  /** The same geometries drawing the see-through parts (empty: it has none). */
  ghosts: THREE.Mesh[];
  /** The parts' colours as drawn (sRGB bytes; alpha 255 shown, TEXEL_FAINT see-through, 0 hidden), TABLE_WIDTH a row. */
  table: THREE.DataTexture;
  texels: Uint8Array;
  /** Each part's element and own colour (sRGB bytes, 3 a part). */
  ids: number[];
  rgb: Uint8Array;
  /** Its meshes' arrays are here (not yet on the GPU, or read again after the GPU dropped the view). */
  loaded: boolean;
  /** Being read again: not drawn until it is here. */
  waiting: boolean;
  /** Its meshes' elements by size (largest first), for leaving out what is too small to see (cull.ts). */
  orders: SizeOrder[];
  /** Its box in the view's frame. */
  box: THREE.Box3;
}

/** An element's part in a tile. */
interface TilePartRef {
  tile: TileMesh;
  part: number;
}

interface Element {
  parts: Part[];
  placed: InstPart[];
  tiles: TilePartRef[];
  box: THREE.Box3;
}

/** Parts a row of a tile's colour table. */
const TABLE_WIDTH = 256;
/** A u16 position's fraction (normalized on the GPU) back to the tile's quantum. */
const U16 = 65535;

/** A hidden occurrence: every point of it at one place, so it draws nothing. */
const COLLAPSED = new Float32Array(16);
COLLAPSED[15] = 1;

/** Why the option's `hiddenClasses` are set aside (`setAside`). */
const CLASS = "class";
/** Why geometry no element owns is set aside for good (`leaveOut`). */
const OUT = "out";

/** The see-through elements' material, in the place of a transparency. */
const FAINT = -1;
/** The see-through elements' depth only (the twins' children), in the place of a transparency. */
const FAINT_DEPTH = -2;
const FAINT_OPACITY = 0.1;
/** Draw order of the see-through twins' depth and then of their colour: after every solid and glass-like mesh. */
const DEPTH_ORDER = 1;
const FAINT_ORDER = 2;
/** A see-through part's alpha in its tile's colour table: the tiles' own material draws the ones above a half. */
const TEXEL_FAINT = 64;

/**
 * OrbitControls turning about a pivot instead of its target: after each update the turn it made is moved onto the
 * pivot (camera and target shifted together), so touch and the angle limits stay OrbitControls' own.
 */
class Controls extends OrbitControls {
  /** The point turned about, or null for the target. */
  pivot: THREE.Vector3 | null = null;
  private q0 = new THREE.Quaternion();
  private t0 = new THREE.Vector3();
  private shift = new THREE.Vector3();

  override update(deltaTime?: number | null): boolean {
    // (OrbitControls' constructor calls update before this class's fields exist)
    if (!this.pivot) return super.update(deltaTime);
    this.q0.copy(this.object.quaternion);
    this.t0.copy(this.target);
    const changed = super.update(deltaTime);
    pivotShift(this.pivot, this.t0, this.q0, this.object.quaternion, this.shift);
    this.object.position.add(this.shift);
    this.target.add(this.shift);
    return changed;
  }
}

/** A camera glide (the view cube's): from one target, direction and distance to another. */
interface Glide {
  t0: number;
  target: [THREE.Vector3, THREE.Vector3];
  dir: THREE.Vector3;
  turn: THREE.Quaternion;
  dist: [number, number];
}

const GLIDE_MS = 450;

/** Ease in and out, 0…1. */
const ease = (s: number) => (s < 0.5 ? 4 * s * s * s : 1 - (-2 * s + 2) ** 3 / 2);

const reducedMotion = () => !!matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** How far inside the view a point that is kept in it comes, in pixels. */
const KEEP_PX = 60;

/** How long the pointer is still before a tool is told what is under it, where the ray is tried on the tiles on disk. */
const HOVER_REST_MS = 60;

/** The first wait before another try when a new renderer cannot start either (doubled on every failure). */
const RETRY_MS = 1000;

/** What three's backends hold of the GPU (WebGPU: the device; its `lost` settles when the device goes away). */
interface GpuBackend {
  isWebGPUBackend?: boolean;
  device?: {
    lost: Promise<{ reason?: string; message?: string }>;
    queue: { writeBuffer(buffer: unknown, offset: number, data: Uint8Array): void };
  };
  /** WebGL 2 (the fallback). */
  gl?: WebGL2RenderingContext;
  /** three's data of an object: an attribute's GPU buffer once it is made (WebGL `bufferGPU`, WebGPU `buffer`). */
  get(o: object): { bufferGPU?: WebGLBuffer; buffer?: unknown };
}

/** What is left of an array the GPU has: its type (three's vertex formats read it), no data. */
const NO_NORMALS = new Int8Array(0);
const NO_COLOURS = new Uint8Array(0);
const NO_U16 = new Uint16Array(0);

const _box = new THREE.Box3();
const _m4 = new THREE.Matrix4();
const _hit = new THREE.Vector3();
/** A 32-bit coordinate below this (metres) is good to half a millimetre. */
const EXACT = 8192;

export class Viewer {
  /** The renderer and its canvas: made anew when the GPU drops the view's context (see `restored`). */
  renderer: THREE.WebGPURenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(45, 1, 0.05, 5000);
  readonly controls: Controls;
  /** The view cube in the view's top right corner. */
  readonly viewCube: ViewCube;
  /** The section cut. */
  readonly section: Section;
  /** Measuring between two points. */
  readonly measure: Measure;
  /** Resolves when the renderer is ready (and its backend known). */
  readonly ready: Promise<void>;
  private elements = new Map<number, Element>();
  private chunks: Chunk[] = [];
  /** Not drawn: the elements hidden, and those set aside, by why they are. */
  private hidden = new Set<number>();
  private aside = new Map<string, Set<number>>();
  /** Drawn faint, and not picked. */
  private faint = new Set<number>();
  private faintOpacity: number;
  private hiddenClasses: Set<string>;
  /** The elements known to be of the option's `hiddenClasses`. */
  readonly ofHiddenClasses = new Set<number>();
  /** Whether elements of the option's `hiddenClasses` are set aside as they arrive. */
  asideNew = true;
  /** Whether elements are see-through as they arrive. */
  seeThroughNew = false;
  private selected: number[] = [];
  private selectedSet = new Set<number>();
  /** One material per transparency, shared by the merged meshes; and one for the instanced meshes. */
  private materials = new Map<number, THREE.Material>();
  private instMaterials = new Map<number, THREE.Material>();
  /** Repeated geometries, by their contents' hash. */
  private templates = new Map<number, Template[]>();
  private groups = new Set<InstGroup>();
  /** Merged meshes whose normals and colours are still here: dropped once the GPU has them. */
  private unreleased = new Set<Chunk>();
  /** Geometry tiles, and those whose arrays are still here (dropped once the GPU has them). */
  private tiles: TileMesh[] = [];
  private unreleasedTiles = new Set<TileMesh>();
  /** The tiles' sources, by model. */
  private sources = new Map<number, TileSource>();
  /** How much of a tile is drawn (cull.ts). */
  private culling: Culling;
  /** The camera as last drawn (matrices), when it last moved, and whether the last frame was drawn while moving. */
  private lastView = new Float32Array(32);
  private movedAt = Number.NEGATIVE_INFINITY;
  private drawnMoving = false;
  private frustum = new THREE.Frustum();
  /** What the culling left the last frame: the pixel size it left out below, and the triangles drawn of the tiles. */
  private lastCull = { px: 0, triangles: 0 };
  /** One material per transparency for the tiles. */
  private tileMaterials = new Map<number, THREE.NodeMaterial>();
  private highlight: THREE.Color;
  /** The first mesh's origin: every vertex is stored relative to it. */
  private base: [number, number, number] | null = null;
  private dirty = true;
  private initialized = false;
  private frame = 0;
  private disposed = false;
  private resizeObserver: ResizeObserver;
  /** The view as last laid out: its size, its middle on the page, and the window's width. */
  private laid: { w: number; h: number; middle: number; window: number } | null = null;
  /** How far the view's middle is to the right of the picture's, in pixels; and on its way to another. */
  private shift = 0;
  private slide: { t0: number; shift: [number, number] } | null = null;
  private keep: { x: number; y: number } | null = null;
  private forceWebGL: boolean;
  /** How many times the view was drawn anew after the GPU dropped its context. */
  restored = 0;
  private retry = 0;
  private ray = new THREE.Raycaster();
  private touched = new Set<Chunk>();
  private touchedGroups = new Set<InstGroup>();
  private touchedTiles = new Set<TileMesh>();
  /** Every merged mesh's box together (the zoom's limits scale with it); null until there is a mesh. */
  private bounds: THREE.Box3 | null = null;
  private glide: Glide | null = null;
  /** The wheel gesture under way: where it started and its surface point, and the pose its last step left. */
  private wheelAt = {
    x: 0,
    y: 0,
    t: 0,
    point: null as THREE.Vector3 | null,
    pos: new THREE.Vector3(),
    target: new THREE.Vector3(),
    gesture: 0,
  };
  /** Presses of the pointer, counted: a pivot found late is used only for the press it was asked for. */
  private press = 0;
  private tool: ViewTool | null = null;
  /** The pointer over the canvas with no button down, to tell the tool what is under it. */
  private hoverAt: { x: number; y: number; t: number } | null = null;
  private hovering = false;

  /** After every frame drawn (benchmarks). */
  onRender: (() => void) | null = null;
  private debug: ViewerDebug | undefined;
  private variant: ViewerVariant;
  /** A click on the model: the element under the pointer (or null), whether a modifier key adds to the selection, and
   *  where on the page it was (client coordinates). */
  onPick: (id: number | null, add: boolean, at: { x: number; y: number }) => void = () => {};
  /** After every change of the selection. */
  onSelect: (ids: readonly number[]) => void = () => {};
  /** After every change of visibility. */
  onVisibility: () => void = () => {};

  constructor(
    private host: HTMLElement,
    opts: ViewerOptions = {},
  ) {
    this.highlight = new THREE.Color(opts.highlight ?? 0x1f6bff);
    this.hiddenClasses = new Set((opts.hiddenClasses ?? []).map((c) => c.toUpperCase()));
    this.faintOpacity = opts.seeThroughOpacity ?? FAINT_OPACITY;
    this.forceWebGL = opts.forceWebGL ?? false;
    this.debug = opts.debug;
    this.variant = opts.debug?.variant ?? DEFAULT_VARIANT;
    this.culling = cullingFrom(opts.culling);
    this.renderer = this.makeRenderer();
    host.appendChild(this.renderer.domElement);
    this.controls = new Controls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = false; // the view stops when the mouse stops
    this.controls.mouseButtons.MIDDLE = THREE.MOUSE.PAN; // as the right button; the wheel zooms
    this.controls.addEventListener("change", () => this.changed());
    // the wheel is the view's own (cursor-anchored); OrbitControls keeps the pinch. Caught on the host before the canvas.
    host.addEventListener("wheel", this.onWheel, { capture: true, passive: false });
    this.viewCube = new ViewCube(host, (d) => this.viewFrom(d));
    this.viewCube.el.hidden = true;
    this.section = new Section({
      host,
      scene: this.scene,
      camera: this.camera,
      caps: this.capModel(),
      redraw: (moving) => {
        if (moving) this.movedAt = performance.now();
        this.changed();
      },
      bounds: () => this.bounds,
    });
    this.measure = new Measure({
      host,
      camera: this.camera,
      parts: (id) => this.triangles(id),
      planes: () => this.section.planes,
      hit: (x, y) => this.hitAt(x, y),
    });
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8f99, 2.2));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(30, 60, 40);
    this.scene.add(sun);
    this.camera.position.set(20, 20, 20);
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(host);
    this.resize();
    this.pickEvents();
    this.ready = this.start(this.renderer);
    const loop = () => {
      if (this.disposed) return;
      if (this.glide) this.glideStep();
      if (this.slide) this.slideStep();
      // the controls move the camera as the pointer moves; here the camera follows a glide's target and a pivot's shift
      if (this.controls.update()) this.dirty = true;
      const now = performance.now();
      this.section.step();
      if (this.tool) this.hoverStep(now);
      if (this.cameraMoved()) this.movedAt = now;
      const moving = now - this.movedAt < this.culling.settleMs;
      // the camera stopped: once more, with all the detail
      if (this.drawnMoving && !moving) this.dirty = true;
      if (this.dirty && this.initialized) {
        this.dirty = false;
        this.cull(moving);
        this.drawnMoving = moving;
        this.renderer.render(this.scene, this.camera);
        this.viewCube.orient(this.camera.quaternion);
        this.section.place();
        this.measure.place();
        this.onRender?.();
        if (this.unreleased.size || this.unreleasedTiles.size) this.release();
      }
      this.frame = requestAnimationFrame(loop);
    };
    loop();
  }

  /** "webgpu" or "webgl2" (the fallback), once ready. */
  get backend(): "webgpu" | "webgl2" {
    return (this.renderer.backend as unknown as GpuBackend).isWebGPUBackend ? "webgpu" : "webgl2";
  }

  private makeRenderer(): THREE.WebGPURenderer {
    const { antialias, maxPixelRatio, renderer } = this.variant;
    const classic = renderer === "classic" ? this.debug?.classicRenderer : undefined;
    const r = classic
      ? classic({ antialias, alpha: true })
      : new THREE.WebGPURenderer({ antialias, alpha: true, forceWebGL: this.forceWebGL || renderer === "webgl2" });
    r.setPixelRatio(Math.min(window.devicePixelRatio, maxPixelRatio));
    r.setClearColor(0x000000, 0);
    // three's own handler only stops drawing for good
    r.onDeviceLost = (info: { message?: string }) => this.lost(r, info.message);
    return r;
  }

  /** Starts a renderer; the view is drawn once it is ready. */
  private async start(r: THREE.WebGPURenderer): Promise<void> {
    await r.init();
    if (r !== this.renderer || this.disposed) return;
    this.initialized = true;
    this.host.dataset.backend = this.backend;
    // WebGPU: three leaves a device destroyed from outside unnoticed; here only a dropped renderer destroys its own
    void (r.backend as unknown as GpuBackend).device?.lost.then((i) => {
      if (i.reason === "destroyed") this.lost(r, i.message);
    });
    this.changed();
  }

  /**
   * The GPU dropped the context of renderer `r`: a new renderer on a new canvas takes its place (the controls and the
   * events follow the canvas) and the scene is drawn again from the arrays kept here. A renderer that cannot start is
   * tried again a little later, each wait twice the last.
   */
  private lost(r: THREE.WebGPURenderer, message?: string): void {
    if (r !== this.renderer || this.disposed) return;
    console.warn(`open-model-viewer: the GPU dropped the 3D view (${message || "no reason given"}); drawing it anew`);
    this.initialized = false;
    const next = this.makeRenderer();
    this.renderer = next;
    r.domElement.replaceWith(next.domElement);
    this.controls.connect(next.domElement);
    for (const c of this.chunks) this.restore(c);
    for (const t of this.tiles) this.reloadTile(t);
    this.laid = null;
    this.resize();
    // its GPU objects are gone with the context; the meshes' arrays are not three's to free
    r.dispose().catch(() => {});
    this.start(next).then(
      () => {
        if (next !== this.renderer) return;
        this.restored++;
        this.retry = 0;
      },
      (e) => {
        const wait = RETRY_MS * 2 ** this.retry++;
        console.warn(`open-model-viewer: the 3D view could not start again (${e}); trying in ${wait} ms`);
        setTimeout(() => this.lost(next, String(e)), wait);
      },
    );
  }

  /** Models came or went: `gone` tells the elements no longer there. */
  private geometryChanged(gone?: (id: number) => boolean): void {
    this.section.reset();
    this.measure.reset(gone);
  }

  /** Asks for a frame. */
  private changed(): void {
    this.dirty = true;
  }

  /** How much of a geometry tile is drawn: the user's settings (what is not given keeps its default). */
  setCulling(culling: Partial<Culling>): void {
    this.culling = cullingFrom(culling);
    this.changed();
  }

  /** Whether the camera moved since it was last looked at (its matrices compared). */
  private cameraMoved(): boolean {
    this.camera.updateMatrixWorld();
    const a = this.camera.matrixWorld.elements;
    const b = this.camera.projectionMatrix.elements;
    const last = this.lastView;
    let moved = false;
    for (let i = 0; i < 16; i++) {
      if (last[i] !== Math.fround(a[i]) || last[16 + i] !== Math.fround(b[i])) moved = true;
      last[i] = a[i];
      last[16 + i] = b[i];
    }
    return moved;
  }

  /**
   * What of each tile this frame draws: elements under the setting's pixel size left out, and while the camera moves
   * fewer until the tiles in view fit the triangle budget (cull.ts). The view's frustum culls whole tiles as before.
   */
  private cull(moving: boolean): void {
    if (!this.tiles.length) return;
    const cam = this.camera;
    cam.updateMatrixWorld();
    this.frustum.setFromProjectionMatrix(_m4.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    // pixels per metre at a distance of one metre (CSS pixels, as the settings are)
    const focal = (this.host.clientHeight || 1) / (2 * Math.tan((cam.fov * Math.PI) / 360));
    const tiles: CullTile[] = this.tiles.map((t) => ({
      orders: t.orders,
      distance: t.box.distanceToPoint(cam.position),
      inView: this.frustum.intersectsBox(t.box),
    }));
    const c = this.culling;
    const plan = planCull(tiles, focal, moving ? c.movingPx : c.stillPx, moving ? c.movingTriangles : 0);
    this.tiles.forEach((t, i) => {
      t.meshes.forEach((m, j) => {
        m.geometry.setDrawRange(0, plan.counts[i][j]);
      });
    });
    this.lastCull = { px: plan.px, triangles: plan.triangles };
  }

  /**
   * The view's size from its host's. When the page around the view changed (a panel opened next to it) and not the
   * window, the picture stays where it is on the page: the view is then a window onto it that is off its middle.
   */
  private resize(): void {
    const w = this.host.clientWidth || 1;
    const h = this.host.clientHeight || 1;
    const left = this.host.getBoundingClientRect().left;
    const last = this.laid;
    const now = { w, h, middle: left + w / 2, window: window.innerWidth };
    if (last && last.w === w && last.h === h && last.middle === now.middle) return;
    this.laid = now;
    if (last && last.window === now.window) {
      const d = now.middle - last.middle;
      this.shift += d;
      if (this.slide) for (const i of [0, 1]) this.slide.shift[i] += d;
      const at = this.keep;
      if (at && at.x > left + w) this.slideTo(this.shift + at.x - (left + w - Math.min(KEEP_PX, w / 2)));
    }
    this.keep = null;
    this.renderer.setSize(w, h, false);
    this.lens();
    // its new size emptied the canvas: drawn before the page is
    if (this.initialized) this.renderer.render(this.scene, this.camera);
  }

  /** The projection: the view's shape, and how far it is off the picture's middle. */
  private lens(): void {
    const { w, h } = this.laid ?? { w: 1, h: 1 };
    this.camera.aspect = w / h;
    if (this.shift) this.camera.setViewOffset(w, h, this.shift, 0, w, h);
    else this.camera.clearViewOffset();
    this.changed();
  }

  /** A point of the page (client coordinates) that the next change of the view's size does not leave out of the view. */
  keepInView(at: { x: number; y: number }): void {
    this.keep = at;
  }

  /** The picture slides sideways (at once where the system asks for reduced motion). */
  private slideTo(shift: number): void {
    this.slide = { t0: performance.now(), shift: [this.shift, shift] };
    if (reducedMotion()) this.slide.t0 -= GLIDE_MS;
  }

  private slideStep(): void {
    const g = this.slide;
    if (!g) return;
    const s = Math.min((performance.now() - g.t0) / GLIDE_MS, 1);
    this.shift = g.shift[0] + (g.shift[1] - g.shift[0]) * ease(s);
    if (s >= 1) this.slide = null;
    this.lens();
  }

  // ---------- models ----------

  /**
   * Adds a batch of a model's meshes: merged meshes per transparency, each of at most MESH_VERTICES vertices (a mesh
   * larger than that alone). Ids are slot × ID_STRIDE + express id.
   */
  addMeshes(slot: number, meshes: readonly MeshInput[]): void {
    const groups = new Map<number, MeshInput[]>();
    for (const m of meshes) {
      if (!m.indices.length) continue;
      const a = m.color[3] >= 1 ? 1 : Math.round(m.color[3] * 100) / 100;
      let g = groups.get(a);
      if (!g) groups.set(a, (g = []));
      g.push(m);
    }
    for (const [alpha, list] of groups) {
      let run: MeshInput[] = [];
      let verts = 0;
      for (const m of list) {
        const n = m.positions.length / 3;
        if (run.length && verts + n > MESH_VERTICES) {
          this.addChunk(slot, alpha, run);
          run = [];
          verts = 0;
        }
        run.push(m);
        verts += n;
      }
      if (run.length) this.addChunk(slot, alpha, run);
    }
    this.geometryChanged();
    this.changed();
  }

  private addChunk(slot: number, alpha: number, list: MeshInput[]): void {
    let verts = 0;
    let idx = 0;
    for (const m of list) {
      verts += m.positions.length / 3;
      idx += m.indices.length;
    }
    // 20 bytes a vertex: positions as float32 (the ray needs them exact), normals and colours in a byte per component
    // (see attributes.ts), four components each (the GPU's vertex formats have no three-byte ones); 2 bytes an index
    const pos = new Float32Array(verts * 3);
    const nor = new Int8Array(verts * 4);
    const col = new Uint8Array(verts * 4).fill(255);
    const ind = verts <= MESH_VERTICES ? new Uint16Array(idx) : new Uint32Array(idx);
    const geom = new THREE.BufferGeometry();
    const material = this.material(alpha);
    const mesh = new THREE.Mesh(geom, material);
    // drawn (so uploaded) at once even where the camera does not look, so its normals and colours can go
    mesh.frustumCulled = false;
    const chunk: Chunk = { slot, mesh, ghost: null, material, ind, pos, nor, col, parts: [], ranges: [] };
    const hl = this.highlightBytes();
    let hiddenNow = false;
    let v = 0;
    let k = 0;
    for (const m of list) {
      const o = m.origin ?? [0, 0, 0];
      this.base ??= [o[0], o[1], o[2]];
      const dx = o[0] - this.base[0];
      const dy = o[1] - this.base[1];
      const dz = o[2] - this.base[2];
      const n = m.positions.length / 3;
      const id = slot * ID_STRIDE + m.expressId;
      const el = this.element(id);
      const b = el.box;
      const own: [number, number, number] = [srgb8(m.color[0]), srgb8(m.color[1]), srgb8(m.color[2])];
      // an element added in this batch may already be selected
      const [r, g, bl] = this.selectedSet.has(id) ? hl : own;
      const mp = m.positions;
      const mn = m.normals;
      for (let j = 0; j < n; j++) {
        const x = mp[j * 3] + dx;
        const y = mp[j * 3 + 1] + dy;
        const z = mp[j * 3 + 2] + dz;
        const p = (v + j) * 3;
        pos[p] = x;
        pos[p + 1] = y;
        pos[p + 2] = z;
        const q = (v + j) * 4;
        col[q] = r;
        col[q + 1] = g;
        col[q + 2] = bl;
        packNormal(mn, j * 3, nor, q);
        if (x < b.min.x) b.min.x = x;
        if (y < b.min.y) b.min.y = y;
        if (z < b.min.z) b.min.z = z;
        if (x > b.max.x) b.max.x = x;
        if (y > b.max.y) b.max.y = y;
        if (z > b.max.z) b.max.z = z;
      }
      for (let j = 0; j < m.indices.length; j++) ind[k + j] = m.indices[j] + v;
      const part: Part = { id, chunk, v0: v, vn: n, i0: k, in: m.indices.length, rgb: own };
      el.parts.push(part);
      chunk.parts.push(part);
      const last = chunk.ranges[chunk.ranges.length - 1];
      if (last && last.id === id && last.start + last.count === k / 3) last.count += m.indices.length / 3;
      else chunk.ranges.push({ id, start: k / 3, count: m.indices.length / 3 });
      if (m.ifcType && this.hiddenClasses.has(m.ifcType.toUpperCase())) {
        this.ofHiddenClasses.add(id);
        if (this.asideNew && !this.isAside(id, CLASS)) {
          this.asideFor(CLASS).add(id);
          this.touch(id); // it may have occurrences from an earlier batch
        }
      }
      if (this.gone(id)) hiddenNow = true;
      if (hiddenNow || this.isFaint(id)) this.touched.add(chunk);
      v += n;
      k += m.indices.length;
    }
    geom.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geom.setAttribute("normal", new THREE.BufferAttribute(nor, 4, true));
    geom.setAttribute("color", new THREE.BufferAttribute(col, 4, true));
    geom.setIndex(new THREE.BufferAttribute(ind, 1));
    geom.computeBoundingSphere();
    geom.computeBoundingBox();
    this.chunks.push(chunk);
    this.unreleased.add(chunk);
    this.section.group.add(mesh);
    if (geom.boundingBox) (this.bounds ??= new THREE.Box3()).union(geom.boundingBox);
    this.viewCube.el.hidden = false;
    // an element added in this batch may already be hidden or see-through
    this.updateDrawn();
    if (hiddenNow) this.onVisibility();
  }

  /** An element by its id, made when it is new. */
  private element(id: number): Element {
    let el = this.elements.get(id);
    if (!el) {
      this.elements.set(id, (el = { parts: [], placed: [], tiles: [], box: new THREE.Box3() }));
      if (this.seeThroughNew) this.faint.add(id);
    }
    return el;
  }

  /**
   * Adds a batch of a model's repeated geometries: each template is uploaded once (a template already here from an
   * earlier batch is used again) and its occurrences drawn by an instanced mesh per transparency.
   */
  addInstanced(slot: number, list: readonly InstancedInput[]): void {
    const touched = new Set<InstGroup>();
    let hiddenNow = false;
    for (const input of list) {
      if (!input.indices.length || !input.occurrences.length) continue;
      const t = this.template(slot, input);
      for (const o of input.occurrences) {
        const a = o.color[3] >= 1 ? 1 : Math.round(o.color[3] * 100) / 100;
        let g = t.groups.get(a);
        if (!g) {
          t.groups.set(a, (g = { template: t, alpha: a, mesh: null, ghost: null, parts: [], box: new THREE.Box3() }));
          this.groups.add(g);
        }
        const id = slot * ID_STRIDE + o.expressId;
        const p: InstPart = {
          id,
          group: g,
          index: g.parts.length,
          template: t,
          matrix: this.placement(o.transform),
          rgb: [o.color[0], o.color[1], o.color[2]],
        };
        g.parts.push(p);
        const box = t.box.clone().applyMatrix4(new THREE.Matrix4().fromArray(p.matrix));
        g.box.union(box);
        const el = this.element(id);
        el.placed.push(p);
        el.box.union(box);
        if (this.gone(id)) hiddenNow = true;
        touched.add(g);
      }
    }
    for (const g of touched) this.writeGroup(g);
    if (touched.size) this.viewCube.el.hidden = false;
    if (hiddenNow) this.onVisibility();
    this.geometryChanged();
    this.changed();
  }

  /**
   * Adds a geometry tile of a model (the desktop app's cache, tile-format.ts) as it is: one mesh per transparency, its
   * arrays the tile's own (nothing is copied), let go once the GPU has them. `source` reads it again when needed and
   * answers the ray for its triangles. Ids are slot × ID_STRIDE + express id.
   */
  addTile(slot: number, index: number, buffer: ArrayBuffer, source: TileSource): void {
    const t = decodeTile(buffer);
    if (!t.parts.length) return;
    this.sources.set(slot, source);
    const o = source.origin;
    this.base ??= [o[0], o[1], o[2]];
    const d = new THREE.Vector3(o[0] - this.base[0], o[1] - this.base[1], o[2] - this.base[2]);
    const n = t.parts.length;
    const rows = Math.ceil(n / TABLE_WIDTH);
    const texels = new Uint8Array(TABLE_WIDTH * rows * 4);
    const table = new THREE.DataTexture(texels, TABLE_WIDTH, rows, THREE.RGBAFormat, THREE.UnsignedByteType);
    table.magFilter = table.minFilter = THREE.NearestFilter;
    table.generateMipmaps = false;
    table.needsUpdate = true;
    const tile: TileMesh = {
      slot,
      index,
      source,
      meshes: [],
      ghosts: [],
      table,
      texels,
      ids: new Array(n),
      rgb: new Uint8Array(n * 3),
      loaded: true,
      waiting: false,
      orders: [],
      box: new THREE.Box3(),
    };
    let hiddenNow = false;
    for (let k = 0; k < n; k++) {
      const p = t.parts[k];
      const id = slot * ID_STRIDE + p.expressId;
      tile.ids[k] = id;
      tile.rgb.set(p.colour.subarray(0, 3), k * 3);
      const el = this.element(id);
      el.tiles.push({ tile, part: k });
      const b = p.bbox;
      el.box.union(_box.set(_hit.set(b[0], b[1], b[2]).add(d), new THREE.Vector3(b[3], b[4], b[5]).add(d)));
      if (this.gone(id)) hiddenNow = true;
      this.writeTexel(tile, k);
    }
    // the meshes' frame: a vertex's u16 fraction × 65 535 × scale from the tile's origin, in the base's frame
    const at = new THREE.Vector3(t.origin[0], t.origin[1], t.origin[2]).add(d);
    const size = t.scale * U16;
    const tb = t.bbox;
    const local = new THREE.Box3(
      new THREE.Vector3(tb[0], tb[1], tb[2]).sub(new THREE.Vector3(...t.origin)).divideScalar(size),
      new THREE.Vector3(tb[3], tb[4], tb[5]).sub(new THREE.Vector3(...t.origin)).divideScalar(size),
    );
    tile.box.set(new THREE.Vector3(tb[0], tb[1], tb[2]).add(d), new THREE.Vector3(tb[3], tb[4], tb[5]).add(d));
    const diagonal = (b: Float32Array) => Math.hypot(b[3] - b[0], b[4] - b[1], b[5] - b[2]);
    for (const [gi, g] of t.groups.entries()) {
      // the group's elements in index order (the tile has them largest first)
      const own = t.parts.filter((p) => p.group === gi).sort((a, b) => a.i0 - b.i0);
      tile.orders.push(sizeOrder(own.map((p) => ({ i0: p.i0, in: p.in, size: diagonal(p.bbox) }))));
      const geom = new THREE.BufferGeometry();
      geom.setAttribute("position", new THREE.BufferAttribute(g.positions, 4, true));
      geom.setAttribute("normal", new THREE.BufferAttribute(g.normals, 4, true));
      geom.setIndex(new THREE.BufferAttribute(g.indices, 1));
      geom.boundingBox = local.clone();
      geom.boundingSphere = local.getBoundingSphere(new THREE.Sphere());
      const mesh = new THREE.Mesh(geom, this.tileMaterial(g.alpha));
      mesh.position.copy(at);
      mesh.scale.setScalar(size);
      mesh.userData.table = table;
      // drawn (so uploaded) at once even where the camera does not look, so its arrays can go
      mesh.frustumCulled = false;
      tile.meshes.push(mesh);
      this.section.group.add(mesh);
    }
    this.tiles.push(tile);
    this.unreleasedTiles.add(tile);
    (this.bounds ??= new THREE.Box3()).union(tile.box);
    this.viewCube.el.hidden = false;
    this.drawTile(tile);
    if (hiddenNow) this.onVisibility();
    this.geometryChanged();
    this.changed();
  }

  /** A tile part's entry in its colour table: the highlight when selected, its own colour otherwise; its alpha says how. */
  private writeTexel(t: TileMesh, k: number): void {
    const id = t.ids[k];
    const q = k * 4;
    if (this.selectedSet.has(id)) t.texels.set(this.highlightBytes(), q);
    else t.texels.set(t.rgb.subarray(k * 3, k * 3 + 3), q);
    t.texels[q + 3] = this.gone(id) ? 0 : this.isFaint(id) ? TEXEL_FAINT : 255;
    t.table.needsUpdate = true;
  }

  /**
   * The material of a transparency for tiles: a vertex's position is its u16 fraction (the mesh's matrix scales and
   * places it), its colour its part's entry in the tile's table (each mesh's own texture); a part whose entry's alpha
   * is not the material's (hidden, or the see-through and the others in each other's) has its vertices at one point.
   */
  private tileMaterial(alpha: number): THREE.NodeMaterial {
    const known = this.tileMaterials.get(alpha);
    if (known) return known;
    // benchmark variants only (see debug.ts): the classic renderer has no node materials, so it draws no tiles
    if (this.variant.renderer === "classic")
      console.warn("open-model-viewer: the classic renderer (a benchmark variant) does not draw geometry tiles");
    const look = this.look(alpha);
    const mat =
      this.variant.material === "lambert"
        ? new THREE.MeshLambertNodeMaterial(look)
        : new THREE.MeshStandardNodeMaterial({ ...look, roughness: 0.85, metalness: 0 });
    const { attribute, int, ivec2, round, select, sRGBTransferEOTF, texture, varying, vec3 } = THREE.TSL;
    const p = attribute("position", "vec4");
    const slot = int(round(p.w.mul(U16)));
    const placeholder = new THREE.DataTexture(new Uint8Array(4), 1, 1);
    const entry = texture(placeholder).load(ivec2(slot.mod(TABLE_WIDTH), slot.div(TABLE_WIDTH)));
    // each tile's mesh draws with its own table
    entry.onObjectUpdate(({ object }) => object?.userData.table as THREE.DataTexture);
    const solid = entry.a.greaterThan(0.5);
    const drawn = alpha === FAINT || alpha === FAINT_DEPTH ? entry.a.greaterThan(0.1).and(solid.not()) : solid;
    mat.positionNode = select(drawn, p.xyz, vec3(0)) as unknown as THREE.Node<"vec3">;
    const linear = varying(sRGBTransferEOTF(entry.rgb), "v_tileColour");
    mat.colorNode = linear as unknown as THREE.Node<"vec3">;
    this.tileMaterials.set(alpha, mat);
    return mat;
  }

  /** The GPU dropped the view: a tile's arrays are read again (it is not drawn until they are back). */
  private reloadTile(t: TileMesh): void {
    if (t.loaded) return; // not released yet: the arrays are still here
    t.waiting = true;
    this.drawTile(t);
    t.table.needsUpdate = true;
    t.source.load(t.index).then(
      (buffer) => {
        if (!this.tiles.includes(t)) return; // removed meanwhile
        const groups = decodeTile(buffer).groups;
        t.meshes.forEach((m, i) => {
          const g = groups[i];
          const geom = m.geometry;
          for (const [name, array] of [
            ["position", g.positions],
            ["normal", g.normals],
          ] as const) {
            const a = geom.getAttribute(name) as THREE.BufferAttribute;
            a.array = array;
            a.needsUpdate = true;
          }
          const index = geom.index as THREE.BufferAttribute;
          index.array = g.indices;
          index.needsUpdate = true;
        });
        for (const m of t.meshes) m.frustumCulled = false;
        for (const m of t.ghosts) this.setCulled(m, false);
        t.loaded = true;
        t.waiting = false;
        this.drawTile(t);
        this.unreleasedTiles.add(t);
        this.changed();
      },
      (e) => console.warn(`open-model-viewer: geometry tile ${t.index} could not be read again (${e})`),
    );
  }

  /** The template of an input: one of this model's already here with the same contents, or a new one. */
  private template(slot: number, input: InstancedInput): Template {
    const origin: [number, number, number] = [input.origin[0], input.origin[1], input.origin[2]];
    const hash = contentHash(slot, input.positions, input.indices, origin);
    this.base ??= [origin[0], origin[1], origin[2]];
    const dx = origin[0] - this.base[0];
    const dy = origin[1] - this.base[1];
    const dz = origin[2] - this.base[2];
    let same = this.templates.get(hash);
    for (const t of same ?? [])
      if (t.slot === slot && t.origin.every((v, k) => v === origin[k]) && sameTemplate(t, input, [dx, dy, dz]))
        return t;
    const n = input.positions.length / 3;
    const pos = new Float32Array(n * 3);
    const nor = new Int8Array(n * 4);
    const box = new THREE.Box3();
    for (let j = 0; j < n; j++) {
      pos[j * 3] = input.positions[j * 3] + dx;
      pos[j * 3 + 1] = input.positions[j * 3 + 1] + dy;
      pos[j * 3 + 2] = input.positions[j * 3 + 2] + dz;
      packNormal(input.normals, j * 3, nor, j * 4);
    }
    box.setFromArray(pos);
    const ind = n <= MESH_VERTICES ? Uint16Array.from(input.indices) : input.indices.slice();
    const geom = new THREE.BufferGeometry();
    geom.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geom.setAttribute("normal", new THREE.BufferAttribute(nor, 4, true));
    geom.setIndex(new THREE.BufferAttribute(ind, 1));
    geom.boundingBox = box.clone();
    geom.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
    const t: Template = {
      slot,
      origin,
      pos,
      ind,
      geom,
      box,
      groups: new Map(),
    };
    if (!same) this.templates.set(hash, (same = []));
    same.push(t);
    return t;
  }

  /** An occurrence's row-major 3 × 4 (of points relative to IFClite's frame) as a matrix of points relative to the base. */
  private placement(m: ArrayLike<number>): Float32Array {
    const [bx, by, bz] = this.base ?? [0, 0, 0];
    // p' = A p + t of the full points; of points less the base: A p + (A base + t − base)
    const tx = m[0] * bx + m[1] * by + m[2] * bz + m[3] - bx;
    const ty = m[4] * bx + m[5] * by + m[6] * bz + m[7] - by;
    const tz = m[8] * bx + m[9] * by + m[10] * bz + m[11] - bz;
    return new Float32Array([m[0], m[4], m[8], 0, m[1], m[5], m[9], 0, m[2], m[6], m[10], 0, tx, ty, tz, 1]);
  }

  /**
   * Writes a group's occurrences to its instanced mesh (hidden ones collapsed, selected ones in the highlight); a mesh
   * too small for them is replaced by one twice as large.
   */
  private writeGroup(g: InstGroup): void {
    const n = g.parts.length;
    let mesh = g.mesh;
    if (!mesh || mesh.instanceMatrix.count < n) {
      const cap = Math.max(n, mesh ? mesh.instanceMatrix.count * 2 : 0);
      const next = new THREE.InstancedMesh(g.template.geom, this.instMaterial(g.alpha), cap);
      next.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
      if (mesh) this.dropMesh(mesh);
      this.dropGhost(g);
      this.section.group.add(next);
      g.mesh = mesh = next;
    }
    this.drawGroup(g);
    (this.bounds ??= new THREE.Box3()).union(g.box);
  }

  /** An occurrence's matrix and colour as visibility and the selection say (the GPU's copy follows on the next frame). */
  private writeInstance(p: InstPart): void {
    const { mesh, ghost } = p.group;
    if (!mesh) return;
    const gone = this.gone(p.id);
    const faint = this.isFaint(p.id);
    (mesh.instanceMatrix.array as Float32Array).set(gone || faint ? COLLAPSED : p.matrix, p.index * 16);
    mesh.instanceMatrix.needsUpdate = true;
    if (ghost) {
      (ghost.instanceMatrix.array as Float32Array).set(gone || !faint ? COLLAPSED : p.matrix, p.index * 16);
      ghost.instanceMatrix.needsUpdate = true;
    }
    const c = mesh.instanceColor;
    if (!c) return;
    const h = this.highlight;
    const [r, gr, b] = this.selectedSet.has(p.id) ? [h.r, h.g, h.b] : p.rgb;
    const a = c.array as Float32Array;
    a[p.index * 3] = r;
    a[p.index * 3 + 1] = gr;
    a[p.index * 3 + 2] = b;
    c.needsUpdate = true;
  }

  /** Takes an instanced mesh out of the scene and frees its GPU buffers (its geometry is the template's). */
  private dropMesh(mesh: THREE.InstancedMesh): void {
    this.section.group.remove(mesh);
    mesh.instanceMatrix.dispose();
    mesh.instanceColor?.dispose();
    mesh.dispose();
  }

  /** Takes a group's see-through twin away (its colours are the group's own mesh's: they stay). */
  private dropGhost(g: InstGroup): void {
    if (!g.ghost) return;
    g.ghost.instanceColor = null;
    (g.ghost.children[0] as THREE.InstancedMesh | undefined)?.dispose(); // its matrices are the twin's
    this.dropMesh(g.ghost);
    g.ghost = null;
  }

  /**
   * How a transparency is drawn. FAINT: blended over what is behind it, solid elements too (drawn after them, else the
   * slider would change the faint ones against the background only); both faces in one pass, as the solid ones. It
   * leaves no depth: FAINT_DEPTH (drawn just before, nothing but depth) has, so only the nearest one passes the test.
   */
  private look(alpha: number) {
    if (alpha === FAINT_DEPTH)
      return { transparent: true, forceSinglePass: true, colorWrite: false, depthWrite: true, side: THREE.DoubleSide };
    if (alpha === FAINT)
      return {
        transparent: true,
        forceSinglePass: true,
        opacity: this.faintOpacity,
        blending: THREE.CustomBlending,
        blendSrcAlpha: THREE.OneFactor,
        side: THREE.DoubleSide,
        depthWrite: false,
      };
    const transparent = alpha < 1;
    return { transparent, opacity: alpha, side: THREE.DoubleSide, depthWrite: !transparent };
  }

  /** The material of a transparency for instanced meshes: the occurrence's colour (linear) is the instance colour. */
  private instMaterial(alpha: number): THREE.Material {
    const known = this.instMaterials.get(alpha);
    if (known) return known;
    const look = this.look(alpha);
    const standard = { ...look, roughness: 0.85, metalness: 0 };
    // benchmark variants only (see debug.ts): the classic renderer has no node materials
    const classic = this.variant.renderer === "classic";
    const mat =
      this.variant.material === "lambert"
        ? classic
          ? new THREE.MeshLambertMaterial(look)
          : new THREE.MeshLambertNodeMaterial(look)
        : classic
          ? new THREE.MeshStandardMaterial(standard)
          : new THREE.MeshStandardNodeMaterial(standard);
    this.instMaterials.set(alpha, mat);
    return mat;
  }

  /** The material of a transparency (vertex colours, decoded from the sRGB bytes they are kept in). */
  private material(alpha: number): THREE.Material {
    const known = this.materials.get(alpha);
    if (known) return known;
    const look = this.look(alpha);
    const lambert = this.variant.material === "lambert";
    if (this.variant.renderer === "classic") {
      // benchmark only: the classic renderer has no node materials, so the colours are not decoded from sRGB here
      // (a little lighter; the same work per pixel)
      const classic = lambert
        ? new THREE.MeshLambertMaterial({ ...look, vertexColors: true })
        : new THREE.MeshStandardMaterial({ ...look, vertexColors: true, roughness: 0.85, metalness: 0 });
      this.materials.set(alpha, classic);
      return classic;
    }
    const mat = lambert
      ? new THREE.MeshLambertNodeMaterial(look)
      : new THREE.MeshStandardNodeMaterial({ ...look, roughness: 0.85, metalness: 0 });
    const { attribute, sRGBTransferEOTF, varying } = THREE.TSL;
    // decoded once a vertex (the colour is the same over an element's triangles); three's types lose the node's type
    const linear = varying(sRGBTransferEOTF(attribute("color", "vec3")), "v_colorLinear");
    mat.colorNode = linear as unknown as THREE.Node<"vec3">;
    this.materials.set(alpha, mat);
    return mat;
  }

  /**
   * Drops the normals and colours of the merged meshes the GPU has by now (they are a third of what a mesh keeps):
   * a colour change is written to the GPU's copy (`paintRange`), and if the GPU drops the view they are made again.
   */
  private release(): void {
    for (const c of this.unreleased) {
      const g = c.mesh.geometry;
      const nor = g.getAttribute("normal") as THREE.BufferAttribute;
      const col = g.getAttribute("color") as THREE.BufferAttribute;
      if (!this.onGpu(nor) || !this.onGpu(col)) continue;
      nor.array = NO_NORMALS;
      col.array = NO_COLOURS;
      c.nor = null;
      c.col = null;
      c.mesh.frustumCulled = true;
      if (c.ghost) this.setCulled(c.ghost, true);
      this.unreleased.delete(c);
    }
    for (const t of this.unreleasedTiles) {
      const attrs = t.meshes.flatMap((m) => [
        m.geometry.getAttribute("position") as THREE.BufferAttribute,
        m.geometry.getAttribute("normal") as THREE.BufferAttribute,
        m.geometry.index as THREE.BufferAttribute,
      ]);
      if (!attrs.every((a) => this.onGpu(a))) continue;
      for (const m of t.meshes) {
        (m.geometry.getAttribute("position") as THREE.BufferAttribute).array = NO_U16;
        (m.geometry.getAttribute("normal") as THREE.BufferAttribute).array = NO_NORMALS;
        (m.geometry.index as THREE.BufferAttribute).array = NO_U16;
      }
      for (const m of t.meshes) m.frustumCulled = true;
      for (const m of t.ghosts) this.setCulled(m, true);
      t.loaded = false;
      this.unreleasedTiles.delete(t);
    }
  }

  /** The GPU dropped the view: a mesh's normals and colours are made again, to be uploaded to the new renderer. */
  private restore(c: Chunk): void {
    if (c.col) return; // not released yet: the arrays are still here
    const g = c.mesh.geometry;
    const verts = c.pos.length / 3;
    c.nor = vertexNormals(c.pos, c.ind, verts);
    c.col = new Uint8Array(verts * 4);
    c.col.set(this.colours(c, 0, verts));
    const nor = g.getAttribute("normal") as THREE.BufferAttribute;
    const col = g.getAttribute("color") as THREE.BufferAttribute;
    nor.array = c.nor;
    col.array = c.col;
    nor.needsUpdate = true;
    col.needsUpdate = true;
    c.mesh.frustumCulled = false;
    if (c.ghost) this.setCulled(c.ghost, false);
    this.unreleased.add(c);
  }

  /** Whether the renderer has made the GPU buffer of an attribute. */
  private onGpu(attr: THREE.BufferAttribute): boolean {
    const d = (this.renderer.backend as unknown as GpuBackend).get(attr);
    return d.bufferGPU !== undefined || d.buffer !== undefined;
  }

  /** The highlight as stored colour bytes. */
  private highlightBytes(): [number, number, number] {
    const h = this.highlight;
    return [srgb8(h.r), srgb8(h.g), srgb8(h.b)];
  }

  /** The colour bytes of a mesh's vertices `from`–`to` (end excluded): selected elements in the highlight. */
  private colours(c: Chunk, from: number, to: number): Uint8Array {
    const out = new Uint8Array((to - from) * 4).fill(255);
    const hl = this.highlightBytes();
    // the first part that reaches `from` (parts are in vertex order)
    let lo = 0;
    let hi = c.parts.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (c.parts[mid].v0 + c.parts[mid].vn <= from) lo = mid + 1;
      else hi = mid;
    }
    for (let i = lo; i < c.parts.length && c.parts[i].v0 < to; i++) {
      const p = c.parts[i];
      const [r, g, b] = this.selectedSet.has(p.id) ? hl : p.rgb;
      const end = Math.min(p.v0 + p.vn, to);
      for (let v = Math.max(p.v0, from); v < end; v++) {
        const q = (v - from) * 4;
        out[q] = r;
        out[q + 1] = g;
        out[q + 2] = b;
      }
    }
    return out;
  }

  /**
   * Recolours vertices `from`–`to` of a mesh as the selection says: in its arrays while it still has them, and in the
   * GPU's copy once that exists (only the changed bytes travel to the GPU).
   */
  private paintRange(c: Chunk, from: number, to: number): void {
    if (to <= from) return;
    const bytes = this.colours(c, from, to);
    c.col?.set(bytes, from * 4);
    const attr = c.mesh.geometry.getAttribute("color") as THREE.BufferAttribute;
    if (!this.onGpu(attr)) return;
    const backend = this.renderer.backend as unknown as GpuBackend;
    const d = backend.get(attr);
    if (backend.gl && d.bufferGPU) {
      const gl = backend.gl;
      gl.bindBuffer(gl.ARRAY_BUFFER, d.bufferGPU);
      gl.bufferSubData(gl.ARRAY_BUFFER, from * 4, bytes);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
    } else if (backend.device && d.buffer) backend.device.queue.writeBuffer(d.buffer, from * 4, bytes);
  }

  /** Recolours the given elements (their selection changed): one span of vertices per mesh, and their occurrences. */
  private paint(ids: Iterable<number>): void {
    const spans = new Map<Chunk, [number, number]>();
    for (const id of ids) {
      const e = this.elements.get(id);
      for (const p of e?.placed ?? []) this.writeInstance(p);
      for (const r of e?.tiles ?? []) this.writeTexel(r.tile, r.part);
      for (const p of e?.parts ?? []) {
        const s = spans.get(p.chunk);
        if (!s) spans.set(p.chunk, [p.v0, p.v0 + p.vn]);
        else {
          s[0] = Math.min(s[0], p.v0);
          s[1] = Math.max(s[1], p.v0 + p.vn);
        }
      }
    }
    for (const [c, [from, to]] of spans) this.paintRange(c, from, to);
    this.section.refresh();
  }

  /** Removes a model (its slot). */
  removeModel(slot: number): void {
    const keep: Chunk[] = [];
    for (const c of this.chunks) {
      if (c.slot !== slot) {
        keep.push(c);
        continue;
      }
      this.section.group.remove(c.mesh);
      if (c.ghost) this.section.group.remove(c.ghost);
      c.mesh.geometry.dispose();
      this.unreleased.delete(c);
    }
    this.chunks = keep;
    this.tiles = this.tiles.filter((t) => {
      if (t.slot !== slot) return true;
      for (const m of t.meshes) {
        this.section.group.remove(m);
        m.geometry.dispose();
      }
      for (const m of t.ghosts) this.section.group.remove(m);
      t.table.dispose();
      this.unreleasedTiles.delete(t);
      return false;
    });
    this.sources.delete(slot);
    for (const [hash, list] of this.templates) {
      const left = list.filter((t) => t.slot !== slot);
      for (const t of list) {
        if (t.slot !== slot) continue;
        for (const g of t.groups.values()) {
          if (g.mesh) this.dropMesh(g.mesh);
          this.dropGhost(g);
          this.groups.delete(g);
        }
        t.geom.dispose();
      }
      if (left.length) this.templates.set(hash, left);
      else this.templates.delete(hash);
    }
    this.bounds = null;
    for (const c of keep)
      if (c.mesh.geometry.boundingBox) (this.bounds ??= new THREE.Box3()).union(c.mesh.geometry.boundingBox);
    for (const g of this.groups) (this.bounds ??= new THREE.Box3()).union(g.box);
    for (const t of this.tiles)
      for (const m of t.meshes) {
        m.updateMatrixWorld();
        (this.bounds ??= new THREE.Box3()).union(
          _box.copy(m.geometry.boundingBox as THREE.Box3).applyMatrix4(m.matrixWorld),
        );
      }
    this.viewCube.el.hidden = !keep.length && !this.groups.size && !this.tiles.length;
    this.controls.pivot = null;
    const inSlot = (id: number) => Math.floor(id / ID_STRIDE) === slot;
    for (const id of [...this.elements.keys()]) if (inSlot(id)) this.elements.delete(id);
    for (const set of [this.hidden, ...this.aside.values(), this.faint, this.ofHiddenClasses])
      for (const id of [...set]) if (inSlot(id)) set.delete(id);
    if (this.selected.some(inSlot)) {
      this.selected = this.selected.filter((id) => !inSlot(id));
      this.selectedSet = new Set(this.selected);
      this.onSelect(this.selected);
    }
    if (!this.chunks.length && !this.groups.size && !this.tiles.length) this.base = null;
    this.onVisibility();
    this.geometryChanged(inSlot);
    this.changed();
  }

  /** Removes every model. */
  async clear(): Promise<void> {
    const slots = new Set(this.chunks.map((c) => c.slot));
    for (const g of this.groups) slots.add(g.template.slot);
    for (const t of this.tiles) slots.add(t.slot);
    for (const slot of slots) this.removeModel(slot);
    this.elements.clear();
    for (const set of [this.hidden, ...this.aside.values(), this.faint, this.ofHiddenClasses]) set.clear();
    this.selected = [];
    this.selectedSet.clear();
    this.base = null;
    this.changed();
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frame);
    this.resizeObserver.disconnect();
    this.host.removeEventListener("wheel", this.onWheel, { capture: true });
    this.viewCube.dispose();
    this.section.dispose();
    this.measure.dispose();
    this.controls.dispose();
    void this.clear();
    for (const m of this.materials.values()) m.dispose();
    for (const m of this.instMaterials.values()) m.dispose();
    for (const m of this.tileMaterials.values()) m.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  // ---------- camera ----------

  /** The camera to every visible element, or to the given elements, seen from the south-east and above. */
  async fit(ids?: readonly number[]): Promise<void> {
    this.resize(); // a panel that opened with the same click
    const f = this.framing(ids);
    if (!f) return;
    this.stopCamera();
    this.slide = null;
    this.shift = 0;
    this.lens();
    this.camera.position.copy(f.center).addScaledVector(new THREE.Vector3(0.6, 0.7, 0.9).normalize(), f.dist);
    this.controls.target.copy(f.center);
    this.controls.update();
    this.changed();
  }

  /**
   * Turns the camera to look from a direction (+Y up, +Z front, +X right; need not be unit), the visible elements
   * fitted to the view, in a short glide (at once where the system asks for reduced motion). The view cube's clicks.
   */
  viewFrom(dir: Dir): void {
    const f = this.framing();
    if (!f) return;
    this.stopCamera();
    this.slideTo(0);
    const t = this.controls.target;
    const from = new THREE.Vector3().subVectors(this.camera.position, t);
    const d0 = from.length();
    from.divideScalar(d0 || 1);
    const to = viewDirection(dir);
    this.glide = {
      t0: performance.now(),
      target: [t.clone(), f.center],
      dir: from,
      turn: new THREE.Quaternion().setFromUnitVectors(from, to),
      dist: [d0 || f.dist, f.dist],
    };
    if (reducedMotion()) this.glide.t0 -= GLIDE_MS;
    this.changed();
  }

  /** One frame of the glide: the direction turns along the shorter arc, the distance changes evenly in scale. */
  private glideStep(): void {
    const g = this.glide;
    if (!g) return;
    const s = Math.min((performance.now() - g.t0) / GLIDE_MS, 1);
    const e = ease(s);
    const turn = new THREE.Quaternion().slerp(g.turn, e);
    const dist = g.dist[0] * (g.dist[1] / g.dist[0]) ** e;
    this.controls.target.lerpVectors(g.target[0], g.target[1], e);
    this.camera.position.copy(g.dir).applyQuaternion(turn).multiplyScalar(dist).add(this.controls.target);
    if (s >= 1) this.glide = null;
    this.dirty = true;
  }

  /** Ends a glide and lets the pivot go: the camera is about to be set. */
  private stopCamera(): void {
    this.glide = null;
    this.controls.pivot = null;
  }

  /** Where the camera looks at the visible (or the given) elements from, and how far: and the clip planes for it. */
  private framing(ids?: readonly number[]): { center: THREE.Vector3; dist: number } | null {
    const box = new THREE.Box3();
    if (ids) {
      for (const id of ids) {
        const kept = this.keptBox(id);
        if (kept) box.union(kept);
      }
    } else {
      for (const id of this.elements.keys()) {
        const kept = this.gone(id) ? null : this.keptBox(id);
        if (kept) box.union(kept);
      }
    }
    if (box.isEmpty()) return null;
    const center = box.getCenter(new THREE.Vector3());
    const r = Math.max(box.getSize(new THREE.Vector3()).length() / 2, 0.5);
    // the narrower of the two angles of view: a tall, narrow view fits by its width
    const half = (this.camera.fov * Math.PI) / 360;
    const dist = r / Math.sin(Math.min(half, Math.atan(Math.tan(half) * this.camera.aspect)));
    this.camera.near = Math.max(dist / 1000, 0.01);
    this.camera.far = dist * 50;
    this.camera.updateProjectionMatrix();
    return { center, dist };
  }

  /** What the section leaves of an element's box; null: nothing. */
  private keptBox(id: number): THREE.Box3 | null {
    const e = this.elements.get(id);
    return e ? this.section.kept(e.box) : null;
  }

  /** The view cube's words in the interface's language. */
  setViewCubeLabels(labels: Partial<CubeLabels>): void {
    this.viewCube.setLabels(labels);
  }

  /**
   * The wheel: a step toward or away from the point under the cursor, its size a share of the distance to it. The ray is
   * cast once per gesture (a run of wheel events in one place with nothing else moving the camera): moving along it
   * keeps that point under the cursor.
   */
  private onWheel = (e: WheelEvent) => {
    const el = this.renderer.domElement;
    if (e.target !== el && !this.section.owns(e.target)) return;
    e.preventDefault();
    e.stopPropagation(); // OrbitControls' own wheel zoom stays out
    const r = el.getBoundingClientRect();
    const px = wheelPixels(e, r.height);
    if (!px || !r.width) return;
    if (this.section.wheel(e, r.height)) return;
    this.glide = null;
    const cam = this.camera.position;
    const target = this.controls.target;
    const w = this.wheelAt;
    const now = performance.now();
    const eps = (1e-6 * cam.distanceTo(target)) ** 2;
    const fresh =
      now - w.t > 300 ||
      Math.abs(e.clientX - w.x) > 4 ||
      Math.abs(e.clientY - w.y) > 4 ||
      cam.distanceToSquared(w.pos) > eps ||
      target.distanceToSquared(w.target) > eps;
    if (fresh) {
      w.x = e.clientX;
      w.y = e.clientY;
      w.point = this.hitNow(e.clientX, e.clientY)?.point ?? null;
      // tiles' triangles are tried in Rust: the gesture's later steps aim at what it finds
      if (this.tiles.length) {
        const gesture = ++w.gesture;
        void this.hitAt(e.clientX, e.clientY).then((hit) => {
          if (gesture === w.gesture && hit) w.point = hit.point;
        });
      }
    }
    w.t = now;
    let dir: THREE.Vector3;
    let hit: number | null = null;
    if (w.point) {
      dir = new THREE.Vector3().subVectors(w.point, cam);
      hit = dir.length();
      dir.divideScalar(hit || 1);
    } else {
      this.castRay(e.clientX, e.clientY);
      dir = this.ray.ray.direction.clone();
    }
    const scale = wheelScale(px);
    const size = this.bounds ? this.bounds.getSize(new THREE.Vector3()).length() : 1;
    const next = zoomStep({ position: cam, target }, dir, hit, scale, {
      standoff: this.camera.near * 3,
      floor: Math.max(size * 0.005, this.camera.near * 4),
    });
    // out no further than the far plane leaves the model in view
    if (
      scale > 1 &&
      this.bounds &&
      next.position.distanceTo(this.bounds.getCenter(new THREE.Vector3())) + size / 2 > this.camera.far
    )
      return;
    cam.copy(next.position);
    target.copy(next.target);
    this.controls.update();
    w.pos.copy(cam);
    w.target.copy(target);
    this.changed();
  };

  // ---------- selection ----------

  /** Highlights elements (one, a group of them, or none). */
  async select(ids: readonly number[]): Promise<void> {
    const next = [...new Set(ids)];
    const now = new Set(next);
    const before = this.selectedSet;
    const changed = [...this.selected.filter((id) => !now.has(id)), ...next.filter((id) => !before.has(id))];
    this.selected = next;
    this.selectedSet = now;
    this.paint(changed);
    this.onSelect(next);
    this.changed();
  }

  /** The colour of selected elements (the theme's --highlight-3d); the current selection is redrawn in it. */
  async setHighlight(color: THREE.ColorRepresentation): Promise<void> {
    const next = new THREE.Color(color);
    if (next.equals(this.highlight)) return;
    this.highlight = next;
    this.paint(this.selected);
    this.changed();
  }

  get selection(): readonly number[] {
    return this.selected;
  }

  // ---------- visibility ----------

  /** Whether the element has geometry in the view (geometry left out is not). */
  has(id: number): boolean {
    return this.elements.has(id) && !this.isAside(id, OUT);
  }

  /** Every element with geometry (not what is left out). */
  ids(): number[] {
    const out = this.aside.get(OUT);
    const all = [...this.elements.keys()];
    return out?.size ? all.filter((id) => !out.has(id)) : all;
  }

  /**
   * Leaves geometry out of the view for good: not drawn, not picked, and no longer the view's (`has`, `ids`), so
   * nothing shows, counts or brings it back. For what has geometry yet is no element of the model (an opening drawn
   * instanced, which does not tell its class). Its model's removal takes it away.
   */
  leaveOut(ids: Iterable<number>): void {
    this.mark(this.asideFor(OUT), ids, true);
  }

  isVisible(id: number): boolean {
    return !this.gone(id);
  }

  /** Not drawn: hidden or set aside. */
  private gone(id: number): boolean {
    return this.hidden.has(id) || this.isAside(id);
  }

  /** How many elements with geometry are visible (of every model in the view). */
  get visibleCount(): number {
    return this.elements.size - this.asideIds().size - this.hiddenCount;
  }

  /** How many elements with geometry are hidden; those set aside do not count. */
  get hiddenCount(): number {
    let n = 0;
    for (const id of this.hidden) if (!this.isAside(id)) n++;
    return n;
  }

  async setVisible(ids: Iterable<number>, on: boolean): Promise<void> {
    this.mark(this.hidden, ids, !on);
  }

  /**
   * Sets elements aside, or takes them back: not drawn, yet not among the hidden (`hiddenCount`), and `setVisible` does
   * not bring them back. What hides them otherwise stays as it was: `why` keeps apart what sets elements aside, and an
   * element is back when nothing does. "class": the option's `hiddenClasses`.
   */
  setAside(ids: Iterable<number>, on: boolean, why: string = CLASS): void {
    this.mark(this.asideFor(why), ids, on);
  }

  /** Whether an element is set aside: for this reason, or for any. */
  isAside(id: number, why?: string): boolean {
    if (why != null) return !!this.aside.get(why)?.has(id);
    for (const set of this.aside.values()) if (set.has(id)) return true;
    return false;
  }

  private asideFor(why: string): Set<number> {
    let set = this.aside.get(why);
    if (!set) this.aside.set(why, (set = new Set()));
    return set;
  }

  /** Every element set aside. */
  private asideIds(): ReadonlySet<number> {
    const sets = [...this.aside.values()].filter((s) => s.size);
    return sets.length === 1 ? sets[0] : new Set(sets.flatMap((s) => [...s]));
  }

  /** Draws elements faint, or solid again. The ray passes faint ones: they are not picked, turned about or zoomed to. */
  setSeeThrough(ids: Iterable<number>, on: boolean): void {
    this.mark(this.faint, ids, on);
  }

  /** How opaque the see-through elements are, 0–1: of their materials only, so it costs a frame. At 1 they are solid. */
  setSeeThroughOpacity(opacity: number): void {
    const turned = opacity >= 1 !== this.faintOpacity >= 1;
    this.faintOpacity = opacity;
    if (turned) {
      for (const id of this.faint) this.touch(id);
      this.updateDrawn();
      this.section.refresh();
    }
    for (const of of [this.materials, this.instMaterials, this.tileMaterials]) {
      const mat = of.get(FAINT);
      if (mat) mat.opacity = opacity;
    }
    this.changed();
  }

  /** Whether an element is drawn faint and the ray passes it: see-through, unless those are fully opaque. */
  private isFaint(id: number): boolean {
    return this.faintOpacity < 1 && this.faint.has(id);
  }

  isSeeThrough(id: number): boolean {
    return this.faint.has(id);
  }

  /** Puts elements in a set or takes them out, and draws what changed. */
  private mark(set: Set<number>, ids: Iterable<number>, on: boolean): void {
    let changed = false;
    for (const id of ids) {
      if (!this.elements.has(id) || set.has(id) === on) continue;
      changed = true;
      if (on) set.add(id);
      else set.delete(id);
      this.touch(id);
    }
    if (!changed) return;
    this.updateDrawn();
    this.section.refresh();
    if (set !== this.faint) this.onVisibility();
    this.changed();
  }

  /** How an element is drawn changed: its meshes are drawn anew by `updateDrawn`. */
  private touch(id: number): void {
    const e = this.elements.get(id);
    for (const p of e?.parts ?? []) this.touched.add(p.chunk);
    for (const p of e?.placed ?? []) this.touchedGroups.add(p.group);
    for (const r of e?.tiles ?? []) {
      this.writeTexel(r.tile, r.part);
      this.touchedTiles.add(r.tile);
    }
  }

  private updateDrawn(): void {
    for (const c of this.touched) this.drawChunk(c);
    this.touched.clear();
    for (const g of this.touchedGroups) this.drawGroup(g);
    this.touchedGroups.clear();
    for (const t of this.touchedTiles) this.drawTile(t);
    this.touchedTiles.clear();
  }

  /**
   * A see-through twin with its depth (a child: it goes and is placed, shown and clipped with the twin), drawn before
   * the colour of any twin, so each pixel blends only the nearest see-through surface.
   */
  private withDepth<M extends THREE.Mesh>(ghost: M, depth: M): M {
    depth.renderOrder = DEPTH_ORDER;
    ghost.renderOrder = FAINT_ORDER;
    ghost.add(depth);
    return ghost;
  }

  /** Whether a see-through twin, and its depth, are culled by the camera's view. */
  private setCulled(ghost: THREE.Object3D, on: boolean): void {
    ghost.frustumCulled = on;
    for (const c of ghost.children) c.frustumCulled = on;
  }

  /** What a merged mesh draws, and its twin of the see-through elements (drawn.ts); one with nothing to draw is left out. */
  private drawChunk(c: Chunk): void {
    const geom = c.mesh.geometry;
    const attr = geom.index as THREE.BufferAttribute;
    const copy = attr.array === c.ind ? null : (attr.array as Chunk["ind"]);
    const how = (id: number) => (this.gone(id) ? null : this.isFaint(id) ? "faint" : "solid");
    const { index, solid, faint } = drawn(c.ind, c.parts, how, copy);
    if (copy || index !== c.ind) attr.needsUpdate = true;
    attr.array = index;
    geom.setDrawRange(0, solid + faint);
    const mixed = solid > 0 && faint > 0;
    if (faint && !c.ghost) {
      c.ghost = this.withDepth(
        new THREE.Mesh(geom, this.material(FAINT)),
        new THREE.Mesh(geom, this.material(FAINT_DEPTH)),
      );
      this.setCulled(c.ghost, c.mesh.frustumCulled);
      this.section.group.add(c.ghost);
    } else if (!faint && c.ghost) {
      this.section.group.remove(c.ghost);
      c.ghost = null;
    }
    // mixed: the geometry has two groups, and each of the two meshes a material for its own only (three skips the other)
    geom.clearGroups();
    if (mixed) {
      geom.addGroup(0, solid, 0);
      geom.addGroup(solid, faint, 1);
    }
    c.mesh.material = mixed ? [c.material] : c.material;
    if (c.ghost)
      for (const [m, alpha] of [
        [c.ghost, FAINT],
        [c.ghost.children[0] as THREE.Mesh, FAINT_DEPTH],
      ] as const)
        m.material = mixed ? ([undefined, this.material(alpha)] as THREE.Material[]) : this.material(alpha);
    c.mesh.visible = solid > 0;
  }

  /** What an instanced mesh draws, and its twin of the see-through occurrences; one with nothing to draw is left out. */
  private drawGroup(g: InstGroup): void {
    const mesh = g.mesh;
    if (!mesh) return;
    let solid = 0;
    let faint = 0;
    for (const p of g.parts) {
      if (this.gone(p.id)) continue;
      if (this.isFaint(p.id)) faint++;
      else solid++;
    }
    if (!faint) this.dropGhost(g);
    else if (!g.ghost) {
      const n = mesh.instanceMatrix.count;
      const ghost = new THREE.InstancedMesh(g.template.geom, this.instMaterial(FAINT), n);
      const depth = new THREE.InstancedMesh(g.template.geom, this.instMaterial(FAINT_DEPTH), n);
      depth.instanceMatrix = ghost.instanceMatrix; // the same occurrences, one copy
      ghost.instanceColor = mesh.instanceColor;
      g.ghost = this.withDepth(ghost, depth);
      this.section.group.add(g.ghost);
    }
    for (const p of g.parts) this.writeInstance(p);
    const depth = g.ghost?.children[0] as THREE.InstancedMesh | undefined;
    for (const m of [mesh, g.ghost, depth]) {
      if (!m) continue;
      m.count = g.parts.length;
      m.boundingBox = g.box.clone();
      m.boundingSphere = g.box.getBoundingSphere(new THREE.Sphere());
    }
    mesh.visible = solid > 0;
  }

  /** Which of a tile's meshes are drawn: its colour table tells the parts of each (`writeTexel`). */
  private drawTile(t: TileMesh): void {
    let solid = false;
    let faint = false;
    for (const id of t.ids) {
      if (this.gone(id)) continue;
      if (this.isFaint(id)) faint = true;
      else solid = true;
    }
    if (!faint) {
      for (const m of t.ghosts) this.section.group.remove(m);
      t.ghosts = [];
    } else if (!t.ghosts.length)
      t.ghosts = t.meshes.map((m) => {
        const depth = new THREE.Mesh(m.geometry, this.tileMaterial(FAINT_DEPTH));
        depth.userData.table = t.table;
        const ghost = this.withDepth(new THREE.Mesh(m.geometry, this.tileMaterial(FAINT)), depth);
        ghost.position.copy(m.position);
        ghost.scale.copy(m.scale);
        ghost.userData.table = t.table;
        this.setCulled(ghost, m.frustumCulled);
        this.section.group.add(ghost);
        return ghost;
      });
    for (const m of t.meshes) m.visible = !t.waiting && (solid || !faint);
    for (const m of t.ghosts) m.visible = !t.waiting;
  }

  // ---------- picking ----------

  /** On the host, for the canvas only (the canvas is replaced when the GPU drops it; the view cube is not the model). */
  private pickEvents(): void {
    const el = this.host;
    const onCanvas = (e: Event) => e.target === this.renderer.domElement;
    let down: { x: number; y: number } | null = null;
    el.addEventListener("pointerdown", (e) => {
      if (!onCanvas(e)) return;
      // only the left button (a finger, a pen) picks: the others pan, a second finger pinches
      down = e.button === 0 && e.isPrimary ? { x: e.clientX, y: e.clientY } : null;
      this.glide = null;
      if (!e.isPrimary) return; // a second finger pinches or pans: the first one's pivot stays
      // the turn's pivot: the model under the pointer; nothing there, the view's centre as before
      const press = ++this.press;
      const pivot = (hit: RayHit | null) => {
        this.controls.pivot = hit?.point ?? null;
        if (!hit) return;
        // the target onto the view's axis at the hit's depth: the view does not change, but pan follows the pointer
        const cam = this.camera.position;
        const forward = new THREE.Vector3().subVectors(this.controls.target, cam).normalize();
        const depth = forward.dot(new THREE.Vector3().subVectors(hit.point, cam));
        if (depth > this.camera.near) this.controls.target.copy(cam).addScaledVector(forward, depth);
      };
      pivot(this.hitNow(e.clientX, e.clientY));
      // tiles' triangles are tried in Rust: the pivot follows when it answers, if the camera has not moved since
      if (this.tiles.length) {
        const pose = this.camera.position.clone();
        void this.hitAt(e.clientX, e.clientY).then((hit) => {
          if (press === this.press && this.camera.position.equals(pose)) pivot(hit);
        });
      }
    });
    el.addEventListener("pointerup", (e) => {
      // a drag turns the camera; only a click picks
      if (!onCanvas(e) || e.button !== 0 || !down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) return;
      const tool = this.tool;
      if (tool) return void this.hitAt(e.clientX, e.clientY).then((hit) => tool === this.tool && tool.click(hit));
      const add = e.ctrlKey || e.metaKey || e.shiftKey;
      void this.pickAt(e.clientX, e.clientY).then((id) => this.onPick(id, add, { x: e.clientX, y: e.clientY }));
    });
    const over = (e: PointerEvent) => {
      const on = this.tool && !e.buttons && e.pointerType !== "touch" && onCanvas(e) && e.type === "pointermove";
      this.hoverAt = on ? { x: e.clientX, y: e.clientY, t: performance.now() } : null;
      if (!on) this.tool?.hover(null);
    };
    for (const type of ["pointermove", "pointerdown", "pointerleave"] as const) el.addEventListener(type, over);
    // Windows: a middle press would start the browser's autoscroll
    el.addEventListener("mousedown", (e) => {
      if (e.button === 1) e.preventDefault();
    });
  }

  /** A tool takes the clicks, or (null) they select again. */
  setTool(tool: ViewTool | null): void {
    this.tool?.hover(null);
    this.tool = tool;
    this.hoverAt = null;
    this.host.toggleAttribute("data-tool", tool != null);
  }

  /** Tells the tool what is under the pointer: at most once a frame, with geometry tiles once the pointer rests. */
  private hoverStep(now: number): void {
    const at = this.hoverAt;
    const tool = this.tool;
    if (!at || !tool || this.hovering || (this.tiles.length && now - at.t < HOVER_REST_MS)) return;
    this.hoverAt = null;
    this.hovering = true;
    const press = this.press;
    void this.hitAt(at.x, at.y).then((hit) => {
      this.hovering = false;
      if (tool === this.tool && press === this.press) tool.hover(hit);
    });
  }

  /** The element under a point of the page (client coordinates), or null. */
  async pickAt(clientX: number, clientY: number): Promise<number | null> {
    return (await this.hitAt(clientX, clientY))?.id ?? null;
  }

  /** The ray through a point of the page from the camera; false when the view has no size. */
  private castRay(clientX: number, clientY: number): boolean {
    this.resize(); // a panel may have closed since the last frame: the picture of the view's new size, not the old one's
    const r = this.renderer.domElement.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    this.camera.updateMatrixWorld();
    this.ray.setFromCamera(ndc, this.camera);
    return true;
  }

  /** What the ray passes: elements not drawn, and see-through ones. */
  private passed(id: number): boolean {
    return this.gone(id) || this.isFaint(id);
  }

  /** The visible element under a point of the page of the merged and instanced meshes (tiles left out); null for none. */
  private hitNow(clientX: number, clientY: number): RayHit | null {
    if (!this.elements.size || !this.castRay(clientX, clientY)) return null;
    const ray = this.ray.ray;
    const span = this.section.span(ray, this.camera.near);
    if (!span) return null;
    const { near, far } = span;
    return this.section.capHit(ray, span) ?? raycastElements(ray, this.elements, (id) => this.passed(id), near, far);
  }

  /**
   * The visible element under a point of the page, and where the ray meets it; null for none. The merged and
   * instanced meshes are tried here; the tiles' elements whose box the ray meets nearer than that go to their model's
   * source (Rust, on the tiles on disk), nearest box first.
   */
  private async hitAt(clientX: number, clientY: number): Promise<RayHit | null> {
    let best = this.hitNow(clientX, clientY);
    if (!this.tiles.length || !this.elements.size) return best;
    const ray = this.ray.ray.clone();
    const span = this.section.span(ray, this.camera.near);
    if (!span) return null;
    const { near, far } = span;
    const bySlot = new Map<number, { d: number; id: number; parts: [number, number][] }[]>();
    for (const [id, e] of this.elements) {
      if (!e.tiles.length || this.passed(id) || !ray.intersectBox(e.box, _hit)) continue;
      const d = _hit.distanceTo(ray.origin);
      if (d > Math.min(best?.distance ?? far, far)) continue;
      const slot = Math.floor(id / ID_STRIDE);
      let list = bySlot.get(slot);
      if (!list) bySlot.set(slot, (list = []));
      list.push({ d, id, parts: e.tiles.map((r) => [r.tile.index, r.part] as [number, number]) });
    }
    const base = this.base ?? [0, 0, 0];
    const answers = await Promise.all(
      [...bySlot].map(async ([slot, list]) => {
        const source = this.sources.get(slot);
        if (!source) return null;
        list.sort((a, b) => a.d - b.d);
        const o = source.origin;
        const tileRay: TileRay = {
          origin: [ray.origin.x + base[0] - o[0], ray.origin.y + base[1] - o[1], ray.origin.z + base[2] - o[2]],
          dir: [ray.direction.x, ray.direction.y, ray.direction.z],
        };
        const candidates = list.map((c) => ({ boxDistance: c.d, parts: c.parts }));
        const hit = await source.pick(tileRay, candidates, near).catch((e) => {
          console.warn(`open-model-viewer: the pick failed (${e})`);
          return null;
        });
        return hit ? { ...hit, id: list[hit.candidate].id } : null;
      }),
    );
    for (const a of answers) {
      // a model removed or an element hidden meanwhile is not hit
      if (!a || !this.elements.has(a.id) || this.passed(a.id)) continue;
      if (a.distance > far || (best && a.distance >= best.distance)) continue;
      const normal = new THREE.Vector3(...a.normal);
      if (normal.dot(ray.direction) > 0) normal.negate();
      best = { id: a.id, distance: a.distance, point: ray.at(a.distance, new THREE.Vector3()), normal };
    }
    return best;
  }

  /** Where an element, or several, is on the page (client coordinates of their box's centre); null: not in front. */
  screenPoint(ids: number | readonly number[]): { x: number; y: number } | null {
    const box = new THREE.Box3();
    for (const id of typeof ids === "number" ? [ids] : ids) {
      const e = this.elements.get(id);
      if (e) box.union(e.box);
    }
    if (box.isEmpty()) return null;
    this.resize(); // as in castRay
    const p = box.getCenter(new THREE.Vector3()).project(this.camera);
    if (p.z > 1) return null;
    const r = this.renderer.domElement.getBoundingClientRect();
    return { x: r.left + ((p.x + 1) / 2) * r.width, y: r.top + ((1 - p.y) / 2) * r.height };
  }

  // ---------- section ----------

  /** An element's lowest and highest point, in metres from IFC's zero; null: it is not in the view. */
  heights(id: number): [low: number, high: number] | null {
    const box = this.elements.get(id)?.box;
    const y = this.base?.[1] ?? 0;
    return box ? [box.min.y + y, box.max.y + y] : null;
  }

  /** The box around an element's geometry in the models' common frame: min x, y, z, max x, y, z in metres. Exact, also
   *  of an element drawn from a template (its `box` is around the template's box). Null: it is not in the view, or so
   *  far from the first model that the view's coordinates are no longer good to a millimetre. */
  boxOf(id: number): number[] | null {
    const e = this.elements.get(id);
    if (!e || e.box.isEmpty()) return null;
    if ([...e.box.min.toArray(), ...e.box.max.toArray()].some((v) => Math.abs(v) >= EXACT)) return null;
    let box = e.box;
    if (e.placed.length && !e.tiles.length) {
      box = new THREE.Box3();
      for (const { chunk, v0, vn } of e.parts)
        for (let i = v0 * 3; i < (v0 + vn) * 3; i += 3) box.expandByPoint(_hit.fromArray(chunk.pos, i));
      for (const { template, matrix } of e.placed) {
        _m4.fromArray(matrix);
        for (let i = 0; i < template.pos.length; i += 3)
          box.expandByPoint(_hit.fromArray(template.pos, i).applyMatrix4(_m4));
      }
    }
    const base = this.base ?? [0, 0, 0];
    return [box.min.x, box.min.y, box.min.z, box.max.x, box.max.y, box.max.z].map((v, i) => v + base[i % 3]);
  }

  /** Cuts away what is above a height, in metres from IFC's zero. */
  cutAbove(height: number): void {
    this.section.cutAbove(height - (this.base?.[1] ?? 0));
  }

  /** An element's triangles; those in geometry tiles are read again. */
  private async triangles(id: number): Promise<CutMesh[]> {
    const e = this.elements.get(id);
    const out: CutMesh[] = [];
    for (const { chunk: c, i0, in: n } of e?.parts ?? [])
      out.push({ pos: c.pos, stride: 3, ind: c.ind, i0, in: n, matrix: null });
    for (const { template: t, matrix } of e?.placed ?? [])
      out.push({ pos: t.pos, stride: 3, ind: t.ind, i0: 0, in: t.ind.length, matrix });
    for (const t of new Set(e?.tiles.map((r) => r.tile))) {
      const { groups, parts, scale: s } = decodeTile(await t.source.load(t.index));
      const { x, y, z } = t.meshes[0].position;
      const matrix = [s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, x, y, z, 1];
      parts.forEach((p, k) => {
        const g = groups[p.group];
        if (t.ids[k] === id) out.push({ pos: g.positions, stride: 4, ind: g.indices, i0: p.i0, in: p.in, matrix });
      });
    }
    return out;
  }

  /** The models as the cut surfaces need them: solid, opaque elements. */
  private capModel(): CapModel {
    const drawn = (id: number) => !this.passed(id);
    const linear = (c: ArrayLike<number>): [number, number, number] => {
      const { r, g, b } = new THREE.Color().setRGB(c[0] / 255, c[1] / 255, c[2] / 255, THREE.SRGBColorSpace);
      return [r, g, b];
    };
    return {
      drawn,
      crossed: (p) => {
        const out: number[] = [];
        for (const [id, e] of this.elements) if (crosses(p, e.box) && drawn(id)) out.push(id);
        return out;
      },
      parts: (id) => {
        const e = this.elements.get(id);
        const out: CapPart[] = [];
        for (const { chunk: c, i0, in: n, rgb } of e?.parts ?? [])
          if (!c.material.transparent)
            out.push({ pos: c.pos, stride: 3, ind: c.ind, i0, in: n, matrix: null, rgb: linear(rgb) });
        for (const { template: t, group, matrix, rgb } of e?.placed ?? [])
          if (group.alpha >= 1) out.push({ pos: t.pos, stride: 3, ind: t.ind, i0: 0, in: t.ind.length, matrix, rgb });
        return out;
      },
      tiles: (id) => [...new Set(this.elements.get(id)?.tiles.map((r) => r.tile))],
      load: async (tile, ids) => {
        const t = tile as TileMesh;
        const { groups, parts, scale: s } = decodeTile(await t.source.load(t.index));
        if (!this.tiles.includes(t)) return null; // removed meanwhile
        const { x, y, z } = t.meshes[0].position;
        const matrix = [s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, x, y, z, 1];
        const out = new Map<number, CapPart[]>();
        parts.forEach((p, k) => {
          const g = groups[p.group];
          const id = t.ids[k];
          if (g.alpha < 1 || !ids.has(id)) return;
          const part = {
            pos: g.positions,
            stride: 4,
            ind: g.indices,
            i0: p.i0,
            in: p.in,
            matrix,
            rgb: linear(p.colour),
          };
          out.set(id, [...(out.get(id) ?? []), part]);
        });
        return out;
      },
      highlight: (id) => (this.selectedSet.has(id) ? [this.highlight.r, this.highlight.g, this.highlight.b] : null),
    };
  }

  // ---------- measuring (benchmarks) ----------

  /** Turns the camera about its target around the vertical axis by `angle` radians; drawn in the next frame. */
  orbit(angle: number): void {
    this.stopCamera();
    const t = this.controls.target;
    this.camera.position
      .sub(t)
      .applyAxisAngle(new THREE.Vector3(0, 1, 0), angle)
      .add(t);
    this.camera.lookAt(t);
    this.changed();
  }

  /**
   * Draws a frame now and waits for the GPU to finish it: the frame's whole cost, without waiting for the display.
   * The view's own loop does not draw the same frame again.
   */
  async measureFrame(): Promise<{ ms: number; drawCalls: number; triangles: number }> {
    this.controls.update();
    // this frame's counts only (three adds up every render of one animation frame)
    this.renderer.info?.reset?.();
    const t0 = performance.now();
    this.renderer.render(this.scene, this.camera);
    this.dirty = false;
    await this.gpuDone();
    const ms = performance.now() - t0;
    return { ms, ...frameCounts(this.renderer.info?.render) };
  }

  /** Waits until the GPU has done the work sent so far (WebGPU: the queue; WebGL: a finish and a 1-pixel read). */
  private async gpuDone(): Promise<void> {
    const b = this.renderer.backend as unknown as
      | { device?: { queue: { onSubmittedWorkDone(): Promise<void> } }; gl?: WebGL2RenderingContext }
      | undefined;
    if (b?.device) return b.device.queue.onSubmittedWorkDone();
    const gl = b?.gl ?? (this.renderer as unknown as { getContext?: () => WebGL2RenderingContext }).getContext?.();
    if (!gl) return;
    gl.finish();
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
  }

  /** The GPU the view draws on, by its names (WebGPU: the device's adapter; WebGL: the unmasked renderer). */
  gpuInfo(): GpuInfo {
    const b = this.renderer.backend as {
      device?: { adapterInfo?: { vendor?: string; architecture?: string; device?: string; description?: string } };
      gl?: WebGL2RenderingContext;
    };
    let vendor = "";
    let name = "";
    let architecture = "";
    if (b.device) {
      const i = b.device.adapterInfo ?? {};
      vendor = i.vendor ?? "";
      name = i.description || i.device || "";
      architecture = i.architecture ?? "";
    } else {
      const gl = b.gl ?? (this.renderer as unknown as { getContext?: () => WebGL2RenderingContext }).getContext?.();
      const ext = gl?.getExtension("WEBGL_debug_renderer_info");
      if (gl && ext) {
        vendor = String(gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) ?? "");
        name = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) ?? "");
      }
    }
    return { vendor, name, architecture, kind: gpuKind(vendor, name, architecture) };
  }

  /** What the view holds and what its last frame cost. */
  debugStats(): ViewerDebugStats {
    let vertices = 0;
    let parts = 0;
    let ranges = 0;
    for (const c of this.chunks) {
      vertices += c.pos.length / 3;
      ranges += c.ranges.length;
    }
    let tileMeshes = 0;
    for (const t of this.tiles)
      for (const m of t.meshes) {
        vertices += m.geometry.getAttribute("position").count;
        tileMeshes++;
      }
    for (const e of this.elements.values()) parts += e.parts.length + e.tiles.length;
    // what the page holds: normals and colours count until they are let go (null once the GPU has them); repeated
    // geometries once each, and the instanced meshes' matrices and colours
    const held: HeldArrays[] = this.chunks.map((c) => ({
      positions: c.pos,
      normals: c.nor,
      colors: c.col,
      indices: c.ind,
      hidden: c.mesh.geometry.index?.array, // the same array as `ind` while all of the mesh is drawn
    }));
    for (const list of this.templates.values())
      for (const t of list)
        held.push({
          positions: t.pos,
          normals: (t.geom.getAttribute("normal") as THREE.BufferAttribute | undefined)?.array as Int8Array | undefined,
          indices: t.ind,
        });
    // tiles: their arrays until the GPU has them (views into the tile's one buffer), and their colour tables
    for (const t of this.tiles) {
      for (const m of t.meshes)
        held.push({
          positions: (m.geometry.getAttribute("position") as THREE.BufferAttribute).array as Uint16Array,
          normals: (m.geometry.getAttribute("normal") as THREE.BufferAttribute).array as Int8Array,
          indices: (m.geometry.index as THREE.BufferAttribute).array as Uint16Array,
        });
      held.push({ colors: t.texels });
    }
    for (const g of this.groups) {
      for (const m of [g.mesh, g.ghost]) held.push({ instances: m?.instanceMatrix.array as Float32Array | undefined });
      held.push({ instances: g.mesh?.instanceColor?.array as Float32Array | undefined });
    }
    const jsBytes = chunkBytes(held);
    const f = frameCounts(this.renderer.info?.render);
    const el = this.renderer.domElement;
    return {
      ...this.stats(),
      chunks: this.chunks.length + tileMeshes,
      vertices,
      jsBytes,
      records: { parts, ranges },
      drawCalls: f.drawCalls,
      frameTriangles: f.triangles,
      pixelRatio: this.renderer.getPixelRatio(),
      canvas: [el.width, el.height],
      cull: { ...this.lastCull },
    };
  }

  /**
   * What the view draws: elements, meshes (merged and instanced: one draw each), triangles (every occurrence's), and
   * of those the repeated geometries uploaded once and their occurrences.
   */
  stats(): { elements: number; meshes: number; triangles: number; templates: number; instances: number } {
    let triangles = 0;
    let instances = 0;
    let templates = 0;
    for (const c of this.chunks) triangles += (c.mesh.geometry.index?.count ?? 0) / 3;
    let tileMeshes = 0;
    for (const t of this.tiles)
      for (const m of t.meshes) {
        triangles += (m.geometry.index?.count ?? 0) / 3;
        tileMeshes++;
      }
    for (const list of this.templates.values()) templates += list.length;
    for (const g of this.groups) {
      instances += g.parts.length;
      triangles += (g.template.ind.length / 3) * g.parts.length;
    }
    return {
      elements: this.elements.size,
      meshes: this.chunks.length + this.groups.size + tileMeshes,
      triangles,
      templates,
      instances,
    };
  }
}

/** FNV-1a over a template's contents (its model, positions, indexes and origin): finds the same one again cheaply. */
function contentHash(slot: number, positions: Float32Array, indices: Uint32Array, origin: number[]): number {
  let h = 0x811c9dc5 ^ slot;
  const mix = (v: number) => {
    h = Math.imul(h ^ v, 0x01000193);
  };
  const words = new Uint32Array(positions.buffer, positions.byteOffset, positions.length);
  for (let i = 0; i < words.length; i++) mix(words[i]);
  for (let i = 0; i < indices.length; i++) mix(indices[i]);
  const o = new Uint32Array(new Float64Array(origin).buffer);
  for (let i = 0; i < o.length; i++) mix(o[i]);
  mix(positions.length);
  return h >>> 0;
}

/** Whether a template was made from this input: its positions (moved by `d` as when it was made) and indexes. */
function sameTemplate(t: Template, input: InstancedInput, d: number[]): boolean {
  const { pos, ind } = t;
  const p = input.positions;
  if (pos.length !== p.length || ind.length !== input.indices.length) return false;
  for (let i = 0; i < p.length; i++) if (pos[i] !== Math.fround(p[i] + d[i % 3])) return false;
  for (let i = 0; i < ind.length; i++) if (ind[i] !== input.indices[i]) return false;
  return true;
}
