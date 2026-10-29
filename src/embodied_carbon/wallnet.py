"""Learned wall finder, for drawing sets that don't draw walls the CMHC way.

A small U-Net paints wall pixels on a rendered floor plan. We then keep the
plan's own vector lines that lie on painted pixels, so lengths still come
from the PDF geometry, not from pixels. Trained on FloorPlanCAD (public,
non-commercial licence) and fine-tuned on the CMHC houses, where our
1.42 pt rule already knows which lines are walls.

torch is optional (`uv sync --group ml`). Without torch or without a trained
model file the takeoff simply uses the line-weight rule.

  python -m embodied_carbon.wallnet train --data DIR [DIR ...] [--init PT]
  python -m embodied_carbon.wallnet show drawings.pdf PAGE   # writes a PNG
  python -m embodied_carbon.wallnet compare                  # vs the 7 houses
"""

import argparse
import os
import random
import sys
from functools import cache
from itertools import pairwise
from pathlib import Path

import numpy as np
import pymupdf

MODEL_PATH = Path(os.environ.get("EC_WALLNET_MODEL", "models/wallnet.pt"))
MM_PER_PX = 12.5  # plans are rendered so 1 px = 12.5 mm, like FloorPlanCAD walls
DEFAULT_ZOOM = 100 / 72  # when the plan scale is unknown
TILE = 512
CROP = 384  # training crop
ON_WALL = 0.6  # share of a line's length that must be painted as wall
MIN_LINE_PX = 3


def drawing_segments(drawing):
    """Straight segments of one PyMuPDF drawing, as point pairs (PDF points)."""
    for item in drawing["items"]:
        if item[0] == "l":
            corners = [item[1], item[2]]
        elif item[0] == "qu":
            q = item[1]
            corners = [q.ul, q.ur, q.lr, q.ll, q.ul]
        elif item[0] == "re":
            r = item[1]
            corners = [r.tl, r.tr, r.br, r.bl, r.tl]
        else:
            continue
        for a, b in pairwise(corners):
            if (a.x, a.y) != (b.x, b.y):
                yield (a.x, a.y), (b.x, b.y)


def zoom_for(mm_per_pt):
    return mm_per_pt / MM_PER_PX if mm_per_pt else DEFAULT_ZOOM


def render(page, zoom):
    """Plan as a float image, 1 = ink, 0 = paper (colours become grey)."""
    pix = page.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom), colorspace=pymupdf.csGRAY)
    a = np.frombuffer(pix.samples, np.uint8).reshape(pix.height, pix.stride)
    return 1 - a[:, : pix.width].astype(np.float32) / 255


def to_pixels(page, zoom, point):
    """PDF point (unrotated, as get_drawings gives it) to pixel (x, y)."""
    p = pymupdf.Point(point) * page.rotation_matrix
    return p.x * zoom, p.y * zoom


def label(page, zoom, segments, width_pt):
    """Wall mask (bool image) with the given segments drawn at width_pt."""
    doc = pymupdf.open()
    blank = doc.new_page(width=page.mediabox.width, height=page.mediabox.height)
    shape = blank.new_shape()
    for a, b in segments:
        shape.draw_line(a, b)
    shape.finish(width=width_pt, color=(0, 0, 0))
    shape.commit()
    blank.set_rotation(page.rotation)
    mask = render(blank, zoom) > 0.5
    doc.close()
    return mask


def on_walls(prob, a, b, threshold=0.5):
    """True if most of the pixel segment a-b lies on painted wall pixels."""
    (x0, y0), (x1, y1) = a, b
    n = int(max(abs(x1 - x0), abs(y1 - y0)))
    if n < MIN_LINE_PX:
        return False
    xs = np.clip(np.linspace(x0, x1, n).round().astype(int), 0, prob.shape[1] - 1)
    ys = np.clip(np.linspace(y0, y1, n).round().astype(int), 0, prob.shape[0] - 1)
    return (prob[ys, xs] > threshold).mean() >= ON_WALL


def pick_segments(page, zoom, prob):
    """The page's vector segments that the model painted as wall."""
    picked = []
    for drawing in page.get_drawings():
        for a, b in drawing_segments(drawing):
            if on_walls(prob, to_pixels(page, zoom, a), to_pixels(page, zoom, b)):
                picked.append((a, b))
    return picked


# --- model (needs torch) ---------------------------------------------------


@cache
def torch_or_none():
    try:
        import torch
    except ImportError:
        return None
    return torch


def available():
    return torch_or_none() is not None and MODEL_PATH.exists()


def device():
    torch = torch_or_none()
    if torch.backends.mps.is_available():
        return torch.device("mps")
    if torch.cuda.is_available():
        return torch.device("cuda")
    return torch.device("cpu")


