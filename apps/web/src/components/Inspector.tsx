/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The right panel: one element's sets, a selection's summary by class, or a table group's sums.
import { slotOf, type Value } from "@open-model-viewer/core";
import { classLabel, unitLabel } from "@open-model-viewer/takeoff";
import { ChevronsDownUp, ChevronsUpDown } from "lucide-react";
import { type CSSProperties, type ReactNode, useDeferredValue, useMemo, useState } from "react";
import { figure, valueText } from "../format.ts";
import { formatNumber, setName, useT } from "../i18n/index.ts";
import {
  allSets,
  inView,
  isOpen,
  nameOrder,
  type PanelProp,
  type PanelSet,
  panelSets,
  search,
  searchText,
  VIEWS,
  type View,
  type Words,
  withAllOpen,
  withOpen,
} from "../properties.ts";
import { session } from "../session.ts";
import { setUi, useUi } from "../store.ts";
import { ModelInfo } from "./ModelInfo.tsx";
import { PanelSearch, PanelSwitch } from "./PanelTop.tsx";

export function Inspector() {
  const { t } = useT();
  const model = useUi((s) => s.model);
  const sel = useUi((s) => s.selection);
  useUi((s) => s.dataVersion);
  let body: ReactNode;
  let one = false;
  if (!model || !session.index) body = <p className="hint">{t("inspector.noModel")}</p>;
  else if (sel.group && session.groups.get(sel.group)) body = <GroupView path={sel.group} />;
  else if (sel.ids.length === 1 || (sel.alike && sel.ids.length)) {
    // (of copies of one part, the one that is counted)
    body = <ElementView id={sel.ids[0]} alike={sel.ids.filter((id) => !session.copies.counted.has(id)).length} />;
    one = true;
  } else if (sel.ids.length) body = <ManyView ids={sel.ids} title={sel.title ?? t("common.selection")} />;
  else body = <ModelInfo />;
  return (
    <div className="panel">
      {/* one element's view has the top of its own, in use */}
      {one ? (
        body
      ) : (
        <>
          <Top off={t(model ? "inspector.oneOnly" : "tools.noModel")} />
          <Scroll>{body}</Scroll>
        </>
      )}
    </div>
  );
}

function Scroll({ children }: { children: ReactNode }) {
  return (
    <div className="inspector" data-testid="inspector">
      {children}
    </div>
  );
}

/** The views and the search of one element; dimmed, with the reason (`off`), when there is not one. */
function Top({
  off,
  view = null,
  none,
  open,
}: {
  off?: string;
  /** The view shown (null: none of them, a search is in all). */
  view?: View | null;
  /** Why a view has nothing, where it has not. */
  none?: (v: View) => string | undefined;
  /** The sets shown: some are open, and all of them opened or closed (undefined: there are none). */
  open?: { any: boolean; setAll: (on: boolean) => void };
}) {
  const { t } = useT();
  const text = useUi((s) => s.propSearch);
  const label = !open || open.any ? t("inspector.closeAll") : t("inspector.openAll");
  return (
    <>
      <PanelSwitch
        name="view"
        label={t("inspector.views")}
        choices={VIEWS.map((id) => {
          const why = none?.(id);
          return { id, label: t(`inspector.view.${id}`), hint: off ?? why, dim: why != null, off: off != null };
        })}
        chosen={view}
        // a search is in all the views: choosing one ends it
        onChoose={(propView) => setUi({ propView, propSearch: "" })}
      />
      <PanelSearch
        text={text}
        onText={(propSearch) => setUi({ propSearch })}
        placeholder={t("inspector.search")}
        off={off != null}
        testid="prop-search"
      >
        <button
          type="button"
          className="btn btn-ghost btn-icon btn-sm"
          aria-label={label}
          title={label}
          disabled={!open}
          onClick={() => open?.setAll(!open.any)}
          data-testid="open-all"
        >
          {!open || open.any ? <ChevronsDownUp size={15} /> : <ChevronsUpDown size={15} />}
        </button>
      </PanelSearch>
    </>
  );
}

function Val({ v, unit }: { v: Value; unit?: string }) {
  const { t, L } = useT();
  if (v == null || v === "") return <span className="val off">–</span>;
  if (typeof v === "boolean") return <span className="val">{v ? t("common.yes") : t("common.no")}</span>;
  if (typeof v === "number")
    return (
      <span className="val num">
        {figure(v, L)}
        {/* the space is there for copying: "0.24 m" */}
        {unit && <span className="unit">{` ${unitLabel(L, unit)}`}</span>}
      </span>
    );
  return (
    <span className="val" title={String(v)}>
      {String(v)}
    </span>
  );
}

