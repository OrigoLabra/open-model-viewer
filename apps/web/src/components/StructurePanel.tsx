/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The left panel: how the structure tree is grouped, a search, and the tree (virtualized: only the rows in view are in
// the page). It is one panel for two things, so switching between them leaves the tree as it is: a row's button shows and
// hides it (structure), or makes it see-through and solid (transparency, with the slider of how see-through).
import type { ModelIndex } from "@open-model-viewer/core";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  BrickWall,
  Building2,
  ChevronDown,
  ChevronRight,
  Circle,
  CircleDashed,
  Contrast,
  Eye,
  EyeOff,
  FileBox,
  Layers,
  type LucideIcon,
  Network,
  Shapes,
  SquareDashed,
  SquareStack,
} from "lucide-react";
import { memo, useDeferredValue, useLayoutEffect, useMemo, useRef, useState } from "react";
import { formatNumber, useT } from "../i18n/index.ts";
import { marker } from "../selection.ts";
import { session } from "../session.ts";
import { setUi, TRANSPARENCY, type TreeMode, useUi } from "../store.ts";
import { buildTree, flatten, type NoMode, noMode, type TNode, type TRow, treePick } from "../tree.ts";
import { noTextRange } from "./drag.ts";
import { PanelSearch, PanelSwitch } from "./PanelTop.tsx";

const ROW = 26;

/** The groupings in the order shown, which is fixed. No room for more at the narrowest panel. */
const MODES: [TreeMode, LucideIcon][] = [
  ["spatial", Building2],
  ["storey", Layers],
  ["type", Shapes],
  ["material", BrickWall],
  ["system", Network],
  ["layer", SquareStack],
  ["model", FileBox],
];

/** Why each grouping cannot be used, where it cannot. */
const noModes = (m: ModelIndex, models: number) =>
  Object.fromEntries(MODES.map(([mode]) => [mode, noMode(m, mode, models)])) as Record<TreeMode, NoMode | null>;

export function StructurePanel() {
  const { t } = useT();
  const open = useUi((s) => s.model != null);
  const chosen = useUi((s) => s.treeMode);
  const dataVersion = useUi((s) => s.dataVersion);
  const index = session.index;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the open models change with dataVersion
  const off = useMemo(() => (index ? noModes(index, session.openModels().length) : null), [index, dataVersion]);
  // a grouping these models have nothing for, or one saved by another version: by location, the choice is kept
  const mode = off?.[chosen] === null ? chosen : "spatial";
  const search = useUi((s) => s.treeSearch);
  const transparency = useUi((s) => s.leftPanel === "transparency");
  // the field keeps up with the typing, the tree follows
  const text = useDeferredValue(search.trim());
  return (
    <div className="panel">
      <PanelSwitch
        name="mode"
        label={t("tree.grouping")}
        choices={MODES.map(([id, Icon]) => {
          const why = off ? off[id] : "tools.noModel";
          return { id, Icon, label: t(`tree.mode.${id}`), hint: t(why ?? `tree.mode.${id}Hint`), off: why != null };
        })}
        chosen={open ? mode : null}
        onChoose={(treeMode) => setUi({ treeMode })}
      />
      <PanelSearch
        text={search}
        onText={(treeSearch) => setUi({ treeSearch })}
        placeholder={t("tree.search")}
        hint={t("tree.searchHint")}
        off={!open}
        testid="tree-search"
      />
      {transparency && <Transparency off={!open} />}
      {open ? <Tree mode={mode} text={text} transparency={transparency} /> : <p className="hint">{t("tree.empty")}</p>}
    </div>
  );
}

/** How see-through the see-through elements are. */
function Transparency({ off }: { off: boolean }) {
  const { t } = useT();
  const value = useUi((s) => s.transparency);
  const text = formatNumber(value / 100, { style: "percent" });
  return (
    <label className="panel-slider">
      {t("tools.transparency")}
      <input
        type="range"
        {...TRANSPARENCY}
        value={value}
        disabled={off}
        aria-valuetext={text}
        onChange={(e) => setUi({ transparency: e.target.valueAsNumber })}
        data-testid="transparency"
      />
      <output>{text}</output>
    </label>
  );
}

const NONE: ReadonlySet<string> = new Set();

/** The nodes the user opened or folded in a tree; forgotten with it. */
function useFolds(roots: TNode[] | null) {
  const [toggled, setToggled] = useState<{ roots: TNode[] | null; keys: ReadonlySet<string> }>({ roots, keys: NONE });
  const keys = toggled.roots === roots ? toggled.keys : NONE;
  const toggle = (key: string) => {
    const next = new Set(keys);
    if (!next.delete(key)) next.add(key);
    setToggled({ roots, keys: next });
  };
  return { keys, toggle };
}

