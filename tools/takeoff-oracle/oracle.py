# This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
# distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
"""The takeoff tables calculated a second time, independently of the app: IfcOpenShell reads the models, exact decimal
arithmetic adds them up, and the rules are SPEC.md's. Writes what the app's tables must show as JSON; run.ts calculates
the same cases with the app's own code and compares.

    uv run oracle.py job.json

job.json: {"out": folder, "models": {name: path}, "sets": [[name, ..], ..], "classes": {IfcWall: "Walls", ..}}

Nothing here is taken from the app's code (only the words for the classes, from job.json). Developer tool only:
IfcOpenShell is LGPL and is never shipped with or linked into the app.
"""

import hashlib
import json
import re
import sys
from collections import Counter, defaultdict
from decimal import ROUND_HALF_UP, Context, Decimal
from pathlib import Path

import ifcopenshell
import ifcopenshell.geom
import ifcopenshell.ifcopenshell_wrapper as wrapper

CTX = Context(prec=60)
SIG12 = Context(prec=12, rounding=ROUND_HALF_UP)
SIG6 = Context(prec=6, rounding=ROUND_HALF_UP)
SIG3 = Context(prec=3, rounding=ROUND_HALF_UP)

# ---------------------------------------------------------------- figures and text


def dec(x):
    """The decimal number a float was written as (its shortest form)."""
    return x if isinstance(x, Decimal) else Decimal(repr(x))


def clean(d):
    """§2.7: 12 significant digits."""
    return SIG12.plus(d)


def shortest(d):
    """A figure as text in its shortest form: 2, 0.15, 1.5e-7."""
    if d == 0:
        return "0"
    d = d.normalize()
    if Decimal("1e-6") <= abs(d) < Decimal("1e21"):
        return format(d, "f")
    sign, digits, exp = d.as_tuple()
    s = "".join(map(str, digits))
    e = len(s) - 1 + exp
    return f"{'-' if sign else ''}{s[0]}{'.' + s[1:] if len(s) > 1 else ''}e{'+' if e > 0 else ''}{e}"


def same_value(d):
    """§5.2: the figure two rows must share to be the same value."""
    return SIG6.plus(d) if abs(d) < 1 else d.quantize(Decimal("0.000001"), ROUND_HALF_UP, CTX)


def shown(d, digits):
    """§5.6."""
    if Decimal("1e-12") <= abs(d) < 1:
        digits = max(digits, -SIG3.plus(d).normalize().as_tuple().exponent)
    return rounded(d, digits)


def rounded(d, digits):
    r = d.quantize(Decimal(1).scaleb(-digits), ROUND_HALF_UP, CTX)
    s = format(r, "f")
    return s[1:] if r == 0 and s.startswith("-") else s


def text(v):
    """A value inside a joined text."""
    if v is None:
        return ""
    if isinstance(v, bool):
        return "true" if v else "false"
    if isinstance(v, (int, float, Decimal)):
        return shortest(clean(dec(v)))
    return str(v)


def distinct(values):
    return list(dict.fromkeys(values))


def plain(v):
    """A bare value of an IfcValue: text, Decimal, bool or None."""
    if v is None:
        return None
    if isinstance(v, ifcopenshell.entity_instance):
        if v.id():
            return None
        v = v.wrappedValue
    if isinstance(v, bool):
        return v
    if isinstance(v, (int, float)):
        return dec(v)
    if v == "UNKNOWN":
        return None
    return v


# ---------------------------------------------------------------- units (§2)

PREFIX = {
    "EXA": 18, "PETA": 15, "TERA": 12, "GIGA": 9, "MEGA": 6, "KILO": 3, "HECTO": 2, "DECA": 1, None: 0,
    "DECI": -1, "CENTI": -2, "MILLI": -3, "MICRO": -6, "NANO": -9, "PICO": -12, "FEMTO": -15, "ATTO": -18,
}  # fmt: skip
# IFC's SI units: unit type and name → its symbols with their powers, and the power of ten to the SI unit
SI = {
    ("LENGTHUNIT", "METRE"): ({"m": 1}, 0),
    ("AREAUNIT", "SQUARE_METRE"): ({"m": 2}, 0),
    ("VOLUMEUNIT", "CUBIC_METRE"): ({"m": 3}, 0),
    ("MASSUNIT", "GRAM"): ({"kg": 1}, -3),
    ("THERMODYNAMICTEMPERATUREUNIT", "DEGREE_CELSIUS"): ({"°C": 1}, 0),
    **{(kind + "UNIT", name): ({symbol: 1}, 0) for kind, name, symbol in (
        ("TIME", "SECOND", "s"), ("ELECTRICCURRENT", "AMPERE", "A"), ("THERMODYNAMICTEMPERATURE", "KELVIN", "K"),
        ("AMOUNTOFSUBSTANCE", "MOLE", "mol"), ("LUMINOUSINTENSITY", "CANDELA", "cd"), ("PLANEANGLE", "RADIAN", "rad"),
        ("SOLIDANGLE", "STERADIAN", "sr"), ("FREQUENCY", "HERTZ", "Hz"), ("FORCE", "NEWTON", "N"),
        ("PRESSURE", "PASCAL", "Pa"), ("ENERGY", "JOULE", "J"), ("POWER", "WATT", "W"),
        ("ELECTRICCHARGE", "COULOMB", "C"), ("ELECTRICVOLTAGE", "VOLT", "V"), ("ELECTRICCAPACITANCE", "FARAD", "F"),
        ("ELECTRICRESISTANCE", "OHM", "Ω"), ("ELECTRICCONDUCTANCE", "SIEMENS", "S"), ("MAGNETICFLUX", "WEBER", "Wb"),
        ("MAGNETICFLUXDENSITY", "TESLA", "T"), ("INDUCTANCE", "HENRY", "H"), ("LUMINOUSFLUX", "LUMEN", "lm"),
        ("ILLUMINANCE", "LUX", "lx"), ("RADIOACTIVITY", "BECQUEREL", "Bq"), ("ABSORBEDDOSE", "GRAY", "Gy"),
        ("DOSEEQUIVALENT", "SIEVERT", "Sv"),
    )},
}  # fmt: skip
ORDER = "W J N Pa kg mol A V C F Ω S Wb T H cd lm lx Hz Bq Gy Sv m s K °C rad sr".split()
PI = Decimal("3.14159265358979323846264338327950288419716939937510")
LABEL = {"LENGTHUNIT": "m", "AREAUNIT": "m²", "VOLUMEUNIT": "m³", "MASSUNIT": "kg", "TIMEUNIT": "s"}
MEASURE = {
    "IfcLengthMeasure": "LENGTHUNIT",
    "IfcPositiveLengthMeasure": "LENGTHUNIT",
    "IfcNonNegativeLengthMeasure": "LENGTHUNIT",
    "IfcAreaMeasure": "AREAUNIT",
    "IfcVolumeMeasure": "VOLUMEUNIT",
}
QUANTITY = {
    "IfcQuantityLength": ("LengthValue", "LENGTHUNIT"),
    "IfcQuantityArea": ("AreaValue", "AREAUNIT"),
    "IfcQuantityVolume": ("VolumeValue", "VOLUMEUNIT"),
    "IfcQuantityWeight": ("WeightValue", "MASSUNIT"),
    "IfcQuantityTime": ("TimeValue", "TIMEUNIT"),
    "IfcQuantityCount": ("CountValue", None),
    "IfcQuantityNumber": ("NumberValue", None),
}


