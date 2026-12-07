/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The properties panel of one element: its views, the search, copying, and the sets open and closed, remembered from
// element to element and over a reload. On test-models/omv-index-features.ifc: a door in a wall's opening.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";

const SAMPLE = fileURLToPath(new URL("../../../test-models/omv-sample.ifc", import.meta.url));
const MODEL = fileURLToPath(new URL("../../../test-models/omv-index-features.ifc", import.meta.url));
/** The elements by what selects them: the class group in the tree, opened, then the name. */
const DOOR = ["n:52:IfcDoor", "Ovi"] as const;
const WALL = ["n:52:IfcWall", "Seinä 1"] as const;
const BEAM = ["n:52:IfcBeam", "Palkki"] as const;

async function open(
  page: Page,
  settings: object | null = { lang: "en", theme: "light", data: false },
  file: string = MODEL,
) {
  if (settings) {
    await page.goto("/");
    await page.evaluate((s) => localStorage.setItem("omv:settings", JSON.stringify(s)), settings);
  }
  await page.reload();
  await page.getByTestId("file-input").setInputFiles(file);
  await expect(page.getByTestId("status")).toContainText(file === MODEL ? "14" : "3 elements", { timeout: 30_000 });
  await expect(page.getByTestId("progress")).toBeHidden();
  if (file !== MODEL) return;
  const tree = page.getByTestId("tree");
  for (const [group] of [DOOR, WALL, BEAM]) await tree.locator(`[data-key="${group}"] .twisty`).click();
}

async function select(page: Page, [, name]: readonly [string, string]) {
  await page.getByTestId("tree").getByRole("button", { name, exact: true }).click();
  await expect(page.getByTestId("inspector").locator(".insp-title").first()).toHaveText(name);
}

const insp = (page: Page) => page.getByTestId("inspector");
const search = (page: Page) => page.getByTestId("prop-search");
const VIEWS = ["info", "quantities", "properties"] as const;
const view = (page: Page, v: (typeof VIEWS)[number]) => page.getByTestId(`view-${v}`);
/** The element's own set of a name, or one of its host's. */
const set = (page: Page, name: string, host = false) =>
  insp(page)
    .locator(host ? ".insp-host > .set" : ":scope > .set")
    .filter({ has: page.locator(".set-name", { hasText: new RegExp(`^${name}$`) }) });
/** The properties shown, by name. */
const names = (page: Page) => insp(page).locator(".prop dt");

test("three views of an element: what it is, its quantities and its properties", async ({ page }) => {
  await open(page);
  await select(page, DOOR);
  // at first what it is, where it is and what it belongs to
  await expect(view(page, "info")).toHaveAttribute("aria-checked", "true");
  await expect(insp(page).locator(":scope > .set .set-name")).toHaveText(["Basics", "Location", "Belongs to"]);
  await expect(set(page, "Location").locator("dt")).toHaveText(["Model", "Site", "Building", "Storey"]);
  await expect(set(page, "Location").locator("dd").first()).toHaveText("omv-index-features.ifc");
  await expect(set(page, "Belongs to").locator("dt")).toHaveText(["Material", "Classification · Talo 2000"]);
  await expect(insp(page)).not.toContainText("Pset_DoorCommon");
  await view(page, "properties").click();
  await expect(set(page, "Pset_DoorCommon").locator(".tag")).toHaveText("type");
  await expect(set(page, "Mitat", true)).toBeVisible();
  await expect(insp(page)).not.toContainText("GlobalId");

  // the view stays for the next element; one it has nothing for stays in its place, dimmed, and says so
  await select(page, BEAM);
  await expect(view(page, "properties")).toHaveAttribute("aria-checked", "true");
  await expect(view(page, "properties")).toHaveClass(/dim/);
  await expect(insp(page).getByRole("status")).toHaveText("This element has no property sets.");
  await expect(view(page, "quantities")).not.toHaveClass(/dim/);
  await view(page, "quantities").click();
  await expect(set(page, "Quantities")).toContainText("GrossArea");
  await select(page, WALL);
  await expect(insp(page).getByRole("status")).toHaveText("This element has no quantities.");
  await expect(view(page, "quantities")).toHaveClass(/dim/);
  await expect(page.getByTestId("views").getByRole("radio")).toHaveCount(3);
  // pointing at it tells the same
  await view(page, "quantities").hover();
  await expect(view(page, "quantities").locator(".tip")).toHaveText("This element has no quantities.");

  // and over a reload
  await open(page, null);
  await select(page, BEAM);
  await expect(view(page, "quantities")).toHaveAttribute("aria-checked", "true");
  await expect(set(page, "Quantities")).toContainText("GrossArea");
});

