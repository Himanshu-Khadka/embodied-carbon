"""Low/high range for a result, and builder spec profiles.

Only rows whose product the drawings leave open get a range: the
drawings say "cladding", "batt insulation" or nothing at all (typical
code build-up), and we picked one product. For each such row the range
runs over the other products that fill the same role and that we have an
EPD for, compared like for like:

- surface: per m2 of cover (cladding, roofing);
- equal_r: per m2 at the same R-value (insulation);
- pile length: the shaft steel scales with the length (helix included,
  as the web app does when the user edits the length).

Every range line names the products or lengths at each end, so nothing
is a bare percentage. Rows that are assumed but have no alternative on
file (window frames, typical concrete, framing) keep their one value and
are listed as such.

A builder spec profile states those open choices once for a builder's
usual build ("we always use vinyl and 7.5 m piles"). It replaces only
rows the drawings leave open; anything the drawings name wins.
"""

from embodied_carbon.envelope import load_factors
from embodied_carbon.piles import mass_kg, resize_report
from embodied_carbon.stages import life_cycle
from embodied_carbon.substitutions import rank_swaps

# role -> (basis, {material: label}); first material is not special
ROLES = {
    "cladding": ("surface", {
        "fibre_cement_cladding": "fibre cement",
        "vinyl_siding": "vinyl siding",
        "steel_roofing": "steel siding",
    }),
    "roofing": ("surface", {
        "steel_roofing": "steel roof",
        "asphalt_shingles": "asphalt shingles",
    }),
    "cavity": ("equal_r", {
        "fibreglass_batt": "glass fibre batts",
        "mineral_wool_batt": "stone wool batts",
        "cellulose_dense_pack": "dense-pack cellulose",
    }),
    "loose_fill": ("equal_r", {
        "fibreglass_loose_fill": "glass fibre loose fill",
        "cellulose_dense_pack": "cellulose",
    }),
    "rigid": ("equal_r", {
        "xps_insulation": "XPS foam",
        "eps_insulation": "EPS foam",
        "mineral_wool_board": "stone wool board",
    }),
}
# Screw pile length when no pile schedule is drawn: the pile supplier sets
# it from the soil report. 4.5 m and 9 m are the shortest and longest
# lengths in common Alberta residential practice (one and two 4.5 m
# sections, a 6 m shaft between).
PILE_RANGE_M = (4.5, 9.0)
# Notes that mean the product was our pick, not the drawings'.
OPEN = ("picked", "not named", "PLACEHOLDER", "typical code build-up")


def role_of(row):
    """The open role a BoQ row fills, or None when the drawings name it."""
    if row["status"] != "assumed":
        return None
    if row["material"] == "steel_pipe" and "length" in row.get("note", "") \
            and "NOT ON DRAWINGS" in row["note"].split(";")[0]:
        return "pile"
    if not any(w in row.get("note", "") for w in OPEN):
        return None
    if row["material"] == "steel_roofing":  # one EPD for steel roofs and siding
        return "roofing" if row["category"] == "Roof" else "cladding"
    return next((role for role, (_, products) in ROLES.items()
                 if row["material"] in products), None)


def options(row, role, pile_length_m, factors, pile_type=None):
    """[(label, kgCO2e)] for this row under each product or length."""
    if role == "pile":
        if pile_type:  # the helices stay the same; only the shaft grows
            each = pile_type["kg_each"]
            return [(f"{m:g} m piles", row["kgco2e"] * mass_kg(pile_type | {"length_m": m}) / each)
                    for m in PILE_RANGE_M]
        return [(f"{m:g} m piles", row["kgco2e"] * m / pile_length_m)
                for m in PILE_RANGE_M]
    _, products = ROLES[role]
    here = float(factors[row["material"]]["gwp_kgco2e"])
    return [(label, row["kgco2e"] * float(factors[m]["gwp_kgco2e"]) / here)
            for m, label in products.items()]


def carbon_range(data, factors=None):
    """{"low_kg", "high_kg", "lines": [...], "fixed_kg"} for a report."""
    factors = factors or load_factors()
    pile = data.get("pile_length_m") or 6.0
    low = high = data["total_kg"]
    lines, fixed = [], 0.0
    types = {t["id"]: t for t in data.get("piles") or []}
    for i, row in enumerate(data["boq"]):
        role = role_of(row)
        if role is None:
            if row["status"] == "assumed":
                fixed += row["kgco2e"]
            continue
        opts = options(row, role, pile, factors, types.get(row.get("pile_type")))
        lo, hi = min(opts, key=lambda o: o[1]), max(opts, key=lambda o: o[1])
        low += lo[1] - row["kgco2e"]
        high += hi[1] - row["kgco2e"]
        lines.append({"row": i, "item": row["item"], "role": role,
                      "kg": row["kgco2e"], "low": list(lo), "high": list(hi)})
    return {"low_kg": low, "high_kg": high, "lines": lines,
            # assumed rows with no alternative on file: same at both ends
            "fixed_kg": fixed}


