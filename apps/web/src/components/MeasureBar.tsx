/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The measuring tool's bar at the bottom of the 3D view, while the tool is on: which point to click, or the distance.
import { Trash2, X } from "lucide-react";
import { lengthText } from "../format.ts";
import { useT } from "../i18n/index.ts";
import { session } from "../session.ts";
import { useUi } from "../store.ts";

export function MeasureBar() {
  const { t, L } = useT();
  const on = useUi((s) => s.tool === "measure");
  const { points, result } = useUi((s) => s.measure);
  if (!on) return null;
  return (
    <div className="viewbar" role="toolbar" aria-label={t("tools.measure")} data-testid="measure-bar">
      <span className={result ? "measure-result" : "viewbar-hint"} role="status" data-testid="measure-text">
        {result ? (
          <>
            <b>{lengthText(result.straight, L)}</b>
            {t("measure.horizontal", { value: lengthText(result.horizontal, L) })}
            {" · "}
            {t("measure.vertical", { value: lengthText(result.vertical, L) })}
          </>
        ) : (
          t(points ? "measure.second" : "measure.first")
        )}
      </span>
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        onClick={() => session.viewer?.measure.clear()}
        disabled={!points}
        data-testid="measure-remove"
      >
        <Trash2 size={15} aria-hidden="true" />
        {t("measure.remove")}
      </button>
      <button
        type="button"
        className="btn btn-ghost btn-icon btn-sm"
        aria-label={t("measure.done")}
        title={t("measure.done")}
        onClick={() => session.setTool(null)}
        data-testid="measure-done"
      >
        <X size={15} aria-hidden="true" />
      </button>
    </div>
  );
}
