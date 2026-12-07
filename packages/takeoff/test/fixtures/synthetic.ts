/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// A synthetic IFC4 model written for the data correctness tests, with what it holds counted as it is written: the
// checks compare what the reader and the takeoff make of it with these figures, not with the code under test.
// Millimetres, so every length goes through the unit conversion. Holds: storeys; walls of one type (type pset,
// layered material, classification) each with its own Pset_WallCommon of the same name as the type's and its own
// quantities; pipes in two distribution systems with an FI_Järjestelmä set (and one in none) and their length as a
// property, a valve in both systems; doors; spaces; an element assembly of two plates (in the tree through aggregation only); a covering of a
// wall; a proxy with a count quantity; a door type with its own attributes. Relationships a model may repeat: the
// doors' quantity set related to each door twice, the wall type's set related to the last wall of each storey as its
// own too, the first pipe of each storey assigned to its system twice. Optionally a pipe outside the spatial structure.

export interface SyntheticOptions {
  storeys?: number;
  walls?: number;
  pipes?: number;
  doors?: number;
  spaces?: number;
  /** Write one pipe that no spatial element contains. */
  orphan?: boolean;
}

type Sums = { count: number; length: number; area: number; volume: number };
const zero = (): Sums => ({ count: 0, length: 0, area: 0, volume: 0 });

export interface Synthetic {
  text: string;
  /** Instances per class (schema spelling), the spatial containers included. */
  classes: Record<string, number>;
  /** Building elements (not spatial containers) in the spatial tree. */
  elements: number;
  /** Sums of the elements table: all, per storey name, per system type ("" for none). */
  total: Sums;
  byStorey: Record<string, Sums>;
  bySystemType: Record<string, Sums>;
  /** Rooms: floor area, perimeter, walls (perimeter × height) in total. */
  rooms: { count: number; floor: number; perimeter: number; walls: number };
  /** Building elements that have FI_Järjestelmä through their system. */
  inSystem: number;
  /** Express ids of the elements in both systems (a valve). */
  inTwoSystems: number[];
  globalIds: string[];
}

const B64 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$";
const guid = (n: number) => {
  let s = "";
  for (let i = 0; i < 22; i++, n = Math.floor(n / 64)) s = B64[n % 64] + s;
  return s;
};
/** IFC text: non-ASCII as \X2\…\X0\. */
const str = (s: string) =>
  `'${s.replace(/'/g, "''").replace(/[^\x20-\x7e]/g, (c) => `\\X2\\${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}\\X0\\`)}'`;
/** A STEP real: 3 → "3.", 0.6 → "0.6". */
const real = (n: number) => (Number.isInteger(n) ? `${n}.` : String(n));
const mm = real;

