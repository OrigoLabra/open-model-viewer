/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The app end to end against the public test model (test-models/omv-sample.ifc): opening, selection in 3D, from the tree
// and the table, grouping, exports, several models at once, the size guard, WebGL 2 without WebGPU, and that the page
// never talks to another origin.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";

const SAMPLE = fileURLToPath(new URL("../../../test-models/omv-sample.ifc", import.meta.url));

/** Two models with parts in common (test-models/README.md). */
const [COPIES_A, COPIES_B] = ["a", "b"].map((x) =>
  fileURLToPath(new URL(`../../../test-models/omv-copies-${x}.ifc`, import.meta.url)),
);
const LAYERS = fileURLToPath(new URL("../../../test-models/omv-layers.ifc", import.meta.url));

const SYNTHETIC = fileURLToPath(new URL("../../../test-models/omv-synthetic.ifc", import.meta.url));

/** Every request the page makes that is not to its own origin (blob: and data: are local). */
function foreignRequests(page: Page, origin: string): string[] {
  const out: string[] = [];
  page.on("request", (r) => {
    const u = r.url();
    if (!u.startsWith(origin) && !u.startsWith("blob:") && !u.startsWith("data:")) out.push(u);
  });
  return out;
}

type Lang = "en" | "fi";
const LOCALE = (lang: Lang) =>
  JSON.parse(readFileSync(new URL(`../src/locales/${lang}.json`, import.meta.url), "utf8")) as Record<
    string,
    Record<string, string>
  >;
/** The takeoff's words the test meets (from @open-model-viewer/takeoff's LABELS). */
const TAKEOFF = {
  en: {
    cls: "Class",
    type: "Type",
    storey: "Storey",
    walls: "Walls",
    pipes: "Pipes",
    total: "Total",
    elements: "elements",
    dec: "20.0",
  },
  fi: {
    cls: "Luokka",
    type: "Tyyppi",
    storey: "Kerros",
    walls: "Seinät",
    pipes: "Putket",
    total: "Yhteensä",
    elements: "rakennusosat",
    dec: "20,0",
  },
};
/** A locale string with {{count}} / {{n}} filled in (plural: the "_other" form; one: "_one"). */
function s(lang: Lang, key: string, vars: Record<string, string | number> = {}): string {
  const [ns, ...rest] = key.split(".");
  let v: unknown = LOCALE(lang)[ns];
  for (const k of rest) v = (v as Record<string, unknown>)?.[k];
  if (typeof v !== "string") {
    const node = LOCALE(lang)[ns] as unknown as Record<string, string>;
    const last = rest.join(".");
    v = vars.count === 1 ? node[`${last}_one`] : node[`${last}_other`];
  }
  return String(v).replace(/\{\{\s*(\w+)(?:,[^}]*)?\}\}/g, (_m, k: string) => String(vars[k] ?? ""));
}

async function openSample(
  page: Page,
  lang: Lang = "en",
  query = "",
  file: string | { name: string; mimeType: string; buffer: Buffer } = SAMPLE,
  elements = 3,
) {
  await page.goto(`/${query}`);
  // the language and the default layout: settings from an earlier test do not leak in
  await page.evaluate((l) => localStorage.setItem("omv:settings", JSON.stringify({ lang: l, theme: "light" })), lang);
  await page.reload();
  await page.locator('[data-testid="file-input"]').setInputFiles(file);
  await expect(page.getByTestId("status")).toContainText(s(lang, "status.elements", { count: elements }), {
    timeout: 30_000,
  });
  await expect(page.getByTestId("progress")).toBeHidden();
}

async function exportAs(page: Page, which: "csv" | "xlsx") {
  await page.getByTestId("export").click();
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId(`export-${which}`).click()]);
  return dl;
}

for (const lang of ["en", "fi"] as const) {
  const T = TAKEOFF[lang];
  test(`[${lang}] opens the sample, selects from the tree and the table, groups and exports, offline`, async ({
    page,
    baseURL,
  }) => {
    const foreign = foreignRequests(page, new URL(baseURL as string).origin);
    await openSample(page, lang);
    await expect(page.getByTestId("fileinfo")).toContainText("omv-sample.ifc");
    await expect(page.getByTestId("fileinfo")).toHaveAttribute("title", "IFC4");
    await expect(page.getByTestId("viewer")).toHaveAttribute("data-backend", /^webgpu|webgl2$/);

    // the tree: project › site › building › storeys open; a class group selects its elements
    const tree = page.getByTestId("tree");
    await expect(tree.getByText("1. krs")).toBeVisible();
    await tree.getByRole("button", { name: new RegExp(`^${T.walls}`) }).click();
    const insp = page.getByTestId("inspector");
    await expect(insp).toContainText(s(lang, "inspector.elementsSelected", { count: 2 }));
    await expect(page.getByTestId("sel-badge")).toContainText(s(lang, "view.selected", { count: 2 }));
    // open the group and pick one wall
    await tree.locator('[data-key="n:50:IfcWall"] .twisty').click();
    await tree.getByRole("button", { name: "Wall 1" }).click();
    await expect(insp).toContainText("Wall 1");
    await expect(insp).toContainText("0YvctVUKr0kugbFTf53OB0");
    await expect(insp).toContainText(s(lang, "inspector.set.Material"));
    await page.getByTestId("view-properties").click();
    await expect(insp).toContainText("Pset_WallCommon");

    // the rooms table: one room with its areas
    const table = page.getByTestId("table");
    await expect(table).toContainText("Olohuone");
    await expect(table).toContainText(T.dec);

    // the elements table, grouped by class › type: the two walls of one type are one merged row
    await page.getByTestId("tab-elements").click();
    await expect(table).toContainText(`${T.cls}: ${T.walls}`);
    const merged = table.locator('[data-members="2"]');
    await expect(merged).toHaveCount(1);
    await merged.click();
    await expect(insp).toContainText(s(lang, "inspector.ofIdentical", { count: 2 }));
    await expect(page.getByTestId("sel-badge")).toContainText(s(lang, "view.selected", { count: 2 }));

    // a group heading selects its elements and the inspector shows its sums
    await table.locator(".tr.grp", { hasText: `${T.cls}: ${T.pipes}` }).click();
    await expect(insp).toContainText(s(lang, "common.group"));
    await expect(insp).toContainText(s(lang, "common.total"));

    // grouping by the header menu: Storey as a third level, then cleared from the grouping menu
    await table.locator('[role="columnheader"][data-col="storey"]').click({ button: "right" });
    await page
      .getByTestId("header-menu")
      .getByRole("menuitem", { name: new RegExp(`${s(lang, "table.groupBy")}: ${T.storey}`) })
      .click();
    await expect(page.getByTestId("grouping")).toContainText(`${T.cls} › ${T.type} › ${T.storey}`);
    await page.getByTestId("grouping").click();
    await page
      .getByTestId("group-menu")
      .getByRole("button", { name: s(lang, "table.clear"), exact: true })
      .click();
    await expect(page.getByTestId("grouping")).toContainText(s(lang, "table.noGrouping"));
    await page.keyboard.press("Escape");
    await expect(table.locator(".tr.grp")).toHaveCount(0);

    // a column from the model's properties
    await page.getByTestId("columns").click();
    const cm = page.getByTestId("columns-menu");
    await cm.getByRole("searchbox").fill("IsExternal");
    await cm.locator('input[data-prop*="IsExternal"]').first().check();
    await page.keyboard.press("Escape");
    await expect(table.locator('[role="columnheader"]', { hasText: "IsExternal" })).toBeVisible();

    // CSV: the table as shown (ungrouped: three element rows, the property column, the total)
    const csv = await exportAs(page, "csv");
    expect(csv.suggestedFilename()).toBe(`omv-sample_${T.elements}.csv`);
    const text = readFileSync(await csv.path(), "utf8").replace(/^\uFEFF/, "");
    const lines = text.split("\r\n");
    expect(lines[0]).toContain(T.cls);
    expect(lines[0]).toContain("IsExternal");
    expect(lines.at(-1)?.startsWith(`${T.total} (3)`)).toBe(true);
    expect(text).toContain(T.walls);
    expect(text).toContain(T.pipes);

    // Excel: a real workbook with the same rows
    const xlsx = await exportAs(page, "xlsx");
    expect(xlsx.suggestedFilename()).toBe(`omv-sample_${T.elements}.xlsx`);
    const files = unzipSync(new Uint8Array(readFileSync(await xlsx.path())));
    const sheet = strFromU8(files["xl/worksheets/sheet1.xml"]);
    expect(sheet).toContain(`${T.total} (3)`);
    expect(sheet).toContain(T.walls);

    // nothing was fetched from another origin
    expect(foreign).toEqual([]);
  });
}

test("hides, isolates and shows elements, counting the visible ones; language and theme are remembered", async ({
  page,
}) => {
  await openSample(page);
  const tree = page.getByTestId("tree");
  const hidden = page.getByTestId("hidden-badge");
  const visible = (count: number, lang: Lang = "en") => s(lang, "status.visible", { count });
  const statusCount = page.getByTestId("visible-count");
  const tableCount = page.getByTestId("table-visible");
  // the space is off from the start: not one of the hidden
  await expect(hidden).toHaveCount(0);
  await expect(statusCount).toHaveText(visible(3));
  await expect(tableCount).toHaveText(visible(3));
  // H hides the two selected walls
  await tree.getByRole("button", { name: /^Walls/ }).click();
  await page.keyboard.press("h");
  await expect(hidden).toContainText("2 hidden");
  await expect(statusCount).toHaveText(visible(1));
  await expect(tableCount).toHaveText(visible(1));
  await expect(page.getByTestId("sel-badge")).toHaveCount(0);
  // I isolates: everything but the pipe hidden
  await tree.getByRole("button", { name: /^Pipes/ }).click();
  await page.keyboard.press("i");
  await expect(hidden).toContainText("2 hidden");
  await expect(statusCount).toHaveText(visible(1));
  // show all: not the space, it is off
  await page.keyboard.press("Shift+H");
  await expect(hidden).toHaveCount(0);
  await expect(statusCount).toHaveText(visible(3));
  await expect(tableCount).toHaveText(visible(3));

  // FI | EN in the top bar: one click switches, the active one is pressed
  const langs = page.getByRole("group", { name: "Kieli / Language" });
  await expect(langs.getByRole("button", { name: "EN" })).toHaveAttribute("aria-pressed", "true");
  await langs.getByRole("button", { name: "FI" }).click();
  await expect(langs.getByRole("button", { name: "FI" })).toHaveAttribute("aria-pressed", "true");
  await expect(langs.getByRole("button", { name: "EN" })).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByTestId("tab-rooms")).toContainText("Tilat");
  await expect(page.locator("html")).toHaveAttribute("lang", "fi");
  await expect(statusCount).toHaveText(visible(3, "fi"));
  // the settings menu has the theme and About, no language
  await page.getByTestId("settings").click();
  await expect(page.getByRole("menu")).not.toContainText("Suomi");
  await expect(page.getByRole("menu")).not.toContainText("English");
  await page.getByTestId("theme-dark").click();
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.getByTestId("open")).toContainText(s("fi", "top.open"));
  await expect(langs.getByRole("button", { name: "FI" })).toHaveAttribute("aria-pressed", "true");
});

for (const [locale, lang] of [
  ["fi-FI", "fi"],
  ["sv-SE", "en"],
] as const) {
  test.describe(`browser in ${locale}`, () => {
    test.use({ locale });
    test(`starts in ${lang} until the user picks a language, without asking`, async ({ page }) => {
      await page.goto("/");
      await page.evaluate(() => localStorage.removeItem("omv:settings"));
      await page.reload();
      await expect(page.locator("html")).toHaveAttribute("lang", lang);
      const langs = page.getByRole("group", { name: "Kieli / Language" });
      await expect(langs.getByRole("button", { name: lang.toUpperCase() })).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      // another setting changed and remembered does not pin the language
      await page.getByTestId("settings").click();
      await page.getByTestId("theme-dark").click();
      await page.keyboard.press("Escape");
      await page.waitForFunction(() => localStorage.getItem("omv:settings")?.includes("dark"));
      expect(await page.evaluate(() => JSON.parse(localStorage.getItem("omv:settings") ?? "{}").lang)).toBeUndefined();
    });
  });
}