/** A system or group under those it is in, one on each line from the top down. */
function Path({ names }: { names: readonly string[] }) {
  return (
    <ol className="path">
      {names.map((name, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a name can come twice, its place does not change
        <li key={i} style={{ "--level": Math.min(i, MAX_INDENT) } as CSSProperties}>
          {name}
        </li>
      ))}
    </ol>
  );
}

/** Deeper levels of a path are no further right: they would squeeze. */
const MAX_INDENT = 6;
/** A text longer than this is read better over the panel's width than in the values' column. */
const LONG = 80;

function Props({ props }: { props: readonly PanelProp[] }) {
  return (
    <dl className="props">
      {props.map(({ at, name, value, unit, above }) => {
        const wide = above || String(value).length > LONG;
        return (
          <div key={at} className={wide ? "prop wide" : "prop"}>
            <dt title={name}>{name}</dt>
            <dd>{above ? <Path names={[...above, String(value)]} /> : <Val v={value} unit={unit} />}</dd>
          </div>
        );
      })}
    </dl>
  );
}

function SetView({ s, open, onToggle }: { s: PanelSet; open: boolean; onToggle: () => void }) {
  const { t } = useT();
  return (
    <details className="set" open={open}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: a summary's Enter and Space click it */}
      <summary
        onClick={(e) => {
          e.preventDefault(); // open as the state says
          onToggle();
        }}
      >
        <span className="set-name" title={s.name}>
          {s.name}
        </span>
        {s.mark && (
          <span className={`tag tag-${s.mark === "system" ? "info" : "neutral"}`}>{t(`inspector.kind.${s.mark}`)}</span>
        )}
      </summary>
      {/* a closed set's properties are not in the page: an element may have thousands */}
      {open && <Props props={s.props} />}
    </details>
  );
}