export function synthetic(opts: SyntheticOptions = {}): Synthetic {
  const { storeys = 3, walls = 6, pipes = 8, doors = 3, spaces = 2, orphan = false } = opts;
  const lines: string[] = [];
  let next = 100;
  let gid = 1;
  const globalIds: string[] = [];
  const classes: Record<string, number> = {};
  /** Writes an entity; one of the spatial tree (`cls` given, `tree` not false) is counted with its GlobalId. */
  const add = (body: (id: number, g: string) => string, cls?: string, tree = true): number => {
    const id = next++;
    const g = guid(gid++);
    if (cls && tree) {
      classes[cls] = (classes[cls] ?? 0) + 1;
      globalIds.push(g);
    }
    lines.push(`#${id}=${body(id, g)};`);
    return id;
  };
  const rel = (body: (g: string) => string) => add((_, g) => body(g));
  const list = (ids: number[]) => `(${ids.map((i) => `#${i}`).join(",")})`;
  const total = zero();
  const byStorey: Record<string, Sums> = {};
  const bySystemType: Record<string, Sums> = {};
  const rooms = { count: 0, floor: 0, perimeter: 0, walls: 0 };
  let elements = 0;
  let inSystem = 0;
  const count = (storey: string, systemType: string, s: Partial<Sums>) => {
    elements++;
    for (const o of [total, (byStorey[storey] ??= zero()), (bySystemType[systemType] ??= zero())]) {
      o.count++;
      o.length += s.length ?? 0;
      o.area += s.area ?? 0;
      o.volume += s.volume ?? 0;
    }
  };

  // project, units, spatial structure
  const units = add(
    () =>
      `IFCUNITASSIGNMENT((${[
        add(() => "IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.)"),
        add(() => "IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.)"),
        add(() => "IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.)"),
      ]
        .map((i) => `#${i}`)
        .join(",")}))`,
  );
  const project = add((_, g) => `IFCPROJECT('${g}',$,'Synthetic',$,$,$,$,$,#${units})`, "IfcProject", false);
  const site = add((_, g) => `IFCSITE('${g}',$,'Site',$,$,$,$,$,.ELEMENT.,(60,10,0,0),$,$,$,$)`, "IfcSite");
  const building = add((_, g) => `IFCBUILDING('${g}',$,'Building',$,$,$,$,$,.ELEMENT.,$,$,$)`, "IfcBuilding");
  rel((g) => `IFCRELAGGREGATES('${g}',$,$,$,#${project},(#${site}))`);
  rel((g) => `IFCRELAGGREGATES('${g}',$,$,$,#${site},(#${building}))`);
  const storeyIds: number[] = [];
  const storeyNames: string[] = [];
  for (let s = 0; s < storeys; s++) {
    storeyNames.push(`${s + 1}. krs`);
    storeyIds.push(
      add(
        (_, g) => `IFCBUILDINGSTOREY('${g}',$,${str(storeyNames[s])},$,$,$,$,$,.ELEMENT.,${mm(3000 * s)})`,
        "IfcBuildingStorey",
      ),
    );
  }
  rel((g) => `IFCRELAGGREGATES('${g}',$,$,$,#${building},${list(storeyIds)})`);

  // the wall type: its own property set, a layered material, a classification
  const typePset = add(
    (_, g) =>
      `IFCPROPERTYSET('${g}',$,'Pset_WallCommon',$,(${[
        add(() => "IFCPROPERTYSINGLEVALUE('IsExternal',$,IFCBOOLEAN(.T.),$)"),
        add(() => "IFCPROPERTYSINGLEVALUE('ThermalTransmittance',$,IFCTHERMALTRANSMITTANCEMEASURE(0.17),$)"),
      ]
        .map((i) => `#${i}`)
        .join(",")}))`,
  );
  const wallType = add(
    (_, g) => `IFCWALLTYPE('${g}',$,${str("US-200 Säiliö")},$,$,(#${typePset}),$,$,$,.STANDARD.)`,
    "IfcWallType",
    false,
  );
  const layers = [
    add(() => `IFCMATERIALLAYER(#${add(() => "IFCMATERIAL('Betoni',$,$)")},${mm(160)},$,$,$,$,$)`),
    add(() => `IFCMATERIALLAYER(#${add(() => "IFCMATERIAL('Eriste',$,$)")},${mm(40)},$,$,$,$,$)`),
  ];
  const layerSet = add(() => `IFCMATERIALLAYERSET(${list(layers)},'US-200',$)`);
  rel((g) => `IFCRELASSOCIATESMATERIAL('${g}',$,$,$,(#${wallType}),#${layerSet})`);
  const classification = add(() => "IFCCLASSIFICATION('Rakennustieto',$,$,'Talo 2000',$,$,$)");
  const classRef = add(() => `IFCCLASSIFICATIONREFERENCE($,'1231',${str("Ulkoseinät")},#${classification},$,$)`);

  // systems with FI_Järjestelmä
  const systemTypes = ["Käyttövesi - kylmävesi", "Käyttövesi - lämminvesi"];
  const systems = systemTypes.map((t, i) => {
    const sys = add(
      (_, g) => `IFCDISTRIBUTIONSYSTEM('${g}',$,${str(`KV${i + 1} (0${i + 1})`)},$,$,'KV${i + 1}',.DOMESTICCOLDWATER.)`,
      "IfcDistributionSystem",
      false,
    );
    const props = [
      ["01 Järjestelmälaji", "LVI-JÄRJESTELMÄT"],
      ["04 Järjestelmätyyppi", t],
      ["06 Järjestelmän nimi", `KV${i + 1} (0${i + 1})`],
    ].map(([n, v]) => add(() => `IFCPROPERTYSINGLEVALUE(${str(n)},$,IFCLABEL(${str(v)}),$)`));
    const ps = add((_, g) => `IFCPROPERTYSET('${g}',$,${str("FI_Järjestelmä")},$,${list(props)})`);
    rel((g) => `IFCRELDEFINESBYPROPERTIES('${g}',$,$,$,(#${sys}),#${ps})`);
    return sys;
  });
  const members: number[][] = systems.map(() => []);

  const wallsOf: number[] = [];
  const doorsOf: number[] = [];
  const twice: [number, number][] = [];
  const inTwoSystems: number[] = [];
  const typed: number[] = [];
  for (let s = 0; s < storeys; s++) {
    const st = storeyNames[s];
    const contained: number[] = [];
    for (let i = 0; i < walls; i++) {
      const lengthMm = 1000 * (i + 1) + 100 * s;
      const length = lengthMm / 1000;
      const area = length * 3;
      const volume = area * 0.2;
      const w = add((_, g) => `IFCWALL('${g}',$,'Wall ${s}-${i}',$,$,$,$,'W${s}${i}',.STANDARD.)`, "IfcWall");
      const q = add(
        (_, g) =>
          `IFCELEMENTQUANTITY('${g}',$,'Qto_WallBaseQuantities',$,$,(${[
            add(() => `IFCQUANTITYLENGTH('Length',$,$,${mm(lengthMm)},$)`),
            add(() => `IFCQUANTITYAREA('NetSideArea',$,$,${real(area)},$)`),
            add(() => `IFCQUANTITYVOLUME('NetVolume',$,$,${real(volume)},$)`),
          ]
            .map((x) => `#${x}`)
            .join(",")}))`,
      );
      const own = add(
        (_, g) =>
          `IFCPROPERTYSET('${g}',$,'Pset_WallCommon',$,(#${add(() => `IFCPROPERTYSINGLEVALUE('FireRating',$,IFCLABEL('EI${30 * (1 + (i % 2))}'),$)`)}))`,
      );
      rel((g) => `IFCRELDEFINESBYPROPERTIES('${g}',$,$,$,(#${w}),#${q})`);
      rel((g) => `IFCRELDEFINESBYPROPERTIES('${g}',$,$,$,(#${w}),#${own})`);
      // the type's set as the wall's own too: one set, its own
      if (i === walls - 1) rel((g) => `IFCRELDEFINESBYPROPERTIES('${g}',$,$,$,(#${w}),#${typePset})`);
      typed.push(w);
      wallsOf.push(w);
      contained.push(w);
      count(st, "", { length, area, volume });
    }
    for (let i = 0; i < pipes; i++) {
      const lengthMm = 250 * (i + 1) + 10 * s;
      const sys = i === pipes - 1 ? -1 : i % systems.length; // the last one in no system
      const p = add(
        (_, g) => `IFCPIPESEGMENT('${g}',$,${str(`Putki ${s}-${i}`)},$,$,$,$,$,.RIGIDSEGMENT.)`,
        "IfcPipeSegment",
      );
      const ps = add(
        (_, g) =>
          `IFCPROPERTYSET('${g}',$,'FI_Geometria',$,(#${add(() => `IFCPROPERTYSINGLEVALUE('Pituus',$,IFCLENGTHMEASURE(${mm(lengthMm)}),$)`)}))`,
      );
      rel((g) => `IFCRELDEFINESBYPROPERTIES('${g}',$,$,$,(#${p}),#${ps})`);
      if (sys >= 0) {
        members[sys].push(p);
        inSystem++;
        if (i === 0) twice.push([p, systems[sys]]); // assigned to its system a second time
      }
      contained.push(p);
      count(st, sys >= 0 ? systemTypes[sys] : "", { length: lengthMm / 1000 });
    }
    if (s === 0) {
      // a valve between the two systems: in both
      const v = add((_, g) => `IFCVALVE('${g}',$,${str("Sulkuventtiili")},$,$,$,$,$,.ISOLATING.)`, "IfcValve");
      for (const m of members) m.push(v);
      inSystem++;
      inTwoSystems.push(v);
      contained.push(v);
      count(st, systemTypes.join(" / "), {});
    }
    for (let i = 0; i < doors; i++) {
      const d = add(
        (_, g) => `IFCDOOR('${g}',$,'D${s}${i}',$,$,$,$,$,${mm(2100)},${mm(900)},.DOOR.,.DOUBLE_DOOR_SINGLE_SWING.,$)`,
        "IfcDoor",
      );
      const q = add(
        (_, g) =>
          `IFCELEMENTQUANTITY('${g}',$,'Qto_DoorBaseQuantities',$,$,(#${add(() => "IFCQUANTITYAREA('Area',$,$,1.89,$)")},#${add(() => `IFCQUANTITYLENGTH('Width',$,$,${mm(900)},$)`)}))`,
      );
      // the same set related twice: one set
      rel((g) => `IFCRELDEFINESBYPROPERTIES('${g}',$,$,$,(#${d}),#${q})`);
      rel((g) => `IFCRELDEFINESBYPROPERTIES('${g}',$,$,$,(#${d}),#${q})`);
      doorsOf.push(d);
      contained.push(d);
      count(st, "", { area: 1.89 });
    }
    // an assembly of two plates: the plates are in the tree only through the assembly
    const asm = add(
      (_, g) => `IFCELEMENTASSEMBLY('${g}',$,'Kokoonpano',$,$,$,$,$,$,.USERDEFINED.)`,
      "IfcElementAssembly",
    );
    count(st, "", {});
    const plates = [0, 1].map((i) => {
      const pl = add((_, g) => `IFCPLATE('${g}',$,'Levy ${i}',$,$,$,$,$,.NOTDEFINED.)`, "IfcPlate");
      const q = add(
        (_, g) =>
          `IFCELEMENTQUANTITY('${g}',$,'Qto_PlateBaseQuantities',$,$,(#${add(() => `IFCQUANTITYAREA('NetArea',$,$,${real(1.5 + i)},$)`)}))`,
      );
      rel((g) => `IFCRELDEFINESBYPROPERTIES('${g}',$,$,$,(#${pl}),#${q})`);
      count(st, "", { area: 1.5 + i });
      return pl;
    });
    rel((g) => `IFCRELAGGREGATES('${g}',$,$,$,#${asm},${list(plates)})`);
    contained.push(asm);
    // a covering of the storey's first wall
    const cov = add((_, g) => `IFCCOVERING('${g}',$,'Pinnoite',$,$,$,$,$,.CLADDING.)`, "IfcCovering");
    rel((g) => `IFCRELCOVERSBLDGELEMENTS('${g}',$,$,$,#${contained[0]},(#${cov}))`);
    contained.push(cov);
    count(st, "", {});
    // a proxy with a count
    const px = add(
      (_, g) => `IFCBUILDINGELEMENTPROXY('${g}',$,'Kaivo',$,$,$,$,$,.ELEMENT.)`,
      "IfcBuildingElementProxy",
    );
    const q = add(
      (_, g) => `IFCELEMENTQUANTITY('${g}',$,${str("Määrät")},$,$,(#${add(() => "IFCQUANTITYCOUNT('Kpl',$,$,4.,$)")}))`,
    );
    rel((g) => `IFCRELDEFINESBYPROPERTIES('${g}',$,$,$,(#${px}),#${q})`);
    contained.push(px);
    count(st, "", {});
    rel((g) => `IFCRELCONTAINEDINSPATIALSTRUCTURE('${g}',$,$,$,${list(contained)},#${storeyIds[s]})`);
    // spaces, aggregated by the storey
    const sp: number[] = [];
    for (let i = 0; i < spaces; i++) {
      const floor = 10 + 5 * i;
      const perimeterMm = 13000 + 2000 * i;
      const s1 = add(
        (_, g) => `IFCSPACE('${g}',$,'${s + 1}0${i + 1}',$,$,$,$,${str(`Huone ${i + 1}`)},.ELEMENT.,.SPACE.,${mm(50)})`,
        "IfcSpace",
      );
      const q1 = add(
        (_, g) =>
          `IFCELEMENTQUANTITY('${g}',$,'Qto_SpaceBaseQuantities',$,$,(${[
            add(() => `IFCQUANTITYAREA('NetFloorArea',$,$,${real(floor)},$)`),
            add(() => `IFCQUANTITYLENGTH('GrossPerimeter',$,$,${mm(perimeterMm)},$)`),
            add(() => `IFCQUANTITYLENGTH('Height',$,$,${mm(2500)},$)`),
          ]
            .map((x) => `#${x}`)
            .join(",")}))`,
      );
      rel((g) => `IFCRELDEFINESBYPROPERTIES('${g}',$,$,$,(#${s1}),#${q1})`);
      sp.push(s1);
      rooms.count++;
      rooms.floor += floor;
      rooms.perimeter += perimeterMm / 1000;
      rooms.walls += (perimeterMm / 1000) * 2.5;
    }
    if (sp.length) rel((g) => `IFCRELAGGREGATES('${g}',$,$,$,#${storeyIds[s]},${list(sp)})`);
  }
  rel((g) => `IFCRELDEFINESBYTYPE('${g}',$,$,$,${list(typed)},#${wallType})`);
  const doorType = add(
    (_, g) => `IFCDOORTYPE('${g}',$,'O-10',$,$,$,$,'DT1',$,.DOOR.,.SINGLE_SWING_LEFT.,.T.,$)`,
    "IfcDoorType",
    false,
  );
  if (doorsOf.length) rel((g) => `IFCRELDEFINESBYTYPE('${g}',$,$,$,${list(doorsOf)},#${doorType})`);
  rel((g) => `IFCRELASSOCIATESCLASSIFICATION('${g}',$,$,$,${list(wallsOf)},#${classRef})`);
  systems.forEach((sys, i) => {
    if (members[i].length) rel((g) => `IFCRELASSIGNSTOGROUP('${g}',$,$,$,${list(members[i])},$,#${sys})`);
  });
  for (const [p, sys] of twice) rel((g) => `IFCRELASSIGNSTOGROUP('${g}',$,$,$,(#${p}),$,#${sys})`);
  if (orphan) {
    add((_, g) => `IFCPIPESEGMENT('${g}',$,'Irrallinen',$,$,$,$,$,.RIGIDSEGMENT.)`, "IfcPipeSegment");
    count("", "", {});
  }

  const text = [
    "ISO-10303-21;",
    "HEADER;",
    "FILE_DESCRIPTION(('ViewDefinition [ReferenceView]'),'2;1');",
    "FILE_NAME('synthetic.ifc','2026-12-04T00:00:00',('open-model-viewer'),('open-model-viewer'),'synthetic.ts','','');",
    "FILE_SCHEMA(('IFC4'));",
    "ENDSEC;",
    "DATA;",
    ...lines,
    "ENDSEC;",
    "END-ISO-10303-21;",
    "",
  ].join("\n");
  return { text, classes, elements, total, byStorey, bySystemType, rooms, inSystem, inTwoSystems, globalIds };
}
