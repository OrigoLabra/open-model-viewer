/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The properties panel's views, search and open sets, on a public test model (its desktop index).
import { readFileSync } from "node:fs";
import { expandIndex, ModelIndex, type PropSet } from "@open-model-viewer/core";
import { LABELS, type Lang } from "@open-model-viewer/takeoff";
import { describe, expect, it } from "vitest";
import { valueText } from "../src/format.ts";
import {
  allSets,
  inView,
  isOpen,
  type OpenSets,
  type PanelSet,
  type PanelSets,
  panelSets,
  search,
  VIEWS,
  type View,
  type Words,
  withAllOpen,
  withOpen,
} from "../src/properties.ts";

const file = new URL("../../../test-models/native-index/omv-index-features.json", import.meta.url);
const m = new ModelIndex(expandIndex(JSON.parse(readFileSync(file, "utf8"))));
const WALL = 100;
const BEAM = 120; // quantities, no property sets
const DOOR = 140; // in the wall's opening
const DUCT = 160; // in a system that is in another
const STOREY = 52;

const words = (lang: Lang): Words => ({
  compare: new Intl.Collator(LABELS[lang].locale).compare,
  setName: (s) => s.name,
  value: (v, unit) => valueText(v, LABELS[lang], unit),
  className: (cls) => cls,
  place: (cls) => cls,
  group: (g) => g,
  cls: "Class",
  id: "IFC id",
  model: "Model",
  layers: "Layers",
});
const fi = words("fi");
const en = words("en");

/** "set: property, property" of each set shown; a host's after its id. */
const list = (p: PanelSets) => [
  ...p.own.map((s) => `${s.name}: ${s.props.map((x) => x.name).join(", ")}`),
  ...p.hosts.flatMap((h) => h.sets.map((s) => `${h.from} ${s.name}: ${s.props.map((x) => x.name).join(", ")}`)),
];
const find = (id: number, query: string, w = fi) => list(search(panelSets(m, id, w), query, w));
const view = (id: number, v: View) => inView(panelSets(m, id, fi, "a.ifc"), v);
const named = (sets: PanelSet[], name: string) => sets.find((s) => s.name === name) as PanelSet;

describe("the info view", () => {
  const rows = (id: number, group: string) => named(view(id, "info").own, group)?.props.map((p) => [p.name, p.value]);

  it("tells what the element is, where it is and what it belongs to", () => {
    expect(view(DOOR, "info").own.map((s) => s.name)).toEqual(["what", "where", "belongs"]);
    expect(rows(DOOR, "what")).toEqual([
      ["Name", "Ovi"],
      ["Class", "IfcDoor"],
      ["Type", "Ovi 9x21"],
      ["GlobalId", "2YvctVUKr0kugbFTf53OB6"],
      ["Tag", "D1"],
      ["OverallHeight", 2.1],
      ["OverallWidth", 0.9],
      ["PredefinedType", "DOOR"],
      ["Type · IFC class", "IfcDoorType"],
      ["Type · Tag", "DT"],
      ["Type · PredefinedType", "DOOR"],
      ["Type · OperationType", "SINGLE_SWING_LEFT"],
      ["Type · ParameterTakesPrecedence", true],
      ["IFC id", "#140"],
    ]);
    expect(rows(DOOR, "where")).toEqual([
      ["Model", "a.ifc"],
      ["IfcSite", m.label(30)],
      ["IfcBuilding", m.label(40)],
      ["IfcBuildingStorey", "1. kerros"],
    ]);
    expect(rows(DOOR, "belongs")).toEqual([
      ["Material", "Villa"],
      ["Classification · Talo 2000", "1231 Ulkoseinät"],
    ]);
    const layered = new URL("../../../test-models/native-index/omv-layers.json", import.meta.url);
    const l = new ModelIndex(expandIndex(JSON.parse(readFileSync(layered, "utf8"))));
    expect(named(inView(panelSets(l, 610, fi), "info").own, "belongs").props).toMatchObject([
      { name: "Layers", value: "Korjattavat / Ovet" },
    ]);
    const belongs = rows(DUCT, "belongs").map(([name]) => name);
    expect(belongs.slice(0, 2)).toEqual(["System", "Group"]);
    expect(belongs).toContain("System · Part of");
  });

  it("tells the space an element is in", () => {
    const tree = {
      id: 1,
      type: "IfcProject",
      name: "P",
      children: [
        {
          id: 2,
          type: "IfcBuildingStorey",
          name: "1",
          children: [
            {
              id: 3,
              type: "IfcSpace",
              name: "A12",
              children: [{ id: 4, type: "IfcFurniture", name: "", children: [] }],
            },
          ],
        },
      ],
    };
    const at = (id: number, cls: string, name: string) => ({
      ...m.data.elements[0],
      id,
      cls,
      name,
      sets: [],
      psets: [],
    });
    const elements = [
      at(1, "IfcProject", "P"),
      at(2, "IfcBuildingStorey", "1"),
      at(3, "IfcSpace", "A12"),
      at(4, "IfcFurniture", "Chair"),
    ];
    const room = new ModelIndex({ ...m.data, tree, elements, sets: [], hosts: [] });
    expect(named(panelSets(room, 4, fi).own, "where").props.map((p) => [p.name, p.value])).toEqual([
      ["IfcBuildingStorey", "1"],
      ["IfcSpace", "A12"],
    ]);
  });

  it("has no empty groups and no rows without a value", () => {
    const PROXY_COVERING = 150; // no name, no tag
    expect(rows(PROXY_COVERING, "what").map(([name]) => name)).not.toContain("Name");
    expect(rows(STOREY, "where").map(([name]) => name)).not.toContain("IfcBuildingStorey");
    expect(rows(STOREY, "belongs")).toBeUndefined();
    for (const e of m.elements())
      for (const s of allSets(view(e.id, "info"))) {
        expect(s.props.length).toBeGreaterThan(0);
        expect(s.props.every((p) => p.value != null && p.value !== "")).toBe(true);
      }
  });

  it("names the hosts, what they say closed at first", () => {
    const [host] = view(DOOR, "info").hosts;
    expect([host.from, host.via]).toEqual([WALL, ["fills"]]);
    expect(host.sets.every((s) => !s.open)).toBe(true);
    const said = host.sets.flatMap((s) => s.props.map((p) => p.name));
    expect(said).toContain("Material");
    expect(said).not.toContain("GlobalId");
    // a host that says nothing more is named too
    const FLIGHT_COVERING = 152;
    expect(view(FLIGHT_COVERING, "info").hosts.map((h) => h.from)).toContain(171);
    expect(view(FLIGHT_COVERING, "properties").hosts).toEqual([]);
  });

  it("has every attribute and property of the sets that are not properties or quantities, once", () => {
    for (const e of m.elements()) {
      const sets: PropSet[] = m.allSets(e.id).filter((s) => s.kind !== "qto" && s.kind !== "pset");
      const given = sets.flatMap((s) => s.props).filter((p) => p.value != null && p.value !== "");
      const shown = view(e.id, "info")
        .own.filter((s) => s.name !== "where")
        .flatMap((s) => s.props)
        .filter((p) => p.name !== "Class" && p.name !== "IFC id");
      expect(shown.map((p) => p.value).sort()).toEqual(given.map((p) => p.value).sort());
    }
  });
});

