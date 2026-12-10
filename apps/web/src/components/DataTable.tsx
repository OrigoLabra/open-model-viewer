/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The table: group headings with their sums, under them the items (identical items merged into one row with their
// count and sums), the total at the foot. Virtualized: only the rows in view are in the page.
import {
  type Col,
  canSum,
  type Dataset,
  EMPTY,
  GROUP_SORT,
  type Labels,
  type Line,
  membersOf,
  type Row,
  tableLines,
  totals,
  unitLabel,
} from "@open-model-viewer/takeoff";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Filter, MoreVertical } from "lucide-react";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { fixed } from "../format.ts";
import { formatNumber, useT } from "../i18n/index.ts";
import { marker } from "../selection.ts";
import { type SessionRow, session } from "../session.ts";
import { useUi } from "../store.ts";
import { AggMark, HeaderMenu } from "./ColumnMenus.tsx";
import { noTextRange, onRowButton } from "./drag.ts";
import { type Anchor, Menu } from "./Menu.tsx";
import { VisibleCount } from "./StatusBar.tsx";

const ROW = 28;
const LABEL: Col = { key: "__label", label: "" };

const width = (c: Col, first: boolean) => (first ? 280 : c.num ? 112 : c.key === "note" ? 220 : 170);

/** A line of the table as the selection sees it. */
const pickLine = (l: Line, folded: ReadonlySet<string>, L: Labels): SessionRow => {
  if (l.group) {
    const g = l.group;
    return {
      key: g.path,
      depth: g.depth,
      open: !folded.has(g.path),
      own: [],
      ids: () => session.withCopies(g.rows.map((r) => r.id)),
      alone: { group: g.path, title: g.value === EMPTY ? L.empty : g.value },
    };
  }
  const own = elementsOf(l.item);
  return { key: itemKey(l.item), depth: l.depth, open: false, own, ids: () => own, alone: { alike: own.length > 1 } };
};
/** The elements a row stands for in the models, those counted first. */
const elementsOf = (r: Row) => session.withCopies(membersOf(r));
const itemKey = (r: Row) => `i:${r.id}`;

