/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The interface's own state: small values only (settings, what is open, version counters). The model, its index, the
// 3D view and the tables live outside React in the session (session.ts); a counter here tells React that they changed.
import { OPEN_DEFAULTS, type OpenAnswer, type OpenSettings } from "@open-model-viewer/core";
import { type Agg, type Filters, type Lang, loadAggregate, storeAggregate } from "@open-model-viewer/takeoff";
import { CULLING_DEFAULTS, type Culling, type Distances } from "@open-model-viewer/viewer";
import { create } from "zustand";
import type { OpenSets, View } from "./properties.ts";
import type { Picked } from "./selection.ts";

export type Theme = "light" | "dark";
export type TreeMode = "spatial" | "storey" | "type" | "material" | "system" | "layer" | "model";
/** What the left panel's tree is for: choosing and hiding the model's parts, or making them see-through. */
export type LeftPanel = "structure" | "transparency";
/** Per table: the columns' order, the hidden ones and the columns added from the model's properties. */
export type ColPrefs = { order: string[]; hidden: string[]; props: string[] };
/** Which elements the tables are made of: all of them, those visible in the 3D view, or the selected ones. */
export const SCOPES = ["all", "visible", "selected"] as const;
export type TableScope = (typeof SCOPES)[number];
export type SortState = { key: string | null; dir: 1 | -1 };

/** What the inspector shows: one element, a merged row's identical items, a group of the table, or a selection. */
export type Selection = {
  ids: readonly number[];
  /** Heading for many: the tree node's or group's name. */
  title?: string;
  /** The rows of the tree or the table it was picked by (marked there; a Shift range starts from their anchor). */
  pick?: Picked;
  /** The table group that made the selection: its path (the inspector shows its sums). */
  group?: string;
  /** A merged table row: its identical items. */
  alike?: boolean;
  /** Made in the table (the table does not scroll to it). */
  fromTable?: boolean;
};

/** The storeys shown alone, as keys of `session.storeys`, and the one a Shift range starts from. */
export interface ShownStoreys {
  keys: readonly string[];
  anchor: string;
}

/** The tools that take the 3D view's clicks, one at a time. */
export type Tool = "section" | "measure";

/** The steps of opening a model (their words are in the locale files under progress.*). */
export type Stage = "read" | "geometry" | "properties";

export interface Progress {
  stage: Stage;
  /** 0…1, or null when not known. */
  value: number | null;
  cancel?: () => void;
}

export interface ModelInfo {
  name: string;
  size: number;
  schema: string;
  elements: number;
  rooms: number;
  /** Seconds the open models took to open, together. */
  seconds: number;
}

/** An open model in the model list. */
export interface ModelEntry {
  slot: number;
  name: string;
  size: number;
}

interface Remembered {
  lang: Lang;
  /** The user picked the language (the FI | EN switch); until then the browser's or the system's language. */
  langSet: boolean;
  theme: Theme;
  left: boolean;
  right: boolean;
  /** A click on an element opens the right panel (until the user closes it with something selected). */
  rightAuto: boolean;
  data: boolean;
  leftW: number;
  rightW: number;
  dataH: number;
  treeMode: TreeMode;
  /** How see-through the see-through elements are, in per cent. */
  transparency: number;
  tab: string;
  grouping: Record<string, string[]>;
  columns: Record<string, ColPrefs>;
  /** The properties panel: its view, and the sets opened and closed. */
  propView: View;
  setsOpen: OpenSets;
  /** Warn before opening when the models open together would be above this many MB (settings menu). */
  noticeMB: number;
  /** Desktop: open models of `nativeMB` and more with the native engine (settings menu). */
  native: boolean;
  nativeMB: number;
  /** What the 3D view leaves out to stay smooth (the viewer's defaults; no control in the interface). */
  culling: Culling;
}