describe("quantities and properties", () => {
  it("are split by what the sets are, not by their names", () => {
    expect(list(view(BEAM, "quantities"))).toEqual([
      "Quantities: Kpl, Paino, Aika, Kerros.Width, Kerros.Volume, GrossArea",
    ]);
    expect(list(view(BEAM, "properties"))).toEqual([]);
    expect(view(WALL, "properties").own.map((s) => s.name)).toEqual(["Mitat", "Muut"]);
    expect(list(view(WALL, "quantities"))).toEqual([]);
  });

  it("every set is in one of them, every element's and its hosts'", () => {
    for (const e of m.elements()) {
      const p = panelSets(m, e.id, fi);
      const views = VIEWS.flatMap((v) => allSets(inView(p, v)));
      expect(views.map((s) => s.at).sort((a, b) => a - b)).toEqual(allSets(p).map((s) => s.at));
    }
  });

  it("the element's own sets first, then the type's, the systems' and those above, each marked", () => {
    expect(view(DOOR, "properties").own.map((s) => s.mark)).toEqual(["type", "type"]);
    expect(view(DUCT, "properties").own.map((s) => [s.name, s.mark])).toEqual([
      ["FI_Järjestelmä", "system"],
      ["Ryhmätiedot", "system"],
      ["FI_Järjestelmä", "up"],
    ]);
    expect(view(WALL, "properties").own.map((s) => s.mark)).toEqual([undefined, undefined]);
    expect(view(DOOR, "properties").hosts[0].sets.map((s) => s.name)).toEqual(["Mitat", "Muut"]);
  });

  it("keep their places when some are left out", () => {
    const p = panelSets(m, DOOR, fi);
    expect(allSets(p).map((s) => s.at)).toEqual(allSets(p).map((_s, i) => i));
    const [hit] = search(p, "isexternal", fi).own;
    expect(hit.at).toBe(named(p.own, "Pset_DoorCommon").at);
    expect(hit.props.map((x) => x.at)).toEqual([1]);
  });
});