const WALL_1 = "0YvctVUKr0kugbFTf53OB0";
const WALL_2 = "0YvctVUKr0kugbFTf53OB1";

/** Wall 1 focused from the tree, the selection cleared again: the view's centre (returned) is on the wall. */
async function focusWall(page: Page): Promise<{ x: number; y: number }> {
  const tree = page.getByTestId("tree");
  const twisty = tree.locator('[data-key="n:50:IfcWall"] .twisty');
  if (!(await tree.getByRole("button", { name: "Wall 1" }).isVisible())) await twisty.click();
  await tree.getByRole("button", { name: "Wall 1" }).click();
  await page
    .getByTestId("sel-badge")
    .getByRole("button", { name: s("en", "view.focus") })
    .click();
  await clearSelection(page);
  const box = await page.getByTestId("viewer").boundingBox();
  if (!box) throw new Error("no 3D view");
  await page.waitForTimeout(300); // the fitted view is drawn
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** The measuring tool on Wall 1 seen straight from the front: its middle and, a little inside it, its sides on the page. */
async function measureWall(page: Page) {
  const at = await focusWall(page);
  await page.getByTestId("viewcube").locator('[data-face="front"] [data-kind="face"]').click();
  await expect.poll(() => faceOn(page, "front")).toBe(true);
  await settled(page);
  await page.getByTestId("tool-measure").click();
  const preview = page.getByTestId("measure-preview");
  // the middle of the wall: its surface
  await page.mouse.move(at.x, at.y);
  await expect(preview).toHaveAttribute("data-on", "face");
  /** The last spot on the wall from the middle on, going this way. */
  const last = async (dx: number, dy: number) => {
    let n = 0;
    for (;;) {
      await page.mouse.move(at.x + dx * (n + 5), at.y + dy * (n + 5));
      await page.waitForTimeout(60);
      if (!(await preview.isVisible())) return n - 2;
      n += 5;
    }
  };
  const [left, right, up] = [await last(-1, 0), await last(1, 0), await last(0, -1)];
  // Wall 1 is 5 m long and 3 m high
  const down = up + (3 / 5) * (left + right) - 2 * up - 8;
  return { at, l: at.x - left, r: at.x + right, top: at.y - up, bottom: at.y + down };
}

async function clearSelection(page: Page) {
  await page
    .getByTestId("sel-badge")
    .getByRole("button", { name: s("en", "view.clear") })
    .click();
  await expect(page.getByTestId("inspector")).not.toContainText(WALL_1);
}

/** Waits until the 3D view stops changing (the last move is drawn), however fast the machine draws. */
async function settled(page: Page) {
  let prev: Buffer | undefined;
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(150);
    const shot = await page.getByTestId("viewer").screenshot();
    if (prev?.equals(shot)) return;
    prev = shot;
  }
}

/** A click there picks Wall 1. */
async function expectPicksWall(page: Page, at: { x: number; y: number }) {
  await page.mouse.click(at.x, at.y);
  await expect(page.getByTestId("inspector")).toContainText(WALL_1);
  await expect(page.getByTestId("sel-badge")).toContainText(s("en", "view.selected", { count: 1 }));
}

/** Selects Wall 1 in 3D: focused from the tree, the view's centre is on it, a click there picks it. */
async function pickWallInView(page: Page) {
  await expectPicksWall(page, await focusWall(page));
}

/** A face of the view cube as drawn: square and full size when the camera looks straight at it. */
async function faceOn(page: Page, face: string): Promise<boolean> {
  const b = await page.getByTestId("viewcube").locator(`[data-face="${face}"]`).boundingBox();
  return !!b && Math.abs(b.width - b.height) < 2 && b.width > 60;
}

for (const backend of ["default", "webgl"] as const) {
  test(`the view cube turns the camera, and picking still works (${backend})`, async ({ page }) => {
    await openSample(page, "en", backend === "webgl" ? "?webgl" : "");
    if (backend === "webgl") await expect(page.getByTestId("viewer")).toHaveAttribute("data-backend", "webgl2");
    const cube = page.getByTestId("viewcube");
    await expect(cube).toBeVisible();
    await expect(cube).toHaveAttribute("aria-label", s("en", "view.cube.label"));
    const top = cube.locator('[data-face="top"] [data-kind="face"]');
    await expect(top).toHaveAttribute("aria-label", s("en", "view.cube.top"));
    // the first view is from above at a slant: no face is seen straight on
    expect(await faceOn(page, "top")).toBe(false);
    await top.click();
    await expect.poll(() => faceOn(page, "top")).toBe(true);
    await cube.locator('[data-face="top"] [data-dir="0,1,1"]').click(); // the edge between top and front
    await expect.poll(() => faceOn(page, "top")).toBe(false);
    await cube.locator('[data-face="front"] [data-kind="face"]').click();
    await expect.poll(() => faceOn(page, "front")).toBe(true);
    // a corner
    await cube.locator('[data-face="front"] [data-dir="1,1,1"]').click();
    await expect.poll(() => faceOn(page, "front")).toBe(false);
    // picking after the cube's glides
    await pickWallInView(page);
  });
}

/**
 * The share of the 3D view's pixels that something is drawn on, as the page shows them (a screenshot: what the user
 * sees, not what the renderer believes it drew). The view cube and the badges are hidden for it; the background is
 * the view's most common colour.
 */
async function drawnShare(page: Page): Promise<number> {
  const png = await page
    .getByTestId("viewer")
    .locator("canvas")
    .screenshot({ style: '[data-testid="viewcube"], .badges { visibility: hidden !important; }' });
  return page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext("2d") as CanvasRenderingContext2D;
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    const counts = new Map<number, number>();
    for (let i = 0; i < d.length; i += 4) {
      const k = (d[i] << 16) | (d[i + 1] << 8) | d[i + 2];
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    const bg = [...counts].sort((a, b) => b[1] - a[1])[0][0];
    const [r, gr, b] = [bg >> 16, (bg >> 8) & 255, bg & 255];
    let n = 0;
    for (let i = 0; i < d.length; i += 4)
      if (Math.abs(d[i] - r) + Math.abs(d[i + 1] - gr) + Math.abs(d[i + 2] - b) > 30) n++;
    return n / (d.length / 4);
  }, png.toString("base64"));
}

/** The GPU drops the view's context, as WebKit does under memory pressure (WebGL: lost; WebGPU: device gone). */
async function loseGpu(page: Page) {
  await page.evaluate(() => {
    const host = document.querySelector('[data-testid="viewer"]') as HTMLElement;
    const c = host.querySelector("canvas") as HTMLCanvasElement;
    if (host.dataset.backend === "webgl2") c.getContext("webgl2")?.getExtension("WEBGL_lose_context")?.loseContext();
    // biome-ignore lint/suspicious/noExplicitAny: WebGPU's types are not in the page's lib
    else (c.getContext("webgpu") as any).getConfiguration().device.destroy();
  });
}

for (const backend of ["default", "webgl"] as const) {
  test(`the model stays drawn in 3D once its properties are read, and after the GPU drops the view (${backend})`, async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await openSample(page, "en", backend === "webgl" ? "?webgl" : "");
    if (backend === "webgl") await expect(page.getByTestId("viewer")).toHaveAttribute("data-backend", "webgl2");
    // openSample waits for the index (the element count in the status bar): the model is still drawn
    await expect.poll(() => drawnShare(page)).toBeGreaterThan(0.01);
    const before = await drawnShare(page);
    // the context goes: the view is drawn again on a new canvas, and picking follows it
    const canvas = await page.getByTestId("viewer").locator("canvas").elementHandle();
    await loseGpu(page);
    await expect.poll(() => canvas?.evaluate((c) => c.isConnected)).toBe(false);
    await expect.poll(() => drawnShare(page)).toBeGreaterThan(before / 2);
    await expect(page.getByTestId("status")).toContainText(s("en", "status.elements", { count: 3 }));
    await pickWallInView(page);
    expect(errors).toEqual([]);
  });
}

/**
 * A picture of the 3D view as the page shows it (the view cube and the badges hidden), kept in the page under `name`
 * for `pixelDiff`.
 */
async function snap(page: Page, name: string): Promise<void> {
  const png = await page
    .getByTestId("viewer")
    .locator("canvas")
    .screenshot({ style: '[data-testid="viewcube"], .badges { visibility: hidden !important; }' });
  await page.evaluate(
    async ([b64, key]) => {
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = img.width;
      c.height = img.height;
      const g = c.getContext("2d") as CanvasRenderingContext2D;
      g.drawImage(img, 0, 0);
      const w = window as unknown as { snaps?: Record<string, Uint8ClampedArray> };
      w.snaps = { ...w.snaps, [key]: g.getImageData(0, 0, c.width, c.height).data };
    },
    [png.toString("base64"), name],
  );
}

/** How far two pictures are apart: the largest channel difference and the share of pixels off by more than 8. */
function pixelDiff(page: Page, a: string, b: string): Promise<{ max: number; off: number }> {
  return page.evaluate(
    ([a, b]) => {
      const s = (window as unknown as { snaps: Record<string, Uint8ClampedArray> }).snaps;
      const [x, y] = [s[a], s[b]];
      if (x.length !== y.length) return { max: 255, off: 1 };
      let max = 0;
      let off = 0;
      for (let i = 0; i < x.length; i += 4) {
        const d = Math.max(Math.abs(x[i] - y[i]), Math.abs(x[i + 1] - y[i + 1]), Math.abs(x[i + 2] - y[i + 2]));
        if (d > max) max = d;
        if (d > 8) off++;
      }
      return { max, off: off / (x.length / 4) };
    },
    [a, b],
  );
}

/** A picture of the view once it stops changing. */
async function steadySnap(page: Page, name: string): Promise<void> {
  await snap(page, name);
  for (let i = 0; i < 20; i++) {
    await page.waitForTimeout(100);
    await snap(page, "_next");
    if ((await pixelDiff(page, name, "_next")).max === 0) return;
    await snap(page, name);
  }
  throw new Error("the 3D view does not settle");
}

for (const backend of ["default", "webgl"] as const) {
  test(`selection recolours an element and gives its colour back exactly; the view drawn anew after the GPU drops it looks the same (${backend})`, async ({
    page,
  }) => {
    // the view keeps no copy of the colours and normals the GPU has: a selection is written to the GPU's copy, and
    // after the GPU drops the view they are made again from the elements' colours and the triangles
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await openSample(page, "en", backend === "webgl" ? "?webgl" : "");
    const centre = await focusWall(page);
    await page.mouse.move(0, 0); // no hover anywhere near the view
    await steadySnap(page, "before");
    await expectPicksWall(page, centre);
    await page.mouse.move(0, 0);
    await steadySnap(page, "selected");
    expect((await pixelDiff(page, "before", "selected")).off).toBeGreaterThan(0.01);
    await clearSelection(page);
    await steadySnap(page, "cleared");
    expect((await pixelDiff(page, "before", "cleared")).max).toBe(0);
    await loseGpu(page);
    await expect
      .poll(async () => {
        await snap(page, "restored");
        return (await pixelDiff(page, "before", "restored")).off;
      })
      .toBeLessThan(0.002);
    // and the selection is drawn on the new canvas too
    await expectPicksWall(page, centre);
    await page.mouse.move(0, 0);
    await steadySnap(page, "selectedAgain");
    expect((await pixelDiff(page, "selected", "selectedAgain")).off).toBeLessThan(0.002);
    expect(errors).toEqual([]);
  });
}