def si_of(u):
    """§2.3: the SI units a unit is made of, as {symbol: power}, and what one of it is in them; or None."""
    if u.is_a("IfcSIUnit"):
        si = SI.get((u.UnitType, u.Name))
        return si and (si[0], Decimal(1).scaleb(PREFIX[u.Prefix] * next(iter(si[0].values())) + si[1]))
    if u.is_a() == "IfcConversionBasedUnit":
        base = u.ConversionFactor.UnitComponent
        if not base.is_a("IfcNamedUnit") or base.UnitType != u.UnitType:
            return None
        si, factor = si_of(base), dec(u.ConversionFactor.ValueComponent.wrappedValue)
        return (si[0], CTX.multiply(factor, si[1])) if si and factor > 0 else None
    if u.is_a("IfcDerivedUnit"):
        powers, one = Counter(), Decimal(1)
        for e in u.Elements:
            si = si_of(e.Unit)
            if not si:
                return None
            for symbol, power in si[0].items():
                powers["K" if symbol == "°C" else symbol] += power * e.Exponent
            one = CTX.multiply(one, CTX.power(si[1], e.Exponent))
        powers = {k: v for k, v in powers.items() if v}
        return (powers, one) if powers and powers != {"K": 1} else None
    return None


def unit_of(u):
    """§2.3–5: (label, what one of it is) of a property's own unit, or None."""
    si = si_of(u)
    if not si or (u.is_a("IfcConversionBasedUnit") and u.UnitType == "THERMODYNAMICTEMPERATUREUNIT"):
        return None
    powers, one = si
    if powers == {"rad": 1}:
        one = CTX.divide(CTX.multiply(one, 180), PI)
        return "°", Decimal(1) if abs(one - 1) < Decimal("1e-6") else one

    def product(sign):
        up = sorted(((ORDER.index(k), k, v * sign) for k, v in powers.items() if v * sign > 0))
        return [k + (str(v).translate(str.maketrans("0123456789", "⁰¹²³⁴⁵⁶⁷⁸⁹")) if v > 1 else "") for _, k, v in up]

    over, under = "·".join(product(1)) or "1", product(-1)
    if len(under) > 1:
        return f"{over}/({'·'.join(under)})", one
    return f"{over}/{under[0]}" if under else over, one


SYSTEM_TYPE_NAMES = ("järjestelmätyyppi", "systemtype", "system type")


def strip_code(name):
    """A name without a code in brackets at its end."""
    return re.sub(r"\s*\([^)]*\)\s*$", "", name or "")


