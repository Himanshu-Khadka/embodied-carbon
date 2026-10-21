"""Print an element and material inventory from an IFC model.

This is our ground-truth ("answer key") side: the PDF takeoff will later be
compared against these numbers.

Usage:
    uv run python scripts/ifc_inventory.py path/to/model.ifc [--csv out.csv]
"""

import argparse
import csv
from collections import defaultdict

import ifcopenshell
import ifcopenshell.geom
import ifcopenshell.util.element as ifc_element
import ifcopenshell.util.shape as ifc_shape

ELEMENT_TYPES = [
    "IfcFooting", "IfcWall", "IfcSlab", "IfcRoof", "IfcCovering",
    "IfcBeam", "IfcColumn", "IfcMember", "IfcWindow", "IfcDoor",
    "IfcBuildingElementProxy",
]

# CMHC models put site works (grass, asphalt, walkways) in "xSite" elements.
# They are outside the building's A1-A3 scope, so we list them separately.
SITE_MARKER = "xSite"


def material_layers(element):
    """Return [(material name, thickness in model units)] or [] if not layered."""
    mat = ifc_element.get_material(element)
    if mat is None:
        return []
    if mat.is_a("IfcMaterialLayerSetUsage"):
        mat = mat.ForLayerSet
    if mat.is_a("IfcMaterialLayerSet"):
        return [(layer.Material.Name, layer.LayerThickness) for layer in mat.MaterialLayers]
    return []


def single_material(element):
    mat = ifc_element.get_material(element)
    if mat is None:
        return "(no material)"
    if mat.is_a("IfcMaterial"):
        return mat.Name
    if mat.is_a("IfcMaterialList"):
        return " + ".join(m.Name for m in mat.Materials)
    return mat.is_a()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("ifc_path")
    parser.add_argument("--csv", help="write one row per element and material to this CSV")
    args = parser.parse_args()

    model = ifcopenshell.open(args.ifc_path)
    settings = ifcopenshell.geom.settings()
    settings.set("use-world-coords", True)

    rows = []
    site_elements = []
    for ifc_type in ELEMENT_TYPES:
        for el in model.by_type(ifc_type):
            if SITE_MARKER in (el.Name or ""):
                site_elements.append(el.Name)
                continue
            # IfcRoof is often an aggregate of slabs; skip it if it has no own geometry.
            try:
                shape = ifcopenshell.geom.create_shape(settings, el)
                volume = ifc_shape.get_volume(shape.geometry)  # m³ (geometry is in metres)
            except Exception:
                volume = None
            layers = material_layers(el)
            total = sum(t for _, t in layers)
            if layers and total > 0 and volume:
                for name, thickness in layers:
                    rows.append((el.is_a(), el.Name, name, volume * thickness / total, el.GlobalId))
            else:
                rows.append((el.is_a(), el.Name, single_material(el), volume, el.GlobalId))

    counts = defaultdict(int)
    for el_type in {r[0] for r in rows}:
        counts[el_type] = len({r[4] for r in rows if r[0] == el_type})
    print(f"Model: {model.by_type('IfcProject')[0].Name}  schema {model.schema}")
    print("\nElements by type:")
    for el_type, n in sorted(counts.items(), key=lambda kv: -kv[1]):
        print(f"  {el_type:<26} {n:>4}")

    by_material = defaultdict(float)
    no_geometry = set()
    for el_type, _, material, vol, gid in rows:
        if vol is None:
            no_geometry.add((el_type, gid))
        else:
            by_material[material] += vol
    print("\nVolume by material (m³):")
    for material, vol in sorted(by_material.items(), key=lambda kv: -kv[1]):
        print(f"  {material:<45} {vol:>8.2f}")
    print("\nNote: framing layers (e.g. 'Wood Framing') are modelled as solid layers, so")
    print("their volume is the whole stud cavity, not the actual lumber. Real lumber is")
    print("roughly 10-25% of that; we'll apply stud spacing when we build assembly recipes.")
    if site_elements:
        print(f"\nSkipped {len(site_elements)} site elements: {sorted({n.split(':')[1] for n in site_elements})}")
    if no_geometry:
        print(f"\n{len(no_geometry)} elements had no readable geometry (not counted).")

    if args.csv:
        with open(args.csv, "w", newline="") as fh:
            writer = csv.writer(fh)
            writer.writerow(["ifc_type", "element_name", "material", "volume_m3", "global_id"])
            writer.writerows(rows)
        print(f"\nWrote {len(rows)} rows to {args.csv}")


if __name__ == "__main__":
    main()
