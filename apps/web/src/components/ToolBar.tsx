/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The icon bar at the far left: one entry of TOOLS is one icon. Its name and shortcut are shown next to it while the
// pointer is on it or it has the keyboard's focus.
import { Check, Eye, ListTree, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useT } from "../i18n/index.ts";
import { session } from "../session.ts";
import { setUi, type UiState, ui, useUi } from "../store.ts";
import { Menu, useMenu } from "./Menu.tsx";

interface Tool {
  /** Its locale key, `tools.<id>`. */
  id: "structure" | "visibility";
  Icon: LucideIcon;
  /** The key that does the same (App's onKey), as shown. */
  shortcut?: string;
  /** Its icon is lit. */
  on: (s: UiState) => boolean;
  /** Nothing to do without a model. */
  needsModel?: boolean;
  /** What a click does: something, or a menu. */
  act?: () => void;
  menu?: (close: () => void) => ReactNode;
}

/** The tools in the order shown, in groups with a divider between. */
const TOOLS: Tool[][] = [
  [
    { id: "structure", Icon: ListTree, shortcut: "[", on: (s) => s.left, act: () => setUi({ left: !ui().left }) },
    {
      id: "visibility",
      Icon: Eye,
      on: (s) => s.seeThrough,
      needsModel: true,
      menu: (close) => <VisibilityMenu close={close} />,
    },
  ],
];

export function ToolBar() {
  const { t } = useT();
  /** Up and down between the icons. */
  const onKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>(".tool:not(:disabled)")];
    const at = all.indexOf(e.target as HTMLElement);
    if (at < 0) return; // in a tool's menu
    e.preventDefault();
    all[(at + step + all.length) % all.length].focus();
  };
  return (
    <div
      className="toolbar"
      role="toolbar"
      aria-orientation="vertical"
      aria-label={t("tools.label")}
      onKeyDown={onKeyDown}
      data-testid="toolbar"
    >
      {TOOLS.map((group) => (
        <div className="tool-group" key={group[0].id}>
          {group.map((tool) => (
            <ToolButton key={tool.id} tool={tool} />
          ))}
        </div>
      ))}
    </div>
  );
}

function ToolButton({ tool }: { tool: Tool }) {
  const { t } = useT();
  const on = useUi(tool.on);
  const model = useUi((s) => s.model != null);
  const menu = useMenu();
  const name = t(`tools.${tool.id}`);
  return (
    <>
      <button
        type="button"
        className={`tool${on ? " on" : ""}`}
        aria-label={name}
        aria-keyshortcuts={tool.shortcut}
        aria-pressed={tool.menu ? undefined : on}
        aria-haspopup={tool.menu ? "menu" : undefined}
        aria-expanded={tool.menu ? menu.open : undefined}
        disabled={tool.needsModel && !model}
        onClick={tool.menu ? menu.toggle : tool.act}
        data-testid={`tool-${tool.id}`}
      >
        <tool.Icon size={20} aria-hidden="true" />
        {!menu.open && (
          <span className="tip" aria-hidden="true">
            {name}
            {tool.shortcut && <kbd>{tool.shortcut}</kbd>}
          </span>
        )}
      </button>
      {menu.anchor && tool.menu && (
        <Menu anchor={menu.anchor} onClose={menu.close} label={name} side="right">
          {tool.menu(menu.close)}
        </Menu>
      )}
    </>
  );
}

/** Spaces, the others see-through, show all. */
function VisibilityMenu({ close }: { close: () => void }) {
  const { t } = useT();
  const spaces = useUi((s) => s.spaces);
  const seeThrough = useUi((s) => s.seeThrough);
  const selected = useUi((s) => s.selection.ids.length > 0);
  const check = (on: boolean, label: string, act: () => void, testid: string, hint?: string) => (
    <button
      type="button"
      role="menuitemcheckbox"
      aria-checked={on}
      className="option"
      disabled={hint != null}
      onClick={() => {
        close();
        act();
      }}
      data-testid={testid}
    >
      <span className="check-ic">{on && <Check size={14} />}</span>
      {label}
      {hint && <small>{hint}</small>}
    </button>
  );
  return (
    <>
      {check(spaces, t("view.spaces"), () => session.setSpaces(!spaces), "vis-spaces")}
      {check(
        seeThrough,
        t("view.seeThrough"),
        () => session.setSeeThrough(!seeThrough),
        "vis-see-through",
        seeThrough || selected ? undefined : t("view.seeThroughHint"),
      )}
      <div className="menu-sep" />
      <button
        type="button"
        role="menuitem"
        className="option"
        onClick={() => {
          close();
          session.showAll();
        }}
        data-testid="vis-show-all"
      >
        <span className="check-ic" />
        {t("view.showAll")}
        <small>Shift+H</small>
      </button>
    </>
  );
}