class Model:
    def __init__(self, name, path):
        self.label = name
        self.f = f = ifcopenshell.open(path)
        self.schema = wrapper.schema_by_name(f.schema_identifier)
        self.unit = {}
        self.project = f.by_type("IfcProject")[0]
        ua = self.project.UnitsInContext
        for u in ua.Units if ua else ():
            kind = getattr(u, "UnitType", None)
            if kind in LABEL:
                si = si_of(u)
                self.unit[kind] = si and (LABEL[kind], si[1])
        self._relations()
        self._structure()
        self.set_cache = {}
        self.own_cache = {}
        self.place_cache = {}

    # ------------------------------------------------------------ figures

    def measure(self, value, kind, own_unit, temperature=False):
        """(figure, unit) of a number that is a measure of a kind (or None), with the unit its property states."""
        if not isinstance(value, Decimal):
            return value, None
        if own_unit is not None:
            u = unit_of(own_unit)
            if u and (u[0] != LABEL[kind] if kind else u[0] == "s"):
                u = None
        else:
            u = self.unit.get(kind) if kind else None
        if not u or (u[0] == "s" and u[1] != 1):
            return value, None
        value = CTX.multiply(value, u[1])
        if temperature and u[0] == "K":
            return value - Decimal("273.15"), "°C"
        return value, u[0]

    # ------------------------------------------------------------ relations

    def _relations(self):
        f = self.f
        by = lambda cls: sorted(f.by_type(cls), key=lambda r: r.id())  # noqa: E731
        self.sets_of = defaultdict(list)
        self.type_of = {}
        self.material_of = {}
        self.class_of = defaultdict(list)
        self.groups_of = defaultdict(list)
        self.coverings = defaultdict(list)
        self.covers = {}
        self.hosts_of = defaultdict(set)

        def once(lst, x):
            if x not in lst:
                lst.append(x)

        for r in by("IfcRelDefinesByProperties"):
            d = r.RelatingPropertyDefinition
            for s in d if isinstance(d, tuple) else [d]:
                for o in r.RelatedObjects or ():
                    if o:
                        once(self.sets_of[o.id()], s)
        for r in by("IfcRelDefinesByType"):
            for o in r.RelatedObjects or ():
                self.type_of[o.id()] = r.RelatingType
        for r in by("IfcRelAssociatesMaterial"):
            for o in r.RelatedObjects or ():
                self.material_of[o.id()] = r.RelatingMaterial
        for r in by("IfcRelAssociatesClassification"):
            for o in r.RelatedObjects or ():
                once(self.class_of[o.id()], r.RelatingClassification)
        for r in by("IfcRelAssignsToGroup"):
            for o in r.RelatedObjects or ():
                once(self.groups_of[o.id()], r.RelatingGroup)
        for r in by("IfcRelCoversBldgElements"):
            for c in r.RelatedCoverings or ():
                once(self.coverings[r.RelatingBuildingElement.id()], c)
                self.covers[c.id()] = r.RelatingBuildingElement
                self.hosts_of[c.id()].add((0, r.RelatingBuildingElement.id()))
        void = {}
        for r in by("IfcRelVoidsElement"):
            void.setdefault(r.RelatedOpeningElement.id(), r.RelatingBuildingElement)
        for r in by("IfcRelFillsElement"):
            h = void.get(r.RelatingOpeningElement.id())
            if h and r.RelatedBuildingElement:
                self.hosts_of[r.RelatedBuildingElement.id()].add((1, h.id()))
        for r in by("IfcRelNests"):
            for o in r.RelatedObjects or ():
                self.hosts_of[o.id()].add((2, r.RelatingObject.id()))
        for r in (r for r in by("IfcRelAggregates") if r.RelatingObject):
            for o in r.RelatedObjects or ():
                self.hosts_of[o.id()].add((3, r.RelatingObject.id()))

    # ------------------------------------------------------------ the structure (§1)

    def _structure(self):
        f = self.f

        def building(o):
            return o.is_a("IfcElement") and not o.is_a("IfcFeatureElement") and not o.is_a("IfcVirtualElement")

        # SPEC 1.2: what each object may be under, the best first
        above, below = defaultdict(list), defaultdict(set)
        for cls, whole, parts in (
            ("IfcRelAggregates", "RelatingObject", "RelatedObjects"),
            ("IfcRelContainedInSpatialStructure", "RelatingStructure", "RelatedElements"),
            ("IfcRelNests", "RelatingObject", "RelatedObjects"),
        ):
            for r in sorted(f.by_type(cls), key=lambda r: r.id()):
                p = getattr(r, whole)
                for o in getattr(r, parts) or ():
                    if o and p and o != p and (cls != "IfcRelNests" or building(o)):
                        above[o.id()].append(p)
                        below[p.id()].add(o.id())
        leads = {self.project.id()}
        todo = [self.project.id()]
        while todo:
            for c in below[todo.pop()] - leads:
                leads.add(c)
                todo.append(c)
        parent = {o: next((p for p in ps if p.id() in leads), ps[0]) for o, ps in above.items()}
        # 1.3: those left outside, under the project
        for o in sorted(f.by_type("IfcElement") + f.by_type("IfcSpatialStructureElement"), key=lambda o: o.id()):
            if not (building(o) or o.is_a("IfcSpatialStructureElement")):
                continue
            chain = [o]
            while (p := parent.get(chain[-1].id())) and p not in chain:
                chain.append(p)
            if self.project not in chain:
                top = [x for x in chain if building(x) or x.is_a("IfcSpatialStructureElement")][-1]
                parent[top.id()] = self.project
        self.parent = parent
        self.children = children = defaultdict(list)
        for o, p in parent.items():
            children[p.id()].append(f.by_id(o))
        self.structure, seen, stack = [], set(), [self.project]
        while stack:
            o = stack.pop()
            if o.id() in seen:
                continue
            seen.add(o.id())
            self.structure.append(o)
            stack.extend(reversed(children[o.id()]))

        def spatial(o):
            return o.is_a("IfcProject") or o.is_a("IfcSpatialStructureElement") or o.is_a("IfcSpatialElement")

        self.elements = [o for o in self.structure if not spatial(o)]
        self.rooms = [o for o in self.structure if o.is_a("IfcSpace")]
        self.element_ids = {o.id() for o in self.elements}
        # SPEC 1.1: every one in the file, once
        for rows, every in (
            (filter(building, self.elements), filter(building, f.by_type("IfcElement"))),
            (self.rooms, f.by_type("IfcSpace")),
        ):
            if sorted(o.id() for o in rows) != sorted(o.id() for o in every):
                raise SystemExit(f"{self.label}: the oracle's rows are not the file's elements")

    def storey(self, o):
        seen = set()
        while o and o.id() not in seen:
            seen.add(o.id())
            if o.is_a("IfcBuildingStorey"):
                return o.Name or getattr(o, "LongName", None) or ""
            o = self.parent.get(o.id())
        return ""

    # ------------------------------------------------------------ sets: (name, kind, {property: (value, unit)})

    def pset(self, s):
        """A property or quantity set as (name, kind, properties), or None."""
        if s.id() in self.set_cache:
            return self.set_cache[s.id()]
        out = None
        props = {}
        if s.is_a("IfcElementQuantity"):
            self._quantities(s.Quantities or (), "", props)
            out = (s.Name or "Quantities", "qto", props)
        elif s.is_a("IfcPropertySet") or s.is_a("IfcExtendedMaterialProperties"):
            self._properties(s.HasProperties or (), "", props)
            out = (s.Name or "Properties", "pset", props)
            if not s.HasProperties:
                out = (s.Name or "Properties", "pset", {})
        self.set_cache[s.id()] = out
        return out

    def _quantities(self, items, prefix, out):
        for q in items:
            name = prefix + (q.Name or "")
            if q.is_a("IfcPhysicalComplexQuantity"):
                self._quantities(q.HasQuantities or (), name + ".", out)
                continue
            attr, kind = QUANTITY[q.is_a()]
            value = plain(getattr(q, attr))
            if q.is_a("IfcQuantityCount"):
                v = (value, "pcs")
            else:
                v = self.measure(value, kind, q.Unit)
            out.setdefault(name, v)

    def _properties(self, items, prefix, out):
        for p in items:
            name = prefix + (p.Name or "")
            if p.is_a("IfcComplexProperty"):
                self._properties(p.HasProperties or (), name + ".", out)
                continue
            v = (None, None)
            m = lambda x: self.measure(  # noqa: E731
                plain(x), x and MEASURE.get(x.is_a()), p.Unit, x and x.is_a("IfcThermodynamicTemperatureMeasure")
            )
            if p.is_a("IfcPropertySingleValue"):
                v = m(p.NominalValue)
            elif p.is_a("IfcPropertyEnumeratedValue"):
                v = (", ".join(text(plain(x)) for x in p.EnumerationValues or ()), None)
            elif p.is_a("IfcPropertyListValue"):
                v = (", ".join(text(plain(x)) for x in p.ListValues or ()), None)
            elif p.is_a("IfcPropertyBoundedValue"):
                lo, hi = m(p.LowerBoundValue), m(p.UpperBoundValue)
                point = m(p.SetPointValue) if hasattr(p, "SetPointValue") else (None, None)
                unit = lo[1] or hi[1] or point[1]
                if point[0] is not None:
                    v = point[0], unit
                else:
                    ends = " – ".join(text(x) for x in (lo[0], hi[0]) if x is not None)
                    v = f"{ends} {unit}" if unit else ends, None
            elif p.is_a("IfcPropertyTableValue"):
                a, b = p.DefiningValues or (), p.DefinedValues or ()
                cell = lambda x: "null" if x is None else text(x)  # noqa: E731
                v = (
                    ", ".join(f"{cell(plain(x))}: {cell(plain(b[i]) if i < len(b) else None)}" for i, x in enumerate(a)),
                    None,
                )
            elif p.is_a("IfcPropertyReferenceValue"):
                v = (f"#{p.PropertyReference.id()}" if p.PropertyReference else None, None)
            if name not in out or out[name][0] in (None, ""):
                out[name] = v

    def attributes(self, o, skip=()):
        out = {}
        decl = self.schema.declaration_by_name(o.is_a())
        for i, a in enumerate(decl.all_attributes()):
            raw = o[i]
            if raw is None or a.name() in skip:
                continue
            t = a.type_of_attribute()
            names = []
            while t is not None:
                if isinstance(t, wrapper.named_type):
                    t = t.declared_type()
                elif isinstance(t, wrapper.type_declaration):
                    names.append(t.name())
                    t = t.declared_type()
                else:
                    break
            if isinstance(raw, tuple):
                if any(isinstance(x, ifcopenshell.entity_instance) and x.id() for x in raw):
                    continue
                v = ", ".join(text(plain(x)) for x in raw if x not in (None, ""))
            elif isinstance(raw, ifcopenshell.entity_instance) and raw.id():
                continue
            else:
                v = plain(raw)
            if v is None or v == "":
                continue
            kind = next((MEASURE[n] for n in names if n in MEASURE), None)
            out[a.name()] = self.measure(v, kind, None)
        return out

    def name(self, o):
        return getattr(o, "Name", None) or ""

    def material(self, m):
        names, out = [], {}

        def layers(ls):
            items = ls.MaterialLayers or ()
            for x in items:
                names.append((self.name(x.Material) if x.Material else "") or getattr(x, "Name", None) or "")
            if ls.LayerSetName:
                out["Layer set"] = (ls.LayerSetName, None)
            thick = [self.measure(dec(x.LayerThickness), "LENGTHUNIT", None) for x in items]
            if items:
                mm = [
                    f"{rounded(t[0] * 1000, 0)} mm" if t[1] else text(t[0])
                    for t in thick
                ]
                out["Layers"] = (" / ".join(f"{n or '?'} {t}" for n, t in zip(names, mm)), None)
                out["Thickness"] = (sum((t[0] for t in thick), Decimal(0)), thick[0][1])

        if m.is_a("IfcMaterialLayerSetUsage"):
            layers(m.ForLayerSet)
        elif m.is_a("IfcMaterialLayerSet"):
            layers(m)
        elif m.is_a("IfcMaterialList"):
            names += [self.name(x) for x in m.Materials]
        elif m.is_a("IfcMaterialConstituentSet"):
            names += [self.name(x.Material) for x in m.MaterialConstituents or ()]
        elif m.is_a("IfcMaterialProfileSetUsage") or m.is_a("IfcMaterialProfileSet"):
            ps = m.ForProfileSet if m.is_a("IfcMaterialProfileSetUsage") else m
            names += [self.name(x.Material) if x.Material else "" for x in ps.MaterialProfiles]
        else:
            names.append(self.name(m))
        v = " / ".join(distinct(n for n in names if n))
        return {**({"Material": (v, None)} if v else {}), **out}

    def classification(self, refs):
        out = {}
        for c in refs:
            code = getattr(c, "Identification", None) or getattr(c, "ItemReference", None) or ""
            src = getattr(c, "ReferencedSource", None)
            while src is not None and not src.is_a("IfcClassification"):
                src = getattr(src, "ReferencedSource", None)
            v = " ".join(x for x in (code, c.Name) if x)
            if v:
                out.setdefault((src.Name if src else "") or "Classification", (v, None))
        return out

    def is_system(self, g):
        return g.is_a("IfcSystem") or g.is_a("IfcZone") is False and g.is_a().upper().endswith("SYSTEM")

    def above(self, gs):
        """[(group, steps up)] of the systems and groups the given ones are in, nearest first."""
        seen = {g.id() for g in gs}
        out, level, d = [], list(gs), 1
        while level:
            nxt = []
            for g in level:
                for a in self.groups_of.get(g.id(), ()):
                    if a.id() not in seen:
                        seen.add(a.id())
                        nxt.append(a)
                        out.append((a, d))
            level, d = nxt, d + 1
        return out

    def group_card(self, gs):
        def col(f):
            return " / ".join(distinct(v for v in map(f, gs) if v))

        def first(*vs):
            return next((v for v in vs if v is not None), None)

        a = getattr
        rows = {
            "Name": col(self.name),
            "Code": col(lambda g: first(a(g, "LongName", None), g.Description)),
            "Type": col(self.declared_type),
            "IFC class": col(lambda g: g.is_a()),
            "Part of": col(lambda g: " › ".join(n for n in (self.name(x) for x, _ in self.above([g])) if n)),
        }
        return {k: (v, None) for k, v in rows.items() if v}

    def merged_sets(self, gs):
        """§4.2: the sets of the systems (or groups), one per name."""
        by = {}
        for g in gs:
            for s in self.sets_of.get(g.id(), ()):
                p = self.pset(s)
                if p:
                    ids = by.setdefault((p[0], p[1]), [])
                    if s.id() not in ids:
                        ids.append(s.id())
        out = []
        for (name, kind), ids in by.items():
            sets = [self.set_cache[i] for i in ids]
            if len(sets) == 1:
                out.append((tuple(ids), name, kind, sets[0][2]))
                continue
            props = {}
            for n in distinct(n for s in sets for n in s[2]):
                vals = {}
                for s in sets:
                    v = s[2].get(n)
                    if v and v[0] not in (None, ""):
                        vals.setdefault(text(v[0]), v)
                props[n] = (
                    (None, None)
                    if not vals
                    else next(iter(vals.values())) if len(vals) == 1 else (" / ".join(vals), None)
                )
            out.append((tuple(ids), name, kind, props))
        return out

    def sets(self, o):
        """Everything the model says of an object, in the order a column looks for its value (§4.1), as
        [(scope, set, kind, source, properties)]; source: own, type, group; scope: "" or "up"."""
        if o.id() in self.own_cache:
            return self.own_cache[o.id()]
        t = self.type_of.get(o.id())
        head, psets, groups, up = [], [], [], []
        a = self.attributes(o)
        if a:
            head.append(("", "Attributes", "attr", "own", a))
        if t:
            props = {k: (v, None) for k, v in (("Name", self.name(t)), ("IFC class", t.is_a())) if v}
            head.append(("", "Type", "type", "own", {**props, **self.attributes(t, ("GlobalId", "Name"))}))
        m = self.material_of.get(o.id()) or (t and self.material_of.get(t.id()))
        if m:
            head.append(("", "Material", "material", "own", self.material(m)))
        refs = [*self.class_of.get(o.id(), ()), *(self.class_of.get(t.id(), ()) if t else ())]
        if refs:
            head.append(("", "Classification", "class", "own", self.classification(refs)))
        gs = self.groups_of.get(o.id(), [])
        seen = set()
        for kind, some in (
            ("System", [g for g in gs if self.is_system(g)]),
            ("Group", [g for g in gs if not self.is_system(g)]),
        ):
            if some:
                head.append(("", kind, kind.lower(), "own", self.group_card(some)))
                for ids, name, k, props in self.merged_sets(some):
                    if ids not in seen:
                        seen.add(ids)
                        groups.append(("", name, k, "group", props))
        seen_up = set()
        for g, d in self.above(gs):
            for s in self.sets_of.get(g.id(), ()):
                p = self.pset(s)
                if p and (d, s.id()) not in seen_up:
                    seen_up.add((d, s.id()))
                    up.append(("up", p[0], p[1], "group", p[2]))
        rel = {}
        if self.coverings.get(o.id()):
            rel["Coverings"] = " / ".join(
                distinct(
                    self.name(c) or (self.name(self.type_of[c.id()]) if c.id() in self.type_of else "")
                    for c in self.coverings[o.id()]
                )
            )
        if o.id() in self.covers:
            h = self.covers[o.id()]
            rel["Covers"] = self.name(h) or h.is_a()
        rel = {k: (v, None) for k, v in rel.items() if v}
        if rel:
            head.append(("", "Relations", "rel", "own", rel))
        own = self.sets_of.get(o.id(), [])
        for s in own:
            p = self.pset(s)
            if p:
                psets.append(("", p[0], p[1], "own", p[2]))
        for s in (t.HasPropertySets or ()) if t else ():
            p = self.pset(s)
            if p and s not in own:
                psets.append(("", p[0], p[1], "type", p[2]))
        psets.sort(key=lambda s: ("own", "type").index(s[3]) * 2 + (s[2] == "pset"))
        out = [s for s in head if s[4]] + psets + [s for s in groups if s[4]] + [s for s in up if s[4]]
        self.own_cache[o.id()] = out
        return out

    def host_sets(self, o):
        """§4.3: what its hosts say, nearest first."""
        out, seen, level = [], {o.id()}, [o.id()]
        while level:
            nxt = []
            for i in level:
                for _, h in sorted(self.hosts_of.get(i, ())):
                    if h in seen or h not in self.element_ids or i not in self.element_ids:
                        continue
                    seen.add(h)
                    nxt.append(h)
                    for _, name, kind, _, props in self.sets(self.f.by_id(h)):
                        if kind not in ("attr", "rel"):
                            out.append(("host", name, kind, "host", props))
            level = nxt
        return out

    # ------------------------------------------------------------ the tables' own columns (§3)

    def quantity(self, o, names, unit, base):
        sets = self.sets(o)
        for source in ("own", "type"):
            mine = [s for s in sets if s[0] == "" and s[3] == source and s[2] in ("qto", "pset")]
            order = (
                [s for s in mine if s[2] == "qto" and base(s[1])]
                + [s for s in mine if s[2] == "qto"]
                + [s for s in mine if s[2] == "pset" and base(s[1])]
                + [s for s in mine if s[2] == "pset"]
            )
            for n in names:
                for s in order:
                    for p, (v, u) in s[4].items():
                        if p.lower() == n.lower() and isinstance(v, Decimal) and u == unit:
                            return clean(v)
        return None

    def text_property(self, o, names):
        for s in self.sets(o):
            if s[0] == "" and s[3] in ("own", "type") and s[2] in ("qto", "pset"):
                for p, (v, _) in s[4].items():
                    if p in names and v not in (None, ""):
                        return text(v)
        return ""

    def system_prop(self, g, names):
        """The first value of a property of the system's with one of these names, with or without a number before it."""
        for s in self.sets_of.get(g.id(), ()):
            p = self.pset(s)
            for n, (v, _) in (p[2] if p else {}).items():
                bare = re.sub(r"^\d+\s+", "", n).strip().lower()
                if bare in names and v not in (None, ""):
                    return text(v)
        return ""

    def declared_type(self, g):
        """§4.1: the Type a system or group's set says: a system's Järjestelmätyyppi, else a PredefinedType that is not
        NOTDEFINED or USERDEFINED, else ObjectType."""
        t = self.system_prop(g, SYSTEM_TYPE_NAMES) if self.is_system(g) else ""
        if t:
            return t
        pre = getattr(g, "PredefinedType", None)
        return pre if pre and pre not in ("NOTDEFINED", "USERDEFINED") else g.ObjectType

    def system_type(self, g):
        t = self.system_prop(g, SYSTEM_TYPE_NAMES)
        if t:
            return t
        pre = getattr(g, "PredefinedType", None)
        if pre and pre not in ("NOTDEFINED", "USERDEFINED"):
            return pre
        return (
            g.ObjectType
            or strip_code(self.system_prop(g, ("järjestelmän nimi",)))
            or strip_code(self.name(g))
            or f"#{g.id()}"
        )

    # ------------------------------------------------------------ layers (§6)

    def layers(self, o):
        """The names of the layers an element is on: what each thing it is drawn with says it is assigned to."""
        shape = getattr(o, "Representation", None)
        names, seen, todo = set(), set(), list(shape.Representations or ()) if shape else []
        while todo:
            x = todo.pop()
            if x is None or x.id() in seen:
                continue
            seen.add(x.id())
            # of an item it is LayerAssignments in IFC2X3, LayerAssignment in IFC4
            for a in getattr(x, "LayerAssignments", None) or getattr(x, "LayerAssignment", None) or ():
                if a.Name:
                    names.add(a.Name)
            if x.is_a("IfcRepresentation"):
                todo.extend(x.Items or ())
            elif x.is_a("IfcMappedItem"):
                todo.append(x.MappingSource.MappedRepresentation)
        return sorted(names, key=lambda n: n.encode("utf-16-be"))

    def row(self, o, table, classes):
        base = lambda n: n.endswith("BaseQuantities")  # noqa: E731
        if table == "rooms":
            base = lambda n: n.lower().startswith("qto_space")  # noqa: E731
            q = lambda names, unit: self.quantity(o, names, unit, base)  # noqa: E731
            per = q(["GrossPerimeter", "NetPerimeter", "Perimeter"], "m")
            height = q(["Height", "FinishCeilingHeight", "NetHeight"], "m")
            walls = q(["NetWallArea", "GrossWallArea", "WallArea"], "m²")
            computed = walls is None and per is not None and height is not None
            return {
                "storey": self.storey(o),
                "name": o.Name or "",
                "longName": (o.LongName or "") if (o.LongName or "") != (o.Name or "") else "",
                "finish": self.text_property(o, ["Finish", "Pintakäsittely"]),
                "count": Decimal(1),
                "floor": q(["NetFloorArea", "GrossFloorArea", "Area", "NetArea"], "m²"),
                "walls": clean(per * height) if computed else walls,
                "perimeter": per,
                "height": height,
                "note": "walls = perimeter × height" if computed else "",
            }
        q = lambda names, unit: self.quantity(o, names, unit, base)  # noqa: E731
        cls = o.is_a()
        systems = [g for g in self.groups_of.get(o.id(), []) if self.is_system(g)]
        t = self.type_of.get(o.id())
        return {
            "cls": classes.get(cls, cls),
            "storey": self.storey(o),
            "type": self.text_property(o, ["WallType"]) or getattr(o, "ObjectType", None) or (self.name(t) if t else ""),
            "systemType": " / ".join(distinct(self.system_type(g) for g in systems)),
            "system": " / ".join(distinct(self.name(g) or f"#{g.id()}" for g in systems)),
            "layers": " / ".join(self.layers(o)),
            "name": o.Name or "",
            "ifc": cls,
            "count": Decimal(1),
            "length": None if cls in ("IfcDoor", "IfcWindow") else q(["Length", "Pituus"], "m"),
            "area": q(
                ["NetSideArea", "NetArea", "NetFloorArea", "Area", "GrossSideArea", "GrossArea", "GrossFloorArea",
                 "Pinta-ala", "Ala"], "m²"),  # fmt: skip
            "volume": q(["NetVolume", "GrossVolume", "Tilavuus"], "m³"),
        }

    # ------------------------------------------------------------ where it is (§1.7)

    def place(self, o):
        """The box around the object's geometry, else around everything under it; None: there is no geometry."""
        if o.id() not in self.place_cache:
            own = self._box(o)
            self.place_cache[o.id()] = own or around(self._under(o, {o.id()}))
        return self.place_cache[o.id()]

    def _under(self, o, seen):
        for c in self.children[o.id()]:
            if c.id() not in seen:
                seen.add(c.id())
                yield self._box(c)
                yield from self._under(c, seen)

    def _box(self, o):
        if not getattr(o, "Representation", None):
            return None
        settings = ifcopenshell.geom.settings()
        settings.set("use-world-coords", True)
        try:
            v = ifcopenshell.geom.create_shape(settings, o).geometry.verts
        except RuntimeError:
            return None
        return [f(v[k::3]) for f in (min, max) for k in range(3)] if v else None

    def figures(self, o, row, table):
        """Its figures: the table's own, and those of its quantity sets and its type's."""
        out = {k: row[k] for k, d in COLS[table] if d is not None and row[k] is not None}
        for scope, name, kind, source, ps in self.sets(o):
            if scope == "" and kind == "qto" and source != "group":
                for p, (v, u) in ps.items():
                    if isinstance(v, Decimal):
                        out[(name, source, p, u)] = v
        return out

    def table(self, table, classes):
        """[(identity, own columns, {(scope, set, property): [(value, unit, kind, source), ..]}, layers)]"""
        out = []
        for o in self.elements if table == "elements" else self.rooms:
            props = defaultdict(list)
            for scope, name, kind, source, ps in [*self.sets(o), *self.host_sets(o)]:
                for p, (v, u) in ps.items():
                    if p:
                        props[(scope, name, p)].append((v, u, kind, source))
            row = self.row(o, table, classes)
            out.append((f"{self.label}/{o.GlobalId}/{o.id()}", row, props, self.layers(o)))
        return out