/** The tree, or what a search (`text`) finds in it. */
const Tree = memo(function Tree({ mode, text, transparency }: { mode: TreeMode; text: string; transparency: boolean }) {
  const { t, L, lang } = useT();
  const dataVersion = useUi((s) => s.dataVersion);
  const visVersion = useUi((s) => s.visVersion);
  const selection = useUi((s) => s.selection);
  const index = session.index;
  // biome-ignore lint/correctness/useExhaustiveDependencies: rebuilt for a new model (dataVersion) or language
  const tree = useMemo(() => {
    const models = session.openModels().map((m) => ({ ...m, ids: () => session.modelIds(m.slot) }));
    return index ? buildTree(index, mode, t, L, models) : { roots: [], find: () => [] };
  }, [index, mode, dataVersion, lang]);
  const found = useMemo(() => (text ? tree.find(text) : null), [tree, text]);
  // clearing the search brings back the tree as it was: what was folded, and where it was scrolled
  const all = useFolds(tree.roots);
  const hits = useFolds(found);
  const { keys, toggle } = found ? hits : all;
  const rows = useMemo(() => flatten(found ?? tree.roots, keys), [found, tree, keys]);
  // a group's row stands for other elements in a search: rows picked there are not those of the whole tree
  const list = found ? `tree:${mode}:${text}` : `tree:${mode}`;
  const marked = useMemo(() => marker(list, selection), [list, selection]);

  const scroll = useRef<HTMLDivElement>(null);
  const before = useRef(0);
  const virt = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroll.current,
    estimateSize: () => ROW,
    overscan: 12,
  });
  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = found ? 0 : before.current;
  }, [found]);

  return (
    <>
      <div role="status">{found && !found.length && <p className="hint">{t("table.noHits")}</p>}</div>
      <div
        className="tree"
        ref={scroll}
        role="tree"
        aria-label={t("tree.title")}
        aria-multiselectable
        data-testid="tree"
        onMouseDown={noTextRange}
        onScroll={(e) => {
          if (!found) before.current = e.currentTarget.scrollTop;
        }}
      >
        <div style={{ height: virt.getTotalSize(), position: "relative" }}>
          {virt.getVirtualItems().map((v) => {
            const r = rows[v.index];
            return (
              <TreeRow
                key={`${v.index}:${r.node.key}`}
                row={r}
                top={v.start}
                selected={marked(treePick(r))}
                visVersion={visVersion}
                transparency={transparency}
                onToggle={toggle}
                onSelect={(e) => session.pickRow(list, rows.map(treePick), v.index, e)}
                onEye={() => session[transparency ? "toggleRowSeeThrough" : "toggleRow"](list, treePick(r))}
              />
            );
          })}
        </div>
      </div>
    </>
  );
});

/** A row's button by its state: shown and hidden, or solid and see-through ("none": no geometry). */
const EYES = { on: Eye, mixed: Eye, off: EyeOff, none: SquareDashed };
const SOLID = { on: Circle, mixed: Contrast, off: CircleDashed, none: SquareDashed };

const TreeRow = memo(function TreeRow({
  row,
  top,
  selected,
  transparency,
  onToggle,
  onSelect,
  onEye,
}: {
  row: TRow;
  top: number;
  selected: boolean;
  visVersion: number;
  transparency: boolean;
  onToggle: (key: string) => void;
  onSelect: (e: React.MouseEvent) => void;
  onEye: () => void;
}) {
  const { t } = useT();
  const { node, depth, open } = row;
  const state = transparency ? session.solidState(node.ids()) : session.visState(node.ids());
  const Icon = (transparency ? SOLID : EYES)[state];
  const label = t(!transparency ? "tree.showHide" : state === "off" ? "view.solid" : "view.seeThrough");
  return (
    <div
      className={`tree-row${selected ? " selected" : ""}`}
      role="treeitem"
      aria-level={depth + 1}
      aria-expanded={node.kids ? open : undefined}
      aria-selected={selected}
      style={{ top, paddingLeft: 4 + depth * 14 }}
      data-key={node.key}
      onDoubleClick={() => session.fit(node.ids())}
    >
      {node.kids ? (
        <button
          type="button"
          className="twisty"
          aria-label={open ? "−" : "+"}
          onClick={() => onToggle(node.key)}
          tabIndex={-1}
        >
          {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </button>
      ) : (
        <span className="twisty" />
      )}
      <button
        type="button"
        className={`eye eye-${state}${transparency ? " solid" : ""}`}
        aria-label={label}
        title={label}
        disabled={state === "none"}
        onClick={onEye}
        tabIndex={-1}
      >
        <Icon size={state === "none" ? 12 : 14} />
      </button>
      <button
        type="button"
        className="tree-label"
        onClick={onSelect}
        title={[node.label, node.elevation, node.sub].filter(Boolean).join(" · ")}
      >
        <span className="nm">{node.label}</span>
        {node.elevation && <span className="elevation">{node.elevation}</span>}
        {node.sub && <span className="sub">{node.sub}</span>}
        {node.count != null && <span className="count">{node.count}</span>}
      </button>
    </div>
  );
});
