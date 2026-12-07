/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The open model outside React: the 3D view, the model index, the tables, the selection and visibility. Components
// read from here and re-render on the store's counters; nothing large is ever copied into React state.
import {
  type Engine,
  ModelIndex,
  type ModelIndexData,
  mergeIndexes,
  type OpenMode,
  offsetIndex,
  openWarning,
  SPATIAL,
  slotOf,
} from "@open-model-viewer/core";
import type { NativeEngine, NativeModel, OpenRequest } from "@open-model-viewer/desktop-bridge";
import { GeometryStreamer, readIndexInWorker } from "@open-model-viewer/engine-ifclite";
import {
  type Agg,
  activeFilters,
  type CatalogSet,
  type ColFilter,
  type Copies,
  catalogOf,
  type Dataset,
  type Filters,
  filterRows,
  findCopies,
  GROUP_SORT,
  type Group,
  groupableKeys,
  groupingAfter,
  LABELS,
  NO_COPIES,
  type Note,
  type Row,
  setPropCols,
  tableView,
  takeoffElements,
  takeoffNotes,
  takeoffTables,
  viewOf,
  withFilter,
} from "@open-model-viewer/takeoff";
import type { TileSource, Viewer } from "@open-model-viewer/viewer";
import { t } from "./i18n/index.ts";
import { type Level, storeyLevels } from "./levels.ts";
import { eyeIds, type Keys, marker, type PickRow, pickRow } from "./selection.ts";
import {
  type ColPrefs,
  openSettings,
  PANEL_W,
  type Selection,
  type Stage,
  setUi,
  type TableScope,
  type Tool,
  toast,
  ui,
  useUi,
} from "./store.ts";
import { byStorey, type Storey, treeElements } from "./tree.ts";

/** An open model: its slot (its elements' ids are slot × ID_STRIDE + express id) and its index, ids in its slot. */
interface OpenModel {
  slot: number;
  name: string;
  size: number;
  data: ModelIndexData;
  seconds: number;
}

/** A row of the tree or the table, and what the inspector shows when it alone is picked. */
export interface SessionRow extends PickRow {
  alone?: Pick<Selection, "title" | "group" | "alike">;
}

/** The class switched on and off as a whole (Spaces in the visibility menu); the 3D view sets it aside as it arrives. */
export const SPACE = "IfcSpace";

/** Why elements are set aside in the 3D view: their class is switched off (the spaces), or their storey is not shown. */
const ASIDE = { class: "class", storey: "storey" } as const;

/** The index of a model whose properties were not read: its file name in the tree, nothing else. */
const noIndex = (name: string): ModelIndexData => ({
  version: 1,
  schema: "",
  tree: { id: 0, type: "IfcProject", name, children: [] },
  sets: [],
  elements: [],
  elevations: {},
});

class Session {
  viewer: Viewer | null = null;
  index: ModelIndex | null = null;
  datasets: Dataset[] = [];
  /** Parts that are in the open models more than once and counted once. */
  copies: Copies = NO_COPIES;
  /** What to tell of how the models' parts were counted. */
  notes: Note[] = [];
  /** The tables' elements: the models' (not their spatial containers), copies left out, in the models' order. */
  elementIds: number[] = [];
  /** Class → its elements (spatial containers included). */
  byClass = new Map<string, number[]>();
  /** The storeys of the models' elements, from the top down; those without a storey last. */
  storeys: Storey[] = [];
  fileName = "";
  /** The table's groups as last shown, by path (the inspector shows a selected group's sums). */
  groups = new Map<string, Group>();
  private models: OpenModel[] = [];
  private catalogs = new Map<string, CatalogSet[]>();
  private abort: AbortController | null = null;
  private geometry = new GeometryStreamer();
  /** Models opened by the desktop app's native engine, by slot (closed in Rust with them). */
  private native = new Map<number, NativeModel>();
  private attached!: () => void;
  /** Resolves once a view is attached (development mode makes and drops one first: use this.viewer after it). */
  private viewerReady = new Promise<void>((r) => {
    this.attached = r;
  });
  private visFrame = 0;
  /** Counts the changes of visibility as they are made (`visVersion` follows at the next frame). */
  private visChanges = 0;
  /** Counts closeAll: a model being opened when its models were replaced or closed is not kept. */
  private epoch = 0;

