/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The properties panel with many sets: the search, the favourites and the sets open and closed, remembered from
// element to element and over a reload. On test-models/omv-index-features.ifc: a door in a wall's opening.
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
const favourites = (page: Page) => page.getByTestId("favourites");
/** The element's own set of a name, or one of its host's. */
const set = (page: Page, name: string, host = false) =>
  insp(page)
    .locator(host ? ".insp-host > .set" : ":scope > .set")
    .filter({ has: page.locator(".set-name", { hasText: new RegExp(`^${name}$`) }) });
const star = (page: Page, name: string) => insp(page).getByRole("button", { name: `Favourite: ${name}`, exact: true });
/** The properties shown, by name. */
const names = (page: Page) => insp(page).locator(".prop dt");

test("the search narrows the properties as you type, the hosts' too, and stays for the next element", async ({
  page,
}) => {
  await open(page);
  await expect(search(page)).toHaveCount(0); // only for an element
  await select(page, DOOR);
  await search(page).fill("PAKSUUS");
  // the door has none, the wall it is in has: its closed set opens for the search
  await expect(names(page)).toHaveText(["Paksuus"]);
  await expect(set(page, "Mitat", true)).toHaveAttribute("open", "");
  await expect(insp(page).locator(".insp-host")).toContainText("0.24m");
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
  await expect(insp(page)).toContainText("Pinta-ala");
  await expect(search(page)).toBeFocused();
});

test("a search opens closed sets and leaves what is remembered as it was", async ({ page }) => {
  await open(page);
  await select(page, WALL);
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
  await expect(set(page, "Basics")).toHaveAttribute("open", "");
});

test("favourites: marked once, shown for every element, kept over a reload", async ({ page }) => {
  await open(page);
  await select(page, WALL);
  await favourites(page).click();
  await expect(insp(page)).toContainText("No favourites yet.");
  await page.getByRole("button", { name: "All", exact: true }).click();

  // the star is seen when the row is pointed at, and always once it is on
  await expect(star(page, "Paksuus")).toHaveCSS("opacity", "0");
  await set(page, "Mitat").locator(".prop", { hasText: "Paksuus" }).hover();
  await expect(star(page, "Paksuus")).toHaveCSS("opacity", "1");
  await star(page, "Paksuus").click();
  await expect(star(page, "Paksuus")).toHaveAttribute("aria-pressed", "true");
  await star(page, "Pinta-ala").click();
  await star(page, "Name").click();
  await page.mouse.move(400, 400);
  await expect(star(page, "Paksuus")).toHaveCSS("opacity", "1");

  await favourites(page).click();
  // in the order of All, under their sets
  await expect(names(page)).toHaveText(["Name", "Pinta-ala", "Paksuus"]);
  await expect(insp(page).locator(".set-name")).toHaveText(["Basics", "Mitat"]);

  // another element: those it has; its host's property is another one
  await select(page, DOOR);
  await expect(names(page)).toHaveText(["Name"]);
  await page.getByRole("button", { name: "All", exact: true }).click();
  await set(page, "Mitat", true).locator("summary").click();
  await expect(star(page, "Paksuus")).toHaveAttribute("aria-pressed", "false");

  await favourites(page).click();
  await open(page, null); // reload, with what is remembered
  await select(page, WALL);
  await expect(favourites(page)).toHaveAttribute("aria-pressed", "true");
  await expect(names(page)).toHaveText(["Name", "Pinta-ala", "Paksuus"]);

  // taken away from the keyboard: the focus goes on to the next one
  await star(page, "Name").focus();
  await page.keyboard.press("Enter");
  await expect(names(page)).toHaveText(["Pinta-ala", "Paksuus"]);
  await expect(star(page, "Pinta-ala")).toBeFocused();
  await select(page, BEAM);
  await expect(insp(page)).toContainText("This element has none of your favourites.");
});

