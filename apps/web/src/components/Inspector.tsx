/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The right panel: one element's sets, a selection's summary by class, or a table group's sums.
import type { PropSet, Value } from "@open-model-viewer/core";
import { classLabel, inspectorHosts, inspectorSets, unitLabel } from "@open-model-viewer/takeoff";
import type { TFunction } from "i18next";
import { figure } from "../format.ts";
import { formatNumber, setName, useT } from "../i18n/index.ts";
import { session } from "../session.ts";
import { useUi } from "../store.ts";

export function Inspector() {
  const { t } = useT();
  const model = useUi((s) => s.model);
  const sel = useUi((s) => s.selection);
  useUi((s) => s.dataVersion);
  let body: React.ReactNode;
  if (!model || !session.index) body = <p className="hint">{t("inspector.noModel")}</p>;
  else if (sel.group && session.groups.get(sel.group)) body = <GroupView path={sel.group} />;
  else if (sel.ids.length === 1 || (sel.alike && sel.ids.length))
    body = <ElementView id={sel.ids[0]} alike={sel.ids.length} />;
  else if (sel.ids.length) body = <ManyView ids={sel.ids} title={sel.title ?? t("common.selection")} />;
  else body = <p className="hint">{t("inspector.empty")}</p>;
  return (
    <div className="panel">
      <div className="panel-head">
        <span className="panel-title">{t("inspector.title")}</span>
      </div>
      <div className="inspector" data-testid="inspector">
        {body}
      </div>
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

function SetView({ ps, open = true }: { ps: PropSet; open?: boolean }) {
  const { t } = useT();
  const tag = kindTag(ps, t);
  return (
    <details className="set" open={open}>
      <summary>
        <span className="set-name">{setName(ps)}</span>
        <span className={`tag tag-${tag.tone}`}>{tag.text}</span>
      </summary>
      <dl className="props">
        {ps.props.map((p, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: a set may repeat a property's name
          <div key={i} className="prop">
            <dt title={p.name}>{p.name}</dt>
            <dd>
              <Val v={p.value} unit={p.unit} />
            </dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

function ElementView({ id, alike }: { id: number; alike: number }) {
  const { t, L } = useT();
  const m = session.index;
  const e = m?.get(id);
  if (!m || !e) return <p className="hint">#{id}</p>;
  const st = e.storey;
  // type, material, classification, systems, relations first; then quantities, own sets, the type's sets
  const compare = (a: string, b: string) => a.localeCompare(b, L.locale);
  const sets = inspectorSets(m, id, compare);
  // what its hosts say (the pipe an insulation covers, the wall a door is in), each apart from the element's own
  const hosts = inspectorHosts(m, id, compare);
  const cl = classLabel(L, e.cls);
  return (
    <>
      <div className="insp-head">
        <span className="insp-title">{e.name || e.longName || e.typeName || t("common.unnamed")}</span>
        <span className="insp-sub">
          {cl !== e.cls ? `${cl} · ${e.cls}` : e.cls}
          {st != null && st !== id ? ` · ${m.name(st)}` : ""}
          {alike > 1 ? ` · ${t("inspector.ofIdentical", { count: alike })}` : ""}
        </span>
      </div>
      <details className="set" open>
        <summary>
          <span className="set-name">{t("inspector.basics")}</span>
          <span className="tag tag-neutral">#{id}</span>
        </summary>
        <dl className="props">
          {e.attrs.map((p) => (
            <div key={p.name} className="prop">
              <dt>{p.name}</dt>
              <dd>
                <Val v={p.value} unit={p.unit} />
              </dd>
            </div>
          ))}
        </dl>
      </details>
      {sets.length ? (
        sets.map((s, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: set names repeat (an element and its type), the order is fixed
          <SetView key={`${i}:${s.name}`} ps={s} />
        ))
      ) : (
        <p className="hint">{t("inspector.noSets")}</p>
      )}
      {hosts.map((h) => (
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
          {h.sets.map((s, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: set names repeat, the order is fixed
            <SetView key={`${i}:${s.name}`} ps={s} open={false} />
          ))}
        </div>
      ))}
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
