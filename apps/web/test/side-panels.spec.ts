/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The side panels: the two sides are alike, the right one opens with a click on an element and closes with Esc, and the
// picture in the 3D view stays where it is on the page.
import { fileURLToPath } from "node:url";
import { expect, type Locator, type Page, test } from "@playwright/test";

const SAMPLE = fileURLToPath(new URL("../../../test-models/omv-sample.ifc", import.meta.url));

async function start(page: Page, settings: object = {}) {
  await page.goto("/");
  const all = { lang: "en", theme: "light", ...settings };
  await page.evaluate((v) => localStorage.setItem("omv:settings", JSON.stringify(v)), all);
  await page.reload();
}

async function openSample(page: Page) {
  await page.getByTestId("file-input").setInputFiles(SAMPLE);
  await expect(page.getByTestId("status")).toContainText("3 elements", { timeout: 30_000 });
  await expect(page.getByTestId("progress")).toBeHidden();
}

async function at(l: Locator) {
  const b = await l.boundingBox();
  if (!b) throw new Error("not in the page");
  return b;
}

test("the two sides are alike: the icon bars, the panels and their tops", async ({ page }) => {
  await start(page);
  const bars = [page.getByTestId("toolbar"), page.getByTestId("toolbar-right")];
  const icons = [page.getByTestId("tool-structure"), page.getByTestId("tool-properties")];
  const panels = [page.locator(".side-left"), page.locator(".side-right")];
  const size = () => page.evaluate(() => ({ w: innerWidth, h: innerHeight }));
  /** The bars are at the window's two edges, as wide and as high, the icons at the same height. */
  const edges = async () => {
    const [l, r] = [await at(bars[0]), await at(bars[1])];
    expect([r.y, r.width, r.height]).toEqual([l.y, l.width, l.height]);
    expect([l.x, r.x + r.width]).toEqual([0, (await size()).w]);
    const [a, b] = [await at(icons[0]), await at(icons[1])];
    expect([b.y, b.width, b.height]).toEqual([a.y, a.width, a.height]);
  };
  /** The tops: the switch and the search under it, at the same heights in both, whatever is selected. */
  const first: number[] = [];
  const tops = async () => {
    for (const panel of panels) {
      const rows = [await at(panel.getByRole("radiogroup")), await at(panel.getByRole("searchbox"))];
      const y = rows.flatMap((b) => [b.y, b.height]);
      if (!first.length) first.push(...y);
      expect(y).toEqual(first);
    }
  };
  const open = async (left: boolean, right: boolean) => {
    for (const [i, on] of [left, right].entries()) {
      await expect(panels[i]).toHaveCount(on ? 1 : 0);
      await expect(icons[i]).toHaveAttribute("aria-pressed", String(on));
      await expect(icons[i]).toHaveClass(on ? /\bon\b/ : /^tool$/);
    }
    await edges();
  };
  await open(true, true);
  await tops(); // no model
  for (const panel of panels) await expect(panel.getByRole("searchbox")).toBeDisabled();
  await openSample(page);
  await tops(); // nothing selected
  await expect(page.getByTestId("view-info")).toHaveAccessibleDescription("Select one element");
  await page.getByTestId("tree").locator('[data-key="n:50:IfcWall"] .tree-label').click();
  await expect(page.getByTestId("inspector")).toContainText("2 elements selected");
  await tops(); // several
  await page.getByTestId("tree").locator('[data-key="n:50:IfcWall"] .twisty').click();
  await page.getByTestId("tree").getByRole("button", { name: "Wall 1" }).click();
  await expect(page.getByTestId("prop-search")).toBeEnabled();
  await tops(); // one
  await page.getByTestId("tool-transparency").click();
  await tops(); // the left one for see-through
  await icons[0].click();

  // the icons and the keys open and close them; a search is there when its panel comes back
  await page.getByTestId("tree-search").fill("wall");
  await page.getByTestId("prop-search").fill("name");
  await icons[0].click();
  await open(false, true);
  await icons[1].click();
  await open(false, false);
  await page.keyboard.press("[");
  await open(true, false);
  await page.keyboard.press("]");
  await open(true, true);
  await expect(page.getByTestId("tree-search")).toHaveValue("wall");
  await expect(page.getByTestId("prop-search")).toHaveValue("name");

  // the tips are inside the window
  await icons[1].hover();
  const tip = icons[1].locator(".tip");
  await expect(tip).toBeVisible();
  await expect(tip.locator(".tip-name")).toHaveText("Properties]");
  const [t, r] = [await at(tip), await at(bars[1])];
  expect(t.x).toBeGreaterThan(0);
  expect(t.x + t.width).toBeLessThanOrEqual(r.x + 4);

  // dragging the inner edge makes either wider, a double click on it closes either; both are remembered
  for (const [i, panel] of panels.entries()) {
    const from = (await at(panel)).width;
    const edge = await at(panel.getByRole("separator"));
    const x = edge.x + edge.width / 2;
    await page.mouse.move(x, edge.y + 300);
    await page.mouse.down();
    await page.mouse.move(x + (i ? -40 : 40), edge.y + 300, { steps: 4 });
    await page.mouse.up();
    expect((await at(panel)).width).toBe(from + 40);
  }
  await page.reload();
  expect((await at(panels[0])).width).toBe(340);
  expect((await at(panels[1])).width).toBe(380);

  // in a narrow window the panels give way, the bars stay in it
  await page.setViewportSize({ width: 480, height: 720 });
  await open(true, true);
  await page.setViewportSize({ width: 1280, height: 720 });
  await panels[1].getByRole("separator").dblclick({ position: { x: 2, y: 300 } });
  await open(true, false);
  await panels[0].getByRole("separator").dblclick({ position: { x: 2, y: 300 } });
  await open(false, false);
  await page.reload();
  await open(false, false);
});

