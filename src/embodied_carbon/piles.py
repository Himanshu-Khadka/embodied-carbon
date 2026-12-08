"""Screw piles by type: each type has its own pipe, length and helices.

Piles under a house are not all the same. A pile under a point load or a
party wall carries more than one under a porch, so the pile designer picks
a bigger pipe, a longer shaft or more helices for it. One size for every
pile hides that, so piles are split into types and each type carries its
own sizes, each with where it came from.

Where the types come from, best first:
1. a pile schedule on the drawings (P1, P2 ... with pipe, length, helices);
2. the pile loads on the foundation plan ("Pf = 85 kN"), grouped into
   50 kN load bands; every band starts with the same sizes (the smallest
   allowed pipe, the length and helix read from the notes) because the
   drawings leave the design to the pile supplier;
3. one type for all piles.

Each size is then "page N" (read), "entered" (the user changed it),
"profile" (a builder profile set it) or "assumed" (not on the drawings).
Sizes can be changed per type, or for all types at once, through
`apply_sizes`; the web app does the same sum in web/lib/piles.ts.
"""

import math
import re

STEEL_KG_M3 = 7850

# Round steel pipe sizes used for residential screw pile shafts: outside
# diameter and wall in mm (NPS schedule 40; 323.9 is standard weight). Used
# when the drawings give a minimum diameter but no table of sizes.
STANDARD_PIPES = [
    (73.0, 5.16),
    (88.9, 5.49),
    (114.3, 6.02),
    (141.3, 6.55),
    (168.3, 7.11),
    (219.1, 8.18),
    (273.1, 9.27),
    (323.9, 9.53),
]
# Not on the drawings: the pile supplier designs these from the soil report.
DEFAULTS = {"length_m": 6.0, "helices": 1, "helix_mm": 356.0, "helix_t_mm": 12.7}
LOAD_BAND_KN = 50
SIZES = ("od_mm", "wall_mm", "length_m", "helices", "helix_mm", "helix_t_mm")
LIMITS = {  # sane values for a residential screw pile; anything else is refused
    "od_mm": (40, 610),
    "wall_mm": (2, 30),
    "length_m": (1, 30),
    "helices": (0, 6),
    "helix_mm": (150, 1200),
    "helix_t_mm": (5, 40),
}


def mass_kg(spec):
    """Steel in one pile: shaft (pipe) plus helix plates."""
    od, wall = spec["od_mm"] / 1000, spec["wall_mm"] / 1000
    shaft = math.pi * (od - wall) * wall * spec["length_m"]
    helix = spec["helices"] * math.pi / 4 * max((spec["helix_mm"] / 1000) ** 2 - od**2, 0)
    return (shaft + helix * spec["helix_t_mm"] / 1000) * STEEL_KG_M3


def pick_pipe(min_od, pipes=None):
    """Smallest pipe at least min_od across, from the drawing's table or the
    standard list. None when no pipe is big enough."""
    pipes = sorted(pipes or STANDARD_PIPES)
    fits = [p for p in pipes if min_od is None or p[0] >= min_od]
    return fits[0] if fits else None


def loads_of(text):
    """Factored pile loads written on the foundation plan, in kN, one per pile."""
    return [float(x) for x in re.findall(r"Pf\s*=\s*(\d+(?:\.\d+)?)\s*kN", text)]


def band(load):
    hi = max(LOAD_BAND_KN, math.ceil(load / LOAD_BAND_KN) * LOAD_BAND_KN)
    return hi - LOAD_BAND_KN + 1 if hi > LOAD_BAND_KN else 0, hi


def types_by_load(loads):
    """[(id, count, max load, label)] grouping piles into 50 kN load bands."""
    groups = {}
    for load in loads:
        groups.setdefault(band(load), []).append(load)
    out = []
    for i, ((lo, hi), ls) in enumerate(sorted(groups.items()), 1):
        out.append((f"P{i}", len(ls), max(ls), f"Pf {lo:g}-{hi:g} kN"))
    return out