test("the view cube speaks the interface's language", async ({ page }) => {
  await openSample(page, "fi");
  const cube = page.getByTestId("viewcube");
  await expect(cube).toHaveAttribute("aria-label", s("fi", "view.cube.label"));
  for (const f of ["top", "bottom", "front", "back", "left", "right"])
    await expect(cube.locator(`[data-face="${f}"] [data-kind="face"]`)).toHaveText(s("fi", `view.cube.${f}`));
  // an edge is named after both its faces
  await expect(cube.locator('[data-face="top"] [data-dir="0,1,1"]')).toHaveAttribute(
    "aria-label",
    `${s("fi", "view.cube.front")} / ${s("fi", "view.cube.top")}`,
  );
});

test("the wheel zooms toward the cursor and stops at the surface; turning is about the point pressed", async ({
  page,
}) => {
  await openSample(page);
  const centre = await focusWall(page);
  // forty notches in over the wall: the camera comes close but never passes through it
  await page.mouse.move(centre.x, centre.y);
  for (let i = 0; i < 40; i++) await page.mouse.wheel(0, -100);
  await settled(page);
  await expectPicksWall(page, centre);

  // the wall far from the view's centre: zoomed out over it, then panned aside (a pan follows the pointer)
  const c = await focusWall(page);
  await page.mouse.move(c.x, c.y);
  for (let i = 0; i < 6; i++) await page.mouse.wheel(0, 100);
  const off = { x: c.x + 250, y: c.y };
  await page.mouse.down({ button: "right" });
  for (let i = 1; i <= 10; i++) await page.mouse.move(c.x + i * 25, c.y);
  await page.mouse.up({ button: "right" });
  await settled(page);
  await expectPicksWall(page, off);
  await clearSelection(page);
  // a drag from there turns the view about that point of the wall, so it stays under the pointer (turned about the
  // view's centre, the wall would swing away from it)
  await page.mouse.move(off.x, off.y);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(off.x + i * 10, off.y + i * 4);
  await page.mouse.up();
  await settled(page);
  await expectPicksWall(page, off);
});

test("the middle button pans: it neither selects nor clears, and the browser's autoscroll stays out", async ({
  page,
}) => {
  await openSample(page);
  const c = await focusWall(page);
  await page.evaluate(() => {
    const w = window as unknown as { middle: boolean[] };
    w.middle = [];
    window.addEventListener("mousedown", (e) => e.button === 1 && w.middle.push(e.defaultPrevented));
  });
  const badge = page.getByTestId("sel-badge");
  // clicks of the other buttons on the wall select nothing
  for (const button of ["middle", "right"] as const) await page.mouse.click(c.x, c.y, { button });
  await page.waitForTimeout(200);
  await expect(badge).toHaveCount(0);
  // zoomed out, dragged with the middle button: the wall follows the pointer
  await page.mouse.move(c.x, c.y);
  for (let i = 0; i < 6; i++) await page.mouse.wheel(0, 100);
  await settled(page);
  await page.mouse.down({ button: "middle" });
  for (let i = 1; i <= 10; i++) await page.mouse.move(c.x + i * 25, c.y);
  await page.mouse.up({ button: "middle" });
  await settled(page);
  await expectPicksWall(page, { x: c.x + 250, y: c.y });
  // the other buttons on empty space keep the selection
  for (const button of ["middle", "right"] as const) await page.mouse.click(c.x - 300, c.y - 150, { button });
  await page.waitForTimeout(200);
  await expect(badge).toContainText(s("en", "view.selected", { count: 1 }));
  // the left one clears it: that point is empty
  await page.mouse.click(c.x - 300, c.y - 150);
  await expect(badge).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { middle: boolean[] }).middle)).toEqual([true, true, true]);
});

test("the view stops when the mouse stops", async ({ page }) => {
  await openSample(page);
  const c = await focusWall(page);
  await steadySnap(page, "before");
  await page.mouse.move(c.x, c.y);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(c.x + i * 15, c.y);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await snap(page, "stopped");
  await page.mouse.up();
  await page.waitForTimeout(600);
  await snap(page, "later");
  expect((await pixelDiff(page, "before", "stopped")).off).toBeGreaterThan(0.01);
  expect((await pixelDiff(page, "stopped", "later")).max).toBe(0);
});

test("the tree: Ctrl adds and removes a row, Shift selects a range, and an eye switches all the selected rows", async ({
  page,
}) => {
  await openSample(page);
  const tree = page.getByTestId("tree");
  const row = (key: string) => tree.locator(`[data-key="${key}"]`);
  const pipes = row("n:50:IfcPipeSegment");
  const walls = row("n:50:IfcWall");
  const wall = (n: number) => tree.locator(".tree-row", { has: page.locator(`[title="Wall ${n}"]`) });
  const badge = page.getByTestId("sel-badge");
  const selected = tree.locator('[role="treeitem"][aria-selected="true"]');
  const visible = (count: number) =>
    expect(page.getByTestId("visible-count")).toHaveText(s("en", "status.visible", { count }));
  const label = ".tree-label";

  // Ctrl (Cmd on a Mac): one more, and off again
  await pipes.locator(label).click();
  await walls.locator(label).click({ modifiers: ["ControlOrMeta"] });
  await expect(badge).toContainText(s("en", "view.selected", { count: 3 }));
  await expect(selected).toHaveCount(2);
  await pipes.locator(label).click({ modifiers: ["ControlOrMeta"] });
  await expect(badge).toContainText(s("en", "view.selected", { count: 2 }));
  await expect(selected).toHaveCount(1);

  // Shift: from the group to the last element of the next one, and back to a shorter range from the same anchor
  await walls.locator(".twisty").click();
  await pipes.locator(label).click();
  await wall(2)
    .locator(label)
    .click({ modifiers: ["Shift"] });
  await expect(badge).toContainText(s("en", "view.selected", { count: 3 }));
  await expect(selected).toHaveCount(4); // pipes, walls, Wall 1, Wall 2
  await wall(1)
    .locator(label)
    .click({ modifiers: ["Shift"] });
  await expect(badge).toContainText(s("en", "view.selected", { count: 2 }));
  await expect(selected).toHaveCount(2); // pipes, Wall 1: not the rest of the walls
  expect(await page.evaluate(() => String(getSelection()))).toBe("");

  // the eye of a selected row: all of them; of another row: that row alone
  await visible(3);
  await pipes.locator(".eye").click();
  await visible(1);
  await expect(badge).toContainText(s("en", "view.selected", { count: 2 }));
  await wall(1).locator(".eye").click();
  await visible(3);
  await wall(2).locator(".eye").click();
  await visible(2);
  await walls.locator(".eye").click(); // partly shown: hidden
  await visible(1);
});

for (const lang of ["en", "fi"] as const) {
  test(`[${lang}] the status bar always tells how many are selected, wherever they were`, async ({ page }) => {
    await page.goto("/");
    const count = page.getByTestId("selected-count");
    await expect(count).toHaveCount(0); // no model
    await openSample(page, lang);
    const selected = (n: number) => expect(count).toHaveText(s(lang, "view.selected", { count: n }));
    const place = await count.boundingBox();
    const tree = page.getByTestId("tree");
    await selected(0);
    // a group of the tree
    await tree.locator('[data-key="n:50:IfcWall"] .tree-label').click();
    await selected(2);
    await page.keyboard.press("Escape");
    await selected(0);
    // in 3D, and all that is visible
    await page.getByTestId("viewcube").locator('[data-face="front"] [data-kind="face"]').click();
    await expect.poll(() => faceOn(page, "front")).toBe(true);
    await settled(page);
    await page.getByTestId("viewer").click();
    await selected(1);
    await page.keyboard.press("ControlOrMeta+a");
    await selected(3);
    // a group row of the table, and another row with it
    await page.getByTestId("tab-elements").click();
    const groups = page.getByTestId("table").locator(".tr.grp"); // class › type of the pipe, then of the walls
    await groups.nth(2).click();
    await selected(2);
    await groups.nth(0).click({ modifiers: ["ControlOrMeta"] });
    await selected(3);
    // it has not moved, and a narrow window leaves both counts whole
    expect(await count.boundingBox()).toEqual(place);
    for (const width of [900, 420]) {
      await page.setViewportSize({ width, height: 720 });
      for (const id of ["selected-count", "visible-count"]) {
        const box = await page.getByTestId(id).boundingBox();
        expect(box && box.x >= 0 && box.x + box.width <= width).toBe(true);
      }
    }
  });
}

for (const lang of ["en", "fi"] as const) {
  test(`[${lang}] the icon bar: names and shortcuts, the structure panel, all by keyboard`, async ({ page }) => {
    await page.goto("/");
    await page.evaluate((l) => localStorage.setItem("omv:settings", JSON.stringify({ lang: l })), lang);
    await page.reload();
    const bar = page.getByRole("toolbar", { name: s(lang, "tools.label") });
    const structure = bar.getByRole("button", { name: s(lang, "tools.structure"), exact: true });
    const seeThrough = bar.getByRole("button", { name: s(lang, "tools.transparency"), exact: true });
    const section = bar.getByRole("button", { name: s(lang, "tools.section"), exact: true });
    const measure = bar.getByRole("button", { name: s(lang, "tools.measure"), exact: true });
    const panel = page.locator(".side-left");
    /** The bar is at the window's left edge, its icons in their order. */
    const fixed = async () => {
      const box = await bar.boundingBox();
      expect(box?.x).toBe(0);
      expect(box?.width).toBeLessThanOrEqual(48);
      expect(await bar.getByRole("button").evaluateAll((all) => all.map((b) => b.getAttribute("aria-label")))).toEqual(
        ["structure", "transparency", "section", "measure"].map((id) => s(lang, `tools.${id}`)),
      );
    };
    await fixed();
    // without a model there is nothing to cut or measure: the icons stay, dimmed, and tell so
    for (const icon of [structure, seeThrough]) await expect(icon).toBeEnabled();
    for (const icon of [section, measure]) {
      await expect(icon).toBeDisabled();
      await icon.hover();
      await expect(icon.locator(".tip")).toBeVisible();
      await expect(icon.locator(".tip")).toContainText(s(lang, "tools.noModel"));
      await page.mouse.move(700, 300);
      await expect(icon.locator(".tip")).toBeHidden();
    }
    await section.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("section-bar")).toHaveCount(0);
    await page.setViewportSize({ width: 420, height: 720 });
    await fixed();
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.locator('[data-testid="file-input"]').setInputFiles(SAMPLE);
    await expect(section).toBeEnabled({ timeout: 30_000 });
    await fixed();

    // the panel: the icon and [ open and fold it, nothing is left of it folded
    await expect(panel).toBeVisible();
    await structure.hover();
    await expect(structure.locator(".tip")).toBeVisible();
    await expect(structure.locator(".tip .tip-name")).toHaveText(`${s(lang, "tools.structure")}[`);
    await expect(structure.locator(".tip")).toContainText(s(lang, "tools.structureHint"));
    await structure.click();
    await expect(panel).toHaveCount(0);
    await fixed();
    await expect(structure).toHaveAttribute("aria-pressed", "false");
    await page.keyboard.press("[");
    await expect(panel).toBeVisible();
    await expect(structure).toHaveAttribute("aria-pressed", "true");

    // by keyboard: the tip with the focus, the arrows; the panel is there for one of the two icons at a time
    await page.mouse.move(700, 300);
    await structure.focus();
    await page.keyboard.press("ArrowDown");
    await expect(seeThrough).toBeFocused();
    await expect(seeThrough.locator(".tip")).toContainText(s(lang, "tools.transparencyHint"));
    const lit = async (which: typeof structure | null, slider = which === seeThrough) => {
      await expect(panel).toHaveCount(which ? 1 : 0);
      for (const icon of [structure, seeThrough])
        await expect(icon).toHaveAttribute("aria-pressed", String(icon === which));
      await expect(page.getByRole("slider", { name: s(lang, "tree.opacity") })).toHaveCount(slider ? 1 : 0);
    };
    await lit(structure);
    await page.keyboard.press("Enter");
    await lit(seeThrough);
    await expect(panel).toHaveAccessibleName(s(lang, "tools.transparency"));
    await page.keyboard.press("[");
    await lit(null);
    await page.keyboard.press("[");
    await lit(seeThrough);
    await structure.click();
    await lit(structure);
    await seeThrough.click();
    await seeThrough.click();
    await lit(null);

    // a menu by keyboard, and back
    await section.focus();
    await page.keyboard.press("Enter");
    const storey = page.getByTestId("section-storey");
    await storey.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menu").getByTestId("section-level").first()).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(storey).toBeFocused();
  });
}