/** The warning before a large model is opened: the user decides. */
export interface TooLarge {
  name: string;
  /** Bytes of IFC that would be open (the models already open included when it goes next to them). */
  size: number;
  /** Other models are open: it can go next to them or in place of them. */
  canAdd: boolean;
  /** The machine's memory in bytes, when known. */
  memory: number | null;
  answer: (a: OpenAnswer) => void;
}

export interface UiState extends Remembered {
  /** Property columns of figures as values or summed, as the user chose, by set and property (propKey): in every
   *  model. Kept
   *  on the device under its own key in a versioned form (AGG_KEY). */
  aggregate: Record<string, Agg>;
  /** The tables' column filters, per table: for this session only (not kept on the device). */
  filters: Record<string, Filters>;
  /** The elements the tables are made of, and those of the scope "selected": the selection as last made elsewhere than
   *  in a table (a click on a row must not take the other rows away). */
  scope: TableScope;
  scopeIds: readonly number[];
  /** The open models together (null: nothing open). */
  model: ModelInfo | null;
  models: ModelEntry[];
  progress: Progress | null;
  /** Reading a model's properties in the background (the 3D view is in use meanwhile): shown in the status bar. */
  indexing: Progress | null;
  selection: Selection;
  /** The spaces are shown (off at first: they cover the rooms' contents). */
  spaces: boolean;
  /** What is see-through: nothing, elements made so, or everything but what was selected. */
  seeThrough: "none" | "some" | "others";
  /** The storeys shown (null: all of them). */
  storeys: ShownStoreys | null;
  /** The tool that has the 3D view's clicks (null: they select). */
  tool: Tool | null;
  /** How many planes the model is cut by. */
  cuts: number;
  /** The left panel that is open, or opens next (not kept on the device). */
  leftPanel: LeftPanel;
  /** The points measured between (0–2), and the distance once there are two. */
  measure: { points: number; result: Distances | null };
  /** Bumped when what is visible, or see-through, changed. */
  visVersion: number;
  /** Bumped when the tables were rebuilt (new model, language, property columns). */
  dataVersion: number;
  sort: SortState;
  toast: { text: string; n: number } | null;
  /** The panels' searches: kept while a panel is closed and from element to element, not on the device. */
  treeSearch: string;
  propSearch: string;
  about: boolean;
  /** A file above the size limit, waiting for the user's answer. */
  tooLarge: TooLarge | null;
  set: (p: Partial<UiState>) => void;
}

const KEY = "omv:settings";
const DEFAULTS: Remembered = {
  lang: "en",
  langSet: false,
  theme: "light",
  left: true,
  right: true,
  rightAuto: true,
  data: true,
  leftW: 300,
  rightW: 340,
  dataH: 300,
  treeMode: "spatial",
  transparency: 90,
  tab: "rooms",
  grouping: { rooms: ["storey"], elements: ["cls", "type"] },
  columns: {},
  propView: "info",
  setsOpen: {},
  ...OPEN_DEFAULTS,
  culling: CULLING_DEFAULTS,
};
const REMEMBERED = Object.keys(DEFAULTS) as (keyof Remembered)[];

function load(): Partial<Remembered> | null {
  try {
    const v = localStorage.getItem(KEY);
    return v ? (JSON.parse(v) as Partial<Remembered>) : null;
  } catch {
    return null;
  }
}

/** The settings as first seen: the stored ones, else the browser's language and colour scheme. */
function initial(defaultLang: () => Lang): Remembered {
  const saved = load();
  const dark = typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches;
  const narrow = typeof window !== "undefined" && window.innerWidth < 1100;
  // a language stored before `langSet` existed counts as chosen
  const langSet = saved?.langSet ?? saved?.lang != null;
  return {
    ...DEFAULTS,
    lang: defaultLang(),
    theme: dark ? "dark" : "light",
    left: !narrow,
    right: !narrow,
    ...saved,
    langSet,
    // a value added in a later version keeps its default
    culling: { ...CULLING_DEFAULTS, ...saved?.culling },
  };
}

