/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The properties panel's sets, search, favourites and open sets, on a public test model (its desktop index).
import { readFileSync } from "node:fs";
import { expandIndex, ModelIndex } from "@open-model-viewer/core";
import { LABELS, type Lang } from "@open-model-viewer/takeoff";
import { describe, expect, it } from "vitest";
import { valueText } from "../src/format.ts";
import {
  allSets,
  isOpen,
  narrow,
  type OpenSets,
  type PanelSets,
  panelSets,
  toggleFavourite,
  type Words,
  withOpen,
} from "../src/properties.ts";

const file = new URL("../../../test-models/native-index/omv-index-features.json", import.meta.url);
const m = new ModelIndex(expandIndex(JSON.parse(readFileSync(file, "utf8"))));
const WALL = 100;
const DOOR = 140; // in the wall's opening
const DUCT = 160; // in a system that is in another

const words = (lang: Lang): Words => ({
  compare: new Intl.Collator(LABELS[lang].locale).compare,
  setName: (s) => (s.kind === "attr" ? "Basics" : s.name),
  value: (v, unit) => valueText(v, LABELS[lang], unit),
});
const fi = words("fi");
const en = words("en");

/** "set: property, property" of each set shown; a host's after its id. */
const list = (p: PanelSets) => [
  ...p.own.map((s) => `${s.name}: ${s.props.map((x) => x.name).join(", ")}`),
  ...p.hosts.flatMap((h) => h.sets.map((s) => `${h.from} ${s.name}: ${s.props.map((x) => x.name).join(", ")}`)),
];
const find = (id: number, query: string, w = fi) => list(narrow(panelSets(m, id, w), { query }, w));
const keyOf = (p: PanelSets, set: string, prop: string) => {
  const key = allSets(p)
    .find((s) => s.name === set && s.props.some((x) => x.name === prop))
    ?.props.find((x) => x.name === prop)?.key;
  if (!key) throw new Error(`no ${set} ${prop}`);
  return key;
};

describe("the sets", () => {
  it("start with the attributes and end with the hosts'", () => {
    const p = panelSets(m, DOOR, fi);
    expect(p.own[0].name).toBe("Basics");
    expect(p.own[0].props.map((x) => x.name)).toContain("GlobalId");
    expect(p.own.map((s) => s.name)).toContain("Pset_DoorCommon");
    expect(p.hosts.map((h) => [h.from, h.via])).toEqual([[WALL, ["fills"]]]);
    expect(p.hosts[0].sets.map((s) => s.name)).toContain("Mitat");
  });

  it("have places of their own, kept when some are left out", () => {
    const p = panelSets(m, DOOR, fi);
    expect(allSets(p).map((s) => s.at)).toEqual(allSets(p).map((_s, i) => i));
    const [hit] = narrow(p, { query: "isexternal" }, fi).own;
    expect(hit.at).toBe(p.own.findIndex((s) => s.name === "Pset_DoorCommon"));
    expect(hit.props.map((x) => x.at)).toEqual([hit.set.props.findIndex((x) => x.name === "IsExternal")]);
  });
});

describe("the search", () => {
  it("shows everything while there is no text", () => {
    const p = panelSets(m, WALL, fi);
    expect(narrow(p, { query: "" }, fi)).toBe(p);
    expect(narrow(p, { query: "  " }, fi)).toBe(p);
  });

  it("shows the whole set for its name, only the property for a property's, whatever the case", () => {
    expect(find(WALL, "MITAT")).toEqual([
      "Mitat: Pinta-ala, Tilavuus, Paksuus, Kerroin, Luokka, Lista, Alue, Asetus, Taulukko",
    ]);
    expect(find(WALL, "paksu")).toEqual(["Mitat: Paksuus"]);
    expect(find(WALL, "globalid")).toEqual(["Basics: GlobalId"]);
    expect(find(WALL, "basics")[0]).toMatch(/^Basics: GlobalId, /);
  });

  it("finds values as they are shown: the decimal mark, the unit, yes and no", () => {
    expect(find(WALL, "0,24")).toEqual(["Mitat: Paksuus"]);
    expect(find(WALL, "0.24")).toEqual([]);
    expect(find(WALL, "0.24", en)).toEqual(["Mitat: Paksuus"]);
    expect(find(WALL, "2,5 m²")).toEqual(["Mitat: Pinta-ala"]);
    expect(find(DOOR, "ei30")).toEqual(["Pset_DoorCommon: FireRating"]);
    expect(find(DOOR, "kyllä")).toContain("Type: ParameterTakesPrecedence");
    expect(find(DOOR, "yes", en)).toContain("Type: ParameterTakesPrecedence");
  });

  it("finds a figure with its digit groups and minus typed on a keyboard", () => {
    const p: PanelSets = {
      own: [
        {
          ...panelSets(m, WALL, fi).own[0],
          props: [
            { name: "a", value: 1234567.5, at: 0, key: "a" },
            { name: "b", value: -3.2, at: 1, key: "b" },
          ],
        },
      ],
      hosts: [],
    };
    for (const query of ["1 234 567,5", "1234567,5"]) expect(list(narrow(p, { query }, fi))).toEqual(["Basics: a"]);
    expect(list(narrow(p, { query: "-3,2" }, fi))).toEqual(["Basics: b"]);
  });

  it("covers the hosts' and the parent groups' sets, and leaves out hosts without a hit", () => {
    expect(find(DOOR, "paksuus")).toEqual(["100 Mitat: Paksuus"]);
    expect(narrow(panelSets(m, DOOR, fi), { query: "isexternal" }, fi).hosts).toEqual([]);
    const up = narrow(panelSets(m, DUCT, fi), { query: "ilmanvaihto" }, fi).own;
    expect(up.some((s) => s.set.via)).toBe(true);
  });

  it("finds nothing: no sets", () => {
    expect(find(WALL, "no such thing")).toEqual([]);
  });
});