describe("the search", () => {
  it("shows everything while there is no text", () => {
    const p = panelSets(m, WALL, fi);
    expect(search(p, "", fi)).toBe(p);
    expect(search(p, "  ", fi)).toBe(p);
  });

  it("shows the whole set for its name, only the property for a property's, whatever the case", () => {
    expect(find(WALL, "MITAT")).toEqual([
      "Mitat: Pinta-ala, Tilavuus, Paksuus, Kerroin, Luokka, Lista, Alue, Asetus, Taulukko",
    ]);
    expect(find(WALL, "paksu")).toEqual(["Mitat: Paksuus"]);
    expect(find(WALL, "globalid")).toEqual(["what: GlobalId"]);
    // the info groups' names are not the model's: not looked for
    expect(find(WALL, "belongs")).toEqual([]);
  });

  it("looks in all the views at once", () => {
    expect(find(BEAM, "a").map((x) => x.split(":")[0])).toEqual(["what", "where", "belongs", "Quantities"]);
    expect(find(WALL, "la").map((x) => x.split(":")[0])).toEqual(["what", "belongs", "Mitat", "Muut"]);
  });

  it("finds values as they are shown: the decimal mark, the unit, yes and no", () => {
    expect(find(WALL, "0,24")).toEqual(["Mitat: Paksuus"]);
    expect(find(WALL, "0.24")).toEqual([]);
    expect(find(WALL, "0.24", en)).toEqual(["Mitat: Paksuus"]);
    expect(find(WALL, "0,24 m")).toEqual(["Mitat: Paksuus"]);
    expect(find(DOOR, "ei30")).toEqual(["Pset_DoorCommon: FireRating"]);
    expect(find(DOOR, "kyllä")).toContain("what: Type · ParameterTakesPrecedence");
    expect(find(DOOR, "yes", en)).toContain("what: Type · ParameterTakesPrecedence");
  });

  it("finds a figure with its digit groups and minus typed on a keyboard", () => {
    const props = [
      { name: "a", value: 1234567.5, at: 0 },
      { name: "b", value: -3.2, at: 1 },
    ];
    const p: PanelSets = { own: [{ ...panelSets(m, WALL, fi).own[0], props }], hosts: [] };
    for (const query of ["1 234 567,5", "1234567,5"]) expect(list(search(p, query, fi))).toEqual(["what: a"]);
    expect(list(search(p, "-3,2", fi))).toEqual(["what: b"]);
  });

  it("covers the hosts' and the parent groups' sets, and leaves out hosts without a hit", () => {
    expect(find(DOOR, "paksuus")).toEqual(["100 Mitat: Paksuus"]);
    expect(search(panelSets(m, DOOR, fi), "isexternal", fi).hosts).toEqual([]);
    const up = search(panelSets(m, DUCT, fi), "ilmanvaihto", fi).own;
    expect(up.some((s) => s.mark === "up")).toBe(true);
  });

  it("finds nothing: no sets", () => {
    expect(find(WALL, "no such thing")).toEqual([]);
  });
});

describe("open sets", () => {
  const door = panelSets(m, DOOR, fi);
  const own = named(door.own, "Pset_DoorCommon");
  const host = named(door.hosts[0].sets, "Mitat");
  const mine = named(panelSets(m, WALL, fi).own, "Mitat"); // the host's set, as its own
  const V = "properties";

  it("at first: the element's own open, its hosts' closed", () => {
    expect(isOpen({}, own)).toBe(true);
    expect(isOpen({}, host)).toBe(false);
  });

  it("are remembered by the set's name and whose it is", () => {
    let open: OpenSets = withOpen({}, own, false);
    expect(isOpen(open, own)).toBe(false);
    open = withOpen(open, host, true);
    expect(isOpen(open, host)).toBe(true);
    expect(isOpen(open, mine)).toBe(true);
    expect(isOpen(withOpen(open, mine, false), host)).toBe(true);
  });

  it("keep only what differs", () => {
    const open = withOpen(withOpen({}, own, false), host, false);
    expect(Object.keys(open)).toEqual([own.key]);
    expect(withOpen(open, own, true)).toEqual({});
  });

  it("all closed: those not seen yet too, until the user opens one", () => {
    let open = withAllOpen(withOpen({}, host, true), V, false);
    for (const s of [own, host, mine]) expect(isOpen(open, s)).toBe(false);
    open = withOpen(open, mine, true);
    expect(isOpen(open, mine)).toBe(true);
    expect(isOpen(open, own)).toBe(false);
    expect(withOpen(open, mine, false)).toEqual({ "properties:*": false });
    // closing all again forgets the one opened
    expect(withAllOpen(open, V, false)).toEqual({ "properties:*": false });
  });

  it("all opened: the hosts' and those not seen yet too, until the user closes one", () => {
    let open = withAllOpen({}, V, true);
    for (const s of [own, host, mine]) expect(isOpen(open, s)).toBe(true);
    open = withOpen(open, host, false);
    expect(isOpen(open, host)).toBe(false);
    expect(isOpen(open, mine)).toBe(true);
  });

  it("each view apart", () => {
    const quantities = named(panelSets(m, BEAM, fi).own, "Quantities");
    expect(isOpen(withAllOpen({}, V, false), quantities)).toBe(true);
    expect(isOpen(withAllOpen({}, "quantities", false), quantities)).toBe(false);
  });
});
