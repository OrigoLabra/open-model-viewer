/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// A menu or popover next to its button (or at a point): closed by a click outside, Esc or scrolling the page.
import { type ReactNode, useCallback, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export type Anchor = { el: HTMLElement } | { x: number; y: number };

export function Menu({
  anchor,
  onClose,
  children,
  className = "",
  label,
  maxHeight = 520,
  align = "start",
}: {
  anchor: Anchor;
  onClose: () => void;
  children: ReactNode;
  className?: string;
  label?: string;
  maxHeight?: number;
  align?: "start" | "end";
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
  }, [anchor, maxHeight, align]);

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

  return createPortal(
    <div
      ref={ref}
      className={`menu ${className}`}
      role="menu"
      aria-label={label}
      data-menu-open=""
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
