/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// A side panel: its width by dragging its inner edge. The right one folds to a strip with ] or its button, the left one
// away with [ or its icon in the icon bar.
import { PanelRightClose, PanelRightOpen } from "lucide-react";
import type { ReactNode } from "react";
import { useT } from "../i18n/index.ts";
import { setUi, useUi } from "../store.ts";
import { dragResize } from "./drag.ts";

const MIN = 220;
const MAX = 640;

export function SidePanel({ side, children }: { side: "left" | "right"; children: ReactNode }) {
  const { t } = useT();
  const open = useUi((s) => s[side]);
  const w = useUi((s) => (side === "left" ? s.leftW : s.rightW));
  const label = side === "left" ? t("tree.title") : t("inspector.title");
  const hint = t("panels.right");
  const toggle = () => setUi({ [side]: !open });
  if (!open) {
    if (side === "left") return null;
    return (
      <aside className="side side-right folded">
        <button
          type="button"
          className="btn btn-ghost btn-icon btn-sm"
          aria-label={`${t("common.expand")}: ${hint}`}
          title={hint}
          onClick={toggle}
        >
          <PanelRightOpen size={16} />
        </button>
        <span className="side-label">{label}</span>
      </aside>
    );
  }
  const onDown = (e: React.PointerEvent) =>
    dragResize(e, "x", w, (d) => {
      const next = Math.round(Math.max(MIN, Math.min(MAX, w + (side === "left" ? d : -d))));
      setUi(side === "left" ? { leftW: next } : { rightW: next });
    });
  return (
    <aside className={`side side-${side}`} style={{ width: w }} aria-label={label}>
      {side === "right" && (
        <button
          type="button"
          className="btn btn-ghost btn-icon btn-sm side-fold"
          aria-label={`${t("common.collapse")}: ${hint}`}
          title={hint}
          onClick={toggle}
        >
          <PanelRightClose size={16} />
        </button>
      )}
      {children}
      <div
        className={`splitter splitter-x splitter-${side}`}
        role="separator"
        aria-orientation="vertical"
        aria-label={t("common.resize")}
        title={t("common.resize")}
        onPointerDown={onDown}
        onDoubleClick={toggle}
      />
    </aside>
  );
}
