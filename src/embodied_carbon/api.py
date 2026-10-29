"""API engine: Claude reads what the vector rules can't.

Used only with engine=api. It sends text, never images: the sheet list and
the full text of the few pages that look like schedules (wall / roof / floor
build-ups, areas). Claude returns, as JSON:

- build-ups for assembly tags the drawings define but our table reader
  missed (e.g. a non-CMHC schedule layout),
- a material key for layer descriptions our keyword rules don't recognise,
- the floor area and storey count printed on the set.

Everything it gives is labelled "inferred" with the page it came from, and
the rules still do all the measuring. One call per drawing set on the
cheapest model, about a cent; results are cached by the PDF's hash.

Needs ANTHROPIC_API_KEY in the environment (never in the repo).
"""

import hashlib
import json
import os
import re
from pathlib import Path

import pymupdf

MODEL = os.environ.get("EC_API_MODEL", "claude-haiku-5-5")
# $ per million tokens (input, output), for the cost shown in the report
PRICES = {"claude-haiku-5-5": (0.10, 0.50)}
CACHE_DIR = Path(__file__).resolve().parents[2] / "data/out/cache/api"
SCHEDULE_WORDS = (
    "ASSEMBL",
    "WALL TYPE",
    "ROOF TYPE",
    "FLOOR TYPE",
    "BUILD-UP",
    "BUILDUP",
    "TYPICAL WALL",
    "SCHEDULE",
    "FLOOR AREA",
    "GROSS AREA",
    "STOREYS",
)
MAX_PAGES = 6  # full text of at most this many pages
MAX_CHARS = 12000  # per page


def available():
    if not os.environ.get("ANTHROPIC_API_KEY"):
        return False
    try:
        import anthropic  # noqa: F401
    except ImportError:
        return False
    return True


def page_texts(pdf_path, sheets):
    """Sheet list for every page + full text of the pages that look like
    schedules, best first."""
    doc = pymupdf.open(pdf_path)
    titles = {s["page"]: f"{s['sheet_no']} {s['title']}".strip() for s in sheets}
    listing = [f"page {i + 1}: {titles.get(i + 1, '')}" for i in range(len(doc))]
    scored = []
    for i, page in enumerate(doc):
        text = page.get_text()
        upper = text.upper()
        score = sum(upper.count(w) for w in SCHEDULE_WORDS)
        if score:
            scored.append((score, i + 1, re.sub(r"[ \t]+", " ", text)[:MAX_CHARS]))
    doc.close()
    scored.sort(reverse=True)
    picked = sorted(scored[:MAX_PAGES], key=lambda s: s[1])
    return "\n".join(listing), [(p, t) for _, p, t in picked]


def words(text):
    """Upper-case words only, for comparing model answers with page text."""
    return " ".join(re.findall(r"[A-Z0-9]+", text.upper()))


def on_page(pdf_path, page, text):
    """True if `text` is printed on 1-based `page` (ignoring case, spacing
    and punctuation). Guards against the model making things up."""
    doc = pymupdf.open(pdf_path)
    try:
        if not 1 <= page <= len(doc):
            return False
        return words(text) in words(doc[page - 1].get_text())
    finally:
        doc.close()


def schema(keys):
    layer = {
        "type": "object",
        "properties": {
            "thickness_mm": {"type": "number"},
            "material": {"type": "string"},
            "key": {"type": "string", "enum": keys},
        },
        "required": ["thickness_mm", "material", "key"],
        "additionalProperties": False,
    }
    return {
        "type": "object",
        "properties": {
            "assemblies": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "tag": {"type": "string"},
                        "title": {"type": "string"},
                        "page": {"type": "integer"},
                        "layers": {"type": "array", "items": layer},
                    },
                    "required": ["tag", "title", "page", "layers"],
                    "additionalProperties": False,
                },
            },
            "layer_keys": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "text": {"type": "string"},
                        "key": {"type": "string", "enum": keys},
                    },
                    "required": ["text", "key"],
                    "additionalProperties": False,
                },
            },
            "floor_area_m2": {"type": "number"},
            "floor_area_page": {"type": "integer"},
            "storeys": {"type": "integer"},
        },
        "required": [
            "assemblies",
            "layer_keys",
            "floor_area_m2",
            "floor_area_page",
            "storeys",
        ],
        "additionalProperties": False,
    }


SYSTEM = """You read the text of residential construction drawing sets (Canada) \
for an embodied-carbon takeoff. Only report what the text says; never invent.

- assemblies: every wall, roof, floor, partition or foundation build-up the \
text defines (tags like W1, R2, F1, P3, N1), outside to inside, one layer per \
material, its words copied exactly as printed (they are checked against the \
page), with its thickness in mm (convert inches; 0 if not given). Give the \
page the build-up is printed on. Pick the closest key for each layer; use \
"none" for membranes, paint, air gaps and anything not on the list.
- tag must also be copied as printed.
- layer_keys: for each layer description you are given under UNMATCHED \
LAYERS, the closest key ("none" if nothing fits).
- floor_area_m2: the total gross floor area printed on the set, in m2 \
(convert sq ft x 0.0929); 0 if not printed. floor_area_page: its page, 0 if none.
- storeys: number of storeys above grade if stated, else 0."""


def ask(listing, pages, unmatched, keys):
    import anthropic

    content = f"SHEETS:\n{listing}\n\n"
    for page, text in pages:
        content += f"--- PAGE {page} TEXT ---\n{text}\n\n"
    content += "UNMATCHED LAYERS:\n" + ("\n".join(unmatched) or "(none)")
    client = anthropic.Anthropic()
    response = client.messages.create(
        model=MODEL,
        max_tokens=16000,
        system=SYSTEM,
        messages=[{"role": "user", "content": content}],
        output_config={
            "effort": "low",
            "format": {"type": "json_schema", "schema": schema(keys)},
        },
    )
    if response.stop_reason == "refusal":
        raise RuntimeError("the model declined to read this set")
    if response.stop_reason == "max_tokens":
        raise RuntimeError("the model's answer was cut off")
    text = next(b.text for b in response.content if b.type == "text")
    data = json.loads(text)
    usage = response.usage
    price_in, price_out = PRICES.get(MODEL, (0.0, 0.0))
    data["usage"] = {
        "model": MODEL,
        "input_tokens": usage.input_tokens,
        "output_tokens": usage.output_tokens,
        "cost_usd": round(
            (usage.input_tokens * price_in + usage.output_tokens * price_out) / 1e6, 5
        ),
    }
    return data


def read_set(pdf_path, sheets, unmatched, keys, file_hash=None):
    """Claude's reading of the set (cached by PDF hash, model and question)."""
    listing, pages = page_texts(pdf_path, sheets)
    key = hashlib.sha256(
        f"{file_hash}|{MODEL}|{sorted(unmatched)}|{sorted(keys)}".encode()
    ).hexdigest()
    cached = CACHE_DIR / f"{key}.json"
    if file_hash and cached.exists():
        return json.loads(cached.read_text()) | {"cached": True}
    data = ask(listing, pages, unmatched, keys)
    if file_hash:
        CACHE_DIR.mkdir(parents=True, exist_ok=True)
        cached.write_text(json.dumps(data))
    return data | {"cached": False}
