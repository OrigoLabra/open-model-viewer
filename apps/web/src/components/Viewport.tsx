/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The 3D view's host: the Viewer is made once and handed to the session; React never re-renders the canvas.
import { Viewer } from "@open-model-viewer/viewer";
import { Blend, EyeOff, Focus, ScanSearch, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { viewerDebug } from "../debug.ts";
import { useT } from "../i18n/index.ts";
import { SPACE, session } from "../session.ts";
import { useUi } from "../store.ts";
import { EmptyState } from "./EmptyState.tsx";
import { MeasureBar } from "./MeasureBar.tsx";
import { SectionBar } from "./SectionBar.tsx";

/** The theme's colour of selected elements in 3D (--highlight-3d in @open-model-viewer/theme). */
const highlight3d = () =>
  getComputedStyle(document.documentElement).getPropertyValue("--highlight-3d").trim() || "#1f6bff";

/** How opaque elements of a transparency in per cent are. */
const opacity = (transparency: number) => (100 - transparency) / 100;

/** Two presses are a double click: at most this far apart in time and place. */
const DOUBLE_MS = 500;
const DOUBLE_PX = 6;

export function Viewport() {
  const host = useRef<HTMLDivElement>(null);
  const model = useUi((s) => s.model);
  const indexing = useUi((s) => s.indexing != null);
  const theme = useUi((s) => s.theme);
  const { t, lang } = useT();
  // biome-ignore lint/correctness/useExhaustiveDependencies: the colour follows the theme (set on <html> by App)
  useEffect(() => {
    // a frame later: the parent sets the theme on <html> after this effect runs
    const id = requestAnimationFrame(() => void session.viewer?.setHighlight(highlight3d()));
    return () => cancelAnimationFrame(id);
  }, [theme]);
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    // ?webgl forces WebGL 2 (the fallback where WebGPU is missing) for comparison and tests
    const forceWebGL = new URLSearchParams(location.search).has("webgl");
    // spaces set aside at first: they cover the rooms' contents (the tree shows them)
    const v = new Viewer(el, {
      highlight: highlight3d(),
      hiddenClasses: [SPACE],
      forceWebGL,
      debug: viewerDebug.current, // ?omvBench only
      culling: useUi.getState().culling,
      seeThroughOpacity: opacity(useUi.getState().transparency),
    });
    session.attach(v);
    const unsubscribe = useUi.subscribe((s, prev) => {
      if (s.culling !== prev.culling) v.setCulling(s.culling);
      if (s.transparency !== prev.transparency) v.setSeeThroughOpacity(opacity(s.transparency));
    });
    // the click before, if it opened the right panel: the element under the pointer may be another now, or the panel
    const before = (e: MouseEvent) => {
      const o = session.opener;
      if (
        !o ||
        performance.now() - o.time > DOUBLE_MS ||
        Math.hypot(e.clientX - o.at.x, e.clientY - o.at.y) > DOUBLE_PX
      )
        return null;
      return o;
    };
    const dbl = (e: MouseEvent) => {
      if (useUi.getState().tool) return; // two clicks of a tool
      const o = before(e);
      if (o) return session.fit([o.id]);
      if (e.target !== v.renderer.domElement) return; // the canvas (made anew if the GPU drops it), not the view cube
      void v.pickAt(e.clientX, e.clientY).then((id) => {
        const sel = useUi.getState().selection.ids;
        session.fit(id != null ? [id] : sel.length ? sel : undefined);
      });
    };
    el.addEventListener("dblclick", dbl);
    // a double click whose second press is on the panel that came under the pointer: it is the 3D view's, not the panel's
    const onPanel = (e: MouseEvent) => {
      const o = before(e);
      if (!o || e.button !== 0 || el.contains(e.target as Node)) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.type !== "pointerdown") return;
      o.time = performance.now(); // its click too
      session.fit([o.id]);
    };
    const presses = ["pointerdown", "mousedown", "click", "dblclick"] as const;
    for (const type of presses) window.addEventListener(type, onPanel, true);
    return () => {
      for (const type of presses) window.removeEventListener(type, onPanel, true);
      el.removeEventListener("dblclick", dbl);
      unsubscribe();
      if (session.viewer === v) session.viewer = null;
      v.dispose();
    };
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the view cube's words follow the language (after the view is made)
  useEffect(() => {
    session.viewer?.setViewCubeLabels({
      top: t("view.cube.top"),
      bottom: t("view.cube.bottom"),
      front: t("view.cube.front"),
      back: t("view.cube.back"),
      left: t("view.cube.left"),
      right: t("view.cube.right"),
      cube: t("view.cube.label"),
    });
  }, [lang]);
  return (
    <section className="viewport" aria-label="3D">
      <div ref={host} className="viewport-canvas" data-testid="viewer" />
      {!model && !indexing && <EmptyState />}
      <ViewBadges />
      <SectionBar />
      <MeasureBar />
    </section>
  );
}

/** The selection's and the hidden elements' counts, with what can be done to them (also by keyboard). */
function ViewBadges() {
  const { t } = useT();
  const ids = useUi((s) => s.selection.ids);
  const sel = ids.length;
  useUi((s) => s.visVersion);
  const hidden = session.viewer?.hiddenCount ?? 0;
  if (!sel && !hidden) return null;
  const icon = (label: string, act: () => void, Icon: typeof X) => (
    <button type="button" className="btn btn-ghost btn-icon btn-sm" aria-label={label} title={label} onClick={act}>
      <Icon size={15} />
    </button>
  );
  return (
    <div className="badges">
      {sel > 0 && (
        <div className="badge" data-testid="sel-badge">
          <span className="badge-text">{t("view.selected", { count: sel })}</span>
          {icon(t("view.focus"), () => session.fit(ids), ScanSearch)}
          {icon(t("view.hide"), () => session.hideSelected(), EyeOff)}
          {icon(
            t(session.solidState(ids) === "off" ? "view.solid" : "view.seeThrough"),
            () => session.toggleSelectionSeeThrough(),
            Blend,
          )}
          {icon(t("view.isolate"), () => void session.isolate(), Focus)}
          {icon(t("view.clear"), () => session.select({ ids: [] }), X)}
        </div>
      )}
      {hidden > 0 && (
        <div className="badge" data-testid="hidden-badge">
          <span className="badge-text">{t("view.hidden", { count: hidden })}</span>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            title={t("view.showAllHint")}
            onClick={() => session.showAll()}
          >
            {t("view.showAll")}
          </button>
        </div>
      )}
    </div>
  );
}