/** Where the 3D view draws the model on the page (the part left of `right`): its bounds, and points well inside it. */
async function picture(page: Page, right: number, what: "drawn" | "selected" = "drawn") {
  const view = await at(page.getByTestId("viewer"));
  const clip = { ...view, width: Math.min(right, view.x + view.width) - view.x };
  const style = '[data-testid="viewcube"], .badges { visibility: hidden !important; }';
  const png = await page.screenshot({ clip, style });
  return page.evaluate(
    async ({ b64, x0, y0, what }) => {
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = img.width;
      c.height = img.height;
      const g = c.getContext("2d") as CanvasRenderingContext2D;
      g.drawImage(img, 0, 0);
      const d = g.getImageData(0, 0, c.width, c.height).data;
      // the background is nearly white, the model is darker, what is selected is blue
      const on = (x: number, y: number) => {
        const i = 4 * (y * c.width + x);
        return what === "drawn" ? d[i] < 215 : d[i + 2] - d[i] > 80;
      };
      const out = { left: 1e9, right: -1, top: 1e9, bottom: -1, inside: [] as { x: number; y: number }[] };
      for (let y = 0; y < c.height; y++)
        for (let x = 0; x < c.width; x++) {
          if (!on(x, y)) continue;
          out.left = Math.min(out.left, x0 + x);
          out.right = Math.max(out.right, x0 + x);
          out.top = Math.min(out.top, y0 + y);
          out.bottom = Math.max(out.bottom, y0 + y);
          if (x % 5 || y % 5 || x < 8 || y < 8 || x >= c.width - 8 || y >= c.height - 8) continue;
          if ([-8, 0, 8].every((dx) => [-8, 0, 8].every((dy) => on(x + dx, y + dy))))
            out.inside.push({ x: x0 + x, y: y0 + y });
        }
      return out;
    },
    { b64: png.toString("base64"), x0: clip.x, y0: clip.y, what },
  );
}

/** Waits until the 3D view stops changing. */
async function settled(page: Page) {
  let prev: Buffer | undefined;
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(150);
    const shot = await page.getByTestId("viewer").screenshot();
    if (prev?.equals(shot)) return;
    prev = shot;
  }
}

const panel = (page: Page) => page.locator(".side-right");
const badge = (page: Page) => page.getByTestId("sel-badge");
/** The right panel's left edge when it is open at the test's window's size. */
const EDGE = 1440 - 44 - 340;

test("a click right after the panel closes hits what it points at, before the view is drawn at its new size", async ({
  page,
}) => {
  await start(page, { right: false });
  await openSample(page);
  await settled(page);
  const p = (await picture(page, EDGE)).inside[0];
  await page.mouse.click(p.x, p.y);
  await expect(panel(page)).toBeVisible();
  await page.evaluate(async ({ x, y }) => {
    const canvas = document.elementFromPoint(x, y);
    // the moment the panel is taken out of the page: the browser has not laid the page out yet
    const closed = new Promise<void>((r) => {
      const gone = () => !document.querySelector(".side-right") && r();
      new MutationObserver(gone).observe(document.body, { childList: true, subtree: true });
    });
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await closed;
    const at = { clientX: x, clientY: y, pointerId: 1, isPrimary: true, pointerType: "mouse", bubbles: true };
    for (const type of ["pointerdown", "pointerup"]) canvas?.dispatchEvent(new PointerEvent(type, at));
  }, p);
  await expect(badge(page)).toContainText("1 selected");
  await expect(panel(page)).toBeVisible();
});