# ---------------------------------------------------------------- tables, cases

COLS = {
    "elements": [("cls", None), ("storey", None), ("type", None), ("systemType", None), ("system", None),
                 ("layers", None), ("name", None), ("ifc", None), ("count", 0), ("length", 1), ("area", 1), ("volume", 2)],
    "rooms": [("storey", None), ("name", None), ("longName", None), ("finish", None), ("count", 0), ("floor", 1),
              ("walls", 1), ("perimeter", 1), ("height", 2), ("note", None)],
}  # fmt: skip
GROUPABLE = {"elements": ["cls", "storey", "type", "systemType", "system", "layers", "name", "ifc"],
             "rooms": ["storey", "name", "longName", "finish"]}  # fmt: skip
NOSUM = {"height"}
MERGE = ["cls", "ifc", "storey", "type", "systemType", "system", "layers"]
DEFAULT = {"elements": ["cls", "type"], "rooms": ["storey"]}
HIDDEN = {"elements": ["ifc", "name", "layers"], "rooms": []}
TRIPLES = {
    "elements": [["cls", "storey", "type"], ["storey", "cls", "type"], ["systemType", "system", "cls"],
                 ["storey", "systemType", "type"], ["system", "storey", "cls"], ["ifc", "type", "name"],
                 ["layers", "cls", "type"], ["storey", "layers", "cls"]],
    "rooms": [["storey", "longName", "name"], ["longName", "storey", "name"]],
}  # fmt: skip
DIGITS = {"m": 3, "m²": 2, "m³": 3, "pcs": 0}
EMPTY = None


