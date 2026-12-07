/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The left panel: how the structure tree is grouped, a search, and the tree (virtualized: only the rows in view are in
// the page).
import type { ModelIndex } from "@open-model-viewer/core";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  BrickWall,
  Building2,
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  FileBox,
  Layers,
  type LucideIcon,
  Network,
  Search,
  Shapes,
  SquareDashed,
  SquareStack,
  X,
} from "lucide-react";
import { memo, useDeferredValue, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useT } from "../i18n/index.ts";
import { marker } from "../selection.ts";
import { session } from "../session.ts";
import { setUi, type TreeMode, useUi } from "../store.ts";
import { buildTree, flatten, type NoMode, noMode, type TNode, type TRow, treePick } from "../tree.ts";
import { noTextRange } from "./drag.ts";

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
  return (
    <div className="panel">
      <Modes mode={open ? mode : null} off={off} />
      {open ? <SearchedTree mode={mode} /> : <p className="hint">{t("tree.empty")}</p>}
    </div>
  );
}

/** The groupings as icons: one Tab stop, the arrows move between them. */
function Modes({ mode, off }: { mode: TreeMode | null; off: Record<TreeMode, NoMode | null> | null }) {
  const { t } = useT();
  const tip = useId();
  const onKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>(".mode")];
    all[(all.indexOf(e.target as HTMLElement) + step + all.length) % all.length].focus();
  };
  return (
    <div className="modes" role="radiogroup" aria-label={t("tree.grouping")} onKeyDown={onKeyDown} data-testid="modes">
      {MODES.map(([m, Icon], i) => {
        const why = off ? off[m] : "tools.noModel";
        return (
          <button
            key={m}
            type="button"
            role="radio"
            className={`tool mode${m === mode ? " on" : ""}`}
            aria-label={t(`tree.mode.${m}`)}
            aria-describedby={`${tip}${m}`}
            aria-checked={m === mode}
            // not `disabled`: it keeps the focus and its tip
            aria-disabled={why ? true : undefined}
            tabIndex={mode ? (m === mode ? 0 : -1) : i ? -1 : 0}
            onClick={why ? undefined : () => setUi({ treeMode: m })}
            data-testid={`mode-${m}`}
          >
            <Icon size={18} aria-hidden="true" />
            <span className="tip" role="tooltip">
              <span className="tip-name">{t(`tree.mode.${m}`)}</span>
              <small id={`${tip}${m}`}>{t(why ?? `tree.mode.${m}Hint`)}</small>
            </span>
          </button>
        );
      })}
    </div>
  );
}

function SearchedTree({ mode }: { mode: TreeMode }) {
  const { t } = useT();
  const [search, setSearch] = useState("");
  // the field keeps up with the typing, the tree follows
  const text = useDeferredValue(search.trim());
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <div className="tree-search" role="search">
        <Search size={14} aria-hidden="true" />
        <input
          ref={input}
          type="search"
          aria-label={t("tree.searchHint")}
          placeholder={t("tree.search")}
          title={t("tree.searchHint")}
          value={search}
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            e.preventDefault();
            setSearch("");
          }}
          data-testid="tree-search"
        />
        {search && (
          <button
            type="button"
            className="btn btn-ghost btn-icon btn-xs"
            aria-label={t("tree.searchClear")}
            title={`${t("tree.searchClear")} (Esc)`}
            onClick={() => {
              setSearch("");
              input.current?.focus();
            }}
            data-testid="tree-search-clear"
          >
            <X size={14} />
          </button>
        )}
      </div>
      <Tree mode={mode} text={text} />
    </>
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
const Tree = memo(function Tree({ mode, text }: { mode: TreeMode; text: string }) {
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
                onToggle={toggle}
                onSelect={(e) => session.pickRow(list, rows.map(treePick), v.index, e)}
                onEye={() => session.toggleRow(list, treePick(r))}
              />
            );
          })}
        </div>
      </div>
    </>
  );
});

const TreeRow = memo(function TreeRow({
  row,
  top,
  selected,
  onToggle,
  onSelect,
  onEye,
}: {
  row: TRow;
  top: number;
  selected: boolean;
  visVersion: number;
  onToggle: (key: string) => void;
  onSelect: (e: React.MouseEvent) => void;
  onEye: () => void;
}) {
  const { t } = useT();
  const { node, depth, open } = row;
  const state = session.visState(node.ids());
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
        className={`eye eye-${state}`}
        aria-label={t("tree.showHide")}
        title={t("tree.showHide")}
        disabled={state === "none"}
        onClick={onEye}
        tabIndex={-1}
      >
        {state === "off" ? <EyeOff size={14} /> : state === "none" ? <SquareDashed size={12} /> : <Eye size={14} />}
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