test("the see-through panel is the structure tree: its grouping, search, folds and selection, and a button of its own", async ({
  page,
}) => {
  await openSample(page);
  const tree = page.getByTestId("tree");
  const structure = page.getByTestId("tool-structure");
  const seeThrough = page.getByTestId("tool-transparency");
  const button = (key: string) => tree.locator(`[data-key="${key}"] .eye`);
  await tree.locator('[data-key="n:50:IfcWall"] .twisty').click();
  await tree.getByTitle("Wall 1", { exact: true }).click();
  await seeThrough.click();
  await expect(tree.locator('[data-key="e:100"]')).toHaveAttribute("aria-selected", "true");
  // a row by itself: the rows above it are partly see-through, nothing is hidden
  await expect(button("e:100")).toHaveAccessibleName(s("en", "view.seeThrough"));
  await button("e:100").click();
  await expect(button("e:100")).toHaveClass(/eye-off/);
  await expect(button("e:100")).toHaveAccessibleName(s("en", "view.solid"));
  await expect(button("n:50:IfcWall")).toHaveClass(/eye-mixed/);
  await expect(page.getByTestId("hidden-badge")).toHaveCount(0);
  // the badge of the selection does the same
  const badge = page.getByTestId("sel-badge");
  await badge.getByRole("button", { name: s("en", "view.solid") }).click();
  await expect(button("e:100")).toHaveClass(/eye-on/);
  await badge.getByRole("button", { name: s("en", "view.seeThrough") }).click();
  await expect(button("e:100")).toHaveClass(/eye-off/);
  // one of several selected: all of them
  await tree.getByTitle("Wall 2", { exact: true }).click({ modifiers: ["ControlOrMeta"] });
  await button("e:400").click();
  await expect(button("n:50:IfcWall")).toHaveClass(/eye-off/);
  // the top row: everything, and everything back
  await button("n:1").click();
  for (const key of ["n:1", "e:100", "n:50:IfcPipeSegment"]) await expect(button(key)).toHaveClass(/eye-off/);
  await button("n:1").click();
  await expect(button("n:1")).toHaveClass(/eye-on/);
  // show all: solid
  await button("e:400").click();
  await page.keyboard.press("Shift+H");
  await expect(button("n:1")).toHaveClass(/eye-on/);
  // in the structure tree the same rows have their eyes; a grouping and a search chosen in one are in the other
  await page.getByTestId("mode-type").click();
  await page.getByTestId("tree-search").fill("wall");
  await structure.click();
  await expect(page.getByTestId("mode-type")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("tree-search")).toHaveValue("wall");
  await expect(tree.locator(".eye").first()).toHaveAccessibleName(s("en", "tree.showHide"));
});

test("spaces go on and off, what is hidden stays hidden, and show all leaves them as their switch says", async ({
  page,
}) => {
  await openSample(page);
  const hidden = page.getByTestId("hidden-badge");
  const visible = (count: number) =>
    expect(page.getByTestId("visible-count")).toHaveText(s("en", "status.visible", { count }));
  /** Their row in the tree by class and type is their switch. */
  const spaces = async () => {
    await page.getByTestId("mode-type").click();
    await page.getByTestId("tree").locator('[aria-level="2"]', { hasText: "Spaces" }).locator(".eye").click();
    await page.getByTestId("mode-spatial").click();
  };
  await expect(hidden).toHaveCount(0);
  await visible(3);
  // a wall hidden: spaces on and off do not show it
  await page.getByTestId("tree").locator('[data-key="n:50:IfcWall"] .eye').click();
  await visible(1);
  await spaces();
  await visible(2);
  await spaces();
  await visible(1);
  await expect(hidden).toContainText("2 hidden");
  // show all with the spaces off, and on
  await hidden.getByRole("button", { name: s("en", "view.showAll") }).click();
  await visible(3);
  await expect(hidden).toHaveCount(0);
  await spaces();
  await page.getByTestId("tree").locator('[data-key="n:50:IfcWall"] .eye').click();
  await page.keyboard.press("Shift+H");
  await visible(4);
  await spaces();
  await visible(3);
  // the eye of a storey hides and shows it without bringing the space along
  const eye = page.getByTestId("tree").locator('[data-key="n:50"] .eye');
  await eye.click();
  await visible(0);
  await eye.click();
  await visible(3);
});

for (const backend of ["default", "webgl"] as const) {
  test(`see-through elements are drawn faint, as the slider says, and a click goes through them (${backend})`, async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await openSample(page, "en", backend === "webgl" ? "?webgl" : "");
    const insp = page.getByTestId("inspector");
    // straight from the front one wall is behind the other
    await page.getByTestId("viewcube").locator('[data-face="front"] [data-kind="face"]').click();
    await expect.poll(() => faceOn(page, "front")).toBe(true);
    await settled(page);
    const box = await page.getByTestId("viewer").boundingBox();
    if (!box) throw new Error("no 3D view");
    const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const tree = page.getByTestId("tree");
    await tree.locator('[data-key="n:50:IfcWall"] .twisty').click();
    const wall = (n: number) => tree.getByTitle(`Wall ${n}`, { exact: true });
    /** A row's button: see-through, or solid again. */
    const press = async (row: Locator) => {
      await page.getByTestId("tool-transparency").click();
      await row.locator(".eye").click();
      await page.getByTestId("tool-structure").click();
    };
    const top = tree.locator('[aria-level="1"]').first();
    const wallRow = (n: number) => tree.locator(".tree-row", { has: page.getByTitle(`Wall ${n}`, { exact: true }) });
    await page.mouse.click(at.x, at.y);
    await expect(insp).toContainText(/Wall [12]/);
    const front = (await insp.innerText()).includes("Wall 1") ? 1 : 2;
    const back = 3 - front;
    await clearSelection(page);
    await page.mouse.move(0, 0);
    await steadySnap(page, "normal");

    // everything see-through but the wall behind: the click meets that one
    await press(top);
    await press(wallRow(back));
    await page.mouse.move(0, 0);
    await steadySnap(page, "faint");
    expect((await pixelDiff(page, "normal", "faint")).off).toBeGreaterThan(0.05);
    // the slider: the view follows it, and as it was it is as it was
    await page.getByTestId("tool-transparency").click();
    const slider = page.getByTestId("opacity");
    await expect(slider).toHaveValue("10");
    await slider.fill("50");
    await steadySnap(page, "less");
    expect((await pixelDiff(page, "faint", "less")).off).toBeGreaterThan(0.05);
    expect((await pixelDiff(page, "normal", "less")).off).toBeGreaterThan(0.05);
    // at the right end they are solid: drawn as before, and the click meets them
    await slider.focus();
    await page.keyboard.press("End");
    await expect(slider).toHaveValue("100");
    await steadySnap(page, "full");
    expect((await pixelDiff(page, "normal", "full")).off).toBeLessThan(0.002);
    await page.mouse.click(at.x, at.y);
    await expect(insp).toContainText(`Wall ${front}`);
    await clearSelection(page);
    await page.mouse.move(0, 0);
    await slider.focus();
    await page.keyboard.press("Home");
    await expect(slider).toHaveValue("10");
    await steadySnap(page, "same");
    expect((await pixelDiff(page, "faint", "same")).max).toBe(0);
    await page.getByTestId("tool-structure").click();
    await page.mouse.click(at.x, at.y);
    await expect(insp).toContainText(`Wall ${back}`);
    await page.mouse.move(0, 0);
    await steadySnap(page, "clicked");
    // the GPU drops the view: drawn again the same way
    await loseGpu(page);
    await expect
      .poll(async () => {
        await snap(page, "restored");
        return (await pixelDiff(page, "clicked", "restored")).off;
      })
      .toBeLessThan(0.002);

    // a selection changes nothing; the other wall solid instead
    await wall(front).click();
    await page.mouse.click(at.x, at.y);
    await expect(insp).toContainText(`Wall ${back}`);
    await press(top); // partly see-through: all of it
    await press(wallRow(front));
    await page.mouse.click(at.x, at.y);
    await expect(insp).toContainText(`Wall ${front}`);
    // show all: as it was
    await page.keyboard.press("Shift+H");
    await clearSelection(page);
    await page.mouse.move(0, 0);
    await steadySnap(page, "off");
    expect((await pixelDiff(page, "normal", "off")).off).toBeLessThan(0.002);

    // the selection's own button: the click goes through it, and done again it is solid
    await page.mouse.click(at.x, at.y);
    await expect(insp).toContainText(`Wall ${front}`);
    await page
      .getByTestId("sel-badge")
      .getByRole("button", { name: s("en", "view.seeThrough") })
      .click();
    await clearSelection(page);
    await page.mouse.move(0, 0);
    await steadySnap(page, "one");
    expect((await pixelDiff(page, "off", "one")).off).toBeGreaterThan(0.05);
    await page.mouse.click(at.x, at.y);
    await expect(insp).toContainText(`Wall ${back}`);
    await wall(front).click();
    await page
      .getByTestId("sel-badge")
      .getByRole("button", { name: s("en", "view.solid") })
      .click();
    await clearSelection(page);
    await page.mouse.move(0, 0);
    await steadySnap(page, "solid");
    expect((await pixelDiff(page, "off", "solid")).off).toBeLessThan(0.002);
    expect(errors).toEqual([]);
  });
}

test("how see-through is remembered", async ({ page }) => {
  await openSample(page);
  await page.getByTestId("tool-transparency").click();
  const slider = page.getByTestId("opacity");
  await slider.focus();
  await page.keyboard.press("ArrowRight");
  await expect(slider).toHaveValue("15");
  await expect(page.locator(".panel-slider output")).toHaveText("15%");
  // the app's keys work with the slider in focus
  await page.keyboard.press("[");
  await expect(slider).toHaveCount(0);
  await page.reload();
  await page.getByTestId("tool-transparency").click();
  await expect(slider).toHaveValue("15");
});

test("two quick clicks of a row's eye or fold leave the camera; a double click of its name brings it there", async ({
  page,
}) => {
  await openSample(page);
  await page.mouse.move(0, 0);
  await steadySnap(page, "before");
  const row = page.getByTestId("tree").locator('[data-key="n:50:IfcWall"]');
  await row.locator(".eye").dblclick(); // hidden and shown again
  await row.locator(".twisty").dblclick(); // opened and folded again
  await page.mouse.move(0, 0);
  await steadySnap(page, "after");
  expect((await pixelDiff(page, "before", "after")).off).toBeLessThan(0.002);
  await row.locator(".tree-label").dblclick();
  await page.mouse.move(0, 0);
  await steadySnap(page, "fitted");
  expect((await pixelDiff(page, "before", "fitted")).off).toBeGreaterThan(0.05);
});

