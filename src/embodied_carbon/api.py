"""API engine: Claude reads what the vector rules can't.

Used only with engine=api. Claude gets the sheet list, the text of the few
pages that look like schedules (wall / roof / floor build-ups, areas) and,
in vision mode (the default), pictures of those sheets too, so it can read
scanned sets and tables whose text is unusable. Claude returns, as JSON:

- build-ups for assembly tags the drawings define but our table reader
  missed (e.g. a non-CMHC schedule layout),
- a material key for layer descriptions our keyword rules don't recognise,
- the floor area and storey count printed on the set.

Everything it gives is labelled "inferred" with the page it came from, and
the rules still do all the measuring. One call per drawing set: Sonnet with
sheet images (about 5-15 cents), or Haiku on text only (EC_API_MODE=text,
about a cent). Results are cached by the PDF's hash.

Needs ANTHROPIC_API_KEY in the environment (never in the repo).
"""

import base64
import hashlib
import json
import os
import re
from pathlib import Path

import pymupdf

MODEL = os.environ.get("EC_API_MODEL", "claude-haiku-5-5")  # text only
VISION_MODEL = os.environ.get("EC_VISION_MODEL", "claude-sonnet-5-5")
MODE = os.environ.get("EC_API_MODE", "vision")  # "vision" or "text"
# $ per million tokens (input, output), for the cost shown in the report
PRICES = {"claude-haiku-5-5": (0.10, 0.50), "claude-sonnet-5-5": (2.00, 10.00)}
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
MAX_IMAGES = 6  # sheet pictures per set in vision mode
IMAGE_PX = 2000  # long edge of each sheet picture (schedule text stays legible)
IMAGE_TITLES = ("ASSEMBL", "SCHEDULE", "SECTION", "TYPICAL", "NOTES")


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


def image_pages(pdf_path, sheets, text_pages):
    """1-based pages to send as pictures, best first (a scan with no sheet
    titles or text falls back to its first pages)."""
    titled = [
        s for s in sheets if any(w in s.get("title", "").upper() for w in IMAGE_TITLES)
    ]
    # architectural sheets first (build-ups, schedules, sections), then the
    # rest, then pages picked by their text
    pages = [s["page"] for s in titled if s.get("sheet_no", "").startswith("A")]
    pages += [s["page"] for s in titled] + [p for p, _ in text_pages]
    if not pages:
        doc = pymupdf.open(pdf_path)
        pages = list(range(1, len(doc) + 1))
        doc.close()
    return list(dict.fromkeys(pages))[:MAX_IMAGES]


def page_image(pdf_path, page):
    """PNG of a 1-based page, IMAGE_PX on the long edge, base64."""
    doc = pymupdf.open(pdf_path)
    try:
        sheet = doc[page - 1]
        zoom = IMAGE_PX / max(sheet.rect.width, sheet.rect.height)
        pix = sheet.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom), colorspace="gray")
        return base64.b64encode(pix.tobytes("png")).decode()
    finally:
        doc.close()


def words(text):
    """Upper-case words only, for comparing model answers with page text."""
    return " ".join(re.findall(r"[A-Z0-9]+", text.upper()))


def on_page(pdf_path, page, text):
    """True if `text` is printed on 1-based `page` (ignoring case, spacing
    and punctuation), False if not: guards against the model making things
    up. None when the page has no text layer to check against (a scan)."""
    doc = pymupdf.open(pdf_path)
    try:
        if not 1 <= page <= len(doc):
            return False
        printed = words(doc[page - 1].get_text())
        if len(printed.split()) < 5:
            return None
        return words(text) in printed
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
- storeys: number of storeys above grade if stated, else 0.

You may also get pictures of sheets, each labelled with its page number. \
Read them the same way (tables, wall sections, legends) and give that page \
number; when a picture and the text disagree, trust what is drawn."""


def ask(listing, pages, unmatched, keys, images=(), model=MODEL):
    """One call to Claude. images: [(page, base64 png)]."""
    import anthropic

    text = f"SHEETS:\n{listing}\n\n"
    for page, page_text in pages:
        text += f"--- PAGE {page} TEXT ---\n{page_text}\n\n"
    text += "UNMATCHED LAYERS:\n" + ("\n".join(unmatched) or "(none)")
    content = []
    for page, png in images:
        content.append({"type": "text", "text": f"PAGE {page} PICTURE:"})
        content.append(
            {
                "type": "image",
                "source": {"type": "base64", "media_type": "image/png", "data": png},
            }
        )
    content.append({"type": "text", "text": text})
    client = anthropic.Anthropic()
    response = client.messages.create(
        model=model,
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
    answer = next(b.text for b in response.content if b.type == "text")
    data = json.loads(answer)
    usage = response.usage
    price_in, price_out = PRICES.get(model, (0.0, 0.0))
    data["usage"] = {
        "model": model,
        "images": len(images),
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
    vision = MODE == "vision"
    model = VISION_MODEL if vision else MODEL
    picked = image_pages(pdf_path, sheets, pages) if vision else []
    key = hashlib.sha256(
        f"{file_hash}|{model}|{picked}|{sorted(unmatched)}|{sorted(keys)}".encode()
    ).hexdigest()
    cached = CACHE_DIR / f"{key}.json"
    if file_hash and cached.exists():
        return json.loads(cached.read_text()) | {"cached": True}
    images = [(p, page_image(pdf_path, p)) for p in picked]
    data = ask(listing, pages, unmatched, keys, images, model)
    if file_hash:
        CACHE_DIR.mkdir(parents=True, exist_ok=True)
        cached.write_text(json.dumps(data))
    return data | {"cached": False}
