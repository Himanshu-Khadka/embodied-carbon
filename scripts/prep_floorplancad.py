"""Turn the Hugging Face FloorPlanCAD download into wall training pairs.

Input:  data/external/floorplancad/  (samples.json + data/*.png, Voxel51 copy)
Output: data/external/floorplancad_walls/NAME_img.png + NAME_mask.png

Each sample lists objects with a box and a small mask inside that box; we
paste every object whose label names a wall into one full-size mask.
FloorPlanCAD is CC BY-NC: fine for research and the challenge demo, not for
a paid product. Keep data/external out of git.

  uv run python scripts/prep_floorplancad.py
"""

import base64
import io
import json
import sys
import zlib
from pathlib import Path

import numpy as np
from PIL import Image

SRC = Path(sys.argv[1] if len(sys.argv) > 1 else "data/external/floorplancad")
OUT = Path(sys.argv[2] if len(sys.argv) > 2 else "data/external/floorplancad_walls")


def decode_mask(b64):
    """FiftyOne mask: base64 of zlib of an .npy array, sized to the box."""
    return np.load(io.BytesIO(zlib.decompress(base64.b64decode(b64)))) > 0


def paste(full, mask, box):
    """Put a box-sized mask into the full image mask (box is x, y, w, h in 0-1)."""
    h, w = full.shape
    x, y = round(box[0] * w), round(box[1] * h)
    mh, mw = mask.shape
    region = full[y : y + mh, x : x + mw]
    region |= mask[: region.shape[0], : region.shape[1]]


def main():
    samples = json.loads((SRC / "samples.json").read_text())["samples"]
    OUT.mkdir(parents=True, exist_ok=True)
    kept = 0
    for s in samples:
        rgba = Image.open(SRC / s["filepath"]).convert("RGBA")
        white = Image.new("RGBA", rgba.size, "white")
        gray = Image.alpha_composite(white, rgba).convert("L")
        walls = np.zeros((gray.height, gray.width), bool)
        for d in (s.get("ground_truth") or {}).get("detections", []):
            if "wall" in d["label"] and d.get("mask"):
                paste(
                    walls,
                    decode_mask(d["mask"]["$binary"]["base64"]),
                    d["bounding_box"],
                )
        if not walls.any():
            continue  # no walls in this crop: little to learn from
        name = Path(s["filepath"]).stem
        gray.save(OUT / f"{name}_img.png")
        Image.fromarray(walls.astype(np.uint8) * 255).save(OUT / f"{name}_mask.png")
        kept += 1
    print(f"{kept} of {len(samples)} plans have walls -> {OUT}")


if __name__ == "__main__":
    main()