def retotal(data, boq, factors, **extra):
    """The report with a new BoQ: totals, splits, swaps and range redone."""
    total = sum(r["kgco2e"] for r in boq)
    by_floor, categories = dict.fromkeys(data.get("by_floor") or {}, 0.0), {}
    for r in boq:
        if "floor" in r:
            by_floor[r["floor"]] = by_floor.get(r["floor"], 0.0) + r["kgco2e"]
        categories[r["category"]] = categories.get(r["category"], 0.0) + r["kgco2e"]
    assumed = sum(r["kgco2e"] for r in boq if r["status"] == "assumed")
    out = data | extra | {"boq": boq, "total_kg": total,
                          "assumed_share": assumed / total if total else 0.0,
                          "by_floor": by_floor,
                          "categories": dict(sorted(categories.items(), key=lambda kv: -kv[1])),
                          "swaps": rank_swaps(boq, total)}
    if data.get("floor_area_m2"):
        out["intensity"] = total / data["floor_area_m2"]
    out["range"] = carbon_range(out, factors)
    if "stages" in data:  # A4-C4 follow the new rows
        out["stages"] = life_cycle(boq, data.get("floor_area_m2"))
    return out


def apply_pile_sizes(data, sizes, factors=None):
    """The report with pile sizes the user entered: {"all": {...}, "P1": {...}}
    with any of od_mm, wall_mm, length_m, helices, helix_mm, helix_t_mm.
    These win over the drawings."""
    if not sizes:
        return data
    data, changed = resize_report(data, sizes, "entered")
    return retotal(data, data["boq"], factors or load_factors(), pile_sizes=sizes)


def apply_profile(data, profile, factors=None):
    """The report with a builder's stated choices in place of our picks.

    profile: {"name": "...", "cladding": "vinyl_siding", "roofing": ...,
    "cavity": ..., "loose_fill": ..., "rigid": ..., "pile_length_m": 7.5,
    "piles": {"all": {"helices": 2}, "P2": {"od_mm": 168.3, "wall_mm": 7.11}}}
    Pile sizes from a profile fill only what the drawings leave out.
    """
    factors = factors or load_factors()
    name = profile.get("name") or "builder profile"
    pile = data.get("pile_length_m") or 6.0
    changed = []
    given = {k: dict(v) for k, v in (profile.get("piles") or {}).items()}
    if profile.get("pile_length_m"):
        given["all"] = {"length_m": float(profile["pile_length_m"])} | given.get("all", {})
    if data.get("piles") and given:
        data, changed = resize_report(data, given, "profile", only_assumed=True)
    boq = []
    for row in data["boq"]:
        role = role_of(row)
        row = dict(row)
        if role == "pile" and profile.get("pile_length_m") and not data.get("piles"):
            m = float(profile["pile_length_m"])  # report without pile types
            row["kgco2e"] *= m / pile
            row["qty"] *= m / pile
            rest = row["note"].split(";", 1)[-1].strip()
            row["status"] = "assumed" if "NOT ON DRAWINGS" in rest else "inferred"
            row["note"] = f"length {m:g} m from {name}; {rest}"
            changed.append(row["item"])
        elif role in ROLES and profile.get(role):
            new = profile[role]
            _, products = ROLES[role]
            if new not in products:
                raise ValueError(f"{role}: {new} is not one of {', '.join(products)}")
            ratio = float(factors[new]["gwp_kgco2e"]) / float(factors[row["material"]]["gwp_kgco2e"])
            if ROLES[role][0] == "equal_r":  # quantity is kept as volume at the old R/mm
                row["qty"] *= float(factors[new]["declared_volume_m3"]) / float(
                    factors[row["material"]]["declared_volume_m3"])
            row["kgco2e"] *= ratio
            row["material"] = row["factor_key"] = new
            f = factors[new]
            row["factor"] = f"{f['source']}, {f['epd_id']}, valid to {f['valid_until']}"
            row["status"] = "inferred"
            row["note"] = f"{products[new]} from {name} (drawings leave it open)"
            changed.append(row["item"])
        boq.append(row)
    extra = {"profile": {"name": name, "changed": changed}}
    if profile.get("pile_length_m") and any(r["material"] == "steel_pipe" for r in data["boq"]):
        if not data.get("piles") or any(t["from"].get("length_m") == "profile" for t in data["piles"]):
            extra["pile_length_m"] = float(profile["pile_length_m"])
    return retotal(data, boq, factors, **extra)
