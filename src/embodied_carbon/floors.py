"""Split the bill of quantities by storey, with the PDF pages behind each row.

Walls are split by each storey's measured wall area, interior walls by each
storey's measured partition area, upper floors by the area of the storey they
carry. The roof goes under "Roof", everything below the main floor under
"Foundation", and rows no single storey owns (windows, rough estimates)
under "Whole building".
"""

FOUNDATION = (
    "Concrete",
    "Rebar",
    "Screw piles",
    "Slab insulation and base",
    "Foundation insulation",
)
STOREY_NAMES = {"GROUND": "Main", "FIRST": "Main", "MAIN": "Main", "FLOOR": "Main"}


def storey_name(floor):
    """'MAIN' / 'GROUND' -> 'Main', 'SECOND' -> 'Second'."""
    return STOREY_NAMES.get(floor.upper(), floor.title())


def pages_of(sheets, page_of):
    """'A003, A101' -> [3, 11] using the sheet index."""
    found = [page_of.get(s.strip()) for s in (sheets or "").split(",")]
    return sorted({p for p in found if p})


def shares(walls, partitions, category):
    """[(floor name, share, plan page)] for a category, or None if the whole
    row belongs to one place."""
    if not walls:
        return None
    storeys = walls["storeys"]
    if category == "Exterior walls":
        weights = [s["gross_area_m2"] for s in storeys]
        weights[-1] += walls.get("above_eaves_m2", 0.0)  # gable ends sit on top
        plans = storeys
    elif category == "Interior walls" and partitions:
        plans = partitions["storeys"]
        weights = [s.get("gross_m2", 0.0) for s in plans]
    elif category == "Upper floors":
        plans = storeys[1:]
        weights = [s["floor_area_m2"] for s in plans]
    else:
        return None
    total = sum(weights)
    if not total:
        return None
    return [
        (storey_name(s["floor"]), w / total, s["page_index"] + 1)
        for s, w in zip(plans, weights)
        if w
    ]


def split_by_floor(boq, walls, partitions, sheets):
    """New BoQ rows, each with floor, pages and source; plus the floor order."""
    page_of = {s["sheet_no"]: s["page"] for s in sheets if s.get("sheet_no")}
    plan_pages = {s["page_index"] + 1 for s in (walls or {}).get("storeys", [])}
    rows = []
    for row in boq:
        pages = sorted({*pages_of(row.get("sheets"), page_of), *row.get("pages", [])})
        cat = row["category"]
        how = row.get("source") or default_source(row, pages)
        parts = shares(walls, partitions, cat)

        if parts and len(parts) > 1:
            for floor, share, plan in parts:
                # this storey's plan, plus the non-plan sheets (schedules, sections)
                own = sorted({plan, *(p for p in pages if p not in plan_pages)})
                rows.append(
                    row
                    | {
                        "qty": row["qty"] * share,
                        "kgco2e": row["kgco2e"] * share,
                        "floor": floor,
                        "pages": own,
                        "source": f"{worked(row, how, share)}; {share:.0%} of the building's "
                        f"area, on this floor (page {plan})",
                    }
                )
            continue
        if parts:
            floor = parts[0][0]
        elif cat in FOUNDATION:
            floor = "Foundation"
        elif cat == "Roof":
            floor = "Roof"
        else:
            floor = "Whole building"
        rows.append(row | {"floor": floor, "pages": pages, "source": worked(row, how)})
    used = {r["floor"] for r in rows}
    order = ["Foundation"]
    order += [storey_name(s["floor"]) for s in (walls or {}).get("storeys", [])]
    order += ["Roof", "Whole building"]
    return rows, [f for f in dict.fromkeys(order) if f in used]


def worked(row, how, share=1.0):
    """'149 m2 x 140 mm; measured ...' with this floor's share of the area."""
    if not row.get("basis") or row.get("area_m2") is None:
        return how
    return f"{row['basis'].format(area=row['area_m2'] * share)}; {how}"


def default_source(row, pages):
    where = f"page {', '.join(map(str, pages))}" if pages else "no page"
    kinds = {
        "measured": "measured off the drawings",
        "inferred": "worked out from drawn sizes and spacings",
        "assumed": "NOT ON DRAWINGS, assumed value",
    }
    return f"{kinds.get(row['status'], row['status'])}, {where}"
