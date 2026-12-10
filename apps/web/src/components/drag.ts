/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** Drags a splitter: calls `apply` with the pointer's travel since the press (in px, along `axis`). */
export function dragResize(
  e: React.PointerEvent,
  axis: "x" | "y",
  _start: number,
  apply: (delta: number) => void,
): void {
  if (e.button !== 0) return;
  e.preventDefault();
  const el = e.currentTarget as HTMLElement;
  el.setPointerCapture(e.pointerId);
  const from = axis === "x" ? e.clientX : e.clientY;
  document.body.classList.add(axis === "x" ? "resizing-x" : "resizing-y");
  const move = (ev: PointerEvent) => apply((axis === "x" ? ev.clientX : ev.clientY) - from);
  const up = () => {
    document.body.classList.remove("resizing-x", "resizing-y");
    el.removeEventListener("pointermove", move);
    el.removeEventListener("pointerup", up);
    el.removeEventListener("pointercancel", up);
  };
  el.addEventListener("pointermove", move);
  el.addEventListener("pointerup", up);
  el.addEventListener("pointercancel", up);
}

/** On a list's mousedown: Shift+click picks a range of its rows, not of the page's text. */
export function noTextRange(e: { shiftKey: boolean; preventDefault: () => void }): void {
  if (e.shiftKey) e.preventDefault();
}

/** A double click on a row's own buttons (its eye, its fold) is two quick clicks of them, not the row's double click. */
export function onRowButton(e: React.MouseEvent): boolean {
  return !!(e.target as Element).closest?.(".eye, .twisty");
}
