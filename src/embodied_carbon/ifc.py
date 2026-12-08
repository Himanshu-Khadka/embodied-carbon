"""Carbon from a BIM model (IFC), through the material list (items.py).

A drawing set leaves much open; a model does not have to. Each wall, slab,
roof and footing in the model carries its layers by material and thickness,
and its solid gives the volume, openings already cut out. So:

- layer area = element volume / total thickness, counted at the layer's own thickness;
- a framed layer ("Wood Framing") is studs and plates, not a solid slab of
  wood: FRAMING_SHARE of it is wood, and the row is marked assumed because
  the model does not hold the stud spacing;
- windows are counted by area; the frame material is rarely in a model, so
  PVC is used and the row is marked assumed;
- a material we have no carbon factor for (a "Placeholder" finish, glazing
  hardware) goes to the gap report, never guessed (items.py does that).

Site elements (walkways, grass) and furniture are not the building and are
left out.
"""

from collections import defaultdict
from pathlib import Path

import ifcopenshell
import ifcopenshell.geom
import ifcopenshell.util.element as element
import ifcopenshell.util.shape as shape
import ifcopenshell.util.unit as unit

from embodied_carbon.items import estimate

# Wood in a framed wall or floor layer: 38 mm studs at 400 mm centres are 9.5 %,
# plates, headers and blocking bring it to about 15 % (CMHC wood-frame guide).
FRAMING_SHARE = 0.15
LAYERED = ("IfcWall", "IfcSlab", "IfcRoof", "IfcCovering", "IfcFooting")


def type_name(name: str | None) -> str:
    """'Basic Wall:W2 EXTERIOR:676128' -> 'W2 EXTERIOR' (Revit: family:type:id)."""
    parts = (name or "").split(":")
    return (parts[1] if len(parts) > 1 else parts[0]).strip() or "Unnamed"


def clean(material: str) -> str:
    """'CMHC_Insulation, Rigid' -> 'Rigid Insulation': no office prefix, and the words in reading order."""
    name = material.split("_", 1)[-1].strip() if "_" in material[:6] else material.strip()
    head, _, tail = name.partition(", ")
    return f"{tail} {head}" if tail else name


def layer_items(group: str, layers: list[tuple[str, float]], volume_m3: float) -> list[dict]:
    """Material-list rows for one element type: [(material name, thickness m)] sharing its volume."""
    total = sum(t for _, t in layers)
    if total <= 0 or volume_m3 <= 0:
        return []
    area = volume_m3 / total
    rows = []
    for name, t in layers:
        if t <= 0:
            continue
        framed = "FRAMING" in name.upper() or "STUD" in name.upper()
        row = {
            # an area with its thickness: boards and concrete become a volume, roofing and cladding stay an area
            "description": clean(name), "group": group, "unit": "m2", "thickness_mm": t * 1000,
            "qty": area * (FRAMING_SHARE if framed else 1.0),
            "rule": f"model: {area:.1f} m2 x {t * 1000:.0f} mm",
        }
        if framed:
            row |= {"assumed": True, "note": f"framing counted as {FRAMING_SHARE:.0%} wood: stud spacing NOT IN THE MODEL"}
        if "RIGID" in name.upper() and "INSUL" in name.upper():  # "insulation" alone would be read as batts
            row |= {"material": "xps_insulation", "assumed": True, "note": "rigid board type NOT IN THE MODEL: XPS used"}
        rows.append(row)
    return rows


def _layers(el, scale: float) -> list[tuple[str, float]]:
    m = element.get_material(el)
    if m is None:
        return []
    if m.is_a("IfcMaterialLayerSetUsage"):
        m = m.ForLayerSet
    if m.is_a("IfcMaterialLayerSet"):
        return [(layer.Material.Name or "", layer.LayerThickness * scale) for layer in m.MaterialLayers if layer.Material]
    if m.is_a("IfcMaterial"):
        return [(m.Name or "", 1.0)]  # one material: the whole volume is it
    return []


def ifc_items(path: Path) -> list[dict]:
    """The model as material-list rows, one per element type and layer."""
    model = ifcopenshell.open(str(path))
    scale = unit.calculate_unit_scale(model)  # model length units -> metres
    volumes: dict[tuple[str, tuple], float] = defaultdict(float)
    settings = ifcopenshell.geom.settings()
    for el in (e for cls in LAYERED for e in model.by_type(cls)):
        layers = _layers(el, scale)
        if not layers or "SITE" in (el.Name or "").upper():
            continue
        try:
            solid = ifcopenshell.geom.create_shape(settings, el)
        except RuntimeError:  # an element with no solid (a line, a broken sweep) holds no material
            continue
        volumes[type_name(el.Name), tuple(layers)] += shape.get_volume(solid.geometry)
    rows = [r for (group, layers), v in volumes.items() for r in layer_items(group, list(layers), v)]

    glass = sum((w.OverallWidth or 0) * (w.OverallHeight or 0) * scale**2 for w in model.by_type("IfcWindow"))
    if glass > 0:
        rows.append({"description": f"windows ({len(model.by_type('IfcWindow'))})", "material": "pvc_window_fixed", "qty": glass,
                     "unit": "m2", "group": "Windows", "assumed": True, "rule": "model: width x height of every window",
                     "note": "frame material NOT IN THE MODEL: PVC used"})
    return rows


def report_ifc(path: Path, name: str | None = None) -> dict:
    """A report (the material list's shape, kind "list") for an IFC model."""
    return estimate(ifc_items(Path(path)), name or Path(path).stem)