def row_id(r):
    """A row's STEP id."""
    return int(r[0].rsplit("/", 1)[1])


def around(boxes):
    """The box around boxes."""
    some = [b for b in boxes if b]
    return [f(b[k] for b in some) for f, ks in ((min, (0, 1, 2)), (max, (3, 4, 5))) for k in ks] if some else None


def together(models):
    """The models open together (SPEC 1.7, 1.8): the rows that are copies of another one, and what the user is told."""
    every = defaultdict(list)
    for i, m in enumerate(models):
        for table in COLS:
            for o in m.elements if table == "elements" else m.rooms:
                if o.GlobalId:
                    every[o.GlobalId].append((i, o.id(), o, table))
    copy_of, once = {}, defaultdict(list)
    notes = Counter()
    for same in every.values():
        if len(same) < 2:
            continue
        firsts = []
        for x in sorted(same, key=lambda x: x[:2]):
            i, n, o, _ = x
            at = models[i].place(o)
            for f, place in firsts:
                if at and place and f[2].is_a() == o.is_a() and all(abs(a - b) < 0.001001 for a, b in zip(at, place)):
                    copy_of[(i, n)] = f[:2]
                    once[f].append(x)
                    break
            else:
                firsts.append((x, at))
        if len(firsts) > 1:
            sure = all(place for _, place in firsts) and len({f[2].is_a() for f, _ in firsts}) == 1
            notes["apart" if sure else "unsure"] += len(firsts)

    def row(i, n):
        return models[i].rows_cache[n]

    for first, others in once.items():
        kind = "models" if any(x[0] != first[0] for x in others) else "model"
        notes[kind] += 1
        a, *rest = [models[i].figures(o, row(i, n), table) for i, n, o, table in (first, *others)]
        agree = lambda b: a.keys() == b.keys() and all(abs(a[k] - b[k]) <= abs(a[k]) * Decimal("1e-9") for k in a)  # noqa: E731
        notes[f"{kind} differ"] += not all(map(agree, rest))
    wholes = set()
    for i, m in enumerate(models):
        for table, cols in (("elements", ("length", "area", "volume")), ("rooms", ("floor", "walls", "perimeter"))):
            rows = {o.id() for o in (m.elements if table == "elements" else m.rooms)}
            for n in rows:
                if (i, n) in copy_of:
                    continue
                todo, seen = [n], {n}
                while todo:
                    for kind, p in m.hosts_of.get(todo.pop(), ()):
                        if kind != 3 or p in seen:
                            continue
                        seen.add(p)
                        todo.append(p)
                        w = copy_of.get((i, p), (i, p))
                        if p in rows and w != (i, n) and any(row(i, n)[c] is not None and row(*w)[c] is not None for c in cols):  # fmt: skip
                            wholes.add(w)
    notes["wholes"] = len(wholes)
    return copy_of, {k: n for k, n in notes.items() if n}


