/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The icon bars at the two edges, always there: one entry of TOOLS is one icon, and its place never changes. A tool that
// cannot be used yet is dimmed. What it is, its shortcut and why it is dimmed are shown next to it while the pointer is
// on it or it has the keyboard's focus.
import { Check, Eye, Layers, LayoutList, ListTree, type LucideIcon, Ruler, Scissors } from "lucide-react";
import { type ReactNode, useId } from "react";
import { useT } from "../i18n/index.ts";
import { session } from "../session.ts";
import { togglePanel, type UiState, ui, useUi } from "../store.ts";
import { Menu, useMenu } from "./Menu.tsx";

interface Tool {
  /** Its locale keys: its name `tools.<id>`, what it does `tools.<id>Hint`. */
  id: "structure" | "visibility" | "storeys" | "section" | "measure" | "properties";
  Icon: LucideIcon;
  /** The key that does the same (App's onKey), as shown. */
  shortcut?: string;
  /** Its icon is lit. */
  on: (s: UiState) => boolean;
  /** Why it cannot be used now (a locale key), or null. */
  off?: (s: UiState) => "tools.noModel" | "tools.noStoreys" | null;
  /** What a click does: something, or a menu. */
  act?: () => void;
  menu?: (close: () => void) => ReactNode;
}

/** The tools in the order shown, which is fixed, in groups with a divider between. */
const TOOLS: Tool[][] = [
  [
    { id: "structure", Icon: ListTree, shortcut: "[", on: (s) => s.left, act: () => togglePanel("left") },
    {
      id: "visibility",
      Icon: Eye,
      on: (s) => s.seeThrough !== "none",
      off: (s) => (s.model ? null : "tools.noModel"),
      menu: (close) => <VisibilityMenu close={close} />,
    },
    {
      id: "storeys",
      Icon: Layers,
      on: (s) => s.storeys != null,
      // the elements without a storey alone are not storeys to choose from
      off: (s) => (!s.model ? "tools.noModel" : session.storeys.some((x) => x.key) ? null : "tools.noStoreys"),
      menu: (close) => <StoreysMenu close={close} />,
    },
  ],
  [
    {
      id: "section",
      Icon: Scissors,
      // also while it only keeps something cut
      on: (s) => s.tool === "section" || s.cuts > 0,
      off: (s) => (s.model ? null : "tools.noModel"),
      act: () => session.setTool(ui().tool === "section" ? null : "section"),
    },
    {
      id: "measure",
      Icon: Ruler,
      on: (s) => s.tool === "measure",
      off: (s) => (s.model ? null : "tools.noModel"),
      act: () => session.setTool(ui().tool === "measure" ? null : "measure"),
    },
  ],
];

/** The right edge's: the panel there. */
const RIGHT: Tool[][] = [
  [{ id: "properties", Icon: LayoutList, shortcut: "]", on: (s) => s.right, act: () => togglePanel("right") }],
];

export function ToolBar({ side }: { side: "left" | "right" }) {
  const { t } = useT();
  const left = side === "left";
  /** Up and down between the icons. */
  const onKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>(".tool")];
    const at = all.indexOf(e.target as HTMLElement);
    if (at < 0) return; // in a tool's menu
    e.preventDefault();
    all[(at + step + all.length) % all.length].focus();
  };
  return (
    <div
      className={`toolbar toolbar-${side}`}
      role="toolbar"
      aria-orientation="vertical"
      aria-label={t(left ? "tools.label" : "panels.right")}
      onKeyDown={onKeyDown}
      data-testid={left ? "toolbar" : "toolbar-right"}
    >
      {(left ? TOOLS : RIGHT).map((group) => (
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
  const off = useUi((s) => tool.off?.(s) ?? null);
  const menu = useMenu();
  const tip = useId();
  const name = t(`tools.${tool.id}`);
  return (
    <>
      <button
        type="button"
        className={`tool${on ? " on" : ""}`}
        aria-label={name}
        aria-describedby={tip}
        aria-keyshortcuts={tool.shortcut}
        aria-pressed={tool.menu ? undefined : on}
        aria-haspopup={tool.menu ? "menu" : undefined}
        aria-expanded={tool.menu ? menu.open : undefined}
        // not `disabled`: it keeps the focus and its tip
        aria-disabled={off ? true : undefined}
        onClick={off ? undefined : tool.menu ? menu.toggle : tool.act}
        data-testid={`tool-${tool.id}`}
      >
        <tool.Icon size={20} aria-hidden="true" />
        {!menu.open && (
          <span className="tip" role="tooltip">
            <span className="tip-name">
              {name}
              {tool.shortcut && <kbd>{tool.shortcut}</kbd>}
            </span>
            <small id={tip}>{t(off ?? `tools.${tool.id}Hint`)}</small>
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

/** Spaces, see-through, show all. */
function VisibilityMenu({ close }: { close: () => void }) {
  const { t } = useT();
  const spaces = useUi((s) => s.spaces);
  const others = useUi((s) => s.seeThrough === "others");
  const selection = session.isSelectionSeeThrough();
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
        selection,
        t("view.selectionSeeThrough"),
        () => session.selectionSeeThrough(!selection),
        "vis-selection",
        selected ? undefined : t("view.seeThroughHint"),
      )}
      {check(
        others,
        t("view.othersSeeThrough"),
        () => session.othersSeeThrough(!others),
        "vis-others",
        others || selected ? undefined : t("view.seeThroughHint"),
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

/** The models' storeys, those shown marked; it stays open while storeys are picked. */
function StoreysMenu({ close }: { close: () => void }) {
  const { t } = useT();
  const shown = useUi((s) => s.storeys);
  useUi((s) => s.dataVersion);
  const option = (on: boolean, label: string, act: (e: React.MouseEvent) => void, key: string, testid: string) => (
    <button
      key={key}
      type="button"
      role="menuitemcheckbox"
      aria-checked={on}
      className="option"
      onClick={act}
      data-testid={testid}
    >
      <span className="check-ic">{on && <Check size={14} />}</span>
      {label}
    </button>
  );
  const all = () => {
    close();
    session.showStoreys(null);
  };
  return (
    <>
      {option(!shown, t("view.allStoreys"), all, "all", "storeys-all")}
      <div className="menu-sep" />
      {session.storeys.map((s, i) =>
        option(
          !!shown?.keys.includes(s.key),
          s.key || t("tree.noStorey"),
          (e) => session.pickStorey(i, e),
          `s:${s.key}`,
          "storey",
        ),
      )}
    </>
  );
}