def build_model(base=16):
    torch = torch_or_none()
    nn = torch.nn

    def block(i, o):
        return nn.Sequential(
            nn.Conv2d(i, o, 3, padding=1),
            nn.BatchNorm2d(o),
            nn.ReLU(inplace=True),
            nn.Conv2d(o, o, 3, padding=1),
            nn.BatchNorm2d(o),
            nn.ReLU(inplace=True),
        )

    class UNet(nn.Module):
        def __init__(self):
            super().__init__()
            c = [base, base * 2, base * 4, base * 8]
            self.down = nn.ModuleList(
                [block(1, c[0]), block(c[0], c[1]), block(c[1], c[2])]
            )
            self.mid = block(c[2], c[3])
            self.up = nn.ModuleList(
                [nn.ConvTranspose2d(c[k + 1], c[k], 2, stride=2) for k in (2, 1, 0)]
            )
            self.dec = nn.ModuleList([block(c[k] * 2, c[k]) for k in (2, 1, 0)])
            self.out = nn.Conv2d(c[0], 1, 1)

        def forward(self, x):
            skips = []
            for d in self.down:
                x = d(x)
                skips.append(x)
                x = nn.functional.max_pool2d(x, 2)
            x = self.mid(x)
            for up, dec, skip in zip(self.up, self.dec, reversed(skips)):
                x = dec(torch.cat([up(x), skip], 1))
            return self.out(x)

    return UNet()


@cache
def load_model(path=MODEL_PATH):
    torch = torch_or_none()
    model = build_model()
    model.load_state_dict(torch.load(path, map_location="cpu"))
    return model.to(device()).eval()


