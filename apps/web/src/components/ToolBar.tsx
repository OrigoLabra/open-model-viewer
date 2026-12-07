/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The icon bars at the two edges, always there: one entry of TOOLS is one icon, and its place never changes. A tool that
// cannot be used yet is dimmed. What it is, its shortcut and why it is dimmed are shown next to it while the pointer is
// on it or it has the keyboard's focus.
import { Blend, LayoutList, ListTree, type LucideIcon, Ruler, Scissors } from "lucide-react";
import { useId } from "react";
import { useT } from "../i18n/index.ts";
import { session } from "../session.ts";
import { toggleLeft, togglePanel, type UiState, ui, useUi } from "../store.ts";

interface Tool {
  /** Its locale keys: its name `tools.<id>`, what it does `tools.<id>Hint`. */
  id: "structure" | "transparency" | "section" | "measure" | "properties";
  Icon: LucideIcon;
  /** The key that does the same (App's onKey), as shown. */
  shortcut?: string;
  /** Its icon is lit. */
  on: (s: UiState) => boolean;
  /** Why it cannot be used now (a locale key), or null. */
  off?: (s: UiState) => "tools.noModel" | null;
  /** What a click does. */
  act: () => void;
}

/** The tools in the order shown, which is fixed, in groups with a divider between. */
const TOOLS: Tool[][] = [
  [
    // the left panel, for one thing or the other: the one it is open for is lit
    {
      id: "structure",
      Icon: ListTree,
      shortcut: "[",
      on: (s) => s.left && s.leftPanel === "structure",
      act: () => toggleLeft("structure"),
    },
    {
      id: "transparency",
      Icon: Blend,
      on: (s) => s.left && s.leftPanel === "transparency",
      act: () => toggleLeft("transparency"),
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
  const tip = useId();
  const name = t(`tools.${tool.id}`);
  return (
    <button
      type="button"
      className={`tool${on ? " on" : ""}`}
      aria-label={name}
      aria-describedby={tip}
      aria-keyshortcuts={tool.shortcut}
      aria-pressed={on}
      // not `disabled`: it keeps the focus and its tip
      aria-disabled={off ? true : undefined}
      onClick={off ? undefined : tool.act}
      data-testid={`tool-${tool.id}`}
    >
      <tool.Icon size={20} aria-hidden="true" />
      <span className="tip" role="tooltip">
        <span className="tip-name">
          {name}
          {tool.shortcut && <kbd>{tool.shortcut}</kbd>}
        </span>
        <small id={tip}>{t(off ?? `tools.${tool.id}Hint`)}</small>
      </span>
    </button>
  );
}
