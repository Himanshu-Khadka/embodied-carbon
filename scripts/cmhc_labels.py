"""Wall training pairs from the CMHC sets, labelled by our own takeoff.

On CMHC plans the cut walls are the 1.42 pt black lines, so the line-weight
rule labels them for free. Every floor plan page becomes one image + mask,
rendered at the same 12.5 mm per pixel the model uses at run time.

Sets whose folder name contains --hold-out (default "_02") are skipped, so
they stay unseen and `wallnet compare` shows how the model does on new
houses. Output is CMHC-derived: it stays in data/external, never in git.

  uv run python scripts/cmhc_labels.py [--hold-out _02]
"""

import argparse
from pathlib import Path

import numpy as np
import pymupdf
from PIL import Image

from embodied_carbon import wallnet
from embodied_carbon.concrete import PT_TO_MM, view_scale
from embodied_carbon.intake import floor_plans
from embodied_carbon.walls import WALL_STROKE, stroke_segments, wall_stroke


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--raw", default="data/raw")
    ap.add_argument("--out", default="data/external/cmhc_walls")
    ap.add_argument("--hold-out", default="_02")
    args = ap.parse_args()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    for pdf in sorted(Path(args.raw).rglob("*_Drawings*.pdf")):
        house = pdf.stem.split("_Drawings")[0]
        if args.hold_out and args.hold_out.lower() in house.lower():
            print(f"skip {house} (held out for testing)")
            continue
        try:
            plans = floor_plans(pdf)
        except ValueError:
            continue
        doc = pymupdf.open(pdf)
        for index, _title, view in plans:
            page = doc[index]
            if wall_stroke(page) != WALL_STROKE:
                continue  # not drawn the CMHC way: no free labels
            zoom = wallnet.zoom_for(PT_TO_MM * view_scale(page, view))
            image = wallnet.render(page, zoom)
            mask = wallnet.label(
                page, zoom, stroke_segments(page, WALL_STROKE), WALL_STROKE
            )
            name = f"{house}_p{index + 1}"
            Image.fromarray(((1 - image) * 255).astype(np.uint8)).save(
                out / f"{name}_img.png"
            )
            Image.fromarray(mask.astype(np.uint8) * 255).save(out / f"{name}_mask.png")
            print(
                f"{name}: {image.shape[1]}x{image.shape[0]} px, {mask.mean():.1%} wall"
            )
        doc.close()


if __name__ == "__main__":
    main()