function ElementView({ id, alike }: { id: number; alike: number }) {
  const { t, L } = useT();
  const m = session.index;
  const e = m?.get(id);
  const dataVersion = useUi((s) => s.dataVersion);
  const text = useUi((s) => s.propSearch);
  const saved = useUi((s) => s.propView);
  const setsOpen = useUi((s) => s.setsOpen);
  const file = useUi((s) => s.models.find((x) => x.slot === slotOf(id))?.name);
  const view = VIEWS.includes(saved) ? saved : "info";
  // typing stays quick: the list follows when it can
  const query = useDeferredValue(text);
  const searching = searchText(query) !== "";
  const words: Words = useMemo(() => {
    const className = (cls: string) => {
      const label = classLabel(L, cls);
      return label !== cls ? `${label} · ${cls}` : cls;
    };
    return {
      compare: nameOrder(L.locale),
      setName,
      value: (v, unit) => valueText(v, L, unit),
      className,
      place: (cls) => t(`inspector.place.${cls}`, { defaultValue: classLabel(L, cls) }),
      group: (g) => t(`inspector.group.${g}`),
      cls: L.cols.cls,
      id: t("inspector.id"),
      model: t("inspector.model"),
      layers: L.cols.layers,
      code: t("inspector.code"),
      type: t("inspector.set.Type"),
      unnamed: t("common.unnamed"),
    };
  }, [L, t]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: read again when the model's data changes (dataVersion)
  const all = useMemo(() => (m ? panelSets(m, id, words, file) : null), [m, id, words, file, dataVersion]);
  const shown = useMemo(
    () => all && (searching ? search(all, query, words) : inView(all, view)),
    [all, searching, query, view, words],
  );
  // the views that have something of the element
  const filled = useMemo(() => all && new Set(allSets(all).map((s) => s.view)), [all]);
  // a search opens the sets with hits; those closed meanwhile are closed for this search only
  const [closed, setClosed] = useState({ id, query, open: {} as Record<string, boolean> });
  const closedHits = closed.id === id && closed.query === query ? closed.open : {};
  if (!m || !e || !all || !shown || !filled)
    return (
      <>
        <Top off={t("inspector.oneOnly")} />
        <Scroll>
          <p className="hint">#{id}</p>
        </Scroll>
      </>
    );

  const sets = allSets(shown);
  const openOf = (s: PanelSet) => (searching ? (closedHits[s.key] ?? true) : isOpen(setsOpen, s));
  const setOpen = (s: PanelSet, on: boolean) => {
    if (searching) setClosed({ id, query, open: { ...closedHits, [s.key]: on } });
    else setUi({ setsOpen: withOpen(setsOpen, s, on) });
  };
  const setAll = (on: boolean) => {
    if (searching) setClosed({ id, query, open: Object.fromEntries(sets.map((s) => [s.key, on])) });
    else setUi({ setsOpen: withAllOpen(setsOpen, view, on) });
  };
  const one = (s: PanelSet) => {
    const open = openOf(s);
    return <SetView key={s.at} s={s} open={open} onToggle={() => setOpen(s, !open)} />;
  };
  const noneOf = (v: View) => t(v === "quantities" ? "inspector.noQuantities" : "inspector.noProperties");
  const st = e.storey;
  const anyOpen = sets.some(openOf);
  const none = searching
    ? !sets.length && t("inspector.noHits", { text: query.trim() })
    : !filled.has(view) && noneOf(view);
  return (
    <>
      <Top
        view={searching ? null : view}
        none={(v) => (filled.has(v) ? undefined : noneOf(v))}
        open={sets.length ? { any: anyOpen, setAll } : undefined}
      />
      <Scroll key={searching ? "search" : view}>
        <div className="insp-head">
          <span className="insp-title">{e.name || e.longName || e.typeName || t("common.unnamed")}</span>
          <span className="insp-sub">
            {classLabel(L, e.cls)}
            {st != null && st !== id ? ` · ${m.name(st)}` : ""}
            {alike > 1 ? ` · ${t("inspector.ofIdentical", { count: alike })}` : ""}
          </span>
        </div>
        {shown.own.map(one)}
        {none && (
          <p className="hint" role="status">
            {none}
          </p>
        )}
        {shown.hosts.map((h) => (
          <div key={h.from} className="insp-host" data-host={h.from}>
            <div className="insp-head">
              <span className="insp-sub">{h.via.map((v) => t(`inspector.via.${v}`)).join(" › ")}</span>
              <button type="button" className="insp-title link" onClick={() => session.select({ ids: [h.from] })}>
                {m.label(h.from) || t("common.unnamed")}
              </button>
              <span className="insp-sub">
                {classLabel(L, m.cls(h.from))} · {t("inspector.kind.host")}
              </span>
            </div>
            {h.sets.map(one)}
          </div>
        ))}
      </Scroll>
    </>
  );
}

function ManyView({ ids, title }: { ids: readonly number[]; title: string }) {
  const { t, L } = useT();
  const m = session.index;
  if (!m) return null;
  const by = new Map<string, number>();
  for (const id of ids) {
    const c = classLabel(L, m.cls(id));
    by.set(c, (by.get(c) ?? 0) + 1);
  }
  return (
    <>
      <div className="insp-head">
        <span className="insp-title">{title}</span>
        <span className="insp-sub">{t("inspector.elementsSelected", { count: ids.length })}</span>
      </div>
      <details className="set" open>
        <summary>
          <span className="set-name">{t("inspector.byClass")}</span>
          <span className="tag tag-ok">{formatNumber(ids.length)}</span>
        </summary>
        <dl className="props">
          {[...by]
            .sort((a, b) => b[1] - a[1])
            .map(([c, n]) => (
              <div key={c} className="prop">
                <dt>{c}</dt>
                <dd>
                  <Val v={n} unit="pcs" />
                </dd>
              </div>
            ))}
        </dl>
      </details>
    </>
  );
}

function GroupView({ path }: { path: string }) {
  const { t, L } = useT();
  const g = session.groups.get(path);
  const d = session.dataset();
  if (!g || !d) return null;
  const cols = d.cols.filter((c) => c.num && !c.noSum && g.sums[c.key] != null);
  const label = (k: string) => d.cols.find((c) => c.key === k)?.label ?? k;
  const keys = Object.entries(g.keys)
    .map(([k, v]) => `${label(k)}: ${v === "\u0000empty" ? L.empty : v}`)
    .join(" › ");
  return (
    <>
      <div className="insp-head">
        <span className="insp-title">{g.value === "\u0000empty" ? L.empty : g.value}</span>
        <span className="insp-sub">
          {t("common.group")} · {keys}
        </span>
      </div>
      <details className="set" open>
        <summary>
          <span className="set-name">{t("common.total")}</span>
          <span className="tag tag-ok">{formatNumber(g.rows.length)}</span>
        </summary>
        <dl className="props">
          {cols.map((c) => (
            <div key={c.key} className="prop">
              <dt>{c.label}</dt>
              <dd>
                <Val v={g.sums[c.key]} unit={c.unit} />
              </dd>
            </div>
          ))}
        </dl>
      </details>
    </>
  );
}
