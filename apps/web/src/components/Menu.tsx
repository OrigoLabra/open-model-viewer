/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// A menu or popover next to its button (or at a point): closed by a click outside, Esc or scrolling the page. Opened
// with the keyboard, its first item has the focus; the arrows move between the items and Esc goes back to the button.
import { type ReactNode, useCallback, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export type Anchor = { el: HTMLElement } | { x: number; y: number };

const ITEM = '[role^="menuitem"]:not(:disabled)';

export function Menu({
  anchor,
  onClose,
  children,
  className = "",
  label,
  maxHeight = 520,
  align = "start",
  side = "below",
}: {
  anchor: Anchor;
  onClose: () => void;
  children: ReactNode;
  className?: string;
  label?: string;
  maxHeight?: number;
  align?: "start" | "end";
  /** Below its button (above where there is no room), or to the right of it. */
  side?: "below" | "right";
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; maxHeight: number } | null>(null);

  useLayoutEffect(() => {
    const m = ref.current;
    if (!m) return;
    const r =
      "el" in anchor
        ? anchor.el.getBoundingClientRect()
        : { left: anchor.x, right: anchor.x, top: anchor.y, bottom: anchor.y };
    const w = m.offsetWidth;
    if (side === "right") {
      const mh = Math.min(maxHeight, window.innerHeight - 8);
      const top = Math.min(r.top, window.innerHeight - Math.min(m.scrollHeight, mh) - 4);
      setPos({ left: Math.min(r.right + 4, window.innerWidth - w - 4), top: Math.max(4, top), maxHeight: mh });
      return;
    }
    const below = window.innerHeight - r.bottom - 8;
    const above = r.top - 8;
    // below the button where there is room, else above it (the data area's menus open upward)
    const down = below >= Math.min(maxHeight, 320) || below >= above;
    const mh = Math.max(160, Math.min(maxHeight, down ? below : above));
    const h = Math.min(m.scrollHeight, mh);
    const left = align === "end" ? r.right - w : r.left;
    setPos({
      left: Math.max(4, Math.min(left, window.innerWidth - w - 4)),
      top: down ? r.bottom + 4 : Math.max(4, r.top - h - 4),
      maxHeight: mh,
    });
  }, [anchor, maxHeight, align, side]);

  useLayoutEffect(() => {
    const down = (e: PointerEvent) => {
      const path = e.composedPath();
      if (ref.current && path.includes(ref.current)) return;
      if ("el" in anchor && path.includes(anchor.el)) return; // the button toggles it itself
      onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      if ("el" in anchor && ref.current?.contains(document.activeElement)) anchor.el.focus();
      onClose();
    };
    const resize = () => onClose();
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("keydown", key, true);
    window.addEventListener("resize", resize);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("resize", resize);
    };
  }, [anchor, onClose]);

  const placed = pos != null;
  useLayoutEffect(() => {
    if (placed && "el" in anchor && anchor.el.matches(":focus-visible"))
      ref.current?.querySelector<HTMLElement>(ITEM)?.focus();
  }, [placed, anchor]);
  const arrows = (e: React.KeyboardEvent) => {
    const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    const items = [...(ref.current?.querySelectorAll<HTMLElement>(ITEM) ?? [])];
    const at = items.indexOf(e.target as HTMLElement);
    if (!step || at < 0) return;
    e.preventDefault();
    items[(at + step + items.length) % items.length].focus();
  };

  return createPortal(
    <div
      ref={ref}
      className={`menu ${className}`}
      role="menu"
      aria-label={label}
      data-menu-open=""
      onKeyDown={arrows}
      style={pos ? { left: pos.left, top: pos.top, maxHeight: pos.maxHeight } : { left: -9999, top: 0, maxHeight }}
    >
      {children}
    </div>,
    document.body,
  );
}

/** A menu's open state with its anchor: `toggle` from the button's click. */
export function useMenu() {
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const close = useCallback(() => setAnchor(null), []);
  return {
    anchor,
    open: anchor != null,
    toggle: (e: React.MouseEvent<HTMLElement>) => {
      const el = e.currentTarget;
      setAnchor((a) => (a ? null : { el }));
    },
    at: (a: Anchor) => setAnchor(a),
    close,
  };
}
