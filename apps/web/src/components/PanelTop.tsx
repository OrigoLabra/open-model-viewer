/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The top of a side panel, the same on both sides and always there: a row that switches what the panel shows, and under
// it a search. What cannot be used now is dimmed in its place.
import { type LucideIcon, Search, X } from "lucide-react";
import { type ReactNode, useId, useRef } from "react";
import { useT } from "../i18n/index.ts";

export interface Choice<T extends string> {
  id: T;
  label: string;
  /** Shown in place of the label, which is then in the tip. */
  Icon?: LucideIcon;
  /** The tip: what it does, or why it is dimmed. */
  hint?: string;
  /** Dimmed: there is nothing for it (`dim`), and it cannot be chosen either (`off`). */
  dim?: boolean;
  off?: boolean;
}

/** One of several: one Tab stop, the arrows move between them. `name` is for the tests: `<name>s`, `<name>-<id>`. */
export function PanelSwitch<T extends string>({
  name,
  label,
  choices,
  chosen,
  onChoose,
}: {
  name: string;
  label: string;
  choices: readonly Choice<T>[];
  chosen: T | null;
  onChoose: (id: T) => void;
}) {
  const tip = useId();
  const onKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>(".choice")];
    all[(all.indexOf(e.target as HTMLElement) + step + all.length) % all.length].focus();
  };
  return (
    <div className="panel-switch" role="radiogroup" aria-label={label} onKeyDown={onKeyDown} data-testid={`${name}s`}>
      {choices.map(({ id, label, Icon, hint, dim, off }, i) => (
        <button
          key={id}
          type="button"
          role="radio"
          className={`tool choice${Icon ? "" : " text"}${id === chosen ? " on" : ""}${dim || off ? " dim" : ""}`}
          aria-label={label}
          aria-describedby={hint && `${tip}${id}`}
          aria-checked={id === chosen}
          // not `disabled`: it keeps the focus and its tip
          aria-disabled={off ? true : undefined}
          tabIndex={chosen ? (id === chosen ? 0 : -1) : i ? -1 : 0}
          onClick={off ? undefined : () => onChoose(id)}
          data-testid={`${name}-${id}`}
        >
          {Icon ? <Icon size={18} aria-hidden="true" /> : <span className="nm">{label}</span>}
          {(Icon || hint) && (
            <span className="tip" role="tooltip">
              {Icon && <span className="tip-name">{label}</span>}
              {hint && <small id={`${tip}${id}`}>{hint}</small>}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}

/** The search: Esc and the cross clear it. `children`: what is after the field. */
export function PanelSearch({
  text,
  onText,
  placeholder,
  hint = placeholder,
  off,
  testid,
  children,
}: {
  text: string;
  onText: (text: string) => void;
  placeholder: string;
  /** What it searches, where the placeholder does not say all of it. */
  hint?: string;
  off?: boolean;
  testid: string;
  children?: ReactNode;
}) {
  const { t } = useT();
  const input = useRef<HTMLInputElement>(null);
  const shown = off ? "" : text;
  return (
    <div className="panel-search" role="search" aria-label={placeholder}>
      <div className="search-field">
        <Search size={14} aria-hidden="true" />
        <input
          ref={input}
          type="search"
          aria-label={hint}
          placeholder={placeholder}
          title={hint}
          value={shown}
          disabled={off}
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => onText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            e.preventDefault();
            onText("");
          }}
          data-testid={testid}
        />
        {shown && (
          <button
            type="button"
            className="btn btn-ghost btn-icon btn-xs"
            aria-label={t("common.searchClear")}
            title={`${t("common.searchClear")} (Esc)`}
            onClick={() => {
              onText("");
              input.current?.focus();
            }}
            data-testid={`${testid}-clear`}
          >
            <X size={14} />
          </button>
        )}
      </div>
      {children}
    </div>
  );
}
