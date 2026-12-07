# This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
# distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
"""Which classes are building elements and which are places (SPEC 1.1, 1.3), by IfcOpenShell's schemas: what the app's
tests count a model's rows by, without the app's own class tables. Rewrites test-models/product-classes.json:

    uv run --project tools/takeoff-oracle python -I tools/takeoff-oracle/classes.py
"""

import json
import pathlib

from ifcopenshell import ifcopenshell_wrapper as wrapper

OUT = pathlib.Path(__file__).parents[2] / "test-models/product-classes.json"
kinds = {"building": set(), "place": set(), "other": set()}
for schema in ("IFC2X3", "IFC4", "IFC4X3_ADD2"):
    for d in wrapper.schema_by_name(schema).declarations():
        e = d.as_entity()
        if e is None or e.is_abstract():
            continue
        above, up = {e.name()}, e.supertype()
        while up:
            above.add(up.name())
            up = up.supertype()
        if "IfcProduct" not in above:
            continue
        if "IfcSpatialStructureElement" in above:
            kind = "place"
        elif "IfcElement" in above and not above & {"IfcFeatureElement", "IfcVirtualElement"}:
            kind = "building"
        else:
            kind = "other"
        kinds[kind].add(e.name())
for a in kinds:
    for b in kinds:
        if a != b and (both := kinds[a] & kinds[b]):
            raise SystemExit(f"{a} in one schema, {b} in another: {both}")
OUT.write_text(json.dumps({k: sorted(v) for k, v in kinds.items()}, indent=1) + "\n")
