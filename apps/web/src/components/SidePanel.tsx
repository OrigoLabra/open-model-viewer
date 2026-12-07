/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// A side panel: its width by dragging its inner edge. It opens and closes with its icon in the icon bar of its side or
// with [ and ], and closes with a double click on that edge. The right one also opens with a click on an element
// (session.ts) and closes with Esc.
import { type ReactNode, useRef } from "react";
import { useT } from "../i18n/index.ts";
import { PANEL_W, setUi, togglePanel, useUi } from "../store.ts";
import { dragResize } from "./drag.ts";

const SIDES = {
  left: { width: "leftW", grow: 1 },
  right: { width: "rightW", grow: -1 },
} as const;

export function SidePanel({ side, children }: { side: "left" | "right"; children: ReactNode }) {
  const { t } = useT();
  const { width, grow } = SIDES[side];
  const title = useUi((s) => (side === "right" ? "inspector.title" : (`tools.${s.leftPanel}` as const)));
  const open = useUi((s) => s[side]);
  const w = useUi((s) => s[width]);
  const aside = useRef<HTMLElement>(null);
  if (!open) return null;
  const onDown = (e: React.PointerEvent) => {
    const from = aside.current?.offsetWidth ?? w; // in a narrow window less than the width set
    dragResize(e, "x", from, (d) =>
      setUi({ [width]: Math.round(Math.max(PANEL_W.min, Math.min(PANEL_W.max, from + grow * d))) }),
    );
  };
  return (
    <aside className={`side side-${side}`} style={{ width: w }} aria-label={t(title)} ref={aside}>
      {children}
      <div
        className={`splitter splitter-x splitter-${side}`}
        role="separator"
        aria-orientation="vertical"
        aria-label={t("common.resize")}
        title={t("common.resize")}
        onPointerDown={onDown}
        onDoubleClick={() => togglePanel(side)}
      />
    </aside>
  );
}