test("a search finds among the favourites", async ({ page }) => {
  await open(page);
  await select(page, WALL);
  await star(page, "Paksuus").click({ force: true });
  await star(page, "Pinta-ala").click({ force: true });
  await favourites(page).click();
  await search(page).fill("paksu");
  await expect(names(page)).toHaveText(["Paksuus"]);
  await search(page).fill("tilavuus");
  await expect(insp(page)).toContainText("Nothing found for “tilavuus”.");
});

test("a set closed or opened stays so for the next element and over a reload", async ({ page }) => {
  await open(page);
  await select(page, DOOR);
  const basics = set(page, "Basics");
  const host = set(page, "Mitat", true);
  await expect(basics).toHaveAttribute("open", "");
  await expect(host).not.toHaveAttribute("open");
  await basics.locator("summary").click();
  await host.locator("summary").click();
  await expect(host).toContainText("Paksuus");
  await expect(basics.locator(".prop")).toHaveCount(0);

  await select(page, WALL);
  await expect(set(page, "Basics")).not.toHaveAttribute("open");
  await expect(set(page, "Mitat")).toHaveAttribute("open", ""); // the wall's own: another set
  await open(page, null);
  await select(page, DOOR);
  await expect(set(page, "Basics")).not.toHaveAttribute("open");
  await expect(set(page, "Mitat", true)).toHaveAttribute("open", "");

  // all closed, all opened
  const all = page.getByTestId("open-all");
  await expect(all).toHaveAttribute("aria-label", "Close all");
  await all.click();
  await expect(insp(page).locator(".set[open]")).toHaveCount(0);
  await expect(all).toHaveAttribute("aria-label", "Open all");
  await all.click();
  await expect(insp(page).locator(".set:not([open])")).toHaveCount(0);
});

test("from the keyboard alone: search, open a set, mark a favourite, switch", async ({ page }) => {
  await open(page);
  await select(page, WALL);
  await search(page).focus();
  await page.keyboard.type("paksuus");
  await expect(names(page)).toHaveText(["Paksuus"]);
  // All, Favourites, close all, the set, the star
  for (let i = 0; i < 4; i++) await page.keyboard.press("Tab");
  await expect(set(page, "Mitat").locator("summary")).toBeFocused();
  await page.keyboard.press("Space");
  await expect(names(page)).toHaveCount(0);
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await expect(star(page, "Paksuus")).toBeFocused();
  await expect(star(page, "Paksuus")).toHaveCSS("opacity", "1");
  await page.keyboard.press("Space");
  await expect(star(page, "Paksuus")).toHaveAttribute("aria-pressed", "true");
  for (let i = 0; i < 3; i++) await page.keyboard.press("Shift+Tab");
  await expect(favourites(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await search(page).press("Escape");
  await expect(names(page)).toHaveText(["Paksuus"]);
});

test("rows picked with Ctrl and Shift: one element has the search, several and a table group do not", async ({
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
  await expect(search(page)).toHaveCount(0);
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
  await expect(search(page)).toHaveCount(0);
  await row(DOOR).click({ modifiers: ["Shift"] });
  await expect(search(page)).toBeVisible();

  // the table: a group's sums, two groups, a group and back
  await tree.getByRole("button", { name: /^1\. kerros/ }).click();
  await expect(insp(page)).toContainText("elements selected");
  await page.keyboard.press("\\");
  await page.getByTestId("tab-elements").click();
  const group = (name: string) => page.getByTestId("table").locator(".tr.grp", { hasText: `Class: ${name}` });
  await group("Beams").click();
  await expect(insp(page)).toContainText("Class: Beams");
  await expect(search(page)).toHaveCount(0);
  await group("Columns").click({ modifiers: ["ControlOrMeta"] });
  await expect(insp(page)).toContainText("2 elements selected");
  await expect(search(page)).toHaveCount(0);
  await group("Columns").click({ modifiers: ["ControlOrMeta"] });
  await expect(insp(page)).toContainText("Class: Beams");
  await expect(search(page)).toHaveCount(0);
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