test("the tree by model: each model by its file, its classes and elements, and its eye hides it", async ({ page }) => {
  await openSample(page);
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByTestId("add").click()]);
  await chooser.setFiles(SAMPLE);
  await expect(page.getByTestId("model-chip")).toHaveCount(2, { timeout: 30_000 });
  await page.getByTestId("mode-model").click();
  const tree = page.getByTestId("tree");
  // two files of the same name are two models
  const models = tree.locator('[aria-level="2"]', { hasText: "omv-sample.ifc" });
  await expect(models).toHaveCount(2);
  await expect(tree.locator('[aria-level="3"]', { hasText: "Walls" })).toHaveCount(2);
  const visible = (count: number) =>
    expect(page.getByTestId("visible-count")).toHaveText(s("en", "status.visible", { count }));
  await models.first().locator(".eye").click();
  await visible(3);
  await expect(page.getByTestId("hidden-badge")).toContainText("3 hidden");
  await models.first().locator(".eye").click();
  await visible(6); // the spaces stay off
  // the top row: every model
  const top = tree.locator('[aria-level="1"]');
  await expect(top.locator(".nm")).toHaveText([s("en", "tree.allModels")]);
  await top.locator(".eye").click();
  await visible(0);
  await top.locator(".eye").click();
  await visible(6);
  await tree.locator('[aria-level="3"]', { hasText: "Walls" }).last().locator(".twisty").click();
  await tree.getByRole("button", { name: "Wall 1" }).click();
  await expect(page.getByTestId("inspector")).toContainText(WALL_1);
});

for (const lang of ["en", "fi"] as const) {
  test(`[${lang}] the tree's groupings: icons with their names, those the model has nothing for dimmed`, async ({
    page,
  }) => {
    await openSample(page, lang);
    const modes = page.getByTestId("modes").getByRole("radio");
    const ids = ["spatial", "storey", "type", "material", "system", "layer", "model"];
    await expect(modes).toHaveCount(ids.length);
    for (const [i, id] of ids.entries()) await expect(modes.nth(i)).toHaveAccessibleName(s(lang, `tree.mode.${id}`));
    const mode = (id: string) => page.getByTestId(`mode-${id}`);
    const chosen = (id: string) =>
      expect(page.getByTestId("modes").locator(".on")).toHaveAttribute("data-testid", `mode-${id}`);
    const tree = page.getByTestId("tree");
    await chosen("spatial");
    await expect(tree.locator('[data-key="n:50"]')).toContainText(lang === "fi" ? "±0,00" : "±0.00");
    await expect(tree.locator('[data-key="n:52"]')).toContainText(lang === "fi" ? "+3,00" : "+3.00");

    // one click; the name and what it does next to the icon
    await mode("material").hover();
    await expect(mode("material").locator(".tip")).toBeVisible();
    await expect(mode("material").locator(".tip")).toContainText(s(lang, "tree.mode.materialHint"));
    await mode("material").click();
    await chosen("material");
    await expect(tree.locator('[aria-level="1"] .nm')).toHaveText(["Test project"]);
    await expect(tree.locator('[aria-level="2"] .nm')).toHaveText(["Betoni", s(lang, "tree.noMaterial")]);

    // the sample has no layers
    await expect(mode("layer")).toHaveAttribute("aria-disabled", "true");
    await expect(mode("layer")).toHaveAccessibleDescription(s(lang, "tree.off.layer"));

    // one model: nothing to group by model, the icon is in its place and tells why
    await expect(mode("model")).toHaveAttribute("aria-disabled", "true");
    await expect(mode("model")).toHaveAccessibleDescription(s(lang, "tree.off.model"));
    await mode("model").click({ force: true });
    await chosen("material");

    // the keyboard: one Tab stop, the arrows between the icons
    await page.mouse.move(700, 300);
    await mode("material").focus();
    await page.keyboard.press("ArrowLeft");
    await expect(mode("type")).toBeFocused();
    await expect(mode("type").locator(".tip")).toBeVisible();
    await page.keyboard.press("Enter");
    await chosen("type");
    await page.keyboard.press("Tab");
    await expect(page.getByTestId("tree-search")).toBeFocused();

    // all of them fit the narrowest panel
    await page.evaluate(() => {
      const left = document.querySelector<HTMLElement>(".side-left");
      if (left) left.style.width = "220px";
    });
    const box = async (sel: string) => (await page.locator(sel).first().boundingBox()) ?? { x: 0, width: 0 };
    const [panel, last] = [await box(".side-left"), await box('[data-testid="mode-model"]')];
    expect(panel.width).toBe(220);
    expect(last.x + last.width).toBeLessThan(panel.x + panel.width);
  });
}

for (const lang of ["en", "fi"] as const) {
  test(`[${lang}] layers: in the tree, in the properties and in the table`, async ({ page }) => {
    const word = { en: "Layers", fi: "Tasot" }[lang];
    await openSample(page, lang, "", LAYERS, 14);
    // an element is under each of its layers
    const tree = page.getByTestId("tree");
    await page.getByTestId("mode-layer").click();
    const layer = (name: string) => tree.locator('[aria-level="2"]', { has: page.getByText(name, { exact: true }) });
    await expect(layer("Seinät")).toHaveCount(1);
    for (const name of ["Seinät", "Eristeet"]) {
      await layer(name).locator(".nm").click();
      const count = name === "Seinät" ? 4 : 2;
      await expect(page.getByTestId("sel-badge")).toContainText(s(lang, "view.selected", { count }));
    }
    await expect(tree.locator('[aria-level="2"] .nm').last()).toHaveText(s(lang, "tree.noLayer"));

    // what it belongs to
    await page.getByTestId("tree-search").fill("wall 2");
    await tree.locator('[aria-level="4"] .nm').first().click();
    await expect(page.getByTestId("inspector")).toContainText(`${word}Eristeet / Seinät`);

    // the table: one group for an element on several layers
    await page.getByTestId("tab-elements").click();
    const table = page.getByTestId("table");
    const header = table.locator('[role="columnheader"][data-col="layers"]');
    await expect(header).toHaveCount(0);
    await page.getByTestId("grouping").click();
    const menu = page.getByTestId("group-menu");
    await menu.getByRole("button", { name: s(lang, "table.clear"), exact: true }).click();
    await page.keyboard.press("Escape");
    await page.getByTestId("columns").click();
    await page.getByTestId("columns-menu").getByLabel(word, { exact: true }).check();
    await page.keyboard.press("Escape");
    await header.click({ button: "right" });
    await page
      .getByTestId("header-menu")
      .getByRole("menuitem", { name: new RegExp(`${s(lang, "table.groupBy")}: ${word}`) })
      .click();
    await expect(page.getByTestId("grouping")).toContainText(word);
    await table.locator(".tr.grp", { hasText: "Eristeet / Seinät" }).click();
    await expect(page.getByTestId("sel-badge")).toContainText(s(lang, "view.selected", { count: 2 }));
  });
}

test("the tree's grouping is remembered, and one that cannot be used is by location", async ({ page }) => {
  const settings = { lang: "en", theme: "light", treeMode: "model", classesOpen: true };
  await page.goto("/");
  await page.evaluate((v) => localStorage.setItem("omv:settings", JSON.stringify(v)), settings);
  await page.reload();
  await page.locator('[data-testid="file-input"]').setInputFiles(SAMPLE);
  const on = page.getByTestId("modes").locator(".on");
  await expect(on).toHaveAttribute("data-testid", "mode-spatial", { timeout: 30_000 });
  await expect(page.getByTestId("tree").getByText("1. krs")).toBeVisible();
  // a second model: the grouping chosen earlier
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByTestId("add").click()]);
  await chooser.setFiles(SAMPLE);
  await expect(on).toHaveAttribute("data-testid", "mode-model", { timeout: 30_000 });
});

test("the tree's search: the rows that match with their parents, and they alone are selected and hidden", async ({
  page,
}) => {
  await openSample(page);
  const tree = page.getByTestId("tree");
  const field = page.getByTestId("tree-search");
  const rows = tree.locator(".tree-row .nm");
  const badge = page.getByTestId("sel-badge");
  const visible = (count: number) =>
    expect(page.getByTestId("visible-count")).toHaveText(s("en", "status.visible", { count }));
  const whole = ["Test project", "Site", "Building", "1. krs", "101", "Pipes", "Walls", "2. krs"];
  const found = [...whole.slice(0, 4), "Walls", "Wall 2"];
  await expect(rows).toHaveText(whole);
  // a fold of the user's own comes back after the search
  await tree.locator('[data-key="n:50:IfcWall"] .twisty').click();
  await expect(rows).toHaveCount(10);
  await field.fill("WALL 2");
  await expect(rows).toHaveText(found);

  // a click on a parent selects what is shown, and its eye hides it
  await tree.locator('[data-key="n:50:IfcWall"] .tree-label').click();
  await expect(badge).toContainText(s("en", "view.selected", { count: 1 }));
  await tree.locator('[data-key="n:50"] .eye').click();
  await visible(2);
  await tree.locator('[data-key="n:50"] .eye').click();
  await visible(3);

  // the cross: the whole tree as it was, and the group is not marked, for only one of its walls is selected
  await page.getByTestId("tree-search-clear").click();
  await expect(field).toHaveValue("");
  await expect(field).toBeFocused();
  await expect(rows).toHaveCount(10);
  await expect(tree.locator('[aria-selected="true"]')).toHaveText(["Wall 2"]);

  // by type, in another grouping; Esc clears it and leaves the selection
  await field.fill("us-200");
  await page.getByTestId("mode-storey").click();
  await expect(rows).toHaveText(["Test project", "1. krs", "Walls", "Wall 1", "Wall 2"]);
  // the top row stands for the hits
  await tree.locator('[data-key="all"] .eye').click();
  await visible(1);
  await tree.locator('[data-key="all"] .eye').click();
  await visible(3);
  await field.fill("nothing like it");
  await expect(rows).toHaveCount(0);
  await expect(page.getByTestId("tree-search")).toHaveValue("nothing like it");
  await expect(page.locator(".side-left").getByRole("status")).toHaveText(s("en", "table.noHits"));
  await field.press("Escape");
  await expect(field).toHaveValue("");
  await expect(rows).toHaveText(["Test project", "1. krs", "Pipes", "Spaces", "Walls"]);
  await expect(badge).toContainText(s("en", "view.selected", { count: 1 }));
});

test("the tree: a Shift range reaches over rows that are not in the page", async ({ page }) => {
  await openSample(page, "en", "", SYNTHETIC, 67);
  const tree = page.getByTestId("tree");
  const rows = tree.locator(".tree-row");
  const first = tree.locator(".tree-row", { hasText: "Space" }).first();
  const key = await first.getAttribute("data-key");
  // every group on the way opened: the list is long
  for (const cls of ["IfcPipeSegment", "IfcWall"])
    await tree.locator(".tree-row", { hasText: cls }).first().locator(".twisty").click();
  await first.locator(".tree-label").click();
  await tree.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await expect(tree.locator(`[data-key="${key}"]`)).toHaveCount(0);
  await rows
    .last()
    .locator(".tree-label")
    .click({ modifiers: ["Shift"] });
  // everything from the first storey's first room on: 67 elements, 6 rooms and the two storeys in between
  await expect(page.getByTestId("sel-badge")).toContainText(s("en", "view.selected", { count: 75 }));
});

