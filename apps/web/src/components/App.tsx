/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The page: top bar; structure, 3D view and properties side by side between the icon bars; the data area under them; the
// status bar.
import { useEffect } from "react";
import { startDesktop } from "../desktop.ts";
import { session } from "../session.ts";
import { setUi, togglePanel, ui, useUi } from "../store.ts";
import { About } from "./About.tsx";
import { DataArea } from "./DataArea.tsx";
import { ensureFileInput } from "./files.ts";
import { Inspector } from "./Inspector.tsx";
import { DropOverlay, ProgressOverlay, Toast, TooLargeDialog } from "./Overlays.tsx";
import { SidePanel } from "./SidePanel.tsx";
import { StatusBar } from "./StatusBar.tsx";
import { StructurePanel } from "./StructurePanel.tsx";
import { ToolBar } from "./ToolBar.tsx";
import { TopBar } from "./TopBar.tsx";
import { Viewport } from "./Viewport.tsx";

let openedFromUrl = false;

export function App() {
  const theme = useUi((s) => s.theme);
  const lang = useUi((s) => s.lang);
  const dataOpen = useUi((s) => s.data);
  const dataH = useUi((s) => s.dataH);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
  }, [theme]);
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  useEffect(() => {
    ensureFileInput();
    void startDesktop();
    const q = new URLSearchParams(location.search).get("model");
    if (q && !openedFromUrl) {
      openedFromUrl = true; // once, also when development mode runs effects twice
      // several models: ?model=a.ifc,b.ifc (opened one after the other, the later ones added)
      void (async () => {
        for (const [i, path] of q.split(",").filter(Boolean).entries()) await session.openUrl(path, i > 0);
      })();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="app" style={{ "--data-h": `${dataOpen ? dataH : 0}px` } as React.CSSProperties}>
      <TopBar />
      <div className="workspace">
        <ToolBar side="left" />
        <SidePanel side="left">
          <StructurePanel />
        </SidePanel>
        <Viewport />
        <SidePanel side="right">
          <Inspector />
        </SidePanel>
        <ToolBar side="right" />
      </div>
      <DataArea />
      <StatusBar />
      <ProgressOverlay />
      <DropOverlay />
      <Toast />
      <About />
      <TooLargeDialog />
    </div>
  );
}

/** Keyboard: [ ] \ panels, Esc leaves the tool or else clears the selection and closes the right panel, H hides, I
 *  isolates, Shift+H shows all, Ctrl+A selects all, F fits. */
function onKey(e: KeyboardEvent): void {
  const t = e.target as HTMLElement;
  if (t.closest("input:not([type=range]), textarea, select, [contenteditable]")) return;
  const s = ui();
  if (s.model && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") {
    e.preventDefault();
    session.selectAll();
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  // a menu or a dialog closes itself (asked of the page: the store hears of it a moment later, and the next Esc is not its)
  if (e.key === "Escape" && document.querySelector("[data-menu-open], dialog[open]")) return;
  switch (e.key) {
    case "[":
      togglePanel("left");
      return;
    case "]":
      togglePanel("right");
      return;
    case "\\":
      setUi({ data: !s.data });
      return;
    case "Escape":
      if (s.tool) session.setTool(null);
      else {
        session.select({ ids: [] });
        setUi({ right: false });
      }
      return;
  }
  if (!s.model) return;
  if (e.key === "h" && s.selection.ids.length) session.hideSelected();
  else if (e.key === "H") session.showAll();
  else if ((e.key === "i" || e.key === "I") && s.selection.ids.length) void session.isolate();
  else if (e.key === "f" || e.key === "F") session.fit(s.selection.ids.length ? s.selection.ids : undefined);
}