export function DataTable({
  d,
  folded,
  setFolded,
}: {
  d: Dataset;
  folded: Set<string>;
  setFolded: (s: Set<string>) => void;
}) {
  const { t, L } = useT();
  const sort = useUi((s) => s.sort);
  const set = useUi((s) => s.set);
  const selection = useUi((s) => s.selection);
  useUi((s) => s.columns);
  useUi((s) => s.grouping);
  useUi((s) => s.dataVersion);
  const filters = useUi((s) => s.filters[d.id]);
  const keys = session.keysOf(d);
  const v = session.view(d);

  // the grouped columns are in the headings; the rest are columns. The tree column comes first.
  const shown = useMemo(() => {
    let s = v.cols.filter((c) => !keys.includes(c.key));
    if (keys.length && (!s.length || s[0].num)) s = [LABEL, ...s];
    return s;
    // biome-ignore lint/correctness/useExhaustiveDependencies: keys are derived from the same state as v
  }, [v, keys.join("/")]);
  const firstNum = shown.findIndex((c) => c.num);
  const lead = Math.max(1, firstNum < 0 ? shown.length : firstNum);
  // biome-ignore lint/correctness/useExhaustiveDependencies: keys are derived from the same state as v
  const lines = useMemo(() => tableLines(v, keys, sort, (g) => !folded.has(g.path)), [v, keys.join("/"), sort, folded]);
  const total = useMemo(() => totals(v.rows, v.cols), [v]);
  // the groups as shown, for the inspector
  useEffect(() => {
    session.groups = new Map(
      lines.filter((l) => l.group).map((l) => [l.group?.path as string, l.group as NonNullable<Line["group"]>]),
    );
  }, [lines]);

  const grid = shown.map((c, i) => `${width(c, i === 0 && keys.length > 0)}px`).join(" ");
  const label = (k: string) => d.cols.find((c) => c.key === k)?.label ?? k;

  const scroll = useRef<HTMLDivElement>(null);
  const virt = useVirtualizer({
    count: lines.length,
    getScrollElement: () => scroll.current,
    estimateSize: () => ROW,
    overscan: 16,
  });

  const list = `table:${d.id}:${keys.join("/")}`;
  const marked = useMemo(() => marker(list, selection), [list, selection]);
  // a selection made elsewhere (3D, tree) scrolls the table to its row
  const lineOf = useMemo(() => {
    const m = new Map<number, number>();
    lines.forEach((l, i) => {
      if (l.item) for (const id of elementsOf(l.item)) m.set(id, i);
    });
    return m;
  }, [lines]);
  useEffect(() => {
    if (selection.fromTable || selection.ids.length !== 1) return;
    const i = lineOf.get(selection.ids[0]);
    if (i != null) virt.scrollToIndex(i, { align: "auto" });
  }, [selection, lineOf, virt]);

  const [menu, setMenu] = useState<{ anchor: Anchor; col: string; sort: string; filter?: boolean } | null>(null);
  // filtered, or made of some elements only: the total of all rows beside the shown ones', the visible count of these
  const filtered = v.rows !== d.rows;
  const filteredIds = useMemo(() => (filtered ? v.rows.map((r) => r.id) : undefined), [filtered, v]);
  const isFiltered = (k: string) => !!filters?.[k] && d.cols.some((c) => c.key === k);
  const [drag, setDrag] = useState<{ col: string; over?: string; after?: boolean } | null>(null);

  const onPick = (i: number, e: React.MouseEvent) =>
    session.pickRow(
      list,
      lines.map((l) => pickLine(l, folded, L)),
      i,
      e,
      true,
    );
  const toggleFold = (path: string) => {
    const next = new Set(folded);
    if (next.has(path)) next.delete(path);
    else next.add(path);
    setFolded(next);
  };

  const headLabel = (c: Col, i: number) =>
    i === 0 && keys.length ? [...keys.map(label), c.label].filter(Boolean).join(" › ") : c.label;

  return (
    <div
      className="table-scroll"
      ref={scroll}
      role="grid"
      aria-rowcount={lines.length + 2}
      aria-multiselectable
      data-testid="table"
    >
      <div className="table-inner" style={{ gridTemplateColumns: grid, width: "max-content", minWidth: "100%" }}>
        <div className="thead" role="row" style={{ gridTemplateColumns: grid }}>
          {shown.map((c, i) => {
            const sk = i === 0 && keys.length ? GROUP_SORT : c.key;
            const real = c.key !== "__label";
            const sorted = sort.key === sk ? sort.dir : 0;
            const lbl = headLabel(c, i);
            return (
              <div
                key={c.key}
                role="columnheader"
                aria-sort={sorted === 1 ? "ascending" : sorted === -1 ? "descending" : "none"}
                className={`th${c.num ? " num" : ""}${drag?.col === c.key ? " dragging" : ""}${drag?.over === c.key ? (drag.after ? " drop-after" : " drop-before") : ""}`}
                title={`${c.set ? `${c.set}${c.via ? ` (${t(`inspector.kind.${c.via}`)})` : ""}: ${c.label}\n` : ""}${canSum(c) ? `${t(c.noSum ? "table.valueMark" : "table.sumMark")}\n` : ""}${t("table.headerHint")}`}
                draggable={real}
                data-col={c.key}
                onClick={() =>
                  set({ sort: sort.key === sk ? { key: sk, dir: sort.dir === 1 ? -1 : 1 } : { key: sk, dir: 1 } })
                }
                onContextMenu={(e) => {
                  e.preventDefault();
                  setMenu({ anchor: { x: e.clientX, y: e.clientY }, col: c.key, sort: sk });
                }}
                onDragStart={(e) => {
                  e.dataTransfer.setData("application/x-omv-col", c.key);
                  e.dataTransfer.setData("text/plain", lbl);
                  e.dataTransfer.effectAllowed = "move";
                  setDrag({ col: c.key });
                  window.dispatchEvent(new CustomEvent("omv:coldrag", { detail: c.key }));
                }}
                onDragOver={(e) => {
                  if (!drag || !real) return;
                  e.preventDefault();
                  const r = e.currentTarget.getBoundingClientRect();
                  const after = e.clientX > r.left + r.width / 2;
                  if (drag.over !== c.key || drag.after !== after)
                    setDrag({ ...drag, over: c.key === drag.col ? undefined : c.key, after });
                }}
                onDrop={(e) => {
                  if (!drag) return;
                  e.preventDefault();
                  if (drag.over && drag.over !== drag.col)
                    session.moveCol(d, drag.col, { col: drag.over, after: !!drag.after });
                  setDrag(null);
                }}
                onDragEnd={() => {
                  setDrag(null);
                  window.dispatchEvent(new CustomEvent("omv:coldragend"));
                }}
              >
                <span className="th-label">
                  {lbl}
                  {c.unit && <span className="unit">{unitLabel(L, c.unit)}</span>}
                </span>
                <AggMark c={c} />
                {real && isFiltered(c.key) && (
                  <button
                    type="button"
                    className="filter-mark"
                    aria-label={t("table.filterOn", { name: c.label })}
                    title={t("table.filterOn", { name: c.label })}
                    data-testid="filter-mark"
                    onClick={(e) => {
                      e.stopPropagation();
                      setMenu({ anchor: { el: e.currentTarget }, col: c.key, sort: sk, filter: true });
                    }}
                  >
                    <Filter size={11} />
                  </button>
                )}
                {i === 0 && !isFiltered(c.key) && keys.some(isFiltered) && <Filter size={11} className="filter-mark" />}
                {sorted === 1 && <ArrowUp size={12} className="sort-ic" />}
                {sorted === -1 && <ArrowDown size={12} className="sort-ic" />}
                <button
                  type="button"
                  className="colbtn"
                  aria-haspopup="menu"
                  aria-label={t("table.colMenu", { name: lbl })}
                  onClick={(e) => {
                    e.stopPropagation();
                    const el = e.currentTarget;
                    setMenu((m) => (m?.col === c.key ? null : { anchor: { el }, col: c.key, sort: sk }));
                  }}
                >
                  <MoreVertical size={13} />
                </button>
              </div>
            );
          })}
        </div>
        <div
          className="tbody"
          style={{ height: lines.length ? virt.getTotalSize() : undefined }}
          onMouseDown={noTextRange}
        >
          {lines.length === 0 && <div className="empty-row">{t(`table.empty.${session.whyEmpty(d)}`)}</div>}
          {virt.getVirtualItems().map((vi) => {
            const l = lines[vi.index];
            if (l.group) {
              const g = l.group;
              return (
                <GroupLine
                  key={g.path}
                  top={vi.start}
                  grid={grid}
                  g={g}
                  lead={lead}
                  shown={shown}
                  keyLabel={label(g.key)}
                  folded={folded.has(g.path)}
                  selected={marked({ key: g.path, own: [] })}
                  onFold={toggleFold}
                  onSelect={(e) => onPick(vi.index, e)}
                />
              );
            }
            const r = l.item;
            return (
              <ItemLine
                key={`i${vi.index}:${r.id}`}
                top={vi.start}
                grid={grid}
                r={r}
                depth={keys.length ? l.depth : 0}
                shown={shown}
                selected={marked({ key: itemKey(r), own: elementsOf(r) })}
                onSelect={(e) => onPick(vi.index, e)}
              />
            );
          })}
        </div>
        <div className="tfoot" role="row" style={{ gridTemplateColumns: grid }}>
          <div className="td" role="cell" style={{ gridColumn: `1 / ${lead + 1}` }}>
            {t("common.total")}{" "}
            <span className="count" data-testid="table-total">
              {formatNumber(v.rows.length)}
            </span>
            {filtered && <span className="muted">{` / ${formatNumber(d.rows.length)}`}</span>}
            <span className="muted">·</span>
            <VisibleCount testid="table-visible" ids={filteredIds} />
          </div>
          {shown.slice(lead).map((c) => (
            <div key={c.key} role="cell" className={`td${c.num ? " num" : ""}`}>
              {c.num && typeof total[c.key] === "number" ? fixed(total[c.key] as number, c.digits ?? 1, L) : ""}
            </div>
          ))}
        </div>
      </div>
      {menu && (
        <Menu anchor={menu.anchor} onClose={() => setMenu(null)} label={t("table.colMenu", { name: "" })} align="end">
          <HeaderMenu d={d} col={menu.col} sortKey={menu.sort} close={() => setMenu(null)} filter={menu.filter} />
        </Menu>
      )}
    </div>
  );
}