test("the table: Ctrl adds and removes a row, Shift selects a range, of items, merged rows and groups", async ({
  page,
}) => {
  await openSample(page);
  await page.getByTestId("tab-elements").click();
  const table = page.getByTestId("table");
  const badge = page.getByTestId("sel-badge");
  const selected = table.locator('[role="row"][aria-selected="true"]');
  const group = (name: string) => table.locator(".tr.grp", { hasText: `Class: ${name}` });
  const merged = table.locator('[data-members="2"]');

  // groups
  await group("Pipes").click();
  await group("Walls").click({ modifiers: ["ControlOrMeta"] });
  await expect(badge).toContainText(s("en", "view.selected", { count: 3 }));
  await expect(group("Pipes")).toHaveAttribute("aria-selected", "true");
  await expect(group("Walls")).toHaveAttribute("aria-selected", "true");
  await group("Walls").click({ modifiers: ["ControlOrMeta"] });
  await expect(badge).toContainText(s("en", "view.selected", { count: 1 }));
  // one group left: the inspector shows its sums again
  await expect(page.getByTestId("inspector")).toContainText(s("en", "common.group"));

  // a range: from the pipes' group to the walls' merged row, every row of it
  await group("Pipes").click();
  await merged.click({ modifiers: ["Shift"] });
  await expect(badge).toContainText(s("en", "view.selected", { count: 3 }));
  await expect(selected).toHaveCount(6); // class › type › item, twice
  expect(await page.evaluate(() => String(getSelection()))).toBe("");

  // no grouping: an item row and a merged one
  await page.getByTestId("grouping").click();
  await page
    .getByTestId("group-menu")
    .getByRole("button", { name: s("en", "table.clear"), exact: true })
    .click();
  await page.keyboard.press("Escape");
  const pipe = table.locator(".tbody .tr:not([data-members])");
  await pipe.click();
  await expect(selected).toHaveCount(1);
  await merged.click({ modifiers: ["Shift"] });
  await expect(selected).toHaveCount(2);
  await expect(badge).toContainText(s("en", "view.selected", { count: 3 }));
  await pipe.click({ modifiers: ["ControlOrMeta"] });
  await expect(selected).toHaveCount(1);
  await expect(page.getByTestId("inspector")).toContainText(s("en", "inspector.ofIdentical", { count: 2 }));
  // a plain click: that one alone
  await pipe.click();
  await expect(badge).toContainText(s("en", "view.selected", { count: 1 }));
});

/** The view straight at Wall 1's front, the section tool on: the wall's middle is the view's. */
async function sectionAtWall(page: Page): Promise<{ x: number; y: number }> {
  const at = await focusWall(page);
  await page.getByTestId("viewcube").locator('[data-face="front"] [data-kind="face"]').click();
  await expect.poll(() => faceOn(page, "front")).toBe(true);
  await page.mouse.move(at.x, at.y);
  await settled(page);
  await page.getByTestId("tool-section").click();
  await expect(page.getByTestId("section-bar")).toContainText(s("en", "section.start"));
  return at;
}

/** The share of the 3D view the model is drawn on: what is darker than the (light) background. */
async function modelShare(page: Page): Promise<number> {
  await page.mouse.move(0, 0);
  const style = await page.addStyleTag({ content: ".viewbar, .section-overlay { display: none !important; }" });
  await steadySnap(page, "model");
  await style.evaluate((el) => (el as HTMLElement).remove());
  return page.evaluate(() => {
    const d = (window as unknown as { snaps: Record<string, Uint8ClampedArray> }).snaps.model;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] < 215) n++;
    return n / (d.length / 4);
  });
}

for (const backend of ["default", "webgl"] as const) {
  test(`the section: a face clicked cuts there, the cut moves, and a click goes to what is behind it (${backend})`, async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await openSample(page, "en", backend === "webgl" ? "?webgl" : "");
    const at = await sectionAtWall(page);
    const icon = page.getByTestId("tool-section");
    const handles = page.getByTestId("section-handle");
    const whole = await modelShare(page);
    // a click cuts: it does not select
    await page.mouse.click(at.x, at.y);
    await expect(handles).toHaveCount(1);
    await expect(page.getByTestId("section-bar")).toContainText(s("en", "section.move"));
    await expect(page.getByTestId("sel-badge")).toHaveCount(0);
    // the plane is at the wall's face: its cut surface is there, and it is the wall's
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("section-bar")).toHaveCount(0);
    await expectPicksWall(page, { x: at.x + 60, y: at.y });
    await clearSelection(page);
    // Ctrl and the wheel push it through the wall
    await icon.click();
    await page.mouse.move(at.x + 60, at.y);
    await page.keyboard.down("Control");
    for (let i = 0; i < 12; i++) await page.mouse.wheel(0, -100);
    await page.keyboard.up("Control");
    await page.keyboard.press("Escape");
    // the tool is left, the cut stays and the icon tells so
    await expect(handles).toBeHidden();
    await expect(icon).toHaveAttribute("aria-pressed", "true");
    await page.mouse.click(at.x + 60, at.y);
    await expect(page.getByTestId("inspector")).toContainText(WALL_2);
    await clearSelection(page);
    // nothing is hidden, nothing in the tables changed
    await expect(page.getByTestId("visible-count")).toHaveText(s("en", "status.visible", { count: 3 }));
    await page.getByTestId("tab-elements").click();
    await expect(page.getByTestId("table").locator('[data-members="2"]')).toHaveCount(1);

    // dragged back toward the viewer (seen end on: down), the wall is there again
    await icon.click();
    const h = await handles.locator("svg").boundingBox();
    if (!h) throw new Error("no handle");
    const from = { x: h.x + h.width / 2, y: h.y + h.height / 2 };
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x, from.y + 60, { steps: 6 });
    await page.mouse.move(from.x, from.y + 140, { steps: 6 });
    await page.mouse.up();
    await page.keyboard.press("Escape");
    await expectPicksWall(page, { x: at.x + 60, y: at.y });
    await clearSelection(page);

    // flipped, the wall goes away and so does all that is behind it
    await icon.click();
    await page.getByTestId("section-flip").click();
    expect(await modelShare(page)).toBeLessThan(whole / 10);
    await page.getByTestId("section-flip").click();
    expect(await modelShare(page)).toBeGreaterThan(whole / 2);
    // removed, the icon goes off with the tool
    await page.getByTestId("section-remove").click();
    await expect(handles).toHaveCount(0);
    await expect(icon).toHaveAttribute("aria-pressed", "true");
    await page.getByTestId("section-done").click();
    await expect(icon).toHaveAttribute("aria-pressed", "false");
    await expectPicksWall(page, at);
    expect(errors).toEqual([]);
  });
}

test("the section: cut at a storey, two planes, remove all, and show all removes the cut too", async ({ page }) => {
  await openSample(page);
  const at = await sectionAtWall(page);
  const handles = page.getByTestId("section-handle");
  const whole = await modelShare(page);
  await page.getByTestId("section-storey").click();
  await page.getByRole("menuitem", { name: "1. krs" }).click();
  await expect(handles).toHaveCount(1);
  // 1.2 m of three is left of the walls
  const low = await modelShare(page);
  expect(low / whole).toBeGreaterThan(0.3);
  expect(low / whole).toBeLessThan(0.65);
  // the same storey again moves the same plane
  await page.getByTestId("section-storey").click();
  await page.getByRole("menuitem", { name: "1. krs" }).click();
  await expect(handles).toHaveCount(1);
  await expect(page.getByTestId("section-remove-all")).toBeDisabled();
  // the middle of the wall, 1.5 m up, is gone: nothing there to cut along or to select
  await page.mouse.click(at.x + 60, at.y - 30);
  await expect(handles).toHaveCount(1);
  await page.keyboard.press("Escape");
  await page.mouse.click(at.x + 60, at.y - 30);
  await page.waitForTimeout(200);
  await expect(page.getByTestId("sel-badge")).toHaveCount(0);
  // another plane at the wall's face; removed together
  await page.getByTestId("tool-section").click();
  await page.mouse.click(at.x + 60, at.y + 60);
  await expect(handles).toHaveCount(2);
  await page.getByTestId("section-remove-all").click();
  await expect(handles).toHaveCount(0);
  expect(await modelShare(page)).toBeCloseTo(whole, 2);
  // Shift+H: all shown, uncut; the tool stays
  await page.getByTestId("section-storey").click();
  await page.getByRole("menuitem", { name: "1. krs" }).click();
  await expect(handles).toHaveCount(1);
  await page.keyboard.press("Shift+H");
  await expect(handles).toHaveCount(0);
  expect(await modelShare(page)).toBeCloseTo(whole, 2);
  // a model added is cut too (the same one again, in the same place), and the cut outlives one of them
  await page.getByTestId("section-storey").click();
  await page.getByRole("menuitem", { name: "1. krs" }).click();
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByTestId("add").click()]);
  await chooser.setFiles(SAMPLE);
  await expect(page.getByTestId("model-chip")).toHaveCount(2, { timeout: 30_000 });
  await page.getByTestId("viewcube").locator('[data-face="front"] [data-kind="face"]').click();
  const both = await modelShare(page);
  await page.getByTestId("model-close").first().click();
  await expect(page.getByTestId("model-chip")).toHaveCount(1);
  await expect(handles).toHaveCount(1);
  expect(await modelShare(page)).toBeCloseTo(both, 2);
  await page.getByTestId("section-remove").click();
  expect(await modelShare(page)).toBeGreaterThan(both * 1.5);
  // closing the last model ends it all
  await page.getByTestId("model-close").click();
  await expect(page.getByTestId("section-bar")).toHaveCount(0);
  await expect(page.getByTestId("tool-section")).toBeDisabled();
});