# A pile schedule row: "P1 ... 219 X 8.2 ... 7.5 M ... 2 - 356 HELIX"
TAG = r"\b((?:S|H|SP|HP)?P-?\d{1,2}[A-Z]?)\b"
PIPE = r"(\d{2,3}(?:\.\d+)?)\s*(?:MM)?\s*(?:Ø|OD|DIA\.?)?\s*[Xx×]\s*(\d{1,2}(?:\.\d+)?)\s*(?:MM)?\b(?!\s*M\b)"
LENGTH = r"(\d{1,2}(?:\.\d+)?)\s*M\b\s*(?:LONG|LG\.?|LENGTH|DEEP)?"
HELIX = r"(?:(\d)\s*[-X×]\s*)?(\d{3})\s*(?:MM)?\s*(?:Ø|DIA\.?)?\s*HELI"


def read_schedule(text):
    """{tag: sizes} from a PILE SCHEDULE written as text; {} if none."""
    at = text.find("PILE SCHEDULE")
    if at < 0:
        return {}
    body = text[at + len("PILE SCHEDULE"):at + 3000]
    tags = list(re.finditer(TAG, body))
    out = {}
    for i, m in enumerate(tags):
        chunk = body[m.end():tags[i + 1].start() if i + 1 < len(tags) else len(body)][:200]
        pipe = re.search(PIPE, chunk)
        if not pipe:
            continue
        sizes = {"od_mm": float(pipe.group(1)), "wall_mm": float(pipe.group(2))}
        length = re.search(LENGTH, chunk[pipe.end():])
        if length and 1 <= float(length.group(1)) <= 30:
            sizes["length_m"] = float(length.group(1))
        helix = re.search(HELIX, chunk)
        if helix:
            sizes["helices"] = int(helix.group(1) or 1)
            sizes["helix_mm"] = float(helix.group(2))
        out.setdefault(m.group(1).replace("-", ""), sizes)
    return out


def count_tags(text, tags):
    """How many times each schedule tag is marked on the foundation plan."""
    return {t: len(re.findall(rf"\b{re.escape(t)}\b", text)) for t in tags}


def pile_types(plan_text, notes, schedule_page=None, schedule_text="", pipes=None,
               min_od=None):
    """The pile types of a building with their sizes and where each came from.

    plan_text: the foundation plan's text (loads, tags).
    notes: {"length": (m, page)|None, "helix": (mm, page)|None,
            "helix_t": (mm, page)|None} read from the notes (specs.pile_specs).
    pipes: (od, wall) pairs from the structural specs; min_od: the minimum
    shaft diameter in the notes.
    """
    loads = loads_of(plan_text)
    base, base_from = dict(DEFAULTS), dict.fromkeys(DEFAULTS, "assumed")
    for key, read in (("length_m", notes.get("length")), ("helix_mm", notes.get("helix")),
                      ("helix_t_mm", notes.get("helix_t"))):
        if read:
            base[key], base_from[key] = float(read[0]), f"page {read[1]}" if read[1] else "drawings"
    pipe = pick_pipe(min_od, pipes)
    if pipe is None:
        raise ValueError(f"no pipe size at least {min_od} mm across")
    base["od_mm"], base["wall_mm"] = pipe
    pipe_from = "drawings" if min_od else "assumed"
    base_from["od_mm"] = base_from["wall_mm"] = pipe_from

    schedule = read_schedule(schedule_text) if schedule_text else {}
    types = []
    if schedule:
        counts = count_tags(plan_text, schedule)
        where = f"page {schedule_page}" if schedule_page else "drawings"
        for tag, sizes in schedule.items():
            if not counts.get(tag):
                continue
            spec = base | sizes
            src = base_from | {k: where for k in sizes}
            types.append({"id": tag, "label": f"{tag} (pile schedule)", "count": counts[tag],
                          "load_kN": None, **spec, "from": src})
    if not types:
        if not loads:
            raise ValueError("no pile loads (Pf = .. kN) or pile schedule on the foundation plan")
        for tag, count, load, label in types_by_load(loads):
            types.append({"id": tag, "label": label, "count": count, "load_kN": load,
                          **base, "from": dict(base_from)})
    for t in types:
        t["kg_each"] = mass_kg(t)
    return types