const browserLang = (): Lang => {
  const l = (typeof navigator !== "undefined" ? (navigator.languages?.[0] ?? navigator.language) : "en").toLowerCase();
  return l.startsWith("fi") ? "fi" : "en";
};

/** The value/sum choices on the device: `{ "version": 1, "columns": [{ "set", "property", "as" }] }`. */
const AGG_KEY = "omv:aggregate";
function loadAgg(): Record<string, Agg> {
  try {
    return loadAggregate(JSON.parse(localStorage.getItem(AGG_KEY) ?? "null"));
  } catch {
    return {};
  }
}

export const useUi = create<UiState>((set) => ({
  ...initial(browserLang),
  aggregate: loadAgg(),
  filters: {},
  scope: "all",
  scopeIds: [],
  model: null,
  models: [],
  progress: null,
  indexing: null,
  selection: { ids: [] },
  spaces: false,
  seeThrough: "none",
  storeys: null,
  tool: null,
  cuts: 0,
  measure: { points: 0, result: null },
  visVersion: 0,
  dataVersion: 0,
  sort: { key: null, dir: 1 },
  toast: null,
  treeSearch: "",
  leftPanel: "structure",
  propSearch: "",
  about: false,
  tooLarge: null,
  set: (p) => set(p),
}));

// remember the settings (debounced: dragging a splitter changes them every frame; flushed when the page is left)
let saveTimer = 0;
function save(): void {
  clearTimeout(saveTimer);
  saveTimer = 0;
  const s = useUi.getState();
  const out: Partial<Remembered> = {};
  for (const k of REMEMBERED) (out as Record<string, unknown>)[k] = s[k];
  if (!s.langSet) delete out.lang; // not chosen: the browser's language again next time
  try {
    localStorage.setItem(KEY, JSON.stringify(out));
  } catch {
    /* private mode: settings are not remembered */
  }
}
useUi.subscribe((s, prev) => {
  if (s.aggregate !== prev.aggregate)
    try {
      localStorage.setItem(AGG_KEY, JSON.stringify(storeAggregate(s.aggregate)));
    } catch {
      /* private mode: not remembered */
    }
  if (!REMEMBERED.some((k) => s[k] !== prev[k])) return;
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(save, 200);
});
if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => saveTimer && save());
  document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && saveTimer && save());
}

export const ui = () => useUi.getState();

/** The user's open settings (`?noticeMB=` overrides the notice, `?nativeMB=` the native engine's threshold: tests and
 *  the benchmark use them). */
export function openSettings(): OpenSettings {
  const s = ui();
  const params = typeof location !== "undefined" ? new URLSearchParams(location.search) : null;
  const q = Number(params?.get("noticeMB"));
  const native = params?.has("nativeMB") ? Number(params.get("nativeMB")) : Number.NaN;
  return {
    noticeMB: q || s.noticeMB,
    native: s.native,
    nativeMB: Number.isFinite(native) && native >= 0 ? native : s.nativeMB,
  };
}
export const setUi = (p: Partial<UiState>) => useUi.getState().set(p);

/** How see-through elements can be made, in per cent: so that they neither disappear nor look solid. */
export const TRANSPARENCY = { min: 50, max: 90, step: 5 };

/** How narrow and how wide a side panel can be dragged. */
export const PANEL_W = { min: 220, max: 640 };

/** The user opens or closes a side panel. The right one closed with something selected stays closed when elements are
 *  clicked, until the user opens it. */
export function togglePanel(side: "left" | "right"): void {
  const s = ui();
  if (side === "left") setUi({ left: !s.left });
  else if (s.right) setUi({ right: false, rightAuto: s.rightAuto && !s.selection.ids.length });
  else setUi({ right: true, rightAuto: true });
}

/** An icon of the left panel: opens it, or closes it when it is the one open. */
export function toggleLeft(panel: LeftPanel): void {
  const s = ui();
  setUi({ left: !s.left || s.leftPanel !== panel, leftPanel: panel });
}

let toastN = 0;
export function toast(text: string): void {
  setUi({ toast: { text, n: ++toastN } });
}