for (const backend of ["default", "webgl"] as const) {
  test(`measuring: two corners clicked tell the distance, and the tool leaves nothing behind (${backend})`, async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await openSample(page, "en", backend === "webgl" ? "?webgl" : "");
    const { at, l, r, top, bottom } = await measureWall(page);
    const text = page.getByTestId("measure-text");
    const preview = page.getByTestId("measure-preview");
    const points = page.getByTestId("measure-point").filter({ visible: true });
    await expect(text).toHaveText(s("en", "measure.first"));
    await page.mouse.move(l, top);
    await expect(preview).toHaveAttribute("data-on", "corner");
    await page.mouse.click(l, top);
    await expect(text).toHaveText(s("en", "measure.second"));
    await expect(points).toHaveCount(1);
    await page.mouse.move(r, bottom);
    await expect(preview).toHaveAttribute("data-on", "corner");
    await page.mouse.click(r, bottom);
    await expect(points).toHaveCount(2);
    await expect(text).toHaveText("5.831\u00a0mhorizontal 5.000\u00a0m · vertical 3.000\u00a0m");
    // the line goes from the one to the other
    const line = await page.locator(".measure-overlay path").boundingBox();
    expect(Math.abs((line?.width ?? 0) - (r - l))).toBeLessThan(20);
    // a click measures: it does not select
    await expect(page.getByTestId("sel-badge")).toHaveCount(0);
    // the third click begins anew
    await page.mouse.click(l, bottom);
    await expect(points).toHaveCount(1);
    await page.mouse.click(r, bottom);
    await expect(text).toContainText("5.000\u00a0m");
    await page.getByTestId("measure-remove").click();
    await expect(points).toHaveCount(0);
    await expect(text).toHaveText(s("en", "measure.first"));
    // the other tool takes over; Esc leaves
    await page.mouse.click(l, top);
    await page.getByTestId("tool-section").click();
    await expect(page.getByTestId("measure-bar")).toHaveCount(0);
    await expect(points).toHaveCount(0);
    await page.getByTestId("tool-measure").click();
    await expect(page.getByTestId("section-bar")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("measure-bar")).toHaveCount(0);
    await expectPicksWall(page, at);
    expect(errors).toEqual([]);
  });

  test(`measuring: a point is dragged to another place (${backend})`, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await openSample(page, "en", backend === "webgl" ? "?webgl" : "");
    const { at, l, r, top, bottom } = await measureWall(page);
    const text = page.getByTestId("measure-text");
    const preview = page.getByTestId("measure-preview");
    const view = page.getByTestId("viewer");
    const points = page.getByTestId("measure-point").filter({ visible: true });
    const first = page.getByTestId("measure-point").first();
    const middle = async () => {
      const b = await first.boundingBox();
      return { x: (b?.x ?? 0) + (b?.width ?? 0) / 2, y: (b?.y ?? 0) + (b?.height ?? 0) / 2 };
    };
    const drag = async (from: { x: number; y: number }, to: { x: number; y: number }) => {
      await page.mouse.move(from.x, from.y);
      await expect(view).toHaveAttribute("data-grab", "grab");
      await page.mouse.down();
      await page.mouse.move(to.x, to.y, { steps: 5 });
    };
    // the first point alone: from the middle to a corner
    await page.mouse.click(at.x, at.y);
    await expect(points).toHaveCount(1);
    await drag(at, { x: l, y: top });
    await expect(view).toHaveAttribute("data-grab", "grabbing");
    await expect(preview).toHaveAttribute("data-on", "corner");
    await page.mouse.up();
    await expect(points).toHaveCount(1);
    await expect(text).toHaveText(s("en", "measure.second"));
    const corner = await middle();
    // the second one a little off its corner
    const off = { x: r - 40, y: bottom - 40 };
    await page.mouse.click(off.x, off.y);
    await expect(points).toHaveCount(2);
    // a press without moving; the mark of a click is not in the way
    await page.mouse.move(off.x + 8, off.y);
    await expect(preview).toBeHidden();
    const before = await text.textContent();
    await page.mouse.click(off.x + 8, off.y);
    await page.mouse.click(off.x + 8, off.y);
    await expect(points).toHaveCount(2);
    await expect(text).toHaveText(before ?? "");
    // to its corner: the distance follows already on the way
    await drag(off, { x: r, y: bottom });
    await expect(preview).toHaveAttribute("data-on", "corner");
    const right = "5.831\u00a0mhorizontal 5.000\u00a0m · vertical 3.000\u00a0m";
    await expect(text).toHaveText(right);
    // let go over nothing: it stays
    await page.mouse.move(r + 60, bottom - 60);
    await page.waitForTimeout(100);
    await page.mouse.up();
    await page.waitForTimeout(100);
    await expect(points).toHaveCount(2);
    await expect(text).toHaveText(right);
    await drag({ x: r, y: bottom }, at);
    await expect(text).not.toHaveText(right);
    await page.mouse.move(r, bottom);
    await page.mouse.up();
    await expect(text).toHaveText(right);
    // Esc: it goes back, and the tool stays
    await drag({ x: r, y: bottom }, at);
    await expect(text).not.toHaveText(right);
    await page.keyboard.press("Escape");
    await expect(text).toHaveText(right);
    await page.mouse.move(at.x + 20, at.y);
    await page.mouse.up();
    await expect(text).toHaveText(right);
    await expect(points).toHaveCount(2);
    // a finger
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", p?: { x: number; y: number }) =>
      cdp.send("Input.dispatchTouchEvent", { type, touchPoints: p ? [p] : [] });
    await touch("touchStart", { x: r - 6, y: bottom - 6 });
    await touch("touchMove", at);
    await touch("touchMove", { x: r, y: top });
    await touch("touchEnd");
    await expect(text).toHaveText("5.000\u00a0mhorizontal 5.000\u00a0m · vertical 0.000\u00a0m");
    // none of it turned the camera or selected
    const now = await middle();
    expect(Math.hypot(now.x - corner.x, now.y - corner.y)).toBeLessThan(1);
    await expect(page.getByTestId("sel-badge")).toHaveCount(0);
    // the right button pans and the wheel zooms over a dot, as elsewhere
    await page.mouse.move(corner.x, corner.y);
    await page.mouse.down({ button: "right" });
    await page.mouse.move(corner.x + 60, corner.y, { steps: 4 });
    await page.mouse.up({ button: "right" });
    await expect.poll(async () => (await middle()).x - corner.x).toBeGreaterThan(40);
    const long = async () => (await page.locator(".measure-overlay path").boundingBox())?.width ?? 0;
    const was = await long();
    const on = await middle();
    await page.mouse.move(on.x, on.y);
    await page.mouse.wheel(0, 300);
    await expect.poll(long).toBeLessThan(was * 0.9);
    await expect(text).toContainText("5.000\u00a0m");
    expect(errors).toEqual([]);
  });
}

test("selects an element by clicking it in 3D", async ({ page }) => {
  await openSample(page);
  await pickWallInView(page);
});

test("opens and picks without WebGPU (WebGL 2), offline", async ({ page, baseURL }) => {
  const foreign = foreignRequests(page, new URL(baseURL as string).origin);
  // a browser without WebGPU: three.js falls back to WebGL 2
  await page.addInitScript(() => {
    // biome-ignore lint/suspicious/noExplicitAny: removing the API for the test
    delete (Navigator.prototype as any).gpu;
  });
  await openSample(page);
  await expect(page.getByTestId("viewer")).toHaveAttribute("data-backend", "webgl2");
  await pickWallInView(page);
  expect(foreign).toEqual([]);
});

test("opens several models together, each can be closed", async ({ page }) => {
  await openSample(page);
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByTestId("add").click()]);
  await chooser.setFiles(SAMPLE);
  await expect(page.getByTestId("model-chip")).toHaveCount(2, { timeout: 30_000 });
  // the same parts in the same place: counted once
  await expect(page.getByTestId("status")).toContainText(s("en", "status.elements", { count: 3 }));
  // the visible count is of every open model
  await expect(page.getByTestId("visible-count")).toHaveText(s("en", "status.visible", { count: 6 }));
  // the tree: one top node per model, named after its file
  const tree = page.getByTestId("tree");
  await expect(tree.getByRole("button", { name: /^omv-sample\.ifc/ })).toHaveCount(2);
  // a row stands for the part in both models
  await page.getByTestId("tab-elements").click();
  const walls = page.getByTestId("table").locator('[data-members="2"]');
  await expect(walls).toHaveCount(1);
  await walls.click();
  await expect(page.getByTestId("selected-count")).toHaveText(s("en", "view.selected", { count: 4 }));
  await page.getByTestId("model-close").first().click();
  await expect(page.getByTestId("model-chip")).toHaveCount(1);
  await expect(page.getByTestId("status")).toContainText(s("en", "status.elements", { count: 3 }));
  await expect(page.getByTestId("visible-count")).toHaveText(s("en", "status.visible", { count: 3 }));
  await page.getByTestId("model-close").click();
  await expect(page.getByTestId("model-chip")).toHaveCount(0);
  await expect(page.getByTestId("fileinfo")).toContainText(s("en", "top.noModel"));
});

for (const lang of ["en", "fi"] as const) {
  test(`the notes about the count: a button only when there are any, a line each (${lang})`, async ({ page }) => {
    await openSample(page, lang);
    const button = page.getByTestId("notes");
    const dialog = page.getByTestId("notes-dialog");
    const lines = dialog.getByRole("listitem");
    await expect(button).toHaveCount(0);
    await page.locator('[data-testid="file-input"]').setInputFiles(COPIES_A);
    await expect(button).toHaveText("3", { timeout: 30_000 });
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByTestId("add").click()]);
    await chooser.setFiles(COPIES_B);
    await expect(button).toHaveText("5", { timeout: 30_000 });
    await expect(page.getByTestId("status")).toContainText(s(lang, "status.elements", { count: 20 }));
    // not by itself
    await expect(dialog).toHaveCount(0);
    await button.click();
    const note = (kind: string, count: number) => s(lang, `notes.${kind}`, { count });
    const show = s(lang, "notes.show");
    await expect(lines).toHaveText([
      `${note("models", 6)} ${note("differ", 2)}${show}`,
      `${note("model", 1)}${show}`,
      `${note("apart", 6)}${show}`,
      `${note("unsure", 4)}${show}`,
      `${note("wholes", 1)}${show}`,
    ]);
    // Show: its parts are selected, the dialog closes
    await lines.first().getByRole("button", { name: show }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId("selected-count")).toHaveText(s(lang, "view.selected", { count: 12 }));
    await button.click();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    // a model closed: counted again
    await page.getByTestId("model-close").last().click();
    await expect(button).toHaveText("3");
    await page.getByTestId("model-close").click();
    await expect(button).toHaveCount(0);
  });
}

test("About names the license and the source", async ({ page }) => {
  await openSample(page);
  await page.getByTestId("settings").click();
  await page.getByTestId("about-open").click();
  await expect(page.getByTestId("about")).toContainText("MPL-2.0");
  const author = page.getByTestId("author");
  await expect(author).toHaveAttribute("href", /linkedin\.com\/in\/kerkko-niemi/);
  await expect(author).toHaveAttribute("rel", /noopener/);
  const byline = page.getByTestId("byline");
  await expect(byline).toHaveAttribute("href", "https://github.com/OrigoLabra");
  await expect(byline).toHaveAttribute("rel", /noopener/);
});

test("the size notice: above the threshold the user is told and decides, there is no hard limit", async ({ page }) => {
  // the sample (5.6 kB) is above a 1 kB notice threshold
  await page.goto("/?noticeMB=0.001");
  await page.evaluate(() => localStorage.setItem("omv:settings", JSON.stringify({ lang: "en", theme: "light" })));
  await page.reload();
  const input = page.locator('[data-testid="file-input"]');
  const dialog = page.getByTestId("too-large");
  await input.setInputFiles(SAMPLE);
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(s("en", "large.title"));
  // Escape cancels: nothing opens
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId("progress")).toBeHidden();
  await expect(page.getByTestId("status")).not.toContainText(s("en", "status.elements", { count: 3 }));
  // Open is the default answer and always possible
  await input.setInputFiles(SAMPLE);
  await expect(page.getByTestId("open-anyway")).toBeFocused();
  await page.getByTestId("open-anyway").click();
  await expect(page.getByTestId("status")).toContainText(s("en", "status.elements", { count: 3 }), { timeout: 30_000 });
});

test("next to open models: above the threshold the user opens next to them, replaces them or cancels", async ({
  page,
}) => {
  // the sample (5.6 kB) alone is below an 8 kB threshold, two of them are above it
  await page.goto("/?noticeMB=0.008");
  await page.evaluate(() => localStorage.setItem("omv:settings", JSON.stringify({ lang: "en", theme: "light" })));
  await page.reload();
  await page.locator('[data-testid="file-input"]').setInputFiles(SAMPLE);
  await expect(page.getByTestId("model-chip")).toHaveCount(1, { timeout: 30_000 });
  const dialog = page.getByTestId("too-large");
  await expect(dialog).toBeHidden();
  const add = async () => {
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByTestId("add").click()]);
    await chooser.setFiles(SAMPLE);
    await expect(dialog).toBeVisible();
  };
  // next to them (the default answer)
  await add();
  await expect(dialog).toContainText(s("en", "large.add"));
  await expect(dialog).toContainText(s("en", "large.replace"));
  await expect(page.getByTestId("open-anyway")).toBeFocused();
  await page.getByTestId("open-anyway").click();
  await expect(page.getByTestId("model-chip")).toHaveCount(2, { timeout: 30_000 });
  // cancel: nothing changes
  await add();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId("model-chip")).toHaveCount(2);
  // in place of them
  await add();
  await page.getByTestId("open-replace").click();
  await expect(page.getByTestId("model-chip")).toHaveCount(1, { timeout: 30_000 });
  await expect(page.getByTestId("status")).toContainText(s("en", "status.elements", { count: 3 }));
});

test("the warning threshold is a setting in the settings menu, remembered", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => localStorage.setItem("omv:settings", JSON.stringify({ lang: "en", theme: "light" })));
  await page.reload();
  await page.getByTestId("settings").click();
  const notice = page.getByTestId("notice-mb");
  await expect(notice).toHaveValue("300");
  // the native engine's setting is only in the desktop app
  await expect(page.getByTestId("native-mb")).toHaveCount(0);
  await notice.fill("120");
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => localStorage.getItem("omv:settings")?.includes('"noticeMB":120'));
  await page.reload();
  await page.getByTestId("settings").click();
  await expect(page.getByTestId("notice-mb")).toHaveValue("120");
});