def predict(image, model=None):
    """Wall probability per pixel, in overlapping tiles (sizes divisible by 8)."""
    torch = torch_or_none()
    model = model or load_model()
    h, w = image.shape
    H, W = max(TILE, -(-h // 8) * 8), max(TILE, -(-w // 8) * 8)
    padded = np.zeros((H, W), np.float32)
    padded[:h, :w] = image
    total = np.zeros((H, W), np.float32)
    count = np.zeros((H, W), np.float32)
    step = TILE - 64
    ys = sorted({*range(0, H - TILE, step), H - TILE})
    xs = sorted({*range(0, W - TILE, step), W - TILE})
    with torch.no_grad():
        for y in ys:
            for x in xs:
                tile = torch.from_numpy(padded[None, None, y : y + TILE, x : x + TILE])
                p = torch.sigmoid(model(tile.to(device())))[0, 0].cpu().numpy()
                total[y : y + TILE, x : x + TILE] += p
                count[y : y + TILE, x : x + TILE] += 1
    return (total / count)[:h, :w]


def wall_segments(page, mm_per_pt=None):
    """Wall lines on a plan page, chosen by the trained model."""
    zoom = zoom_for(mm_per_pt)
    segments = pick_segments(page, zoom, predict(render(page, zoom)))
    if not segments:
        raise ValueError("wall model found no wall lines on the plan")
    return segments


# --- training --------------------------------------------------------------


def pairs(folders):
    """(image, mask) PNG pairs: NAME_img.png + NAME_mask.png in each folder."""
    found = []
    for folder in folders:
        for img in sorted(Path(folder).glob("*_img.png")):
            mask = img.with_name(img.name.replace("_img.png", "_mask.png"))
            if mask.exists():
                found.append((img, mask))
    return found


def read_pair(img, mask):
    from PIL import Image

    x = 1 - np.asarray(Image.open(img).convert("L"), np.float32) / 255
    y = np.asarray(Image.open(mask).convert("L")) > 127
    return x, y.astype(np.float32)


def random_crop(x, y, size=CROP):
    h, w = x.shape
    if h < size or w < size:
        ph, pw = max(0, size - h), max(0, size - w)
        x, y = np.pad(x, ((0, ph), (0, pw))), np.pad(y, ((0, ph), (0, pw)))
        h, w = x.shape
    # most of a sheet is blank paper: prefer crops that hold some wall
    for _ in range(10):
        r, c = random.randint(0, h - size), random.randint(0, w - size)
        if y[r : r + size, c : c + size].any():
            break
    x, y = x[r : r + size, c : c + size], y[r : r + size, c : c + size]
    k = random.randint(0, 3)
    x, y = np.rot90(x, k), np.rot90(y, k)
    if random.random() < 0.5:
        x, y = x[:, ::-1], y[:, ::-1]
    return np.ascontiguousarray(x), np.ascontiguousarray(y)


def iou(prob, mask):
    p = prob > 0.5
    union = (p | mask).sum()
    return (p & mask).sum() / union if union else 1.0


def train(folders, out, epochs=20, init=None, batch=8, lr=1e-3, crops_per_image=4):
    torch = torch_or_none()
    if torch is None:
        sys.exit("torch is not installed: run `uv sync --group ml` first")
    data = pairs(folders)
    if not data:
        sys.exit(f"no *_img.png / *_mask.png pairs in {folders}")
    random.seed(0)
    random.shuffle(data)
    n_val = max(1, len(data) // 20)
    val, data = data[:n_val], data[n_val:]
    print(f"{len(data)} training images, {len(val)} held back to check")

    dev = device()
    model = build_model()
    if init:
        model.load_state_dict(torch.load(init, map_location="cpu"))
    model.to(dev)
    opt = torch.optim.AdamW(model.parameters(), lr=lr)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, epochs)
    bce = torch.nn.BCEWithLogitsLoss(pos_weight=torch.tensor(5.0, device=dev))
    cache_ = {}  # decoded images stay in memory after the first epoch

    def load(pair):
        if pair not in cache_:
            cache_[pair] = read_pair(*pair)
        return cache_[pair]

    best = -1.0
    for epoch in range(epochs):
        model.train()
        jobs = [p for p in data for _ in range(crops_per_image)]
        random.shuffle(jobs)
        losses = []
        for i in range(0, len(jobs), batch):
            xs, ys = zip(*(random_crop(*load(p)) for p in jobs[i : i + batch]))
            x = torch.from_numpy(np.stack(xs)[:, None]).to(dev)
            y = torch.from_numpy(np.stack(ys)[:, None]).to(dev)
            logits = model(x)
            p = torch.sigmoid(logits)
            dice = 1 - (2 * (p * y).sum() + 1) / (p.sum() + y.sum() + 1)
            loss = bce(logits, y) + dice
            opt.zero_grad()
            loss.backward()
            opt.step()
            losses.append(loss.item())
        sched.step()
        model.eval()
        score = np.mean([iou(predict(x, model), y > 0.5) for x, y in map(load, val)])
        print(
            f"epoch {epoch + 1}/{epochs}  loss {np.mean(losses):.3f}  wall IoU {score:.3f}"
        )
        if score > best:
            best = score
            Path(out).parent.mkdir(parents=True, exist_ok=True)
            torch.save(model.state_dict(), out)
    print(f"saved best model (wall IoU {best:.3f}) to {out}")


def show(pdf_path, page_number, out):
    """Write a PNG: plan in grey, model's wall lines in red, for eyeballing."""
    from PIL import Image

    from embodied_carbon.concrete import PT_TO_MM, view_scale

    doc = pymupdf.open(pdf_path)
    page = doc[page_number - 1]
    try:
        mm_per_pt = PT_TO_MM * view_scale(page, "")
    except (ValueError, TypeError):
        mm_per_pt = None
    zoom = zoom_for(mm_per_pt)
    image = render(page, zoom)
    walls = label(page, zoom, wall_segments(page, mm_per_pt), 1.5)
    rgb = np.repeat((255 - image * 160)[..., None], 3, 2).astype(np.uint8)
    rgb[walls] = (220, 0, 0)
    Image.fromarray(rgb).save(out)
    print(f"wrote {out}")


def compare():
    """Outline perimeter per house and floor: line-weight rule vs model."""
    from embodied_carbon.concrete import PT_TO_MM, view_scale
    from embodied_carbon.intake import floor_plans
    from embodied_carbon.walls import exterior_outline

    pdfs = sorted(Path("data/raw").rglob("*_Drawings*.pdf"))
    print(f"{'set':<34}{'floor':<8}{'rule m':>8}{'model m':>9}{'diff':>7}")
    for pdf in pdfs:
        try:
            plans = floor_plans(pdf)
        except ValueError:
            continue
        doc = pymupdf.open(pdf)
        for index, _title, view in plans:
            page = doc[index]
            mm_per_pt = PT_TO_MM * view_scale(page, view)
            rows = []
            for mode in ("0", "1"):
                os.environ["EC_WALLNET"] = mode
                try:
                    rows.append(
                        exterior_outline(page, mm_per_pt).length * mm_per_pt / 1000
                    )
                except Exception as e:  # noqa: BLE001
                    rows.append(None)
                    print(f"  {pdf.stem} page {index + 1} mode {mode}: {e}")
            rule, model = rows
            diff = f"{(model - rule) / rule:+.0%}" if rule and model else "-"
            fmt = lambda v: f"{v:.1f}" if v else "-"
            print(
                f"{pdf.stem.split('_Drawings')[0]:<34}{view.split()[0]:<8}{fmt(rule):>8}{fmt(model):>9}{diff:>7}"
            )
        doc.close()
    os.environ.pop("EC_WALLNET", None)


if __name__ == "__main__":
    ap = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawTextHelpFormatter
    )
    sub = ap.add_subparsers(dest="cmd", required=True)
    t = sub.add_parser("train")
    t.add_argument("--data", nargs="+", required=True)
    t.add_argument("--out", default=str(MODEL_PATH))
    t.add_argument("--init", help="start from this model (fine-tuning)")
    t.add_argument("--epochs", type=int, default=20)
    t.add_argument("--lr", type=float, default=1e-3)
    t.add_argument(
        "--crops", type=int, default=4, help="random crops per image per epoch"
    )
    s = sub.add_parser("show")
    s.add_argument("pdf")
    s.add_argument("page", type=int, help="page number, from 1")
    s.add_argument("--out", default="data/out/wallnet.png")
    sub.add_parser("compare")
    args = ap.parse_args()
    if args.cmd == "train":
        train(
            args.data,
            args.out,
            args.epochs,
            args.init,
            lr=args.lr,
            crops_per_image=args.crops,
        )
    elif args.cmd == "show":
        show(args.pdf, args.page, args.out)
    else:
        compare()
