/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The section tool's bar at the bottom of the 3D view, while the tool is on: what to do next, and what can be done to
// the plane last used.
import { ChevronDown, FlipHorizontal2, Trash2, X } from "lucide-react";
import { useT } from "../i18n/index.ts";
import { session } from "../session.ts";
import { useUi } from "../store.ts";
import { Menu, useMenu } from "./Menu.tsx";

export function SectionBar() {
  const on = useUi((s) => s.tool === "section");
  return on ? <Bar /> : null;
}

function Bar() {
  const { t } = useT();
  const cuts = useUi((s) => s.cuts);
  useUi((s) => s.dataVersion);
  const menu = useMenu();
  const levels = session.levels();
  const section = session.viewer?.section;
  const button = (label: string, Icon: typeof X | null, act: () => void, testid: string, off = false) => (
    <button type="button" className="btn btn-ghost btn-sm" onClick={act} disabled={off} data-testid={testid}>
      {Icon && <Icon size={15} aria-hidden="true" />}
      {label}
    </button>
  );
  return (
    <div className="viewbar" role="toolbar" aria-label={t("tools.section")} data-testid="section-bar">
      <span className="viewbar-hint" role="status">
        {t(cuts ? "section.move" : "section.start")}
      </span>
      {levels.length > 0 && (
        <button
          type="button"
          className="btn btn-sm"
          aria-haspopup="menu"
          aria-expanded={menu.open}
          onClick={menu.toggle}
          data-testid="section-storey"
        >
          {t("section.storey")}
          <ChevronDown size={14} aria-hidden="true" />
        </button>
      )}
      {cuts > 0 && button(t("section.flip"), FlipHorizontal2, () => section?.flip(), "section-flip")}
      {cuts > 0 && button(t("section.remove"), Trash2, () => section?.remove(), "section-remove")}
      {/* there with one plane too: the buttons must not move under the pointer that removes planes one by one */}
      {cuts > 0 && button(t("section.removeAll"), null, () => section?.clear(), "section-remove-all", cuts < 2)}
      <button
        type="button"
        className="btn btn-ghost btn-icon btn-sm"
        aria-label={t("section.done")}
        title={t("section.done")}
        onClick={() => session.setTool(null)}
        data-testid="section-done"
      >
        <X size={15} aria-hidden="true" />
      </button>
      {menu.anchor && (
        <Menu anchor={menu.anchor} onClose={menu.close} label={t("section.storey")}>
          {levels.map(({ key, cut }) => (
            <button
              key={key}
              type="button"
              role="menuitem"
              className="option"
              onClick={() => {
                menu.close();
                session.cutAbove(cut);
              }}
              data-testid="section-level"
            >
              {key}
            </button>
          ))}
        </Menu>
      )}
    </div>
  );
}