  attach(v: Viewer): void {
    this.viewer = v;
    v.asideNew = !ui().spaces;
    v.seeThroughNew = ui().seeThrough === "others";
    v.onVisibility = () => {
      this.visChanges++;
      cancelAnimationFrame(this.visFrame);
      this.visFrame = requestAnimationFrame(() => setUi({ visVersion: ui().visVersion + 1 }));
    };
    v.onPick = (id, add, at) => {
      // a click among the solid elements leaves the others see-through as they are
      const pick = (ids: readonly number[]) => this.select({ ids }, false);
      if (id == null) return add ? undefined : pick([]);
      const cur = add ? ui().selection.ids : [];
      pick(cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]);
      if (this.showProperties(at)) this.opener = { id, at, time: performance.now() };
    };
    v.section.onChange = () => setUi({ cuts: v.section.planes.length });
    v.measure.onChange = () => setUi({ measure: { points: v.measure.points, result: v.measure.result } });
    this.attached();
  }

  // ---------- opening ----------
  /** The machine's memory in bytes, when known (the desktop app tells it; some browsers do): shown in the warning. */
  memory: number | null =
    typeof navigator !== "undefined" && "deviceMemory" in navigator
      ? Number((navigator as { deviceMemory?: number }).deviceMemory) * 2 ** 30 || null
      : null;

  /** Opens a file in place of the open models, or (add) next to them. */
  async openFile(f: File, add = false): Promise<void> {
    await this.open(f.name, f.size, async () => f, add);
  }

  /** Opens a model read on demand (the desktop app's file by path: read only once the user let it in). */
  async openLazy(name: string, size: number, read: () => Promise<Blob>, add: boolean): Promise<void> {
    await this.open(name, size, read, add);
  }

  /** A model next to the page (?model=models/x.ifc, several separated by commas): same origin only. */
  async openUrl(path: string, add = false): Promise<void> {
    if (/^[a-z][a-z0-9+.-]*:/i.test(path) || path.startsWith("//")) return;
    const name = decodeURIComponent(path.split("/").pop() || path);
    setUi({ progress: { stage: "read", value: null } });
    try {
      const r = await fetch(path);
      if (!r.ok) throw new Error(`${r.status}`);
      const size = Number(r.headers.get("content-length") ?? 0);
      // the body is read only once the size guard let the model in
      await this.open(
        name,
        size,
        () => r.blob(),
        add,
        () => void r.body?.cancel(),
      );
    } catch (e) {
      setUi({ progress: null });
      toast(t("file.notFound", { path, message: (e as Error).message }));
    }
  }

  /** The open models (for the model list). */
  openModels(): readonly Pick<OpenModel, "slot" | "name" | "size" | "data">[] {
    return this.models;
  }

  /**
   * Where the model goes: next to the open models or in place of them, as asked – unless the models together would be
   * large (the user's notice threshold, @open-model-viewer/core openWarning): then the user is warned with the total
   * size and the machine's memory and decides (next to them, in place of them, or not at all). Nothing is forbidden.
   * Null when the user cancels.
   */
  private decide(name: string, size: number, add: boolean, engine: Engine): Promise<OpenMode | null> {
    const asked: OpenMode = add && this.models.length ? "add" : "replace";
    const w = openWarning(
      size,
      this.models.map((m) => m.size),
      asked,
      engine,
      openSettings(),
    );
    if (!w) return Promise.resolve(asked);
    return new Promise((resolve) =>
      setUi({
        tooLarge: {
          name,
          size: w.total,
          canAdd: w.canAdd,
          memory: this.memory,
          answer: (a) => {
            setUi({ tooLarge: null });
            resolve(a === "cancel" ? null : a);
          },
        },
      }),
    );
  }

  private async open(
    name: string,
    size: number,
    read: () => Promise<Blob>,
    add: boolean,
    skip?: () => void,
  ): Promise<void> {
    this.abort?.abort();
    const abort = new AbortController();
    this.abort = abort;
    const signal = abort.signal;
    let slot = -1;
    let epoch = -1;
    let shown = false; // all of the geometry is in the view: from here on only the properties can fail
    const cancel = () => {
      abort.abort();
      skip?.();
      setUi({ progress: null });
    };
    const progress = (stage: Stage, value: number | null) => {
      if (!signal.aborted) setUi({ progress: { stage, value, cancel } });
    };
    const t0 = performance.now();
    try {
      // the warning comes before a single byte is read (when the size is known)
      let mode = size ? await this.decide(name, size, add, "web") : null;
      if (size && !mode) return cancel();
      progress("read", null);
      const blob = await read();
      if (signal.aborted) return;
      if (!size) mode = await this.decide(name, (size = blob.size), add, "web");
      if (!mode) return cancel();
      const bytes = new Uint8Array(await blob.arrayBuffer());
      if (signal.aborted) return;
      await this.viewerReady;
      const v = this.viewer;
      if (!v) throw new Error("No 3D view");
      await v.ready;
      if (mode === "replace") this.closeAll();
      epoch = this.epoch;
      slot = this.nextSlot();
      // the index in its worker (a copy of the bytes) while the geometry streams into the view
      const indexing = readIndexInWorker(bytes.slice(), { signal });
      indexing.catch(() => {}); // awaited below; an abort must not surface as an unhandled rejection
      progress("geometry", 0);
      let first = true;
      for await (const batch of this.geometry.stream(bytes, {
        signal,
        onProgress: (x) => progress("geometry", x * 0.9),
      })) {
        if (signal.aborted) break;
        v.addMeshes(slot, batch.meshes);
        v.addInstanced(slot, batch.instanced);
        if (first && !this.models.length) await v.fit(); // the first model's first meshes: the camera to them at once
        first = false;
      }
      if (signal.aborted) throw new DOMException("Aborted", "AbortError");
      shown = true;
      progress("properties", 0.95);
      const { index } = await indexing;
      if (signal.aborted) throw new DOMException("Aborted", "AbortError");
      const seconds = (performance.now() - t0) / 1000;
      console.info(`open-model-viewer: ${name} opened in ${Math.round(seconds * 1000)} ms`);
      this.addModel({ slot, name, size, data: offsetIndex(index, slot), seconds });
      await v.fit();
    } catch (e) {
      if (shown && epoch === this.epoch && !this.models.some((m) => m.slot === slot))
        return this.keepWithoutIndex(slot, name, size, t0, e, signal.aborted);
      if (slot >= 0 && !this.models.some((m) => m.slot === slot)) this.dropView(slot);
      if (signal.aborted) return;
      console.error(e);
      toast(t("file.openFailed", { message: (e as Error).message }));
    } finally {
      if (this.abort === abort) {
        this.abort = null;
        setUi({ progress: null });
      }
    }
  }

  /**
   * The desktop app's native engine (large models): Rust maps the file, meshes it into geometry tiles on disk and the
   * view takes them a tile at a time, keeping none once the GPU has it; no bytes of the file come to the page. Then Rust reads the model index (the same data
   * the web reader makes) while the 3D view is already in use, its progress in the status bar; the tables come when it
   * is ready. A reopen reads both from the cache. The index is read only once all of the geometry is in the view, also
   * from the cache: the page's memory peaks with the two together, and that peak is what a small machine runs out of.
   */
  async openNative(engine: NativeEngine, req: OpenRequest, add = false): Promise<void> {
    this.abort?.abort();
    const abort = new AbortController();
    this.abort = abort;
    const signal = abort.signal;
    let slot = -1;
    let epoch = -1;
    let shown = false; // all of the geometry is in the view: from here on only the properties can fail
    let model: NativeModel | null = null;
    const cancel = () => {
      abort.abort();
      setUi({ progress: null, indexing: null });
    };
    const progress = (stage: Stage, value: number | null) => {
      if (!signal.aborted) setUi({ progress: { stage, value, cancel } });
    };
    const indexing = (value: number | null) => {
      if (!signal.aborted) setUi({ indexing: { stage: "properties", value, cancel } });
    };
    const t0 = performance.now();
    try {
      setUi({ indexing: null });
      const mode = await this.decide(req.name, req.size, add, "native");
      if (!mode) return cancel();
      progress("read", null);
      await this.viewerReady;
      const v = this.viewer;
      if (!v) throw new Error("No 3D view");
      await v.ready;
      if (mode === "replace") this.closeAll();
      epoch = this.epoch;
      const alone = !this.models.length;
      // Rust counts opens: the same file can be open next to itself, each slot closes its own
      const opened = await engine.open(req);
      model = opened;
      if (signal.aborted) throw new DOMException("Aborted", "AbortError");
      slot = this.nextSlot();
      this.native.set(slot, opened);
      const fromCache = opened.cached;
      progress("geometry", 0);
      let firstMs = 0;
      let source: TileSource | null = null;
      for await (const tile of opened.stream({ signal, onProgress: (x) => progress("geometry", x) })) {
        source ??= {
          origin: tile.origin,
          load: (i) => opened.tile(i),
          pick: (ray, candidates, near) => opened.pick(ray, candidates, near),
        };
        v.addTile(slot, tile.index, tile.buffer, source);
        if (!firstMs) {
          firstMs = performance.now() - t0;
          if (alone) await v.fit(); // next to other models the camera stays until all is in
        }
      }
      if (!alone && !signal.aborted) await v.fit();
      if (signal.aborted) throw new DOMException("Aborted", "AbortError");
      shown = true;
      const geometryMs = performance.now() - t0;
      // the 3D view is in use from here; the properties come in the background
      setUi({ progress: null });
      indexing(null);
      const data = await opened.index({ signal, onProgress: indexing });
      if (signal.aborted) throw new DOMException("Aborted", "AbortError");
      const seconds = (performance.now() - t0) / 1000;
      console.info(
        `open-model-viewer: ${req.name} opened natively in ${Math.round(seconds * 1000)} ms ` +
          `(first geometry ${Math.round(firstMs)} ms, all geometry ${Math.round(geometryMs)} ms, ` +
          `${data.elements.length} elements${fromCache ? ", from cache" : ""})`,
      );
      this.addModel({ slot, name: req.name, size: req.size, data: offsetIndex(data, slot), seconds });
    } catch (e) {
      // the model stays in the view without its properties: reading them failed or was cancelled
      if (shown && epoch === this.epoch && !this.models.some((m) => m.slot === slot))
        return this.keepWithoutIndex(slot, req.name, req.size, t0, e, signal.aborted);
      if (slot >= 0 && !this.models.some((m) => m.slot === slot)) this.dropView(slot);
      else if (slot < 0) void model?.close();
      if (signal.aborted) return;
      console.error(e);
      toast(t("file.openFailed", { message: (e as Error).message }));
    } finally {
      if (this.abort === abort) {
        this.abort = null;
        setUi({ progress: null, indexing: null });
      }
    }
  }

  /**
   * A model's data without its geometry: the desktop app has no window yet, and answers questions (desktop.ts). The
   * model is opened again, with its geometry, when the window is shown.
   */
  async openData(engine: NativeEngine, req: OpenRequest, add: boolean): Promise<void> {
    const t0 = performance.now();
    let model: NativeModel | null = null;
    setUi({ progress: { stage: "properties", value: null } });
    try {
      model = await engine.open(req);
      const data = await model.index();
      if (!add) this.closeAll();
      const slot = this.nextSlot();
      this.native.set(slot, model);
      const seconds = (performance.now() - t0) / 1000;
      this.addModel({ slot, name: req.name, size: req.size, data: offsetIndex(data, slot), seconds });
    } catch (e) {
      void model?.close();
      console.error(e);
      toast(t("file.openFailed", { message: (e as Error)?.message ?? String(e) }));
    } finally {
      setUi({ progress: null });
    }
  }

  /**
   * A model in the view whose index was not read (an error, or the user cancelled it): it stays in the view and in the
   * model list (closed like any other), its elements are not in the tables, and the user is told why.
   */
  private keepWithoutIndex(slot: number, name: string, size: number, t0: number, e: unknown, cancelled: boolean): void {
    const seconds = (performance.now() - t0) / 1000;
    this.addModel({ slot, name, size, data: offsetIndex(noIndex(name), slot), seconds });
    if (!cancelled) console.error(e);
    toast(
      cancelled
        ? t("file.noPropertiesCancelled", { name })
        : t("file.noProperties", { name, message: (e as Error)?.message ?? String(e) }),
    );
  }

  /** The slot for a model opened now (slots of closed models are not reused while others are open). */
  private nextSlot(): number {
    const used = [...this.models.map((m) => m.slot), ...this.native.keys()];
    return used.length ? Math.max(...used) + 1 : 0;
  }

  /** A model that is in the view, with its index. */
  private addModel(m: OpenModel): void {
    this.models.push(m);
    // repeated geometry and geometry tiles do not tell their class: the spaces among them are known only now
    const spaces = m.data.elements.filter((e) => e.cls === SPACE).map((e) => e.id);
    if (!ui().spaces) this.viewer?.setAside(spaces, true, ASIDE.class);
    this.rebuild();
  }

  /** An open model's elements: those of its index and those in the view (a model without an index has only these). */
  modelIds(slot: number): number[] {
    const ids = [...(this.index?.elements() ?? []).map((e) => e.id), ...(this.viewer?.ids() ?? [])];
    return [...new Set(ids.filter((id) => slotOf(id) === slot))];
  }

  /** Removes a model's meshes (and starts a new shared frame when nothing is left). */
  private dropView(slot: number): void {
    this.viewer?.removeModel(slot);
    void this.native.get(slot)?.close();
    this.native.delete(slot);
    if (!this.models.length) this.geometry.reset();
    // see-through ends with its elements: the solid ones the others were faint around, or the last one made faint
    const v = this.viewer;
    const which = ui().seeThrough;
    if (v && which !== "none" && v.ids().every((id) => v.isSeeThrough(id) === (which === "others"))) this.allSolid();
  }

  /** Closes one open model. */
  closeModel(slot: number): void {
    if (!this.models.some((m) => m.slot === slot)) return;
    this.models = this.models.filter((m) => m.slot !== slot);
    this.select({ ids: ui().selection.ids.filter((id) => slotOf(id) !== slot) }, false);
    this.dropView(slot);
    this.rebuild();
  }

  /** Closes every model. */
  closeAll(): void {
    this.epoch++;
    const slots = this.models.map((m) => m.slot);
    this.models = [];
    this.select({ ids: [] });
    for (const s of slots) this.dropView(s);
    this.geometry.reset();
    this.rebuild();
  }

  /** The merged index, the tables and the model info after the open models changed. */
  private rebuild(): void {
    const ms = this.models;
    this.catalogs.clear();
    if (!ms.length) {
      this.index = null;
      this.datasets = [];
      this.copies = NO_COPIES;
      this.notes = [];
      this.elementIds = [];
      this.byClass = new Map();
      this.storeys = [];
      this.fileName = "";
      this.setTool(null);
      this.viewer?.section.clear();
      setUi({
        storeys: null,
        model: null,
        models: [],
        dataVersion: ui().dataVersion + 1,
        treeSearch: "",
        propSearch: "",
      });
      return;
    }
    const index = new ModelIndex(mergeIndexes(ms.map((m) => ({ data: m.data, label: m.name }))));
    this.index = index;
    this.fileName = ms.map((m) => m.name.replace(/\.ifc$/i, "")).join("+");
    this.byClass = new Map(index.classes());
    this.copies = findCopies(index, (id) => this.viewer?.boxOf(id) ?? null);
    this.elementIds = takeoffElements(index, this.copies);
    // what the tree by storey lists, and everything else in the view (it has a storey or it has none)
    this.storeys = byStorey(index, new Set([...treeElements(index, true), ...(this.viewer?.ids() ?? [])]));
    const shown = ui().storeys;
    if (shown) this.showStoreys(shown.keys, shown.anchor);
    this.buildDatasets();
    const rooms = this.datasets.find((d) => d.id === "rooms")?.rows.length ?? 0;
    const tab = ui().tab;
    setUi({
      model: {
        name: ms.map((m) => m.name).join(", "),
        size: ms.reduce((a, m) => a + m.size, 0),
        schema: index.schema,
        elements: this.elementIds.length,
        rooms,
        seconds: ms.reduce((a, m) => a + m.seconds, 0),
      },
      models: ms.map((m) => ({ slot: m.slot, name: m.name, size: m.size })),
      tab: tab === "rooms" && !rooms ? "elements" : tab,
      sort: { key: null, dir: 1 },
    });
  }

  /** The tables in the interface's language (rebuilt when it changes). */
  buildDatasets(): void {
    const m = this.index;
    if (!m) return;
    const L = LABELS[ui().lang];
    this.datasets = takeoffTables(m, L, this.copies, this.elementIds);
    this.notes = takeoffNotes(m, this.copies, this.datasets, L);
    this.catalogs.clear();
    setUi({ dataVersion: ui().dataVersion + 1 });
  }

  // ---------- selection ----------
  /** `solid`: while the others are see-through, what is selected becomes the solid part (an empty selection never). */
  select(sel: Selection, solid = true): void {
    const ids = [...new Set(sel.ids)];
    setUi({ selection: { ...sel, ids }, ...(sel.fromTable ? null : { scopeIds: ids }) });
    void this.viewer?.select(ids);
    if (solid && ui().seeThrough === "others") this.keepSolid(ids);
  }

  /** A click on row `index` of the tree or the table (`list`), its rows in the order shown (selection.ts). */
  pickRow(list: string, rows: readonly SessionRow[], index: number, keys: Keys, fromTable = false): void {
    const { ids, pick } = pickRow(list, rows, index, keys, ui().selection);
    const [only, more] = pick.rows;
    // one row and nothing else: the inspector shows it
    const alone = only && !more && new Set(only[1]).size === ids.length;
    this.select({ ...(alone ? rows.find((r) => r.key === only[0])?.alone : null), ids, pick, fromTable });
    if (!fromTable) this.showProperties(ids);
  }

  /** The click in the 3D view that opened the right panel: where on the page, and when (performance.now). */
  opener: { id: number; at: { x: number; y: number }; time: number } | null = null;

  /**
   * Elements were clicked, in the 3D view (`clicked`: where on the page) or in the tree (the elements): the right panel
   * opens, and they do not stay under it. Not when the user closed it, or when it would leave next to nothing of the view.
   */
  private showProperties(clicked: { x: number; y: number } | readonly number[]): boolean {
    const s = ui();
    const v = this.viewer;
    if (!v || s.right || !s.rightAuto || !s.selection.ids.length) return false;
    if (v.renderer.domElement.clientWidth - s.rightW < PANEL_W.min) return false;
    const at = "x" in clicked ? clicked : v.screenPoint(clicked);
    if (at) v.keepInView(at);
    setUi({ right: true });
    return true;
  }

  selectAll(): void {
    const v = this.viewer;
    if (!v) return;
    this.select({ ids: v.ids().filter((id) => v.isVisible(id)), title: t("view.allVisible") });
  }

  fit(ids?: readonly number[]): void {
    void this.viewer?.fit(ids);
  }

  // ---------- visibility ----------
  hideSelected(): void {
    const ids = ui().selection.ids;
    if (!ids.length) return;
    this.select({ ids: [] });
    void this.viewer?.setVisible(ids, false);
  }

  async isolate(): Promise<void> {
    const v = this.viewer;
    const keep = new Set(ui().selection.ids);
    if (!v || !keep.size) return;
    await v.setVisible(
      v.ids().filter((id) => !keep.has(id)),
      false,
    );
    v.setAside(keep, false, ASIDE.storey);
    this.show([...keep], true);
  }

  /** The way back to normal: everything shown, uncut, on all storeys and solid; the spaces as their switch says. */
  showAll(): void {
    const v = this.viewer;
    if (!v) return;
    v.section.clear();
    this.allSolid();
    this.showStoreys(null);
    void v.setVisible(v.ids(), true);
    v.setAside(this.spaceIds(), !ui().spaces, ASIDE.class);
  }

  /** Shows or hides elements. Spaces that are switched off and storeys that are not shown come along only when nothing
   *  else is asked for. */
  show(ids: readonly number[], on: boolean): void {
    const v = this.viewer;
    if (!v) return;
    if (on)
      for (const why of Object.values(ASIDE))
        if (ids.every((id) => !v.has(id) || v.isAside(id, why))) v.setAside(ids, false, why);
    void v.setVisible(ids, on);
  }

  /**
   * Only these storeys shown (keys of `storeys`), also of models opened later; null, or none of them in the models: all.
   * What is hidden, or a space while they are off, stays so. `anchor`: where a Shift range starts.
   */
  showStoreys(keys: readonly string[] | null, anchor?: string): void {
    const on = new Set(keys);
    const shown = this.storeys.filter((s) => on.has(s.key)).map((s) => s.key);
    setUi({ storeys: shown.length ? { keys: shown, anchor: anchor ?? shown[0] } : null });
    const split = (aside: boolean) =>
      this.storeys.filter((s) => (shown.length > 0 && !on.has(s.key)) === aside).flatMap((s) => s.ids);
    for (const aside of [true, false]) this.viewer?.setAside(split(aside), aside, ASIDE.storey);
  }

  /** A click on storey `index` in their menu: that one alone, with Ctrl/Cmd and Shift several (selection.ts). */
  pickStorey(index: number, keys: Keys): void {
    const list = "storeys";
    const rows = this.storeys.map((s, i) => ({ key: s.key, depth: 0, open: false, own: [i], ids: () => [i] }));
    const now = ui().storeys;
    const ids = rows.flatMap((r, i) => (now?.keys.includes(r.key) ? [i] : []));
    const sel = {
      ids,
      pick: now ? { list, anchor: now.anchor, rows: new Map(ids.map((i) => [rows[i].key, [i]])) } : undefined,
    };
    const after = pickRow(list, rows, index, keys, sel);
    this.showStoreys(
      after.ids.map((i) => rows[i].key),
      after.pick.anchor,
    );
  }

  /** Shows or hides whole classes; the spaces' class is their switch. */
  showClasses(classes: readonly string[], on: boolean): void {
    if (classes.includes(SPACE)) this.setSpaces(on);
    // switched off, the spaces are not hidden one by one as well: the switch alone brings them back
    this.show(
      classes.filter((c) => on || c !== SPACE).flatMap((c) => this.byClass.get(c) ?? []),
      on,
    );
  }

  /** The spaces on or off, also those of models opened later. A space hidden otherwise stays hidden. */
  setSpaces(on: boolean): void {
    setUi({ spaces: on });
    const v = this.viewer;
    if (!v) return;
    v.asideNew = !on;
    v.setAside(this.spaceIds(), !on, ASIDE.class);
  }

  private spaceIds(): number[] {
    return [...new Set([...(this.viewer?.ofHiddenClasses ?? []), ...(this.byClass.get(SPACE) ?? [])])];
  }

  // See-through is one of two things at a time, and starting one ends the other: the selection (`selectionSeeThrough`,
  // then more of them), or everything but the selection (`othersSeeThrough`).

  /**
   * Everything but the selection see-through (also models opened later), or everything solid again. Then what is
   * selected in the tree or a table becomes the solid part; a click in 3D, which meets only the solid elements, and an
   * emptied selection leave it. Nothing in 3D selected: there is nothing to keep solid, so it does not go on (false).
   */
  othersSeeThrough(on: boolean): boolean {
    const v = this.viewer;
    const ids = ui().selection.ids;
    if (!v || (on && !ids.some((id) => v.has(id)))) return false;
    if (!on) {
      this.allSolid();
      return true;
    }
    setUi({ seeThrough: "others" });
    v.seeThroughNew = true;
    this.keepSolid(ids);
    return true;
  }

  /** The selection see-through besides what already is, or solid again. Nothing in 3D selected: false. */
  selectionSeeThrough(on: boolean): boolean {
    const v = this.viewer;
    const ids = ui().selection.ids;
    if (!v || !ids.some((id) => v.has(id))) return false;
    if (ui().seeThrough === "others") this.allSolid();
    v.setSeeThrough(ids, on);
    setUi({ seeThrough: v.ids().some((id) => v.isSeeThrough(id)) ? "some" : "none" });
    return true;
  }

  /** All that is selected in 3D is see-through. */
  isSelectionSeeThrough(): boolean {
    const v = this.viewer;
    const ids = v ? ui().selection.ids.filter((id) => v.has(id)) : [];
    return ids.length > 0 && ids.every((id) => v?.isSeeThrough(id));
  }

  private allSolid(): void {
    const v = this.viewer;
    setUi({ seeThrough: "none" });
    if (!v) return;
    v.seeThroughNew = false;
    v.setSeeThrough(v.ids(), false);
  }

  /** These elements solid, all others see-through (none of them in 3D: left as it was). */
  private keepSolid(ids: readonly number[]): void {
    const v = this.viewer;
    if (!v || !ids.some((id) => v.has(id))) return;
    const solid = new Set(ids);
    v.setSeeThrough(
      v.ids().filter((id) => !solid.has(id)),
      true,
    );
    v.setSeeThrough(solid, false);
  }

  /** Shown / hidden / partly, of elements that have geometry ("none": nothing to show). Spaces that are switched off
   *  and storeys not shown do not make the rest partly shown. */
  visState(ids: readonly number[]): "on" | "off" | "mixed" | "none" {
    const v = this.viewer;
    if (!v) return "none";
    let aside = false;
    let geo = 0;
    let vis = 0;
    for (const id of ids) {
      if (!v.has(id)) continue;
      if (v.isAside(id)) {
        aside = true;
        continue;
      }
      geo++;
      if (v.isVisible(id)) vis++;
      if (vis && vis !== geo) return "mixed";
    }
    if (!geo) return aside ? "off" : "none";
    return vis === geo ? "on" : vis === 0 ? "off" : "mixed";
  }

  /** A click on a row's eye: the row, or when it is one of the selected ones, the whole selection. A row of all the
   *  spaces and nothing else is their switch. */
  toggleRow(list: string, row: PickRow): void {
    const sel = ui().selection;
    const on = this.visState(row.ids()) === "off";
    const ids = eyeIds(list, row, sel);
    const rows = marker(list, sel)(row) && sel.pick ? [row.ids(), ...sel.pick.rows.values()] : [row.ids()];
    const spaces = rows.some((x) => this.isSpaces(x));
    if (spaces) this.showClasses([SPACE], on);
    this.show(spaces ? ids.filter((id) => this.index?.cls(id) !== SPACE) : ids, on);
  }

  /** These are all the models' spaces and nothing else. */
  private isSpaces(ids: readonly number[]): boolean {
    const n = this.byClass.get(SPACE)?.length ?? 0;
    return n > 0 && ids.length === n && ids.every((id) => this.index?.cls(id) === SPACE);
  }

  // ---------- tools ----------
  /** The tool that has the 3D view's clicks, or (null) none: they select again. The section's
   *  cuts stay when it is left. */
  setTool(tool: Tool | null): void {
    setUi({ tool });
    const v = this.viewer;
    if (!v) return;
    const { section, measure } = v;
    v.setTool(null); // the tool before lets go of the pointer
    section.editing = tool === "section";
    measure.editing = tool === "measure";
    if (tool === "section")
      v.setTool({ click: (hit) => hit && section.cutFace(hit), hover: (hit) => section.hover(hit) });
    else if (tool === "measure") v.setTool({ click: (hit) => measure.click(hit), hover: (hit) => measure.hover(hit) });
  }

  /** The storeys the model can be cut at, from the top down, with the heights they are cut at. */
  levels(): Level[] {
    const m = this.index;
    const v = this.viewer;
    if (!m || !v) return [];
    const elevation = (id: number) => {
      const storey = m.storeyOf(id);
      return storey == null ? null : m.elevation(storey);
    };
    return storeyLevels(this.storeys, elevation, (id) => v.heights(id));
  }

  /** Cuts away what is above a height, in metres from IFC's zero. */
  cutAbove(height: number): void {
    this.viewer?.cutAbove(height);
  }

  // ---------- tables ----------
  dataset(id = ui().tab): Dataset | undefined {
    return this.datasets.find((d) => d.id === id) ?? this.datasets[0];
  }

  prefsOf(d: Dataset): ColPrefs {
    return ui().columns[d.id] ?? { order: [], hidden: [...(d.hidden ?? [])], props: [] };
  }

  setPrefs(d: Dataset, change: (p: ColPrefs) => ColPrefs): void {
    const next = change(this.prefsOf(d));
    setUi({ columns: { ...ui().columns, [d.id]: next } });
    const s = ui().sort;
    if (s.key && s.key !== GROUP_SORT && !this.view(d).cols.some((c) => c.key === s.key))
      setUi({ sort: { key: null, dir: 1 } });
  }

  keysOf(d: Dataset): string[] {
    this.ensurePropCols(d);
    return groupableKeys(d, ui().grouping[d.id] ?? []);
  }

  setKeys(d: Dataset, keys: string[]): void {
    setUi({ grouping: { ...ui().grouping, [d.id]: keys } });
  }

  catalog(d: Dataset): CatalogSet[] {
    let c = this.catalogs.get(d.id);
    if (!c && this.index)
      this.catalogs.set(
        d.id,
        (c = catalogOf(
          this.index,
          d.rows.map((r) => r.id),
        )),
      );
    return c ?? [];
  }

  /** The chosen property columns in the dataset with their values, as values or summed as chosen (a property this
   *  model lacks is skipped). */
  ensurePropCols(d: Dataset): void {
    const want = this.prefsOf(d).props;
    const m = this.index;
    if (!m || (!want.length && !d.cols.some((c) => c.set))) return;
    setPropCols(m, d, want, ui().aggregate, () => this.catalog(d), LABELS[ui().lang]);
  }

  /** A property column of figures as a value or summed: in every table and model with the property (remembered). */
  setAgg(key: string, agg: Agg): void {
    // summed, it no longer groups: it leaves every grouping at once, and the tables group and sum again
    // a summed figure is filtered by its range, a value by its values: the column's filter does not carry over
    const filters = Object.fromEntries(
      Object.entries(ui().filters).map(([id, f]) => [id, key in f ? withFilter(f, key, null) : f]),
    );
    setUi({
      aggregate: { ...ui().aggregate, [key]: agg },
      grouping: groupingAfter(ui().grouping, key, agg),
      filters,
    });
  }

  // ---------- which elements ----------
  /** The tables of all elements, the visible or the selected ones. "selected" once more: of those selected by now. */
  setScope(scope: TableScope): void {
    setUi({ scope, scopeIds: ui().selection.ids });
  }

  /** The table's rows of the elements it is made of; its filters choose among these. The same array while they are. */
  rowsOf(d: Dataset): readonly Row[] {
    const { scope, scopeIds } = ui();
    if (scope === "all") return d.rows;
    const at = scope === "visible" ? this.visChanges : scopeIds;
    const c = this.rowsCache.get(d);
    if (c?.at === at) return c.rows;
    const ids = scope === "visible" ? this.visibleIds() : new Set(scopeIds);
    const { of } = this.copies;
    let rows: readonly Row[] = d.rows.filter((r) => ids.has(r.id) || of.get(r.id)?.some((id) => ids.has(id)));
    if (rows.length === d.rows.length) rows = d.rows;
    else if (c?.rows.length === rows.length && c.rows.every((r, i) => r === rows[i])) rows = c.rows;
    this.rowsCache.set(d, { at, rows });
    return rows;
  }
  private rowsCache = new WeakMap<Dataset, { at: number | readonly number[]; rows: readonly Row[] }>();

  /** Elements of the tables' rows in the models: with them the copies they were counted once for. */
  withCopies(ids: readonly number[]): readonly number[] {
    const { of } = this.copies;
    return of.size ? ids.flatMap((id) => [id, ...(of.get(id) ?? [])]) : ids;
  }

  /** The elements visible in the 3D view (see-through ones are), and the wholes without geometry of their own that a
   *  visible part belongs to: a stair is seen as its flights. */
  visibleIds(): Set<number> {
    const out = new Set<number>();
    const v = this.viewer;
    const m = this.index;
    if (!v || !m) return out;
    const whole = (id: number | undefined): id is number => id != null && !v.has(id) && !SPATIAL.has(m.cls(id));
    for (const id of v.ids()) {
      if (!v.isVisible(id)) continue;
      out.add(id);
      for (let p = m.parent(id); whole(p) && !out.has(p); p = m.parent(p)) out.add(p);
    }
    return out;
  }

  /** Why the table shows no rows (the words are in the locale files under table.empty.*). */
  whyEmpty(d: Dataset): "none" | "filters" | "spaces" | "visible" | "selection" | "selected" {
    const { scope, scopeIds, spaces } = ui();
    if (this.rowsOf(d).length) return "filters";
    if (scope === "all" || !d.rows.length) return "none";
    if (scope === "selected") return scopeIds.length ? "selected" : "selection";
    return d.id === "rooms" && !spaces ? "spaces" : "visible";
  }

  // ---------- filters ----------
  /** The table's filters (also of columns it no longer has: they are not used). */
  filtersOf(d: Dataset): Filters {
    return ui().filters[d.id] ?? {};
  }

  /** How many of the table's filters are on. */
  filterCount(d: Dataset): number {
    return activeFilters(d.cols, ui().filters[d.id]).length;
  }

  /** Sets column `key`'s filter (null: removes it). */
  setFilter(d: Dataset, key: string, f: ColFilter | null): void {
    setUi({ filters: { ...ui().filters, [d.id]: withFilter(ui().filters[d.id], key, f) } });
  }

  clearFilters(d: Dataset): void {
    if (!ui().filters[d.id]) return;
    const { [d.id]: _, ...rest } = ui().filters;
    setUi({ filters: rest });
  }

  /** The rows the other columns' filters keep: column `key`'s value list is made of these. */
  rowsForFilter(d: Dataset, key: string): readonly Row[] {
    this.ensurePropCols(d);
    return filterRows(this.rowsOf(d), d.cols, ui().filters[d.id], key);
  }

  /** How many of these rows' elements are visible in the 3D view (of those that have geometry). */
  visibleOf(ids: readonly number[]): number {
    const v = this.viewer;
    if (!v) return 0;
    const seen = (id: number) => v.has(id) && v.isVisible(id);
    return ids.filter((id) => seen(id) || this.copies.of.get(id)?.some(seen)).length;
  }

  /** The table as shown: the chosen columns in their order (grouped columns always), the rows of the elements it is made
   *  of that its filters keep. The table, its sums and the exports use it. */
  view(d: Dataset): Dataset {
    this.ensurePropCols(d);
    const p = this.prefsOf(d);
    const keys = this.keysOf(d);
    const c = this.viewCache;
    const agg = ui().aggregate;
    const filters = ui().filters[d.id];
    const rows = this.rowsOf(d);
    // the same view object while nothing changed: the table's memos hold
    if (
      c &&
      c.d === d &&
      c.rows === rows &&
      c.prefs === ui().columns[d.id] &&
      c.agg === agg &&
      c.filters === filters &&
      c.cols === d.cols.length &&
      c.keys === keys.join("/")
    )
      return c.view;
    const view = tableView({ ...d, rows: rows as Row[] }, p, keys, filters);
    const prefs = ui().columns[d.id];
    this.viewCache = { d, rows, prefs, agg, filters, cols: d.cols.length, keys: keys.join("/"), view };
    return view;
  }
  private viewCache: {
    d: Dataset;
    rows: readonly Row[];
    prefs: ColPrefs | undefined;
    agg: Record<string, Agg>;
    filters: Filters | undefined;
    cols: number;
    keys: string;
    view: Dataset;
  } | null = null;

  /** Moves column `k` next to `to` (before or after it), or by `by` places. */
  moveCol(d: Dataset, k: string, to: { col: string; after: boolean } | { by: number }): void {
    const order = this.allCols(d).map((c) => c.key);
    const i = order.indexOf(k);
    if (i < 0) return;
    order.splice(i, 1);
    const j = "by" in to ? i + to.by : order.indexOf(to.col) + (to.after ? 1 : 0);
    order.splice(Math.max(0, Math.min(j, order.length)), 0, k);
    this.setPrefs(d, (p) => ({ ...p, order }));
  }

  /** Hides a column (the last shown one stays). */
  hideCol(d: Dataset, k: string): boolean {
    if (!this.view(d).cols.some((c) => c.key !== k && !this.keysOf(d).includes(c.key))) {
      toast(t("table.keepOneCol"));
      return false;
    }
    this.setPrefs(d, (p) => ({ ...p, hidden: [...p.hidden.filter((x) => x !== k), k] }));
    return true;
  }

  /** Every column in its order (hidden ones included). */
  allCols(d: Dataset) {
    this.ensurePropCols(d);
    return viewOf(d, this.prefsOf(d).order, [], []).cols;
  }
}

export const session = new Session();

// the tables' words follow the language
useUi.subscribe((s, prev) => {
  if (s.lang !== prev.lang) session.buildDatasets();
});

if (import.meta.env.DEV) (window as unknown as { omv: unknown }).omv = { session, ui };