class Table:
    def __init__(self, models, table, classes, copies):
        self.table = table
        data = [r for i, m in enumerate(models) for r in m.tables[table] if (i, row_id(r)) not in copies]
        self.ids = [d[0] for d in data]
        self.layers = [d[3] for d in data]
        self.hash = [int.from_bytes(hashlib.sha256(i.encode()).digest()[:16], "big") for i in self.ids]
        self.col = {}
        for k, _ in COLS[table]:
            c = [d[1][k] for d in data]
            c = [None if v == "" else v for v in c]
            if k == "count" or any(v is not None for v in c):
                self.col[k] = c
        self.digits = {k: d for k, d in COLS[table] if d is not None and k in self.col}
        self.summed = {k for k in self.digits if k not in NOSUM}
        self.text_order = [k for k, _ in COLS[table] if k in self.col]
        self.props = {}
        order = {}
        for _, _, props, _ in data:
            for k in props:
                order.setdefault(k, len(order))
        for k in order:
            self._prop(k, [d[2].get(k, ()) for d in data])

    def _prop(self, k, cells):
        some = [c for cs in cells for c in cs if c[0] not in (None, "")]
        units = {c[1] for c in some}
        num = bool(some) and all(isinstance(c[0], Decimal) for c in some) and len(units) == 1
        others = k[0] != "" or all(c[3] == "group" for cs in cells for c in cs)
        quantity = any(c[2] == "qto" and c[3] != "group" for cs in cells for c in cs)
        unit = next(iter(units)) if num else None
        out = []
        for cs in cells:
            v = next((c for c in cs if c[0] not in (None, "")), None)
            if v is None:
                out.append(None)
            elif isinstance(v[0], bool):
                out.append("Yes" if v[0] else "No")
            elif num:
                out.append(clean(v[0]))
            elif isinstance(v[0], Decimal):
                out.append(text(v[0]) + (f" {v[1]}" if v[1] else ""))
            else:
                out.append(str(v[0]))
        self.props[k] = {
            "num": num,
            "unit": unit,
            "count": sum(1 for cs in cells if cs),
            "canSum": num and not others,
            "sum": num and not others and quantity,
            "cells": out,
            "digits": DIGITS.get(unit, 2),
        }

    # ------------------------------------------------------------ one case

    def cells(self, k):
        return self.props[k]["cells"] if isinstance(k, tuple) else self.col[k]

    def case(self, keys=(), props=(), filters=None, hidden=None, full=False, why=""):
        """props: [(property, "sum" | "value")]; filters: {column: {values | min | max | empty}}."""
        hidden = HIDDEN[self.table] if hidden is None else hidden
        agg = dict(props)
        n = len(self.ids)
        rows = [i for i in range(n) if all(self._keeps(k, f, i, agg) for k, f in (filters or {}).items())]
        shown_cols = [k for k in self.text_order if k not in hidden or k in keys] + [p for p, _ in props]
        summed = [k for k in shown_cols if (agg[k] == "sum" if isinstance(k, tuple) else k in self.summed)]
        summed = [k for k in summed if not isinstance(k, tuple) or self.props[k]["canSum"]]
        key_col = {k: self._keyed(k) for k in shown_cols if k not in summed}
        digits = {k: (self.props[k]["digits"] if isinstance(k, tuple) else self.digits[k])
                  for k in shown_cols if (self.props[k]["num"] if isinstance(k, tuple) else k in self.digits)}  # fmt: skip
        data = {k: self.cells(k) for k in shown_cols}
        groups = {}
        leaf = defaultdict(list)
        gcols = [key_col[k] for k in keys]
        for i in rows:
            path = tuple(c[i] for c in gcols)
            leaf[path].append(i)
        for path, members in leaf.items():
            for d in range(1, len(path) + 1):
                groups.setdefault(path[:d], []).extend(members)
        merge = None
        if self.table == "elements":
            merge = [k for k in MERGE if k in shown_cols] + [p for p, _ in props if p not in summed]
        lines = []
        for path, members in leaf.items():
            if merge is None:
                parts = [[i] for i in members]
            else:
                by = defaultdict(list)
                mc = [key_col[k] for k in merge]
                for i in members:
                    by[tuple(c[i] for c in mc)].append(i)
                parts = by.values()
            for part in parts:
                cells = []
                raw = []
                for k in shown_cols:
                    if k in summed:
                        v = self._sum(data[k], part)
                    elif len(part) == 1:
                        v = data[k][part[0]]
                    else:
                        c = key_col[k]
                        v = data[k][part[0]] if all(c[i] == c[part[0]] for i in part) else None
                    cells.append("" if v is None else shown(v, digits[k]) if k in digits else v)
                    raw.append(float(v) if isinstance(v, Decimal) else v)
                lines.append((path, self._digest(part), cells, raw))
        line = lambda x: json.dumps([x[0], x[1], x[2]], ensure_ascii=False, separators=(",", ":"))  # noqa: E731
        out = {
            "why": why,
            "keys": list(keys),
            "props": [[p, a] for p, a in props],
            "filters": [[k, f] for k, f in (filters or {}).items()],
            "hidden": list(hidden),
            "n": len(rows),
            "members": self._digest(rows),
            "cols": shown_cols,
            "summed": summed,
            "totals": self._totals(rows, shown_cols, summed, data, key_col, digits),
            "groups": [
                [path, len(m), self._digest(m), self._totals(m, summed, summed, data, key_col, digits)]
                for path, m in groups.items()
            ],
            "lines": len(lines),
            "linesHash": hashlib.sha256("\n".join(sorted(map(line, lines))).encode()).hexdigest(),
        }
        if full:
            out["full"] = [[x[0], x[2], x[3]] for x in lines]
        return out

    def _keyed(self, k):
        cache = self.__dict__.setdefault("key_cache", {})
        if k not in cache:
            cache[k] = [shortest(same_value(v)) if isinstance(v, Decimal) else v for v in self.cells(k)]
        return cache[k]

    def _sum(self, col, rows):
        s = None
        for i in rows:
            v = col[i]
            if v is not None:
                s = v if s is None else CTX.add(s, v)
        return None if s is None else clean(s)

    def _totals(self, rows, cols, summed, data, key_col, digits):
        out = []
        for k in cols:
            if k in summed:
                v = self._sum(data[k], rows)
            elif k in digits:
                c = key_col[k]
                v = data[k][rows[0]] if rows and c[rows[0]] is not None and all(c[i] == c[rows[0]] for i in rows) else None
            else:
                continue
            out.append([k, None if v is None else float(v), None if v is None else shown(v, digits[k])])
        return out

    def _digest(self, rows):
        return f"{sum(self.hash[i] for i in rows) % (1 << 128):032x}"

    def _keeps(self, k, f, i, agg):
        v = self.cells(k)[i]
        if f.get("empty") == "empty":
            return v is None
        if f.get("empty") == "filled" and v is None:
            return False
        if "values" in f and self._keyed(k)[i] not in f["values"]:
            return False
        if "min" in f or "max" in f:
            if v is None:
                return False
            digits = self.props[k]["digits"] if isinstance(k, tuple) else self.digits[k]
            s = Decimal(shown(v, digits))
            return Decimal(str(f.get("min", "-Infinity"))) <= s <= Decimal(str(f.get("max", "Infinity")))
        return True

    # ------------------------------------------------------------ the cases

    def cases(self):
        t = self.table
        base = [k for k in GROUPABLE[t] if k in self.col]
        default = [k for k in DEFAULT[t] if k in self.col]
        yield self.case(why="ungrouped", full=True)
        yield self.case(default, why="default grouping", full=True)
        for a in base:
            yield self.case([a], why="one column")
            for b in base:
                if a != b:
                    yield self.case([a, b], why="two columns")
        for tri in TRIPLES[t]:
            if all(k in self.col for k in tri):
                yield self.case(tri, why="three columns")
        for hide in (["storey"], ["storey", "systemType", "system"], []):
            yield self.case(default, hidden=[*HIDDEN[t], *hide] if hide else [], why="columns hidden and shown")
            yield self.case([], hidden=[*HIDDEN[t], *hide] if hide else [], why="columns hidden and shown")
        # every property as a grouping key; every figure as a sum
        for k, p in self.props.items():
            yield self.case([k], [(k, "value")], why="property as key")
            if p["canSum"]:
                yield self.case(default, [(k, "sum")], why="property as sum")
            elif p["num"]:
                yield self.case(default, [(k, "value")], why="property as value")
        # the fullest property of each kind together with the table's own columns
        fullest = lambda ok: max((k for k in self.props if k[0] == "" and ok(k, self.props[k])),  # noqa: E731
                                 key=lambda k: (sum(v is not None for v in self.props[k]["cells"]), str(k)), default=None)  # fmt: skip
        size = fullest(lambda k, p: p["canSum"] and p["unit"] == "m")
        area = fullest(lambda k, p: p["canSum"] and p["unit"] == "m²")
        word = fullest(lambda k, p: not p["num"] and k[1] not in ("Attributes", "Type", "System", "Group"))
        for k in filter(None, (size, area, word)):
            for b in base:
                yield self.case([b, k], [(k, "value")], why="property with a column")
                yield self.case([k, b], [(k, "value")], why="property with a column")
            for a, b in ((base[0], base[-1]), (base[-1], base[0])):
                yield self.case([a, k, b], [(k, "value")], why="property in three columns")
        if size and word:
            yield self.case(default, [(size, "sum"), (word, "value")], why="value and sum together", full=True)
            yield self.case([word], [(size, "sum"), (word, "value")], why="value and sum together")
            yield self.case([], [(size, "value"), (word, "value")], why="values merged")
        # filters
        filters = []
        for k in base:
            values = Counter(v for v in self._keyed(k) if v is not None)
            if values:
                top = sorted(values, key=lambda v: (-values[v], v))
                filters += [{k: {"values": top[:1]}}, {k: {"values": top[:3]}}, {k: {"empty": "empty"}}, {k: {"empty": "filled"}}]
        for k in self.summed - {"count"}:
            vs = sorted(v for v in self.cells(k) if v is not None)
            mid = float(Decimal(shown(vs[len(vs) // 2], self.digits[k])))
            filters += [{k: {"min": mid}}, {k: {"max": mid}}, {k: {"min": mid, "max": mid}}, {k: {"empty": "empty"}}]
            values = Counter(v for v in self._keyed(base[0]) if v is not None)
            if values:
                filters.append({k: {"empty": "filled"}, base[0]: {"values": [values.most_common(1)[0][0]]}})
        filters.append({base[0]: {"values": ["no such value"]}})
        for f in filters:
            yield self.case(default, filters=f, why="filtered")
            yield self.case([], filters=f, why="filtered")
        for k, agg in ((size, "value"), (size, "sum"), (word, "value")):
            if not k:
                continue
            values = Counter(v for v in self._keyed(k) if v is not None)
            if agg == "value":
                some = {"values": [v for v, _ in values.most_common(2)]}
            else:
                vs = sorted(v for v in self.cells(k) if v is not None)
                some = {"min": float(shown(vs[len(vs) // 2], self.props[k]["digits"]))}
            for f in (some, {"empty": "empty"}, {"empty": "filled"}):
                yield self.case(default, [(k, agg)], filters={k: f}, why="filtered by a property")


def main():
    job = json.loads(Path(sys.argv[1]).read_text())
    out = Path(job["out"])
    models = {}
    for name, path in job["models"].items():
        m = models[name] = Model(name, path)
        m.tables = {t: m.table(t, job["classes"]) for t in COLS}
        m.rows_cache = {row_id(r): r[1] for t in COLS for r in m.tables[t]}
        print(f"oracle: {name}: {len(m.elements)} elements, {len(m.rooms)} rooms", flush=True)
    for i, names in enumerate(job["sets"]):
        open_models = [models[n] for n in names]
        copies, notes = together(open_models)
        print(f"oracle: {'+'.join(names)}: {notes}", flush=True)
        result = {"notes": notes}
        for t in COLS:
            tab = Table(open_models, t, job["classes"], copies)
            # JSON keys: a property column is [scope, set, property]
            result[t] = {
                "ids": tab.ids,
                "layers": tab.layers,
                "cols": {k: [float(v) if isinstance(v, Decimal) else v for v in c] for k, c in tab.col.items()},
                "props": [
                    [k, {x: p[x] for x in ("num", "unit", "count", "canSum", "sum")},
                     [float(v) if isinstance(v, Decimal) else v for v in p["cells"]]]
                    for k, p in tab.props.items()
                ],  # fmt: skip
                "cases": list(tab.cases()) if tab.ids else [],
            }
            print(f"oracle: {'+'.join(names)}: {t}: {len(tab.ids)} rows, {len(result[t]['cases'])} cases", flush=True)
        (out / f"expected-{i}.json").write_text(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
