/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// A column's filter, in its header menu: a value's list (searchable, each value with its row count) or a summed
// figure's range, and empty / with a value. The list is counted when the panel opens, of the rows the other columns'
// filters keep.
import {
  type ColFilter,
  type Dataset,
  filterKind,
  numberRange,
  unitLabel,
  valueCounts,
} from "@open-model-viewer/takeoff";
import { ArrowLeft, FilterX } from "lucide-react";
import { useMemo, useState } from "react";
import { fixed } from "../format.ts";
import { formatNumber, useT } from "../i18n/index.ts";
import { session } from "../session.ts";
import { useUi } from "../store.ts";

/** Values listed at once; the search finds the rest. */
const SHOWN = 300;

const parseNum = (s: string): number | null => {
  const t = s.trim().replace(/\s/g, "").replace(",", ".");
  if (!t) return null;
  const v = Number(t);
  return Number.isFinite(v) ? v : null;
};

export function FilterPanel({ d, col, back }: { d: Dataset; col: string; back: () => void }) {
  const { t, L } = useT();
  const all = useUi((s) => s.filters[d.id]);
  useUi((s) => s.dataVersion);
  const c = d.cols.find((x) => x.key === col);
  const f: ColFilter = all?.[col] ?? {};
  const kind = c ? filterKind(c) : "values";
  // the other columns' filters: the list changes with them, not with this column's own choices
  const others = JSON.stringify(Object.entries(all ?? {}).filter(([k]) => k !== col));
  const from = session.rowsOf(d);
  // biome-ignore lint/correctness/useExhaustiveDependencies: recounted when the rows, the other filters or the columns change
  const rows = useMemo(() => session.rowsForFilter(d, col), [d, col, from, others, d.cols.length]);
  const list = useMemo(() => (kind === "values" ? valueCounts(rows, col) : null), [rows, col, kind]);
  const range = useMemo(() => (kind === "range" ? numberRange(rows, col) : null), [rows, col, kind]);
  const empty = list?.empty ?? range?.empty ?? 0;
  const [q, setQ] = useState("");
  const [lo, setLo] = useState(f.min != null ? String(f.min) : "");
  const [hi, setHi] = useState(f.max != null ? String(f.max) : "");
  if (!c) return null;

  const set = (next: ColFilter) => session.setFilter(d, col, next);
  const show = (v: string) => {
    if (!c.num) return v;
    const n = Number(v);
    return Number.isFinite(n) ? fixed(n, c.digits ?? 2, L) : v;
  };
  const chosen = new Set(f.values ?? []);
  const query = q.trim().toLowerCase();
  const hits = list ? list.values.filter((x) => !query || show(x.value).toLowerCase().includes(query)) : [];
  // a chosen value the other filters leave out stays in the list (0 rows) to be unticked
  const missing = [...chosen].filter((v) => !list?.values.some((x) => x.value === v));
  const toggle = (v: string, on: boolean) =>
    set({ ...f, values: on ? [...chosen, v] : [...chosen].filter((x) => x !== v) });
  const commitRange = () => set({ ...f, min: parseNum(lo), max: parseNum(hi) });
  const mode = f.empty ?? "all";
  const unit = c.unit ? unitLabel(L, c.unit) : "";

  return (
    <div className="menu-body filter-panel" data-testid="filter-panel">
      <div className="filter-head">
        <button
          type="button"
          className="btn btn-ghost btn-icon btn-xs"
          aria-label={t("common.back")}
          title={t("common.back")}
          onClick={back}
        >
          <ArrowLeft size={14} />
        </button>
        <span className="acc-title">
          {t("table.filter")}: {c.label}
        </span>
      </div>
      <div className="segmented filter-mode">
        {(["all", "filled", "empty"] as const).map((m) => (
          <button
            key={m}
            type="button"
            className="filter-opt"
            aria-pressed={mode === m}
            data-testid={`filter-${m}`}
            onClick={() =>
              set(m === "empty" ? { empty: "empty" } : { ...f, empty: m === "filled" ? "filled" : undefined })
            }
          >
            {t(`table.filterMode.${m}`)}
            {m === "empty" && ` (${formatNumber(empty)})`}
            {m === "filled" && ` (${formatNumber(rows.length - empty)})`}
          </button>
        ))}
      </div>
      {mode !== "empty" && kind === "range" && range && (
        <form
          className="filter-range"
          onSubmit={(e) => {
            e.preventDefault();
            commitRange();
          }}
        >
          <label>
            <span className="muted">{t("table.filterMin")}</span>
            <input
              className="filter-num"
              inputMode="decimal"
              value={lo}
              placeholder={range.min != null ? fixed(range.min, c.digits ?? 2, L) : ""}
              onChange={(e) => setLo(e.target.value)}
              onBlur={commitRange}
              data-testid="filter-min"
            />
          </label>
          <span className="muted">–</span>
          <label>
            <span className="muted">{t("table.filterMax")}</span>
            <input
              className="filter-num"
              inputMode="decimal"
              value={hi}
              placeholder={range.max != null ? fixed(range.max, c.digits ?? 2, L) : ""}
              onChange={(e) => setHi(e.target.value)}
              onBlur={commitRange}
              data-testid="filter-max"
            />
          </label>
          {unit && <span className="unit">{unit}</span>}
          <button type="submit" hidden />
        </form>
      )}
      {mode !== "empty" && kind === "values" && list && (
        <>
          <div className="menu-search">
            <input
              type="search"
              placeholder={t("table.filterSearch", { count: list.values.length })}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              autoComplete="off"
              data-testid="filter-search"
            />
          </div>
          {query && hits.length > 0 && (
            <button
              type="button"
              className="btn btn-ghost btn-sm filter-hits"
              onClick={() => set({ ...f, values: [...new Set([...chosen, ...hits.map((x) => x.value)])] })}
            >
              {t("table.filterChooseHits", { count: hits.length })}
            </button>
          )}
          <div className="filter-values">
            {missing.map((v) => (
              <label key={v} className="check option-row">
                <input type="checkbox" checked onChange={() => toggle(v, false)} />
                <span className="nm">{show(v)}</span>
                <small className="muted">0</small>
              </label>
            ))}
            {hits.slice(0, SHOWN).map((x) => (
              <label key={x.value} className="check option-row">
                <input
                  type="checkbox"
                  checked={chosen.has(x.value)}
                  onChange={(e) => toggle(x.value, e.target.checked)}
                  data-value={x.value}
                />
                <span className="nm" title={show(x.value)}>
                  {show(x.value)}
                </span>
                <small className="muted">{formatNumber(x.count)}</small>
              </label>
            ))}
            {hits.length === 0 && <p className="none">{t("table.noHits")}</p>}
            {hits.length > SHOWN && <p className="none">{t("table.filterMore", { count: hits.length - SHOWN })}</p>}
          </div>
        </>
      )}
      <div className="menu-foot">
        <span className="muted" data-testid="filter-rows">
          {t("table.rowsShown", { count: session.view(d).rows.length })}
        </span>
        <button
          type="button"
          className="btn btn-outline btn-sm"
          disabled={!session.filtersOf(d)[col]}
          onClick={() => {
            setLo("");
            setHi("");
            session.setFilter(d, col, null);
          }}
          data-testid="filter-clear"
        >
          <FilterX size={14} />
          {t("table.filterClear")}
        </button>
      </div>
    </div>
  );
}
