/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The table's menus: grouping (order = nesting), columns (show, hide, order, add from the model's properties) and a
// column's own header menu (sort, filter, group by it, a figure as a value or summed, hide).
import { aggOf, type Col, canSum, type Dataset, GROUP_SORT, unitLabel } from "@open-model-viewer/takeoff";
import {
  ArrowDown,
  ArrowDownUp,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  Columns3,
  EyeOff,
  Filter,
  ListTree,
  X,
} from "lucide-react";
import { useState } from "react";
import { setName, useT } from "../i18n/index.ts";
import { session } from "../session.ts";
import { setUi, ui, useUi } from "../store.ts";
import { FilterPanel } from "./FilterPanel.tsx";

/** Σ after a summed column of figures (not the count): it adds up on group rows and cannot be grouped by. */
export function AggMark({ c }: { c: Col }) {
  const { t } = useT();
  if (!c.num || c.noSum || c.key === "count") return null;
  return (
    <span className="agg-mark" title={t("table.sumMark")} data-testid="agg-mark">
      Σ
    </span>
  );
}

export function GroupMenu({ d, folded, onFoldAll }: { d: Dataset; folded: boolean; onFoldAll: () => void }) {
  const { t } = useT();
  useUi((s) => s.grouping);
  const keys = session.keysOf(d);
  const cols = [
    ...keys.map((k) => d.cols.find((c) => c.key === k)).filter((c) => c != null),
    ...d.cols.filter((c) => c.groupable && !keys.includes(c.key)),
  ];
  const move = (k: string, by: number) => {
    const next = [...keys];
    const i = next.indexOf(k);
    const j = i + by;
    if (i < 0 || j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j], next[i]];
    session.setKeys(d, next);
  };
  return (
    <div className="menu-body" data-testid="group-menu">
      <p className="menu-help">{t("table.groupingHelp")}</p>
      {cols.map((c) => {
        const at = keys.indexOf(c.key);
        const on = at >= 0;
        return (
          <div key={c.key} className="option-row">
            <label className="check">
              <input
                type="checkbox"
                checked={on}
                onChange={(e) =>
                  session.setKeys(d, e.target.checked ? [...keys, c.key] : keys.filter((x) => x !== c.key))
                }
              />
              <span className="nm">
                {c.label}
                {c.set && <small> {c.via ? `${c.set} (${t(`inspector.kind.${c.via}`)})` : c.set}</small>}
              </span>
              {on && <span className="level">{at + 1}</span>}
            </label>
            {on && (
              <>
                <button
                  type="button"
                  className="btn btn-ghost btn-icon btn-xs"
                  disabled={at === 0}
                  aria-label={t("table.moveUp", { name: c.label })}
                  onClick={() => move(c.key, -1)}
                >
                  <ArrowUp size={13} />
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-icon btn-xs"
                  disabled={at === keys.length - 1}
                  aria-label={t("table.moveDown", { name: c.label })}
                  onClick={() => move(c.key, 1)}
                >
                  <ArrowDown size={13} />
                </button>
              </>
            )}
          </div>
        );
      })}
      <div className="menu-foot">
        <span className="muted">{keys.length ? t("table.levels", { count: keys.length }) : t("table.noGrouping")}</span>
        <span className="row-gap">
          {keys.length > 0 && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={onFoldAll} data-testid="fold-all">
              {folded ? t("table.unfoldAll") : t("table.foldAll")}
            </button>
          )}
          <button
            type="button"
            className="btn btn-outline btn-sm"
            disabled={!keys.length}
            onClick={() => session.setKeys(d, [])}
          >
            {t("table.clear")}
          </button>
        </span>
      </div>
    </div>
  );
}