test("a search looks in all the views; choosing a view ends it", async ({ page }) => {
  await open(page);
  await select(page, BEAM);
  await search(page).fill("a");
  await expect(insp(page).locator(".set-name")).toHaveText(["Basics", "Location", "Belongs to", "Quantities"]);
  for (const v of VIEWS) await expect(view(page, v)).toHaveAttribute("aria-checked", "false");
  await view(page, "quantities").click();
  await expect(search(page)).toHaveValue("");
  await expect(insp(page).locator(".set-name")).toHaveText(["Quantities"]);
});

test("the views fit the narrowest panel", async ({ page }) => {
  for (const lang of ["fi", "en"]) {
    await open(page, { lang, langSet: true, theme: "light", data: false, rightW: 220 });
    await select(page, DOOR);
    for (const v of VIEWS) {
      expect(await view(page, v).evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      const span = view(page, v).locator(".nm");
      expect(await span.evaluate((el) => el.getClientRects().length)).toBe(1); // on one line
    }
    // nothing wider than the panel
    for (const part of [".side-right .panel-search", ".side-right .panel-switch", ".inspector"])
      expect(await page.locator(part).evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
});

test("a value and a name are copied with the mouse and Ctrl+C", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page);
  await select(page, WALL);
  await view(page, "properties").click();
  const copied = async () => {
    await page.keyboard.press("ControlOrMeta+c");
    return (await page.evaluate(() => navigator.clipboard.readText())).trim();
  };
  const row = set(page, "Mitat").locator(".prop", { has: page.getByText("Paksuus", { exact: true }) });
  // dragged over
  const box = await row.locator(".val").boundingBox();
  if (!box) throw new Error("no value");
  await page.mouse.move(box.x - 1, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width + 2, box.y + box.height / 2, { steps: 5 });
  await page.mouse.up();
  expect(await copied()).toBe("0.24 m");
  // clicked
  await row.locator("dt").dblclick({ position: { x: 10, y: 9 } });
  expect(await copied()).toBe("Paksuus");
  // over two sets: neither folds
  const last = await set(page, "Muut").locator(".val").first().boundingBox();
  if (!last) throw new Error("no value");
  await page.mouse.move(box.x - 1, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(last.x + last.width + 2, last.y + last.height / 2, { steps: 5 });
  await page.mouse.up();
  expect(await copied()).toMatch(/^0\.24 m[\s\S]*Muut/);
  await expect(insp(page).locator(".set[open]")).toHaveCount(2);
  await expect(insp(page).locator(".insp-title").first()).toHaveText("Seinä 1");
});

test("settings saved with favourites by an earlier build", async ({ page }) => {
  const settings = { propView: "favourites", favourites: ["cls"], setsOpen: { "favourites:own:Mitat": false } };
  await open(page, { lang: "en", theme: "light", data: false, ...settings });
  await select(page, WALL);
  await expect(view(page, "info")).toHaveAttribute("aria-checked", "true");
  await expect(insp(page)).toContainText("GlobalId");
});

test("the search narrows the properties as you type, the hosts' too, and stays for the next element", async ({
  page,
}) => {
  await open(page);
  await expect(search(page)).toBeDisabled(); // only for an element
  await select(page, DOOR);
  await search(page).fill("PAKSUUS");
  // the door has none, the wall it is in has: its closed set opens for the search
  await expect(names(page)).toHaveText(["Paksuus"]);
  await expect(set(page, "Mitat", true)).toHaveAttribute("open", "");
  await expect(insp(page).locator(".insp-host")).toContainText("0.24 m");
  // a set's name shows the whole set
  await search(page).fill("mitat");
  await expect(names(page)).toHaveCount(9);

  await select(page, WALL);
  await expect(search(page)).toHaveValue("mitat");
  await expect(names(page)).toHaveCount(9);
  // a value as it is shown
  await search(page).fill("0.24");
  await expect(names(page)).toHaveText(["Paksuus"]);
  await page.getByTestId("lang-fi").click();
  await expect(insp(page)).toContainText("Haulla ”0.24” ei löytynyt mitään.");
  await search(page).fill("0,24");
  await expect(names(page)).toHaveText(["Paksuus"]);

  // Esc empties the field and keeps the element selected
  await search(page).press("Escape");
  await expect(search(page)).toHaveValue("");
  await expect(insp(page)).toContainText("GlobalId");
  await expect(search(page)).toBeFocused();

  // the cross too
  await search(page).fill("paksuus");
  await page.getByTestId("prop-search-clear").click();
  await expect(search(page)).toHaveValue("");
  await expect(search(page)).toBeFocused();
  await expect(page.getByTestId("prop-search-clear")).toHaveCount(0);
});

test("a search opens closed sets and leaves what is remembered as it was", async ({ page }) => {
  await open(page);
  await select(page, WALL);
  await view(page, "properties").click();
  await set(page, "Mitat").locator("summary").click();
  await expect(set(page, "Mitat")).not.toHaveAttribute("open");
  await search(page).fill("paksuus");
  await expect(names(page)).toHaveText(["Paksuus"]);
  // closed while searching: for this search only
  await set(page, "Mitat").locator("summary").click();
  await expect(names(page)).toHaveCount(0);
  await search(page).fill("paksuu");
  await expect(names(page)).toHaveText(["Paksuus"]);
  await page.getByTestId("open-all").click();
  await expect(names(page)).toHaveCount(0);
  await search(page).fill("");
  await expect(set(page, "Mitat")).not.toHaveAttribute("open");
  await expect(set(page, "Muut")).toHaveAttribute("open", "");
});

test("a set closed or opened stays so for the next element and over a reload", async ({ page }) => {
  await open(page);
  await select(page, DOOR);
  await view(page, "properties").click();
  const own = set(page, "Pset_DoorCommon");
  const host = set(page, "Mitat", true);
  await expect(own).toHaveAttribute("open", "");
  await expect(host).not.toHaveAttribute("open");
  await own.locator("summary").click();
  await host.locator("summary").click();
  await expect(host).toContainText("Paksuus");
  await expect(own.locator(".prop")).toHaveCount(0);

  await select(page, WALL);
  await expect(set(page, "Mitat")).toHaveAttribute("open", ""); // the wall's own: another set
  await open(page, null);
  await select(page, DOOR);
  await expect(own).not.toHaveAttribute("open");
  await expect(host).toHaveAttribute("open", "");
});

test("all closed holds for elements not seen yet, all opened too", async ({ page }) => {
  await open(page);
  await select(page, DOOR);
  await view(page, "properties").click();
  const all = page.getByTestId("open-all");
  await expect(all).toHaveAttribute("aria-label", "Close all");
  await all.click();
  await expect(insp(page).locator(".set[open]")).toHaveCount(0);
  // the wall's sets are closed too; the one opened stays open, over a reload
  await select(page, WALL);
  await expect(insp(page).locator(".set")).toHaveCount(2);
  await expect(insp(page).locator(".set[open]")).toHaveCount(0);
  await set(page, "Mitat").locator("summary").click();
  await open(page, null);
  await select(page, WALL);
  await expect(set(page, "Mitat")).toHaveAttribute("open", "");
  await expect(set(page, "Muut")).not.toHaveAttribute("open");
  // the other views are as they were
  await select(page, BEAM);
  await view(page, "quantities").click();
  await expect(set(page, "Quantities")).toHaveAttribute("open", "");

  await view(page, "properties").click();
  await select(page, WALL);
  await all.click(); // one is open: all closed
  await expect(all).toHaveAttribute("aria-label", "Open all");
  await all.click();
  await select(page, DOOR); // its host's sets too
  await expect(set(page, "Mitat", true)).toHaveAttribute("open", "");
  await expect(insp(page).locator(".set:not([open])")).toHaveCount(0);
});

test("from the keyboard alone: search, open a set, switch the view", async ({ page }) => {
  await open(page);
  await select(page, WALL);
  await search(page).focus();
  await page.keyboard.type("paksuus");
  await expect(names(page)).toHaveText(["Paksuus"]);
  // the cross, close all, the set
  for (let i = 0; i < 3; i++) await page.keyboard.press("Tab");
  await expect(set(page, "Mitat").locator("summary")).toBeFocused();
  await page.keyboard.press("Space");
  await expect(names(page)).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(names(page)).toHaveText(["Paksuus"]);
  // the views are one Tab stop before the search, the arrows move between them
  for (let i = 0; i < 4; i++) await page.keyboard.press("Shift+Tab");
  await expect(view(page, "info")).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(view(page, "properties")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(search(page)).toHaveValue("");
  await expect(view(page, "properties")).toBeFocused();
  await expect(set(page, "Muut")).toBeVisible();
});

test("rows picked with Ctrl and Shift: the search is for one element, not for several or a table group", async ({
  page,
}) => {
  await open(page);
  const tree = page.getByTestId("tree");
  const row = ([, name]: readonly [string, string]) => tree.getByRole("button", { name, exact: true });
  await select(page, DOOR);
  await search(page).fill("paksuus");
  // Ctrl (Cmd on a Mac): two, one again, none
  await row(WALL).click({ modifiers: ["ControlOrMeta"] });
  await expect(insp(page)).toContainText("2 elements selected");
  await expect(search(page)).toBeDisabled();
  await row(DOOR).click({ modifiers: ["ControlOrMeta"] });
  await expect(search(page)).toHaveValue("paksuus");
  await expect(insp(page).locator(".insp-title").first()).toHaveText("Seinä 1");
  await expect(names(page)).toHaveText(["Paksuus"]);
  await row(WALL).click({ modifiers: ["ControlOrMeta"] });
  await expect(insp(page)).toContainText("Select an element");
  // Shift: a range, and back to the row it started from
  await row(DOOR).click();
  await row(BEAM).click({ modifiers: ["Shift"] });
  await expect(insp(page)).toContainText("elements selected");
  await expect(search(page)).toBeDisabled();
  await row(DOOR).click({ modifiers: ["Shift"] });
  await expect(search(page)).toBeEnabled();

  // the table: a group's sums, two groups, a group and back
  await tree.getByRole("button", { name: /^1\. kerros/ }).click();
  await expect(insp(page)).toContainText("elements selected");
  await page.keyboard.press("\\");
  await page.getByTestId("tab-elements").click();
  const group = (name: string) => page.getByTestId("table").locator(".tr.grp", { hasText: `Class: ${name}` });
  await group("Beams").click();
  await expect(insp(page)).toContainText("Class: Beams");
  await expect(search(page)).toBeDisabled();
  await group("Columns").click({ modifiers: ["ControlOrMeta"] });
  await expect(insp(page)).toContainText("2 elements selected");
  await expect(search(page)).toBeDisabled();
  await group("Columns").click({ modifiers: ["ControlOrMeta"] });
  await expect(insp(page)).toContainText("Class: Beams");
  await expect(search(page)).toBeDisabled();
});

test("identical items of a merged table row have the search", async ({ page }) => {
  await open(page, { lang: "en", theme: "light" }, SAMPLE);
  await page.getByTestId("tab-elements").click();
  await page.getByTestId("table").locator('[data-members="2"]').click();
  await expect(insp(page)).toContainText("1 / 2 identical");
  await search(page).fill("globalid");
  await expect(names(page)).toHaveText(["GlobalId"]);
});

test("typing in the search does not hide, isolate, fold panels or clear the selection", async ({ page }) => {
  await open(page, { lang: "en", theme: "light" }, SAMPLE);
  await page.getByTestId("tree").locator('[data-key="n:50:IfcWall"] .twisty').click();
  await page.getByTestId("tree").getByRole("button", { name: "Wall 1" }).click();
  const before = await page.getByTestId("visible-count").textContent();
  const badge = page.getByTestId("sel-badge");
  const KEYS = "hHiIfF[]\\";
  await search(page).focus();
  await page.keyboard.type(KEYS);
  await expect(search(page)).toHaveValue(KEYS);
  await page.keyboard.press("ControlOrMeta+a"); // the text, not the model
  await expect(badge).toContainText("1 selected");
  await page.keyboard.press("Escape");
  await expect(search(page)).toHaveValue("");
  await page.keyboard.press("Escape"); // an empty field: the element stays selected
  await expect(badge).toContainText("1 selected");
  await expect(page.getByTestId("visible-count")).toHaveText(before as string);
  await expect(page.getByTestId("tree")).toBeVisible();
  await expect(page.getByTestId("table")).toBeVisible();
  await expect(search(page)).toBeFocused();

  // a click in the 3D view takes the focus out of the field: the keys are the view's again
  const box = await page.getByTestId("viewer").boundingBox();
  if (!box) throw new Error("no 3D view");
  await badge.getByRole("button", { name: "Focus" }).click();
  await search(page).focus();
  await page.waitForTimeout(300);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(badge).toContainText("1 selected");
  await expect(search(page)).not.toBeFocused();
  await page.keyboard.press("h");
  await expect(page.getByTestId("visible-count")).not.toHaveText(before as string);
});

test("what an element belongs to: each system and group, its hierarchy from the top down", async ({ page }) => {
  // the test model's duct in two more hierarchies
  const id = (i: number) => `2YvctVUKr0kugbFTf53Z${String(i).padStart(2, "0")}`;
  const names = ["Codes", "Ducts and parts", "Rectangular duct", "Zones", "Zone A"];
  const groups = names.map((name, i) => `#${9000 + i}=IFCGROUP('${id(i)}',$,'${name}',$,$);`);
  const links = [
    [9001, 9000],
    [9002, 9001],
    [160, 9002],
    [9004, 9003],
    [160, 9004],
  ].map(([of, to], i) => `#${9010 + i}=IFCRELASSIGNSTOGROUP('${id(10 + i)}',$,$,$,(#${of}),$,#${to});`);
  const text = readFileSync(MODEL, "utf8");
  const end = text.lastIndexOf("ENDSEC;");
  const buffer = Buffer.from(`${text.slice(0, end)}${[...groups, ...links].join("\n")}\n${text.slice(end)}`);
  await page.goto("/");
  await page.evaluate(() => localStorage.setItem("omv:settings", JSON.stringify({ lang: "en", data: false })));
  await page.reload();
  await page.getByTestId("file-input").setInputFiles({ name: "groups.ifc", mimeType: "text/plain", buffer });
  await expect(page.getByTestId("status")).toContainText("14", { timeout: 30_000 });
  await expect(page.getByTestId("progress")).toBeHidden();
  await page.getByTestId("tree").locator('[data-key="n:52:IfcDuctSegment"] .twisty').click();
  await page.getByTestId("tree").getByRole("button", { name: "Kanava", exact: true }).click();

  const belongs = set(page, "Belongs to");
  const path = (i: number) => belongs.locator(".path").nth(i).locator("li");
  await expect(path(0)).toHaveText(["Kaikki", "Ilmanvaihto", "TK01 (Tulo)"]);
  await expect(path(1)).toHaveText(["Codes", "Ducts and parts", "Rectangular duct"]);
  await expect(path(2)).toHaveText(["Zones", "Zone A"]);
  // each level further right, the element's own emphasised
  const at = (i: number) =>
    path(1)
      .nth(i)
      .evaluate((el) => getComputedStyle(el).paddingLeft);
  expect([await at(0), await at(1), await at(2)]).toEqual(["0px", "11px", "22px"]);
  await expect(path(1).last()).toHaveCSS("font-weight", "600");
  // nothing technical
  for (const no of ["IFC class", "IfcGroup", "NOTDEFINED", "Part of"]) await expect(belongs).not.toContainText(no);
  // a name above finds it
  await search(page).fill("ducts and");
  await expect(insp(page).locator(".path")).toHaveCount(1);
  await expect(path(0).last()).toHaveText("Rectangular duct");
  await search(page).fill("");
  await page.getByTestId("lang-fi").click();
  await expect(set(page, "Mihin kuuluu").locator("dt").filter({ hasText: "Järjestelmä · Tyyppi" })).toHaveCount(1);
});

test("the values are in one column and the properties in order", async ({ page }) => {
  for (const rightW of [220, 340]) {
    await open(page, { lang: "fi", langSet: true, theme: "light", data: false, rightW });
    await select(page, DOOR);
    const x = await insp(page)
      .locator(".prop:not(.wide) dd")
      .evaluateAll((all) => [...new Set(all.map((el) => Math.round(el.getBoundingClientRect().x)))]);
    expect(x).toHaveLength(1);
    expect(await page.locator(".inspector").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
  await select(page, WALL);
  await view(page, "properties").click();
  await expect(set(page, "Mitat").locator("dt")).toHaveText([
    "Alue",
    "Asetus",
    "Kerroin",
    "Lista",
    "Luokka",
    "Paksuus",
    "Pinta-ala",
    "Taulukko",
    "Tilavuus",
  ]);
});
