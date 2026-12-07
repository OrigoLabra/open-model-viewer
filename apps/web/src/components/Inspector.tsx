/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The right panel: one element's sets, a selection's summary by class, or a table group's sums.
import type { PropSet, Value } from "@open-model-viewer/core";
import { classLabel, unitLabel } from "@open-model-viewer/takeoff";
import type { TFunction } from "i18next";
import { ChevronsDownUp, ChevronsUpDown, Star } from "lucide-react";
import { type ReactNode, useDeferredValue, useMemo, useState } from "react";
import { figure, valueText } from "../format.ts";
import { formatNumber, setName, useT } from "../i18n/index.ts";
import {
  allSets,
  isOpen,
  narrow,
  type PanelSet,
  panelSets,
  searchText,
  toggleFavourite,
  type Words,
  withOpen,
} from "../properties.ts";
import { session } from "../session.ts";
import { setUi, ui, useUi } from "../store.ts";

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
    body = <ElementView id={sel.ids[0]} alike={sel.ids.length} />;
    one = true;
  } else if (sel.ids.length) body = <ManyView ids={sel.ids} title={sel.title ?? t("common.selection")} />;
  else body = <p className="hint">{t("inspector.empty")}</p>;
  return (
    <div className="panel">
      <div className="panel-head">
        <span className="panel-title">{t("inspector.title")}</span>
      </div>
      {/* one element's view has its search above the part that scrolls */}
      {one ? body : <Scroll>{body}</Scroll>}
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

function Val({ v, unit }: { v: Value; unit?: string }) {
  const { t, L } = useT();
  if (v == null || v === "") return <span className="val off">–</span>;
  if (typeof v === "boolean") return <span className="val">{v ? t("common.yes") : t("common.no")}</span>;
  if (typeof v === "number")
    return (
      <span className="val num">
        {figure(v, L)}
        {unit && <span className="unit">{unitLabel(L, unit)}</span>}
      </span>
    );
  return (
    <span className="val" title={String(v)}>
      {String(v)}
    </span>
  );
}

const KINDS = ["qto", "type", "material", "class", "rel", "system", "pset", "attr"] as const;
type Kind = (typeof KINDS)[number];
const isKind = (k: string): k is Kind => (KINDS as readonly string[]).includes(k);

function kindTag(
  ps: Pick<PropSet, "kind" | "fromType" | "fromGroup" | "via">,
  t: TFunction,
): { text: string; tone: string } {
  if (ps.via) return { text: t("inspector.kind.up"), tone: "neutral" };
  if (ps.fromGroup || ps.kind === "group") return { text: t("inspector.kind.system"), tone: "info" };
  if (ps.kind === "pset")
    return ps.fromType
      ? { text: t("inspector.kind.type"), tone: "neutral" }
      : { text: t("inspector.kind.pset"), tone: "info" };
  const k = isKind(ps.kind) ? ps.kind : "pset";
  return {
    text: t(`inspector.kind.${k}`),
    tone: k === "qto" ? "ok" : k === "rel" || k === "system" ? "info" : "neutral",
  };
}

/** Marks a property a favourite. In the favourites its row goes away: the focus moves to the next star. */
function star(e: React.MouseEvent<HTMLButtonElement>, key: string): void {
  const s = ui();
  if (s.favouritesOnly) {
    const all = [...(e.currentTarget.closest(".inspector")?.querySelectorAll<HTMLElement>(".star") ?? [])];
    const at = all.indexOf(e.currentTarget);
    const left = (x: HTMLElement) => x.dataset.key !== key;
    const next = all.slice(at).find(left) ?? all.slice(0, at).reverse().find(left);
    (next ?? document.querySelector<HTMLElement>("[data-favourites]"))?.focus();
  }
  setUi({ favourites: toggleFavourite(s.favourites, key) });
}

function SetView({
  s,
  tag,
  open,
  favourites,
  onToggle,
}: {
  s: PanelSet;
  tag: { text: string; tone: string };
  open: boolean;
  favourites: ReadonlySet<string>;
  onToggle: () => void;
}) {
  const { t } = useT();
  return (
    <details className="set one" open={open}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: a summary's Enter and Space click it */}
      <summary
        onClick={(e) => {
          e.preventDefault(); // open as the state says
          onToggle();
        }}
      >
        <span className="set-name">{s.name}</span>
        <span className={`tag tag-${tag.tone}`}>{tag.text}</span>
      </summary>
      {/* a closed set's properties are not in the page: an element may have thousands */}
      {open && (
        <dl className="props">
          {s.props.map((p) => {
            const on = favourites.has(p.key);
            const label = t("inspector.favourite", { name: p.name });
            return (
              <div key={p.at} className="prop">
                <dt title={p.name}>{p.name}</dt>
                <dd>
                  <Val v={p.value} unit={p.unit} />
                  <button
                    type="button"
                    className="star"
                    aria-pressed={on}
                    aria-label={label}
                    title={label}
                    data-key={p.key}
                    onClick={(e) => star(e, p.key)}
                  >
                    <Star size={13} />
                  </button>
                </dd>
              </div>
            );
          })}
        </dl>
      )}
    </details>
  );
}

function ElementView({ id, alike }: { id: number; alike: number }) {
  const { t, L } = useT();
  const m = session.index;
  const e = m?.get(id);
  const dataVersion = useUi((s) => s.dataVersion);
  const text = useUi((s) => s.propSearch);
  const favList = useUi((s) => s.favourites);
  const favOnly = useUi((s) => s.favouritesOnly);
  const setsOpen = useUi((s) => s.setsOpen);
  // typing stays quick: the list follows when it can
  const query = useDeferredValue(text);
  const searching = searchText(query) !== "";
  const favourites = useMemo(() => new Set(favList), [favList]);
  const words: Words = useMemo(() => {
    const compare = new Intl.Collator(L.locale).compare;
    return {
      compare,
      setName: (s) => (s.kind === "attr" ? t("inspector.basics") : setName(s)),
      value: (v, unit) => valueText(v, L, unit),
    };
  }, [L, t]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: read again when the model's data changes (dataVersion)
  const all = useMemo(() => (m ? panelSets(m, id, words) : null), [m, id, words, dataVersion]);
  const shown = useMemo(
    () => all && narrow(all, { query, favourites: favOnly ? favourites : undefined }, words),
    [all, query, favOnly, favourites, words],
  );
  // a search opens the sets with hits; those closed meanwhile are closed for this search only
  const [closed, setClosed] = useState({ id, query, open: {} as Record<string, boolean> });
  const closedHits = closed.id === id && closed.query === query ? closed.open : {};
  if (!m || !e || !all || !shown)
    return (
      <Scroll>
        <p className="hint">#{id}</p>
      </Scroll>
    );

  const sets = allSets(shown);
  const openOf = (s: PanelSet) => (searching ? (closedHits[s.key] ?? true) : isOpen(setsOpen, s, favOnly));
  const setOpen = (which: readonly PanelSet[], on: boolean) => {
    if (searching)
      setClosed({ id, query, open: { ...closedHits, ...Object.fromEntries(which.map((s) => [s.key, on])) } });
    else setUi({ setsOpen: withOpen(setsOpen, which, on, favOnly) });
  };
  const view = (s: PanelSet) => {
    const open = openOf(s);
    return (
      <SetView
        key={s.at}
        s={s}
        tag={s.set.kind === "attr" ? { text: `#${id}`, tone: "neutral" } : kindTag(s.set, t)}
        open={open}
        favourites={favourites}
        onToggle={() => setOpen([s], !open)}
      />
    );
  };
  const st = e.storey;
  const cl = classLabel(L, e.cls);
  const anyOpen = sets.some(openOf);
  let none = "";
  if (!sets.length) {
    if (favOnly && !favList.length) none = t("inspector.noFavourites");
    else if (favOnly && !allSets(narrow(all, { favourites }, words)).length) none = t("inspector.noneOfFavourites");
    else none = t("inspector.noHits", { text: query.trim() });
  }
  const label = anyOpen ? t("inspector.closeAll") : t("inspector.openAll");
  return (
    <>
      <div className="insp-tools">
        <input
          type="search"
          aria-label={t("inspector.search")}
          placeholder={t("inspector.search")}
          value={text}
          onChange={(ev) => setUi({ propSearch: ev.target.value })}
          onKeyDown={(ev) => {
            if (ev.key !== "Escape") return;
            ev.preventDefault();
            setUi({ propSearch: "" });
          }}
          autoComplete="off"
          spellCheck={false}
          data-testid="prop-search"
        />
        <div className="segmented">
          <button type="button" aria-pressed={!favOnly} onClick={() => setUi({ favouritesOnly: false })}>
            {t("inspector.all")}
          </button>
          <button
            type="button"
            aria-pressed={favOnly}
            onClick={() => setUi({ favouritesOnly: true })}
            data-favourites
            data-testid="favourites"
          >
            {t("inspector.favourites")}
          </button>
        </div>
        <button
          type="button"
          className="btn btn-ghost btn-icon btn-sm"
          aria-label={label}
          title={label}
          disabled={!sets.length}
          onClick={() => setOpen(sets, !anyOpen)}
          data-testid="open-all"
        >
          {anyOpen ? <ChevronsDownUp size={15} /> : <ChevronsUpDown size={15} />}
        </button>
      </div>
      <Scroll>
        <div className="insp-head">
          <span className="insp-title">{e.name || e.longName || e.typeName || t("common.unnamed")}</span>
          <span className="insp-sub">
            {cl !== e.cls ? `${cl} · ${e.cls}` : e.cls}
            {st != null && st !== id ? ` · ${m.name(st)}` : ""}
            {alike > 1 ? ` · ${t("inspector.ofIdentical", { count: alike })}` : ""}
          </span>
        </div>
        {shown.own.map(view)}
        {none && (
          <p className="hint" role="status">
            {none}
          </p>
        )}
        {all.own.length === 1 && !searching && !favOnly && <p className="hint">{t("inspector.noSets")}</p>}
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
            {h.sets.map(view)}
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
