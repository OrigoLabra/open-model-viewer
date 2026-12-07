/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// With nothing selected the properties panel shows who made the open models' files, with what, when and in which format.
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";

const path = (name: string) => fileURLToPath(new URL(`../../../test-models/${name}.ifc`, import.meta.url));
const insp = (page: Page) => page.getByTestId("inspector");

async function open(page: Page, models: string[], settings: object = {}) {
  await page.goto("/");
  await page.evaluate((s) => localStorage.setItem("omv:settings", JSON.stringify(s)), {
    lang: "en",
    theme: "light",
    data: false,
    ...settings,
  });
  await page.reload();
  await expect(insp(page)).toContainText(/Open a model|Avaa malli/);
  await page.getByTestId("file-input").setInputFiles(models.map(path));
  await expect(insp(page).locator("section")).toHaveCount(models.length, { timeout: 30_000 });
  await expect(page.getByTestId("progress")).toBeHidden();
}

test("the models' files until something is selected", async ({ page }) => {
  await open(page, ["omv-index-features", "omv-index-ifc2x3"]);
  const features = insp(page).getByRole("region", { name: "omv-index-features.ifc" });
  await expect(features.locator("dt")).toHaveText(["Format", "Made with", "Made by", "Made on"]);
  await expect(features.locator("dd")).toHaveText([
    "IFC4",
    "Mallintaja 1.0",
    "Äijä O'Brien, Toinen; Tekijä, OY Kömi (Testi, Oy)",
    "4 Dec 2026, 00:00",
  ]);
  // what the file leaves empty is left out, a malformed time is as it is
  await expect(insp(page).getByRole("region", { name: "omv-index-ifc2x3.ifc" }).locator("dd")).toHaveText([
    "IFC2X3",
    "4.12.2026",
  ]);
  await expect(insp(page)).toContainText("Select an element");

  await page.getByTestId("lang-fi").click();
  await expect(features.locator("dt")).toHaveText(["Muoto", "Ohjelma", "Tekijä", "Tehty"]);
  await expect(features.locator("dd").last()).toHaveText(/^4\.12\.2026.* 0\.00$/);

  await page
    .getByTestId("tree")
    .getByRole("button", { name: /^Palkit/ })
    .click();
  await expect(insp(page).locator(".insp-title").first()).toBeVisible();
  await expect(insp(page).locator("section")).toHaveCount(0);
  // Esc clears the selection and closes the panel
  await page.keyboard.press("Escape");
  await expect(insp(page)).toBeHidden();
  await page.keyboard.press("]");
  await expect(features).toBeVisible();
});

test("the narrowest panel cuts nothing off", async ({ page }) => {
  for (const lang of ["fi", "en"]) {
    await open(page, ["omv-index-features"], { lang, theme: "dark", rightW: 220 });
    const cut = await insp(page).evaluate((el) =>
      [el, ...el.querySelectorAll("dt, dd, .insp-title")]
        .filter((x) => x.scrollWidth > x.clientWidth)
        .map((x) => x.textContent),
    );
    expect(cut).toEqual([]);
  }
});
