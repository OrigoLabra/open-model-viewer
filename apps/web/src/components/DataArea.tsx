/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The data area under the 3D view: the tables (rooms, elements) with grouping, columns, sorting, sums and exports.
import { type Dataset, delimited, type Group, groupTree, sums, workbook } from "@open-model-viewer/takeoff";
import {
  ChevronDown,
  ChevronUp,
  Columns3,
  Copy,
  Download,
  FileSpreadsheet,
  FileText,
  Filter,
  FilterX,
  ListTree,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { fixed } from "../format.ts";
import { formatNumber, t as tr, useT } from "../i18n/index.ts";
import { session } from "../session.ts";
import { SCOPES, setUi, toast, ui, useUi } from "../store.ts";
import { ColumnsMenu, GroupMenu } from "./ColumnMenus.tsx";
import { DataTable } from "./DataTable.tsx";
import { dragResize } from "./drag.ts";
import { Menu, useMenu } from "./Menu.tsx";
import { Notes } from "./Notes.tsx";

const MIN_H = 120;
const VIEW_MIN = 160;

/** Re-renders on every change that alters a table (model, language, columns, value/sum, grouping, sort, tab, the
 *  elements it is made of). */
export function useTableState() {
  const tab = useUi((s) => s.tab);
  const dataVersion = useUi((s) => s.dataVersion);
  const columns = useUi((s) => s.columns);
  const grouping = useUi((s) => s.grouping);
  const aggregate = useUi((s) => s.aggregate);
  const filters = useUi((s) => s.filters);
  const sort = useUi((s) => s.sort);
  const model = useUi((s) => s.model);
  // visibility and selection only while the table is made of them
  useUi((s) => (s.scope === "visible" ? s.visVersion : s.scope === "selected" ? s.scopeIds : null));
  const d = model ? session.dataset(tab) : undefined;
  return { d, tab, dataVersion, columns, grouping, aggregate, filters, sort };
}

export function DataArea() {
  const { t } = useT();
  const open = useUi((s) => s.data);
  const h = useUi((s) => s.dataH);
  const st = useTableState();
  const { d } = st;
  const [folded, setFolded] = useState<Set<string>>(() => new Set());
  // folds are forgotten when the table or its grouping changes
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset on these changes only
  useEffect(() => setFolded(new Set()), [st.tab, st.grouping, st.dataVersion]);

  const onSplit = (e: React.PointerEvent) => {
    const start = h;
    dragResize(e, "y", start, (dy) => {
      const app = document.querySelector(".app") as HTMLElement;
      const max = app.clientHeight - 44 - 28 - VIEW_MIN;
      setUi({ dataH: Math.round(Math.max(MIN_H, Math.min(start - dy, max))), data: true });
    });
  };

  return (
    <section className={`data${open ? "" : " folded"}`} aria-label={t("table.data")} data-testid="data">
      <div
        className="splitter splitter-y"
        role="separator"
        aria-orientation="horizontal"
        aria-label={t("common.resize")}
        title={t("common.resize")}
        onPointerDown={onSplit}
        onDoubleClick={() => setUi({ data: !open })}
      />
      <div className="data-head">
        <button
          type="button"
          className="btn btn-ghost btn-icon btn-sm"
          aria-expanded={open}
          aria-label={`${open ? t("common.collapse") : t("common.expand")}: ${t("panels.data")}`}
          title={t("panels.data")}
          onClick={() => setUi({ data: !open })}
        >
          {open ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
        </button>
        <Tabs />
        {d && <ScopeSwitch />}
        {d && (
          <GroupingButton
            d={d}
            folded={folded.size > 0}
            onFoldAll={() => {
              if (folded.size) return setFolded(new Set());
              const all = new Set<string>();
              const walk = (gs: Group[]) => {
                for (const g of gs) {
                  all.add(g.path);
                  walk(g.children);
                }
              };
              const v = session.view(d);
              walk(groupTree(v.rows, session.keysOf(d), v.cols));
              setFolded(all);
            }}
          />
        )}
        {d && <ColumnsButton d={d} />}
        {d && <FilterBar d={d} />}
        <Notes />
        <span className="grow" />
        {d && <SumSummary d={d} />}
        <Exports d={d} />
      </div>
      {open && (
        <div className="data-body" style={{ height: Math.max(0, h - 44) }}>
          {d ? <DataTable d={d} folded={folded} setFolded={setFolded} /> : null}
        </div>
      )}
    </section>
  );
}

function Tabs() {
  const tab = useUi((s) => s.tab);
  const model = useUi((s) => s.model);
  useUi((s) => s.dataVersion);
  if (!model) return <div className="tabs" />;
  return (
    <div className="tabs" role="tablist">
      {session.datasets.map((d) => (
        <button
          key={d.id}
          type="button"
          role="tab"
          aria-selected={d.id === tab}
          className="tab"
          onClick={() => setUi({ tab: d.id, sort: { key: null, dir: 1 } })}
          data-testid={`tab-${d.id}`}
        >
          {d.label} <span className="count">{formatNumber(session.rowsOf(d).length)}</span>
        </button>
      ))}
    </div>
  );
}

/** The tables of all elements, the visible or the selected ones. */
function ScopeSwitch() {
  const { t } = useT();
  const scope = useUi((s) => s.scope);
  return (
    <div className="segmented" role="group" aria-label={t("table.scope.label")} data-testid="scope">
      {SCOPES.map((x) => (
        <button
          key={x}
          type="button"
          aria-pressed={x === scope}
          title={t(`table.scope.${x}Hint`)}
          onClick={() => session.setScope(x)}
          data-testid={`scope-${x}`}
        >
          {t(`table.scope.${x}`)}
        </button>
      ))}
    </div>
  );
}

function GroupingButton({ d, folded, onFoldAll }: { d: Dataset; folded: boolean; onFoldAll: () => void }) {
  const { t } = useT();
  const menu = useMenu();
  useUi((s) => s.grouping);
  const keys = session.keysOf(d);
  const label = (k: string) => d.cols.find((c) => c.key === k)?.label ?? k;
  const [over, setOver] = useState<"hint" | "ok" | null>(null);
  // a header dragged here groups by its column
  useEffect(() => {
    const start = (e: Event) => {
      const k = (e as CustomEvent<string>).detail;
      if (d.cols.some((c) => c.key === k && c.groupable) && !session.keysOf(d).includes(k)) setOver("hint");
    };
    const end = () => setOver(null);
    window.addEventListener("omv:coldrag", start);
    window.addEventListener("omv:coldragend", end);
    return () => {
      window.removeEventListener("omv:coldrag", start);
      window.removeEventListener("omv:coldragend", end);
    };
  }, [d]);
  return (
    <div
      className={`drop-target${over ? ` drop-${over}` : ""}`}
      onDragOver={(e) => {
        if (!over) return;
        e.preventDefault();
        setOver("ok");
      }}
      onDragLeave={(e) => {
        if (over && !e.currentTarget.contains(e.relatedTarget as Node)) setOver("hint");
      }}
      onDrop={(e) => {
        const k = e.dataTransfer.getData("application/x-omv-col");
        if (!over || !k) return;
        e.preventDefault();
        setOver(null);
        session.setKeys(d, [...session.keysOf(d), k]);
      }}
    >
      <button
        type="button"
        className="btn btn-outline btn-sm"
        aria-haspopup="menu"
        aria-expanded={menu.open}
        onClick={menu.toggle}
        data-testid="grouping"
      >
        <ListTree size={15} />
        <span className="muted lbl">{t("table.grouping")}:</span>
        <span className="ellipsis">{keys.length ? keys.map(label).join(" › ") : t("table.noGrouping")}</span>
        <ChevronDown size={14} />
      </button>
      {menu.anchor && (
        <Menu
          anchor={menu.anchor}
          onClose={menu.close}
          label={t("table.grouping")}
          className="menu-wide"
          maxHeight={440}
        >
          <GroupMenu d={d} folded={folded} onFoldAll={onFoldAll} />
        </Menu>
      )}
    </div>
  );
}

function ColumnsButton({ d }: { d: Dataset }) {
  const { t } = useT();
  const menu = useMenu();
  useUi((s) => s.columns);
  const shown = session.view(d).cols.length;
  const all = d.cols.length;
  return (
    <>
      <button
        type="button"
        className="btn btn-outline btn-sm"
        aria-haspopup="menu"
        aria-expanded={menu.open}
        onClick={menu.toggle}
        title={t("table.columnsHelp")}
        data-testid="columns"
      >
        <Columns3 size={15} />
        {t("table.columns")}
        {shown !== all && <span className="muted">{`${shown}/${all}`}</span>}
        <ChevronDown size={14} />
      </button>
      {menu.anchor && (
        <Menu
          anchor={menu.anchor}
          onClose={menu.close}
          label={t("table.columns")}
          className="menu-wide menu-cols"
          maxHeight={600}
        >
          <ColumnsMenu d={d} />
        </Menu>
      )}
    </>
  );
}

/** The table's filters when any is on: how many, select the filtered rows, remove them all. */
function FilterBar({ d }: { d: Dataset }) {
  const { t } = useT();
  useUi((s) => s.filters);
  useUi((s) => s.columns);
  const n = session.filterCount(d);
  if (!n) return null;
  return (
    <span className="filter-bar" data-testid="filter-bar">
      <span className="tag tag-info">
        <Filter size={11} /> {t("table.filtersOn", { count: n })}
      </span>
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        title={t("table.selectRowsHint")}
        onClick={() =>
          session.select({
            ids: [...session.withCopies(session.view(d).rows.map((r) => r.id))],
            title: t("table.filteredRows"),
            fromTable: true,
          })
        }
        data-testid="filter-select"
      >
        {t("table.selectRows")}
      </button>
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        title={t("table.clearFilters")}
        onClick={() => session.clearFilters(d)}
        data-testid="filter-clear-all"
      >
        <FilterX size={14} />
        <span className="lbl">{t("table.clearFilters")}</span>
      </button>
    </span>
  );
}

/** The table's first two sums (floor area, walls …) in the head. */
function SumSummary({ d }: { d: Dataset }) {
  const { L } = useT();
  useUi((s) => s.columns);
  useUi((s) => s.filters);
  const v = session.view(d);
  const t = useMemo(() => sums(v.rows, v.cols), [v]);
  const cols = v.cols.filter((c) => c.num && !c.noSum && c.key !== "count" && t[c.key] != null).slice(0, 2);
  return (
    <span className="sum-summary hide-narrow">
      {cols.map((c, i) => (
        <span key={c.key}>
          {i > 0 && " · "}
          {c.label} <b>{fixed(t[c.key] as number, c.digits ?? 1, L)}</b> {c.unit}
        </span>
      ))}
    </span>
  );
}

function download(data: BlobPart, name: string, type: string): void {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([data], { type }));
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

const baseName = (d: Dataset) =>
  `${session.fileName || "model"}_${d.label.toLowerCase().replace(/\s+/g, "_")}`.replace(/[\\/:*?"<>|]+/g, "_");

function Exports({ d }: { d: Dataset | undefined }) {
  const { t, L } = useT();
  const menu = useMenu();
  const textOf = (sep: string) => (d ? delimited(session.view(d), session.keysOf(d), ui().sort, sep, L) : "");
  const lineCount = (s: string) => s.split("\r\n").length - 2; // header and total excluded
  const item = (Icon: typeof Copy, label: string, hint: string, testid: string, act: () => void | Promise<void>) => (
    <button
      type="button"
      role="menuitem"
      className="option"
      data-testid={testid}
      onClick={() => {
        menu.close();
        void act();
      }}
    >
      <Icon size={15} />
      <span>{label}</span>
      <small>{hint}</small>
    </button>
  );
  return (
    <>
      <button
        type="button"
        className="btn btn-secondary btn-sm"
        disabled={!d}
        aria-haspopup="menu"
        aria-expanded={menu.open}
        onClick={menu.toggle}
        data-testid="export"
      >
        <Download size={15} />
        <span className="lbl">{t("export.menu")}</span>
        <ChevronDown size={14} />
      </button>
      {menu.anchor && d && (
        <Menu anchor={menu.anchor} onClose={menu.close} label={t("export.menu")} align="end">
          {item(FileSpreadsheet, t("export.excel"), t("export.excelHint"), "export-xlsx", () => {
            const keys = session.keysOf(d);
            download(
              workbook(session.view(d), keys, ui().sort, L) as BlobPart,
              `${baseName(d)}.xlsx`,
              "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            );
            toast(
              keys.length ? tr("export.toExcelGrouped", { table: d.label }) : tr("export.toExcel", { table: d.label }),
            );
          })}
          {item(FileText, t("export.csv"), t("export.csvHint"), "export-csv", () => {
            const text = textOf(L.csvSep);
            download(`\uFEFF${text}`, `${baseName(d)}.csv`, "text/csv;charset=utf-8");
            toast(tr("export.rowsToCsv", { table: d.label, count: lineCount(text) }));
          })}
          {item(Copy, t("export.copy"), t("export.copyHint"), "export-copy", async () => {
            const text = textOf("\t");
            try {
              await navigator.clipboard.writeText(text);
            } catch {
              const ta = document.createElement("textarea");
              ta.value = text;
              document.body.appendChild(ta);
              ta.select();
              document.execCommand("copy");
              ta.remove();
            }
            toast(tr("export.rowsCopied", { count: lineCount(text) }));
          })}
        </Menu>
      )}
    </>
  );
}