def clean(sizes):
    """Only known sizes, as numbers, inside sane limits; ValueError otherwise."""
    out = {}
    for key, value in (sizes or {}).items():
        if key not in SIZES:
            continue
        v = float(value)
        lo, hi = LIMITS[key]
        if not lo <= v <= hi:
            raise ValueError(f"pile {key} {v:g} is outside {lo}-{hi}")
        out[key] = int(v) if key == "helices" else v
    if "od_mm" in out and "wall_mm" in out and out["wall_mm"] * 2 >= out["od_mm"]:
        raise ValueError("pile wall is thicker than half the pipe")
    return out


def apply_sizes(types, given, source="entered", only_assumed=False):
    """Types with sizes replaced: given = {"all": {...}, "P1": {...}}.
    "all" applies first, then each type's own sizes win. only_assumed:
    leave sizes the drawings give alone (a builder profile)."""
    given = given or {}
    unknown = set(given) - {"all"} - {t["id"] for t in types}
    if unknown:
        raise ValueError(f"no pile type {', '.join(sorted(unknown))}; types are "
                         f"{', '.join(t['id'] for t in types) or 'none'}")
    common = clean(given.get("all"))
    out = []
    for t in types:
        own = common | clean(given.get(t["id"]))
        if only_assumed:
            own = {k: v for k, v in own.items() if t["from"].get(k) == "assumed"}
        if not own:
            out.append(t)
            continue
        new = t | own
        new["from"] = t["from"] | dict.fromkeys(own, source)
        new["kg_each"] = mass_kg(new)
        out.append(new)
    return out


def describe(t):
    """One line for a BoQ note: every size and where it came from. Starts
    with the length, which ranges.role_of reads."""
    def tail(*keys):
        srcs = {t["from"].get(k, "assumed") for k in keys}
        return "NOT ON DRAWINGS" if "assumed" in srcs else f"({', '.join(sorted(srcs))})"

    return "; ".join([
        f"length {t['length_m']:g} m {tail('length_m')}",
        f"helix {t['helix_mm']:g} mm {tail('helix_mm')}",
        f"{t['helices']} helix{'es' if t['helices'] != 1 else ''} {tail('helices')}",
        f"pipe {t['od_mm']:g} x {t['wall_mm']:g} mm {tail('od_mm', 'wall_mm')}",
    ])


def status_of(t):
    """assumed if any size of the shaft or helix is not on the drawings."""
    return "assumed" if any(t["from"].get(k) == "assumed" for k in SIZES) else "inferred"


ASKS = {  # size -> (key, question, unit); the first one not on the drawings is asked
    "length_m": ("pile_length_m", "How long are the screw piles?", "m"),
    "helix_mm": ("pile_helix_mm", "What is the helix diameter of the screw piles?", "mm"),
    "helices": ("pile_helices", "How many helices does each screw pile have?", None),
    "od_mm": ("pile_pipe_mm", "What is the outside diameter of the pile pipe?", "mm"),
    "wall_mm": ("pile_wall_mm", "What is the wall thickness of the pile pipe?", "mm"),
    "helix_t_mm": ("pile_helix_thickness_mm", "How thick is the helix plate?", "mm"),
}


def ask_of(t: dict) -> dict | None:
    """What to ask the builder about a pile type: its first size that is not
    on the drawings (length first: the shaft is nearly all of the steel)."""
    for size, (key, question, unit) in ASKS.items():
        if t["from"].get(size) == "assumed":
            return {"key": key, "question": question, "default": t[size], "unit": unit}
    return None


def resize_report(data, given, source="entered", only_assumed=False):
    """The report's pile types and BoQ rows with new sizes. Each pile row's
    steel and carbon scale with the steel in one pile; the rest of the
    report (totals, range) is the caller's to redo."""
    types = data.get("piles") or []
    if not types:
        if given:
            raise ValueError("this drawing set has no screw piles to size")
        return data, []
    new = apply_sizes(types, given, source, only_assumed)
    boq = [dict(r) for r in data["boq"]]
    changed = []
    for old, t in zip(types, new):
        if t is old or t["row"] is None:
            continue
        row = boq[t["row"]]
        ratio = t["kg_each"] / old["kg_each"]
        row["qty"] *= ratio
        row["kgco2e"] *= ratio
        row["note"] = describe(t)
        row["status"] = status_of(t)
        row.pop("ask", None)
        if ask_of(t):
            row["ask"] = ask_of(t)
        changed.append(row["item"])
    return data | {"boq": boq, "piles": new}, changed