export function ColumnsMenu({ d }: { d: Dataset }) {
  const { t, L } = useT();
  useUi((s) => s.columns);
  useUi((s) => s.grouping);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<Set<string>>(() => new Set(["__table"]));
  const p = session.prefsOf(d);
  const keys = session.keysOf(d);
  const cols = session.allCols(d);
  const shownN = session.view(d).cols.length;
  const query = q.trim().toLowerCase();
  const hit = (...xs: (string | undefined)[]) => !query || xs.some((x) => x?.toLowerCase().includes(query));
  const toggleOpen = (id: string) => {
    const next = new Set(open);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setOpen(next);
  };
  const isOpen = (id: string) => !!query || open.has(id);

  const catalog = session.catalog(d);
  const sets = catalog
    .map((s) => ({ s, props: hit(s.name) ? s.props : s.props.filter((x) => hit(x.name)) }))
    .filter((x) => x.props.length);
  const tableCols = cols.filter((c) => hit(c.label, c.set));
  const changed = p.order.length > 0 || p.props.length > 0 || p.hidden.join() !== (d.hidden ?? []).join();

  const setProp = (key: string, on: boolean) => {
    session.setPrefs(d, (x) => ({
      order: on ? x.order : x.order.filter((k) => k !== key),
      hidden: x.hidden.filter((k) => k !== key),
      props: on ? [...x.props.filter((k) => k !== key), key] : x.props.filter((k) => k !== key),
    }));
    if (!on) setUi({ grouping: { ...ui().grouping, [d.id]: (ui().grouping[d.id] ?? []).filter((k) => k !== key) } });
  };

  return (
    <div className="menu-body" data-testid="columns-menu">
      <div className="menu-search">
        <input
          type="search"
          placeholder={t("table.search")}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          autoComplete="off"
        />
      </div>
      <div className="acc">
        <button
          type="button"
          className="acc-head"
          aria-expanded={isOpen("__table")}
          onClick={() => toggleOpen("__table")}
        >
          {isOpen("__table") ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          <span className="acc-title">{t("table.tableColumns")}</span>
          <span className="count">{`${shownN}/${cols.length}`}</span>
        </button>
        {isOpen("__table") && (
          <div className="acc-body">
            {tableCols.length === 0 && <p className="none">{t("table.noHits")}</p>}
            {tableCols.map((c) => {
              const i = cols.indexOf(c);
              const grouped = keys.includes(c.key);
              return (
                <div key={c.key} className="option-row">
                  <label className="check" title={grouped ? t("table.groupedAlwaysShown") : undefined}>
                    <input
                      type="checkbox"
                      checked={grouped || !p.hidden.includes(c.key)}
                      disabled={grouped}
                      onChange={(e) => {
                        if (e.target.checked)
                          session.setPrefs(d, (x) => ({ ...x, hidden: x.hidden.filter((k) => k !== c.key) }));
                        else session.hideCol(d, c.key);
                      }}
                    />
                    <span className="nm">
                      {c.label}
                      {c.set && <small> {c.via ? `${c.set} (${t(`inspector.kind.${c.via}`)})` : c.set}</small>}
                    </span>
                    {c.unit && <span className="unit">{unitLabel(L, c.unit)}</span>}
                    <AggMark c={c} />
                    {grouped && <span className="tag tag-info">{t("common.group")}</span>}
                  </label>
                  {c.set && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-icon btn-xs"
                      aria-label={`${t("table.removeCol")}: ${c.label}`}
                      title={t("table.removeCol")}
                      onClick={() => setProp(c.key, false)}
                    >
                      <X size={13} />
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon btn-xs"
                    disabled={i === 0}
                    aria-label={t("table.moveUp", { name: c.label })}
                    onClick={() => session.moveCol(d, c.key, { by: -1 })}
                  >
                    <ArrowUp size={13} />
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon btn-xs"
                    disabled={i === cols.length - 1}
                    aria-label={t("table.moveDown", { name: c.label })}
                    onClick={() => session.moveCol(d, c.key, { by: 1 })}
                  >
                    <ArrowDown size={13} />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
      <div className="menu-group">
        {t("table.modelProps", { count: catalog.length })}
        {query ? ` · ${t("table.hits", { count: sets.length })}` : ""}
      </div>
      {!catalog.length && <p className="none">{t("table.noProps")}</p>}
      {sets.map(({ s, props }) => {
        const chosen = s.props.filter((x) => p.props.includes(x.key)).length;
        const tag = s.via
          ? t(`inspector.kind.${s.via}`)
          : s.fromGroup || s.kind === "group"
            ? t("inspector.kind.system")
            : s.kind !== "pset"
              ? t(`inspector.kind.${s.kind}`)
              : s.fromType
                ? t("inspector.kind.type")
                : "";
        return (
          <div key={s.key} className="acc">
            <button type="button" className="acc-head" aria-expanded={isOpen(s.key)} onClick={() => toggleOpen(s.key)}>
              {isOpen(s.key) ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              <span className="acc-title">{setName(s)}</span>
              {tag && <span className={`tag tag-${s.kind === "qto" ? "ok" : "neutral"}`}>{tag}</span>}
              {chosen > 0 && <span className="tag tag-info">{t("table.chosen", { count: chosen })}</span>}
              <span className="count" title={t("table.elementsWith")}>
                {s.count}
              </span>
            </button>
            {isOpen(s.key) && (
              <div className="acc-body">
                {props.map((x) => (
                  <label
                    key={x.key}
                    className="check option-row"
                    title={`${s.name}: ${x.name} – ${x.count} / ${d.rows.length}`}
                  >
                    <input
                      type="checkbox"
                      checked={p.props.includes(x.key)}
                      onChange={(e) => setProp(x.key, e.target.checked)}
                      data-prop={x.key}
                    />
                    <span className="nm">{x.name}</span>
                    {x.unit && <span className="unit">{unitLabel(L, x.unit)}</span>}
                    <small className="muted">{x.count}</small>
                  </label>
                ))}
              </div>
            )}
          </div>
        );
      })}
      <div className="menu-foot">
        <span className="muted">
          {`${shownN} / ${cols.length}`}
          {p.props.length ? ` · ${t("table.fromModel", { count: p.props.length })}` : ""}
        </span>
        <button
          type="button"
          className="btn btn-outline btn-sm"
          disabled={!changed}
          onClick={() => session.setPrefs(d, () => ({ order: [], hidden: [...(d.hidden ?? [])], props: [] }))}
        >
          {t("table.reset")}
        </button>
      </div>
    </div>
  );
}

export function HeaderMenu({
  d,
  col,
  sortKey,
  close,
  filter = false,
}: {
  d: Dataset;
  col: string;
  sortKey: string;
  close: () => void;
  /** Open at the column's filter. */
  filter?: boolean;
}) {
  const { t } = useT();
  const sort = useUi((s) => s.sort);
  useUi((s) => s.aggregate);
  const filters = useUi((s) => s.filters[d.id]);
  const [filtering, setFiltering] = useState<string | null>(filter ? col : null);
  const keys = session.keysOf(d);
  const c = d.cols.find((x) => x.key === col);
  const agg = c && canSum(c) ? aggOf(c) : null;
  const label = (k: string) => d.cols.find((x) => x.key === k)?.label ?? k;
  const act = (f: () => void) => () => {
    close();
    f();
  };
  if (filtering) return <FilterPanel key={filtering} d={d} col={filtering} back={() => setFiltering(null)} />;
  // the tree column's menu filters the grouped columns too
  const filterable = [
    ...(c ? [c] : []),
    ...(sortKey === GROUP_SORT ? keys : []).map((k) => d.cols.find((x) => x.key === k)),
  ]
    .filter((x) => x != null)
    .filter((x, i, a) => a.indexOf(x) === i);
  return (
    <div className="menu-body" data-testid="header-menu">
      <button
        type="button"
        role="menuitem"
        className="option"
        onClick={act(() => setUi({ sort: { key: sortKey, dir: 1 } }))}
      >
        <ArrowUp size={14} />
        {t("table.sortAsc")}
      </button>
      <button
        type="button"
        role="menuitem"
        className="option"
        onClick={act(() => setUi({ sort: { key: sortKey, dir: -1 } }))}
      >
        <ArrowDown size={14} />
        {t("table.sortDesc")}
      </button>
      {sort.key === sortKey && (
        <button
          type="button"
          role="menuitem"
          className="option"
          onClick={act(() => setUi({ sort: { key: null, dir: 1 } }))}
        >
          <ArrowDownUp size={14} />
          {t("table.unsort")}
        </button>
      )}
      {filterable.map((x) => (
        <button
          key={x.key}
          type="button"
          role="menuitem"
          className="option"
          onClick={() => setFiltering(x.key)}
          data-testid={x.key === col ? "filter-open" : `filter-open-${x.key}`}
        >
          <Filter size={14} />
          <span>
            {t("table.filter")}
            {filterable.length > 1 && (
              <>
                : <b>{x.label}</b>
              </>
            )}
            …
          </span>
          {filters?.[x.key] && <span className="tag tag-info">{t("common.on")}</span>}
        </button>
      ))}
      <div className="menu-sep" />
      {c?.groupable && !keys.includes(col) && (
        <button
          type="button"
          role="menuitem"
          className="option"
          onClick={act(() => session.setKeys(d, [...keys, col]))}
        >
          <ListTree size={14} />
          <span>
            {t("table.groupBy")}: <b>{c.label}</b>
            {keys.length > 0 && <small> ({t("table.level", { n: keys.length + 1 })})</small>}
          </span>
        </button>
      )}
      {sortKey === GROUP_SORT &&
        keys.map((g) => (
          <button
            key={g}
            type="button"
            role="menuitem"
            className="option"
            onClick={act(() =>
              session.setKeys(
                d,
                keys.filter((x) => x !== g),
              ),
            )}
          >
            <X size={14} />
            <span>
              {t("table.ungroup")}: <b>{label(g)}</b>
            </span>
          </button>
        ))}
      {sortKey === GROUP_SORT &&
        keys
          .map((g) => d.cols.find((x) => x.key === g))
          .filter((x): x is Col => !!x && canSum(x))
          .map((x) => (
            // a grouped figure has no header of its own: summing it here takes it out of the grouping
            <button
              key={`sum:${x.key}`}
              type="button"
              role="menuitem"
              className="option"
              title={t("table.sumHint")}
              data-testid="agg-sum-grouped"
              onClick={act(() => session.setAgg(x.key, "sum"))}
            >
              <span className="check-ic agg-ic">Σ</span>
              <span>
                {t("table.sumGrouped")}: <b>{x.label}</b>
              </span>
            </button>
          ))}
      {sortKey === GROUP_SORT && keys.length > 1 && (
        <button type="button" role="menuitem" className="option" onClick={act(() => session.setKeys(d, []))}>
          <X size={14} />
          {t("table.ungroupAll")}
        </button>
      )}
      {agg && (
        <>
          <div className="menu-sep" />
          {(["value", "sum"] as const).map((a) => (
            <button
              key={a}
              type="button"
              role="menuitemradio"
              aria-checked={agg === a}
              className="option"
              title={t(a === "sum" ? "table.sumHint" : "table.valueHint")}
              data-testid={`agg-${a}`}
              onClick={act(() => session.setAgg(col, a))}
            >
              <span className="check-ic">{agg === a && <Check size={14} />}</span>
              {t(a === "sum" ? "table.sum" : "table.value")}
            </button>
          ))}
        </>
      )}
      <div className="menu-sep" />
      {c && (
        <button type="button" role="menuitem" className="option" onClick={act(() => session.hideCol(d, col))}>
          <EyeOff size={14} />
          <span>
            {t("table.hideCol")} <b>{c.label}</b>
          </span>
        </button>
      )}
      <button
        type="button"
        role="menuitem"
        className="option"
        onClick={act(() => (document.querySelector('[data-testid="columns"]') as HTMLButtonElement | null)?.click())}
      >
        <Columns3 size={14} />
        {t("table.chooseCols")}
      </button>
    </div>
  );
}