test("a property figure is a value until the user sums it; the choice is remembered on the device", async ({
  page,
}) => {
  const KEY = "p:Pset_WallTypeData|ThermalTransmittance";
  await openSample(page);
  await page.getByTestId("tab-elements").click();
  const table = page.getByTestId("table");
  await page.getByTestId("columns").click();
  const cm = page.getByTestId("columns-menu");
  await cm.getByRole("searchbox").fill("ThermalTransmittance");
  await cm.locator(`input[data-prop="${KEY}"]`).check();
  await page.keyboard.press("Escape");
  const head = table.locator(`[role="columnheader"][data-col="${KEY}"]`);
  await expect(head).toBeVisible();

  // a value: the walls' group shows the 0.17 they share, the total (a pipe without one) nothing; it can be grouped by
  const menuOf = async () => {
    await head.click({ button: "right" });
    return page.getByTestId("header-menu");
  };
  let hm = await menuOf();
  await expect(hm.getByTestId("agg-value")).toHaveAttribute("aria-checked", "true");
  await expect(hm.getByTestId("agg-value")).toHaveText("Value");
  await expect(hm.getByRole("menuitem", { name: /Group by: ThermalTransmittance/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(table.locator(".tr.grp", { hasText: "Class: Walls" })).toContainText("0.17");
  await expect(table.locator(".tfoot")).not.toContainText("0.17");
  await expect(head.getByTestId("agg-mark")).toHaveCount(0);
  // grouped by it
  const first = table.locator('[role="columnheader"]').first();
  hm = await menuOf();
  await hm.getByRole("menuitem", { name: /Group by: ThermalTransmittance/ }).click();
  await expect(first).toContainText("ThermalTransmittance");
  await expect(head).toHaveCount(0); // its header is the grouped first column's now
  await first.click({ button: "right" });
  hm = page.getByTestId("header-menu");
  await expect(hm.getByTestId("agg-sum-grouped")).toContainText("Sum, ungrouped: ThermalTransmittance");
  await hm.getByTestId("agg-sum-grouped").click();

  // summed: it leaves the grouping at once, its header says Σ, and the two walls' 0.17 add up in their group and in
  // the total; the CSV has the same total
  await expect(first).not.toContainText("ThermalTransmittance");
  await expect(head.getByTestId("agg-mark")).toHaveText("Σ");
  await expect(table.locator(".tfoot")).toContainText("0.34");
  await expect(table.locator(".tr.grp", { hasText: "Class: Walls" })).toContainText("0.34");
  const csv = readFileSync(await (await exportAs(page, "csv")).path(), "utf8").split("\r\n");
  const at = csv[0].split(",").findIndex((h) => h.includes("ThermalTransmittance"));
  expect(csv.at(-1)?.split(",")[at]).toBe("0.34");
  hm = await menuOf();
  await expect(hm.getByRole("menuitem", { name: /Group by: ThermalTransmittance/ })).toHaveCount(0);
  await page.keyboard.press("Escape");

  // remembered on the device, by set and property name in a versioned form: the next time the property is summed
  const kept = await page.evaluate(() => JSON.parse(localStorage.getItem("omv:aggregate") ?? "null"));
  expect(kept).toEqual({
    version: 1,
    columns: [{ set: "Pset_WallTypeData", property: "ThermalTransmittance", as: "sum" }],
  });
  await page.reload();
  await page.locator('[data-testid="file-input"]').setInputFiles(SAMPLE);
  await page.getByTestId("tab-elements").click();
  await expect(table.locator(".tfoot")).toContainText("0.34");

  // and a value again: the group shows the shared value, the total nothing, groupable
  hm = await menuOf();
  await hm.getByTestId("agg-value").click();
  await expect(table.locator(".tr.grp", { hasText: "Class: Walls" })).toContainText("0.17");
  await expect(table.locator(".tfoot")).not.toContainText(/0\.(17|34)/);
  await expect(head.getByTestId("agg-mark")).toHaveCount(0);
  await expect(first).not.toContainText("ThermalTransmittance"); // not grouped by it again on its own
  hm = await menuOf();
  await expect(hm.getByRole("menuitem", { name: /Group by: ThermalTransmittance/ })).toBeVisible();
  await page.keyboard.press("Escape");
});

test("a column filter narrows the table, its sums, the visible count and the export, and comes off", async ({
  page,
}) => {
  await openSample(page);
  await page.getByTestId("tab-elements").click();
  const table = page.getByTestId("table");
  const total = table.getByTestId("table-total");
  await expect(total).toHaveText("3");
  const head = (col: string) => table.locator(`[role="columnheader"][data-col="${col}"]`);
  const filterOf = async (col: string) => {
    await head(col).click({ button: "right" });
    await page.getByTestId("header-menu").getByTestId("filter-open").click();
    return page.getByTestId("filter-panel");
  };

  // a value from the list, with its row count: only the pipe is left, in the sums, the total and the visible count
  let fp = await filterOf("systemType");
  const value = fp.locator('input[data-value="Käyttövesi"]');
  await expect(fp.locator(".option-row", { has: page.locator('input[data-value="Käyttövesi"]') })).toContainText("1");
  await value.check();
  await expect(fp.getByTestId("filter-rows")).toHaveText("1 row shown");
  await page.keyboard.press("Escape");
  await expect(total).toHaveText("1");
  await expect(table.locator(".tfoot")).toContainText("/ 3");
  await expect(table.locator(".tfoot")).toContainText("2.0");
  await expect(table.getByTestId("table-visible")).toHaveText("1 element visible");
  await expect(head("systemType").getByTestId("filter-mark")).toBeVisible();
  await expect(page.getByTestId("filter-bar")).toContainText("1 filter");
  await expect(table.locator(".tr.grp", { hasText: "Class: Walls" })).toHaveCount(0);
  const csv = readFileSync(await (await exportAs(page, "csv")).path(), "utf8").split("\r\n");
  expect(csv).toHaveLength(3); // the heading, the pipe, the total
  expect(csv.at(-1)?.startsWith("Total (1)")).toBe(true);

  // a summed figure by its range: with the value filter nothing is left; alone, the two walls
  fp = await filterOf("length");
  await fp.getByTestId("filter-min").fill("3");
  await fp.getByTestId("filter-min").press("Enter");
  await page.keyboard.press("Escape");
  await expect(total).toHaveText("0");
  await expect(page.getByTestId("filter-bar")).toContainText("2 filters");
  await head("systemType").getByTestId("filter-mark").click();
  await page.getByTestId("filter-panel").getByTestId("filter-clear").click();
  await page.keyboard.press("Escape");
  await expect(total).toHaveText("2");
  await expect(table.locator(".tfoot")).toContainText("10.0");
  await expect(head("systemType").getByTestId("filter-mark")).toHaveCount(0);

  // the filtered rows selected: the existing selection, for the 3D view's own commands
  await page.getByTestId("filter-select").click();
  await expect(table.locator(".tr.selected")).toHaveCount(1); // the walls' merged row

  // off: every row again, nothing of it kept on the device
  await page.getByTestId("filter-clear-all").click();
  await expect(total).toHaveText("3");
  await expect(page.getByTestId("filter-bar")).toHaveCount(0);
  await expect(table.getByTestId("table-visible")).toHaveText("3 elements visible");
  const kept = await page.evaluate(() => JSON.stringify({ ...localStorage }));
  expect(kept).not.toContain("Käyttövesi");
});

for (const lang of ["en", "fi"] as const) {
  test(`[${lang}] the table of all, the visible or the selected elements, and its exports`, async ({ page }) => {
    const T = TAKEOFF[lang];
    await openSample(page, lang);
    await page.getByTestId("tab-elements").click();
    const table = page.getByTestId("table");
    const total = table.getByTestId("table-total");
    const tab = page.getByTestId("tab-elements").locator(".count");
    const tree = page.getByTestId("tree");
    const group = (name: string) => table.locator(".tr.grp", { hasText: `${T.cls}: ${name}` });
    const empty = (why: string) => expect(table.locator(".empty-row")).toHaveText(s(lang, `table.empty.${why}`));
    const scope = (id: "all" | "visible" | "selected") => page.getByTestId(`scope-${id}`);
    const csv = async () => readFileSync(await (await exportAs(page, "csv")).path(), "utf8").split("\r\n");
    for (const id of ["all", "visible", "selected"] as const)
      await expect(scope(id)).toHaveText(s(lang, `table.scope.${id}`));
    await expect(scope("all")).toHaveAttribute("aria-pressed", "true");

    // hidden in 3D: all of them are still in the table, until it is made of the visible ones
    await tree.getByRole("button", { name: new RegExp(`^${T.pipes}`) }).click();
    await page.keyboard.press("h");
    await expect(page.getByTestId("hidden-badge")).toBeVisible();
    await expect(total).toHaveText("3");
    await scope("visible").click();
    await expect(scope("visible")).toHaveAttribute("aria-pressed", "true");
    await expect(total).toHaveText("2");
    await expect(tab).toHaveText("2");
    await expect(table.locator(".tfoot")).toContainText("/ 3");
    await expect(table.locator(".tfoot")).toContainText(T.dec === "20.0" ? "10.0" : "10,0");
    await expect(group(T.pipes)).toHaveCount(0);
    // the files are the table as shown
    const rows = await csv();
    expect(rows).toHaveLength(3); // the heading, the walls' merged row, the total
    expect(rows.at(-1)?.startsWith(`${T.total} (2)`)).toBe(true);
    const book = unzipSync(readFileSync(await (await exportAs(page, "xlsx")).path()));
    const sheet = strFromU8(book["xl/worksheets/sheet1.xml"]);
    expect(sheet).toContain(`${T.total} (2)`);
    expect(sheet).not.toContain(T.pipes);
    // show all: the table follows
    await page.keyboard.press("Shift+H");
    await expect(total).toHaveText("3");
    // the spaces are off in 3D: no rooms, and why; on: there they are
    await page.getByTestId("tab-rooms").click();
    await empty("spaces");
    await expect(table.locator(".empty-row")).toBeInViewport();
    const [row, foot] = [await table.locator(".empty-row").boundingBox(), await table.locator(".tfoot").boundingBox()];
    expect((row?.y ?? 0) + (row?.height ?? 0)).toBeLessThanOrEqual((foot?.y ?? 0) + 1); // not under the total
    await page.getByTestId("tab-elements").click();

    // the selected ones: none, and why; then those picked in the tree
    await scope("selected").click();
    await page.keyboard.press("Escape");
    await empty("selection");
    await expect(total).toHaveText("0");
    await tree.getByRole("button", { name: new RegExp(`^${T.walls}`) }).click();
    await expect(total).toHaveText("2");
    await tree.getByRole("button", { name: new RegExp(`^${T.pipes}`) }).click({ modifiers: ["ControlOrMeta"] });
    await expect(total).toHaveText("3");
    // a click on a row selects it, and the others stay in the table
    await group(T.pipes).click();
    await expect(page.getByTestId("selected-count")).toHaveText(s(lang, "view.selected", { count: 1 }));
    await expect(group(T.pipes)).toHaveAttribute("aria-selected", "true");
    await expect(group(T.walls)).toHaveAttribute("aria-selected", "false");
    await expect(total).toHaveText("3");
    // the switch once more: only what is selected now
    await scope("selected").click();
    await expect(total).toHaveText("1");
    await expect(group(T.walls)).toHaveCount(0);
    expect((await csv()).at(-1)?.startsWith(`${T.total} (1)`)).toBe(true);

    // back to all; not kept on the device
    await scope("all").click();
    await expect(total).toHaveText("3");
    await scope("visible").click();
    await page.reload();
    await page.locator('[data-testid="file-input"]').setInputFiles(SAMPLE);
    await expect(scope("all")).toHaveAttribute("aria-pressed", "true");
  });
}