test("a click on an element opens the right panel, Esc clears the selection and closes it", async ({ page }) => {
  await start(page, { right: false });
  await openSample(page);
  await settled(page);
  const p = (await picture(page, EDGE)).inside[0];

  // in the 3D view; the empty leaves it open
  await page.mouse.click(p.x, p.y);
  await expect(badge(page)).toContainText("1 selected");
  await expect(panel(page)).toBeVisible();
  await page.mouse.click(360, 500);
  await expect(badge(page)).toHaveCount(0);
  await expect(panel(page)).toBeVisible();
  // Esc with nothing selected closes it, with something selected both at once
  await page.keyboard.press("Escape");
  await expect(panel(page)).toHaveCount(0);
  await page.mouse.click(p.x, p.y);
  await expect(panel(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel(page)).toHaveCount(0);
  await expect(badge(page)).toHaveCount(0);

  // in the tree
  const tree = page.getByTestId("tree");
  await tree.locator('[data-key="n:50:IfcWall"] .tree-label').click();
  await expect(panel(page)).toContainText("2 elements selected");
  await page.keyboard.press("Escape");

  // not in the table, and not with all selected
  await page.getByTestId("tab-elements").click();
  await page.getByTestId("table").locator(".tr.grp").first().click();
  await expect(badge(page)).toBeVisible();
  await expect(panel(page)).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+a");
  await expect(badge(page)).toContainText("3 selected");
  await expect(panel(page)).toHaveCount(0);

  // a tool is left first; a dialog and a search keep their Esc
  await page.keyboard.press("]");
  await page.getByTestId("tool-section").click();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("tool-section")).toHaveAttribute("aria-pressed", "false");
  await expect(badge(page)).toContainText("3 selected");
  await page.getByTestId("tree-search").fill("wall");
  await page.getByTestId("tree-search").press("Escape");
  await expect(page.getByTestId("tree-search")).toHaveValue("");
  await page.getByTestId("settings").click();
  await page.getByText("About…").click();
  await expect(page.getByTestId("about")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("about")).toBeHidden();
  await expect(badge(page)).toContainText("3 selected");
  await expect(panel(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(badge(page)).toHaveCount(0);
  await expect(panel(page)).toHaveCount(0);
});

test("the right panel closed by the user stays closed when elements are clicked, until the user opens it", async ({
  page,
}) => {
  await start(page);
  await openSample(page);
  const tree = page.getByTestId("tree");
  const walls = tree.locator('[data-key="n:50:IfcWall"] .tree-label');
  const pipes = tree.locator('[data-key="n:50:IfcPipeSegment"] .tree-label');
  const icon = page.getByTestId("tool-properties");
  // closed with nothing selected: a click opens it
  await page.keyboard.press("]");
  await expect(panel(page)).toHaveCount(0);
  await walls.click();
  await expect(panel(page)).toBeVisible();
  for (const close of [() => icon.click(), () => page.keyboard.press("]")]) {
    await close();
    await expect(panel(page)).toHaveCount(0);
    await pipes.click();
    await expect(badge(page)).toContainText("1 selected");
    await walls.click();
    await expect(badge(page)).toContainText("2 selected");
    await expect(panel(page)).toHaveCount(0);
    // also once the selection was cleared, and over a reload
    await page.keyboard.press("Escape");
    await walls.click();
    await expect(badge(page)).toContainText("2 selected");
    await expect(panel(page)).toHaveCount(0);
    await page.waitForTimeout(300);
    await page.reload();
    await openSample(page);
    await walls.click();
    await expect(badge(page)).toContainText("2 selected");
    await expect(panel(page)).toHaveCount(0);
    // opened by the user: again with a click
    await icon.click();
    await page.keyboard.press("Escape");
    await walls.click();
    await expect(panel(page)).toBeVisible();
  }
  // a window with no room for it beside the 3D view
  await page.keyboard.press("Escape");
  await page.keyboard.press("[");
  await page.setViewportSize({ width: 600, height: 720 });
  await page.keyboard.press("ControlOrMeta+a");
  await expect(badge(page)).toContainText("3 selected");
  const box = await at(page.getByTestId("viewer"));
  await page.keyboard.press("f");
  await settled(page);
  const spot = (await picture(page, 600, "selected")).inside[0];
  expect(box.width).toBeLessThan(340 + 220);
  await page.mouse.click(spot.x, spot.y);
  await expect(badge(page)).toContainText("1 selected");
  await expect(panel(page)).toHaveCount(0);
});

for (const backend of ["default", "webgl"])
  test(`the model stays where it is on the page when the panels open and close (${backend})`, async ({ page }) => {
    await start(page, { right: false });
    if (backend === "webgl") await page.goto("/?webgl");
    await openSample(page);
    await settled(page);
    let before = await picture(page, EDGE);
    const still = async (px = 1) => {
      await settled(page);
      const now = await picture(page, EDGE);
      for (const k of ["left", "right", "top", "bottom"] as const)
        expect(Math.abs(now[k] - before[k]), k).toBeLessThanOrEqual(px);
      return now;
    };
    const p = before.inside[0];
    await page.mouse.click(p.x, p.y);
    await expect(panel(page)).toBeVisible();
    before = await still(4); // the selected wall's bright edge is dark now
    // what is under the pointer is what it shows: the same element again
    const name = await page.getByTestId("inspector").locator(".insp-title").first().textContent();
    await page.mouse.click(p.x, p.y);
    await settled(page);
    await expect(page.getByTestId("inspector").locator(".insp-title").first()).toHaveText(name as string);
    for (const [key, open] of [
      ["]", 0],
      ["[", 0],
      ["]", 1],
    ] as const) {
      await page.keyboard.press(key);
      await expect(panel(page)).toHaveCount(open);
      await still();
    }
    await page.keyboard.press("Escape");
    await expect(panel(page)).toHaveCount(0);
    await still(4);
    // the whole model in view: in the middle of what is left of it
    await page.keyboard.press("f");
    await settled(page);
    const now = await picture(page, 1440);
    const view = await at(page.getByTestId("viewer"));
    expect(Math.abs((now.left + now.right) / 2 - (view.x + view.width / 2))).toBeLessThan(60);
  });

test("what is clicked where the panel comes slides out from under it, and a double click there focuses", async ({
  page,
}) => {
  await start(page, { right: false });
  await openSample(page);
  await settled(page);
  /** A point of the model where the panel comes: the model is moved there. */
  const under = async () => {
    const all = await picture(page, 1396);
    const from = all.inside[0];
    const by = Math.max(0, EDGE + 150 - all.right + 100);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down({ button: "right" });
    await page.mouse.move(from.x + by, from.y, { steps: 6 });
    await page.mouse.up({ button: "right" });
    await settled(page);
    const spot = (await picture(page, 1396)).inside.find((q) => q.x > EDGE + 60);
    if (!spot) throw new Error("nothing of the model there");
    return spot;
  };
  let p = await under();
  await page.mouse.click(p.x, p.y);
  await expect(panel(page)).toBeVisible();
  await settled(page);
  let sel = await picture(page, EDGE, "selected");
  // the point clicked is 60 px inside the view
  expect(sel.inside.some((q) => Math.abs(q.x - (EDGE - 60)) <= 5 && Math.abs(q.y - p.y) <= 5)).toBe(true);

  await page.keyboard.press("Escape");
  await page.keyboard.press("f");
  await settled(page);
  p = await under();
  await page.mouse.dblclick(p.x, p.y, { delay: 40 });
  await expect(badge(page)).toContainText("1 selected");
  await expect(panel(page)).toBeVisible();
  await settled(page);
  sel = await picture(page, EDGE, "selected");
  const view = await at(page.getByTestId("viewer"));
  expect(view.x + view.width).toBe(EDGE);
  // focused: in the middle of the view, whole
  expect(Math.abs((sel.left + sel.right) / 2 - (view.x + view.width / 2))).toBeLessThan(40);
  expect(sel.right).toBeLessThan(EDGE - 5);

  // and one where the panel does not come
  await page.keyboard.press("Escape");
  await page.keyboard.press("f");
  await settled(page);
  p = (await picture(page, EDGE)).inside[0];
  await page.mouse.dblclick(p.x, p.y, { delay: 40 });
  await expect(panel(page)).toBeVisible();
  await settled(page);
  sel = await picture(page, EDGE, "selected");
  expect(Math.abs((sel.left + sel.right) / 2 - (view.x + view.width / 2))).toBeLessThan(40);
});
