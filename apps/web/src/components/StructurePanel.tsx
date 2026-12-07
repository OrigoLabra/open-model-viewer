/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The left panel: the structure tree (virtualized: only the rows in view are in the page) and the class list.
import { SPATIAL } from "@open-model-viewer/core";
import { classLabel } from "@open-model-viewer/takeoff";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ChevronDown, ChevronRight, Eye, EyeOff, SquareDashed } from "lucide-react";
import { memo, useMemo, useRef, useState } from "react";
import { useT } from "../i18n/index.ts";
import { marker } from "../selection.ts";
import { session } from "../session.ts";
import { setUi, type TreeMode, useUi } from "../store.ts";
import { buildTree, flatten, type TNode, type TRow, treePick } from "../tree.ts";
import { noTextRange } from "./drag.ts";
import { Menu, useMenu } from "./Menu.tsx";

const ROW = 26;

export function StructurePanel() {
  const { t } = useT();
  const model = useUi((s) => s.model);
  return (
    <div className="panel">
      <div className="panel-head">
        <TreeModeButton />
      </div>
      {model ? <Tree /> : <p className="hint">{t("tree.empty")}</p>}
      {model && <Classes />}
    </div>
  );
}

function TreeModeButton() {
  const { t } = useT();
  const mode = useUi((s) => s.treeMode);
  const menu = useMenu();
  const MODES: [TreeMode, string, string][] = [
    ["spatial", t("tree.mode.spatial"), t("tree.mode.spatialHint")],
    ["storey", t("tree.mode.storey"), t("tree.mode.storeyHint")],
    ["type", t("tree.mode.type"), t("tree.mode.typeHint")],
    ["system", t("tree.mode.system"), t("tree.mode.systemHint")],
    ["model", t("tree.mode.model"), t("tree.mode.modelHint")],
  ];
  const cur = MODES.find((m) => m[0] === mode) ?? MODES[0];
  return (
    <>
      <button
        type="button"
        className="btn btn-ghost btn-sm mode-btn"
        aria-haspopup="menu"
        aria-expanded={menu.open}
        onClick={menu.toggle}
        data-testid="tree-mode"
      >
        <span className="panel-title">{t("tree.title")}</span>
        <span className="muted">{cur[1]}</span>
        <ChevronDown size={14} />
      </button>
      {menu.anchor && (
        <Menu anchor={menu.anchor} onClose={menu.close} label={t("tree.title")}>
          {MODES.map(([m, label, hint]) => (
            <button
              key={m}
              type="button"
              role="menuitemradio"
              aria-checked={m === mode}
              className="option"
              onClick={() => {
                setUi({ treeMode: m });
                menu.close();
              }}
            >
              <span>{label}</span>
              <small>{hint}</small>
            </button>
          ))}
        </Menu>
      )}
    </>
  );
}

function Tree() {
  const { t, L, lang } = useT();
  const mode = useUi((s) => s.treeMode);
  const dataVersion = useUi((s) => s.dataVersion);
  const visVersion = useUi((s) => s.visVersion);
  const selection = useUi((s) => s.selection);
  const index = session.index;
  // biome-ignore lint/correctness/useExhaustiveDependencies: rebuilt for a new model (dataVersion) or language
  const roots = useMemo(() => {
    const models = session.openModels().map((m) => ({ ...m, ids: () => session.modelIds(m.slot) }));
    return index ? buildTree(index, mode, t, L, models) : [];
  }, [index, mode, dataVersion, lang]);
  const [toggled, setToggled] = useState<{ mode: TreeMode; roots: TNode[]; keys: Set<string> }>({
    mode,
    roots,
    keys: new Set(),
  });
  const keys = toggled.roots === roots ? toggled.keys : new Set<string>();
  const rows = useMemo(() => flatten(roots, keys), [roots, keys]);
  const list = `tree:${mode}`;
  const marked = useMemo(() => marker(list, selection), [list, selection]);

  const scroll = useRef<HTMLDivElement>(null);
  const virt = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroll.current,
    estimateSize: () => ROW,
    overscan: 12,
  });

  const toggle = (key: string) => {
    const next = new Set(keys);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setToggled({ mode, roots, keys: next });
  };

  return (
    <div
      className="tree"
      ref={scroll}
      role="tree"
      aria-label={t("tree.title")}
      aria-multiselectable
      data-testid="tree"
      onMouseDown={noTextRange}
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
  );
}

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
        title={node.sub ? `${node.label} · ${node.sub}` : node.label}
      >
        <span className="nm">{node.label}</span>
        {node.sub && <span className="sub">{node.sub}</span>}
        {node.count != null && <span className="count">{node.count}</span>}
      </button>
    </div>
  );
});

function Classes() {
  const { t, L } = useT();
  const open = useUi((s) => s.classesOpen);
  useUi((s) => s.visVersion);
  const model = useUi((s) => s.model);
  const v = session.viewer;
  const last = useRef<string | null>(null);
  const rows = useMemo(() => {
    const out: { cls: string; label: string; ids: number[]; n: number }[] = [];
    for (const [cls, ids] of session.byClass) {
      if (SPATIAL.has(cls) && cls !== "IfcSpace") continue;
      const n = v ? ids.filter((i) => v.has(i)).length : 0;
      if (n) out.push({ cls, label: classLabel(L, cls), ids, n });
    }
    return out.sort((a, b) => a.label.localeCompare(b.label, L.locale));
    // biome-ignore lint/correctness/useExhaustiveDependencies: the class list changes with the model (and its labels)
  }, [model, L, v]);
  /** Shows or hides a class; with Shift, also those between it and the one clicked before. */
  const show = (i: number, on: boolean, shift: boolean) => {
    const at = shift ? rows.findIndex((r) => r.cls === last.current) : -1;
    const from = at < 0 ? i : at;
    last.current = rows[i].cls;
    const range = rows.slice(Math.min(from, i), Math.max(from, i) + 1);
    session.showClasses(
      range.map((r) => r.cls),
      on,
    );
  };
  return (
    <div className={`classes${open ? " open" : ""}`}>
      <button type="button" className="classes-head" aria-expanded={open} onClick={() => setUi({ classesOpen: !open })}>
        {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        {t("tree.classes")} <span className="count">{rows.length}</span>
      </button>
      {open && (
        <div className="classes-list" data-testid="classes">
          {rows.map((r, i) => {
            const st = session.visState(r.ids);
            return (
              <label key={r.cls} className="check" title={r.cls} onMouseDown={noTextRange}>
                <input
                  type="checkbox"
                  checked={st !== "off"}
                  ref={(el) => {
                    if (el) el.indeterminate = st === "mixed";
                  }}
                  onChange={(e) => show(i, e.target.checked, (e.nativeEvent as MouseEvent).shiftKey)}
                />
                <span className="nm">{r.label}</span>
                <span className="count">{r.n}</span>
              </label>
            );
          })}
        </div>
      )}
    </div>
  );
}