describe("favourites", () => {
  it("are added and taken away", () => {
    expect(toggleFavourite(["a"], "b")).toEqual(["a", "b"]);
    expect(toggleFavourite(["a", "b"], "a")).toEqual(["b"]);
  });

  it("are shown in the panel's order under their sets, attributes too, in every element that has them", () => {
    const wall = panelSets(m, WALL, fi);
    const favourites = new Set([
      keyOf(wall, "Mitat", "Tilavuus"),
      keyOf(wall, "Mitat", "Pinta-ala"),
      keyOf(wall, "Basics", "Name"),
    ]);
    expect(list(narrow(wall, { favourites }, fi))).toEqual(["Basics: Name", "Mitat: Pinta-ala, Tilavuus"]);
    const SLAB = 110;
    expect(list(narrow(panelSets(m, SLAB, en), { favourites }, en))).toEqual([
      "Basics: Name",
      "Mitat: Pinta-ala, Tilavuus",
    ]);
    // the wall's own sets are the door's host's: another favourite
    expect(list(narrow(panelSets(m, DOOR, fi), { favourites }, fi))).toEqual(["Basics: Name"]);
  });

  it("tell the element's own, a host's and a parent group's property of the same name apart", () => {
    const door = panelSets(m, DOOR, fi);
    const host = door.hosts[0].sets.find((s) => s.name === "Mitat")?.props[0].key as string;
    expect(list(narrow(door, { favourites: new Set([host]) }, fi))).toEqual(["100 Mitat: Pinta-ala"]);
    expect(list(narrow(panelSets(m, WALL, fi), { favourites: new Set([host]) }, fi))).toEqual([]);

    const duct = panelSets(m, DUCT, fi);
    const PROP = "04 Järjestelmätyyppi";
    const of = (up: boolean) =>
      duct.own.find((s) => !!s.set.via === up && s.name === "FI_Järjestelmä")?.props.find((x) => x.name === PROP)
        ?.key as string;
    expect(of(true)).not.toBe(of(false));
    const up = narrow(duct, { favourites: new Set([of(true)]) }, fi).own;
    expect(up.map((s) => s.props.map((x) => x.value))).toEqual([["Ilmanvaihto"]]);
  });

  it("are searched too", () => {
    const wall = panelSets(m, WALL, fi);
    const favourites = new Set([keyOf(wall, "Mitat", "Tilavuus"), keyOf(wall, "Mitat", "Paksuus")]);
    expect(list(narrow(wall, { query: "paksu", favourites }, fi))).toEqual(["Mitat: Paksuus"]);
    expect(list(narrow(wall, { query: "mitat", favourites }, fi))).toEqual(["Mitat: Tilavuus, Paksuus"]);
    expect(list(narrow(wall, { query: "muut", favourites }, fi))).toEqual([]);
  });

  it("none of them: no sets", () => {
    expect(list(narrow(panelSets(m, WALL, fi), { favourites: new Set() }, fi))).toEqual([]);
  });
});

describe("open sets", () => {
  const door = panelSets(m, DOOR, fi);
  const own = door.own.find((s) => s.name === "Pset_DoorCommon") as PanelSets["own"][number];
  const host = door.hosts[0].sets.find((s) => s.name === "Mitat") as PanelSets["own"][number];

  it("at first: the element's own open, its hosts' closed", () => {
    expect(isOpen({}, own)).toBe(true);
    expect(isOpen({}, host)).toBe(false);
  });

  it("are remembered by the set's name and whose it is", () => {
    let open: OpenSets = withOpen({}, [own], false);
    expect(isOpen(open, own)).toBe(false);
    open = withOpen(open, [host], true);
    expect(isOpen(open, host)).toBe(true);
    // the wall's own set of the same name is as it was
    const mine = panelSets(m, WALL, fi).own.find((s) => s.name === "Mitat") as PanelSets["own"][number];
    expect(isOpen(open, mine)).toBe(true);
    expect(isOpen(withOpen(open, [mine], false), host)).toBe(true);
  });

  it("keep only what differs from how it is at first", () => {
    let open: OpenSets = withOpen({}, [own, host], false);
    expect(Object.keys(open)).toEqual([own.key]);
    open = withOpen(open, [own], true);
    expect(open).toEqual({});
  });

  it("in the favourites all are open at first, with a memory of their own", () => {
    const open = withOpen({}, [own], false);
    expect(isOpen(open, own, true)).toBe(true);
    expect(isOpen({}, host, true)).toBe(true);
    const closed = withOpen({}, [host], false, true);
    expect(isOpen(closed, host, true)).toBe(false);
    expect(isOpen(closed, host)).toBe(false);
    expect(isOpen(withOpen(closed, [host], true), host, true)).toBe(false);
  });
});