const Cell = ({
  c,
  v,
  style,
  extra = "",
}: {
  c: Col;
  v: Row[string] | undefined;
  style?: React.CSSProperties;
  extra?: string;
}) => {
  const { L } = useT();
  if (c.num) {
    return (
      <div role="cell" className={`td num ${extra}`} style={style}>
        {typeof v === "number" ? fixed(v, c.digits ?? 1, L) : ""}
      </div>
    );
  }
  const s = v == null ? "" : String(v);
  return (
    <div role="cell" className={`td ${extra}`} style={style} title={s}>
      {s}
    </div>
  );
};

const GroupLine = memo(function GroupLine({
  top,
  grid,
  g,
  lead,
  shown,
  keyLabel,
  folded,
  selected,
  onFold,
  onSelect,
}: {
  top: number;
  grid: string;
  g: NonNullable<Line["group"]>;
  lead: number;
  shown: Col[];
  keyLabel: string;
  folded: boolean;
  selected: boolean;
  onFold: (path: string) => void;
  onSelect: (e: React.MouseEvent) => void;
}) {
  const { L } = useT();
  return (
    <div
      role="row"
      className={`tr grp depth-${Math.min(g.depth, 3)}${selected ? " selected" : ""}`}
      aria-selected={selected}
      aria-expanded={!folded}
      style={{ top, gridTemplateColumns: grid }}
      onClick={onSelect}
      onDoubleClick={(e) => onRowButton(e) || session.fit(session.withCopies(g.rows.map((r) => r.id)))}
      data-path={g.path}
    >
      <div role="cell" className="td" style={{ gridColumn: `1 / ${lead + 1}`, paddingLeft: 6 + g.depth * 18 }}>
        <button
          type="button"
          className="twisty"
          aria-label={folded ? "+" : "−"}
          onClick={(e) => {
            e.stopPropagation();
            onFold(g.path);
          }}
        >
          {folded ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
        </button>
        <span className="gk">{keyLabel}:</span> <span className="gv">{g.value === EMPTY ? L.empty : g.value}</span>{" "}
        <span className="count">{formatNumber(g.rows.length)}</span>
      </div>
      {shown.slice(lead).map((c) => (
        <Cell key={c.key} c={c} v={!c.num ? null : c.noSum ? (g.same[c.key] ?? null) : g.sums[c.key]} />
      ))}
    </div>
  );
});

const ItemLine = memo(function ItemLine({
  top,
  grid,
  r,
  depth,
  shown,
  selected,
  onSelect,
}: {
  top: number;
  grid: string;
  r: Row;
  depth: number;
  shown: Col[];
  selected: boolean;
  onSelect: (e: React.MouseEvent) => void;
}) {
  const n = membersOf(r).length;
  return (
    <div
      role="row"
      className={`tr${selected ? " selected" : ""}`}
      aria-selected={selected}
      style={{ top, gridTemplateColumns: grid }}
      onClick={onSelect}
      onDoubleClick={() => session.fit(elementsOf(r))}
      data-id={r.id}
      data-members={n > 1 ? n : undefined}
    >
      {shown.map((c, i) => (
        <Cell
          key={c.key}
          c={c}
          v={c.key === "__label" ? "" : r[c.key]}
          extra={c.key === "walls" && r.note ? "calc" : ""}
          style={i === 0 && depth ? { paddingLeft: 8 + depth * 18 } : undefined}
        />
      ))}
    </div>
  );
});
