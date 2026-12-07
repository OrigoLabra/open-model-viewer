/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { useMemo } from "react";
import { formatNumber, useT } from "../i18n/index.ts";
import { session } from "../session.ts";
import { useUi } from "../store.ts";

/** How many elements are visible in the 3D view now, of every open model; follows hide, isolate and show. */
export function useVisibleCount(): number {
  useUi((s) => s.visVersion);
  useUi((s) => s.dataVersion);
  useUi((s) => s.models);
  return session.viewer?.visibleCount ?? 0;
}

/** "N elements visible", re-rendered alone when the visibility changes (not the table around it). `ids`: of these
 *  elements only (a filtered table's rows). */
export function VisibleCount({ testid, ids }: { testid: string; ids?: readonly number[] }) {
  const { t } = useT();
  const all = useVisibleCount();
  const vis = useUi((s) => s.visVersion);
  // biome-ignore lint/correctness/useExhaustiveDependencies: recounted when the visibility changes
  const count = useMemo(() => (ids ? session.visibleOf(ids) : all), [ids, all, vis]);
  return (
    <span className="visible-count" data-testid={testid}>
      {t("status.visible", { count })}
    </span>
  );
}

/** "N selected", wherever it was selected; re-rendered alone when that changes. */
function SelectedCount() {
  const { t } = useT();
  const count = useUi((s) => s.selection.ids.length);
  return (
    <span className="selected-count" data-testid="selected-count">
      {t("view.selected", { count })}
    </span>
  );
}

/** The counts are at its start, where nothing moves them or cuts them off; what does not fit gives way after them. */
export function StatusBar() {
  const { t } = useT();
  const model = useUi((s) => s.model);
  const indexing = useUi((s) => s.indexing);
  const seconds = model ? formatNumber(model.seconds, { maximumFractionDigits: 1 }) : "";
  return (
    <footer className="statusbar">
      {model && (
        <>
          <SelectedCount />
          <span className="sep" />
          <VisibleCount testid="visible-count" />
          <span className="sep" />
        </>
      )}
      {indexing && (
        <span className="indexing" role="status" aria-live="polite" data-testid="indexing">
          <span className="spinner" aria-hidden="true" />
          {t(`progress.${indexing.stage}`)}…
          <span className={`bar${indexing.value == null ? " indeterminate" : ""}`}>
            <span style={{ width: indexing.value == null ? undefined : `${Math.round(indexing.value * 100)}%` }} />
          </span>
          {indexing.cancel && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={indexing.cancel}>
              {t("common.cancel")}
            </button>
          )}
        </span>
      )}
      <span className="status" data-testid="status">
        {model
          ? [
              t("status.elements", { count: model.elements }),
              t("status.rooms", { count: model.rooms }),
              t("status.readIn", { seconds }),
            ].join(" · ")
          : t("status.ready")}
      </span>
      <span className="sep" />
      <span className="muted help hide-narrow">{t("status.mouseHelp")}</span>
      <span className="grow" />
      <span className="muted">{t("about.by")}</span>
    </footer>
  );
}
