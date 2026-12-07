/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The open model's rows in the properties panel, from the test models as the desktop engine reads them.
import { readFileSync } from "node:fs";
import { expandIndex, type FileHeader, type ModelIndexData } from "@open-model-viewer/core";
import { describe, expect, it } from "vitest";
import { modelRows, timeText } from "../src/model-info.ts";

const load = (name: string): ModelIndexData =>
  expandIndex(
    JSON.parse(readFileSync(new URL(`../../../test-models/native-index/${name}.json`, import.meta.url), "utf8")),
  );

describe("modelRows", () => {
  it("who made the file, with what, when and in which format", () => {
    expect(modelRows(load("omv-index-features"), "fi-FI")).toEqual([
      ["format", "IFC4"],
      ["application", "Mallintaja 1.0"],
      ["author", "Äijä O'Brien, Toinen; Tekijä, OY Kömi (Testi, Oy)"],
      ["time", expect.stringMatching(/^4\.12\.2026.* 0\.00$/)],
    ]);
  });

  it("leaves out what the header leaves empty; an author that is the organization too is there once", () => {
    expect(modelRows(load("omv-index-ifc2x3"), "en-GB")).toEqual([
      ["format", "IFC2X3"],
      ["time", "4.12.2026"],
    ]);
    const header: FileHeader = { author: "Me", organization: "Me", application: " - ", time: "" };
    expect(modelRows({ ...load("omv-sample"), header }, "en-GB")).toEqual([
      ["format", "IFC4"],
      ["author", "Me"],
    ]);
  });

  it("an index without the header, and a model whose properties were not read", () => {
    const { header: _, ...old } = load("omv-sample");
    expect(modelRows(old, "en-GB")).toEqual([["format", "IFC4"]]);
    expect(modelRows({ ...old, schema: "" }, "en-GB")).toEqual([]);
  });
});

describe("timeText", () => {
  it("in the language's format", () => {
    expect(timeText("2026-12-04T13:05:59", "en-GB")).toBe("4 Dec 2026, 13:05");
    expect(timeText("2026-12-04T13:05:59", "fi-FI")).toMatch(/^4\.12\.2026.* 13\.05$/);
    // a time with its zone is the same moment in the user's
    expect(timeText("2026-12-04T13:05:59+02:00", "en-GB")).toBe(timeText("2026-12-04T11:05:59Z", "en-GB"));
  });

  it("a malformed one as it is", () => {
    for (const s of [
      "4.12.2026",
      "2026-02-30T10:00:00",
      "2026-13-01T10:00:00",
      "2026-12-04T25:00:00",
      "yesterday 5",
      "2026",
    ])
      expect(timeText(s, "en-GB")).toBe(s);
  });
});
