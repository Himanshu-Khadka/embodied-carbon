"""Learned wall finder, for drawing sets that don't draw walls the CMHC way.

A small U-Net paints wall pixels on a rendered floor plan. We then keep the
plan's own vector lines that lie on painted pixels, so lengths still come
from the PDF geometry, not from pixels. Trained on FloorPlanCAD (public,
non-commercial licence) and fine-tuned on the CMHC houses, where our
1.42 pt rule already knows which lines are walls.

torch is optional (`uv sync --group ml`). The server runs the model through
onnxruntime instead (a small download, no torch): export it once with
`export-onnx`. Without a model file the takeoff simply uses the line-weight
rule.

  python -m embodied_carbon.wallnet train --data DIR [DIR ...] [--init PT]
  python -m embodied_carbon.wallnet show drawings.pdf PAGE   # writes a PNG
  python -m embodied_carbon.wallnet compare                  # vs the 7 houses
  python -m embodied_carbon.wallnet export-onnx [--model PT] [--out ONNX]
"""

import argparse
import os
import random
import sys
from concurrent.futures import ThreadPoolExecutor
from functools import cache
from itertools import pairwise
from pathlib import Path

import numpy as np
import pymupdf

MODEL_PATH = Path(os.environ.get("EC_WALLNET_MODEL", "models/wallnet.pt"))
ONNX_PATH = Path(os.environ.get("EC_WALLNET_ONNX", "models/wallnet.onnx"))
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


def use_torch():
    return torch_or_none() is not None and MODEL_PATH.exists()


@cache
def onnx_session():
    """onnxruntime session for ONNX_PATH, or None (no file / no onnxruntime)."""
    if not ONNX_PATH.exists():
        return None
    try:
        import onnxruntime
    except ImportError:
        return None
    return onnxruntime.InferenceSession(
        str(ONNX_PATH), providers=["CPUExecutionProvider"]
    )


def available():
    return use_torch() or onnx_session() is not None


def device():
    torch = torch_or_none()
    if torch.backends.mps.is_available():
        return torch.device("mps")
    if torch.cuda.is_available():
        return torch.device("cuda")
    return torch.device("cpu")


ARCHS = ("unet16", "resnet34")


def build_model(arch="unet16", pretrained=False, base=16):
    """unet16: our own small U-Net, starts from random.
    resnet34: U-Net whose encoder is a ResNet-34 that already learned to see
    edges and shapes on ImageNet (segmentation-models-pytorch; weights
    are free for commercial use). pretrained=True downloads those weights."""
    torch = torch_or_none()
    nn = torch.nn
    if arch != "unet16":
        import segmentation_models_pytorch as smp

        weights = "imagenet" if pretrained else None
        return smp.Unet(arch, encoder_weights=weights, in_channels=1, classes=1)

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


def read_checkpoint(path):
    """(arch, weights). First models were saved as bare unet16 weights."""
    saved = torch_or_none().load(path, map_location="cpu")
    if "state" in saved:
        return saved["arch"], saved["state"]
    return "unet16", saved


@cache
def load_model(path=MODEL_PATH):
    arch, state = read_checkpoint(path)
    model = build_model(arch)
    model.load_state_dict(state)
    return model.to(device()).eval()


def tile_runner(model=None):
    """Function: (1, 1, TILE, TILE) float32 array -> wall probabilities.
    torch when it and the .pt model are here, else the ONNX model."""
    if model is not None or use_torch():
        torch = torch_or_none()
        model = model or load_model()

        def run(tile):
            with torch.no_grad():
                logit = model(torch.from_numpy(tile).to(device()))
                return torch.sigmoid(logit)[0, 0].cpu().numpy()

        return run
    session = onnx_session()
    name = session.get_inputs()[0].name
    return lambda tile: 1 / (1 + np.exp(-session.run(None, {name: tile})[0][0, 0]))


def predict(image, model=None):
    """Wall probability per pixel, in overlapping tiles (sizes divisible by 32)."""
    run = tile_runner(model)
    h, w = image.shape
    H, W = max(TILE, -(-h // 32) * 32), max(TILE, -(-w // 32) * 32)
    padded = np.zeros((H, W), np.float32)
    padded[:h, :w] = image
    total = np.zeros((H, W), np.float32)
    count = np.zeros((H, W), np.float32)
    step = TILE - 64
    ys = sorted({*range(0, H - TILE, step), H - TILE})
    xs = sorted({*range(0, W - TILE, step), W - TILE})
    for y in ys:
        for x in xs:
            p = run(
                np.ascontiguousarray(padded[None, None, y : y + TILE, x : x + TILE])
            )
            total[y : y + TILE, x : x + TILE] += p
            count[y : y + TILE, x : x + TILE] += 1
    return (total / count)[:h, :w]


def export_onnx(model_path=MODEL_PATH, out=ONNX_PATH):
    """Save the trained model as ONNX, so the server needs no torch."""
    torch = torch_or_none()
    arch, state = read_checkpoint(model_path)
    model = build_model(arch)
    model.load_state_dict(state)
    model.eval()
    Path(out).parent.mkdir(parents=True, exist_ok=True)
    torch.onnx.export(
        model,
        torch.zeros(1, 1, TILE, TILE),
        str(out),
        input_names=["image"],
        output_names=["logit"],
        opset_version=17,
        dynamo=False,
    )
    print(f"saved {out} ({Path(out).stat().st_size / 1e6:.0f} MB, from {arch})")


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


def grow(a, px):
    """Thicken lines: max over a (2px+1) square, without scipy."""
    out = a.copy()
    for dy in range(-px, px + 1):
        for dx in range(-px, px + 1):
            out = np.maximum(out, np.roll(np.roll(a, dy, 0), dx, 1))
    return out


def restyle(x, y):
    """Make a crop look like another office drew it: thicker or thinner
    pens, lighter ink, specks. Walls stay walls, so the model learns the
    shape of a wall, not CMHC's line weight."""
    if random.random() < 0.3:
        x, y = grow(x, 1), grow(y, 1)
    if random.random() < 0.5:
        x = x * random.uniform(0.35, 1.0)  # grey or faint lines
    if random.random() < 0.3:
        specks = np.random.random(x.shape) < random.uniform(0.0005, 0.005)
        x = np.maximum(x, specks * random.uniform(0.3, 1.0))  # scan dust
    return x.astype(np.float32), y


def random_crop(x, y, size=CROP, augment=True):
    """A random square crop. With augment, the crop is also taken at a
    random drawing scale (0.6x to 1.6x), turned, flipped and restyled."""
    from PIL import Image

    scale = random.uniform(0.6, 1.6) if augment else 1.0
    take = max(32, round(size * scale))
    h, w = x.shape
    if h < take or w < take:
        ph, pw = max(0, take - h), max(0, take - w)
        x, y = np.pad(x, ((0, ph), (0, pw))), np.pad(y, ((0, ph), (0, pw)))
        h, w = x.shape
    # most of a sheet is blank paper: prefer crops that hold some wall
    for _ in range(10):
        r, c = random.randint(0, h - take), random.randint(0, w - take)
        if y[r : r + take, c : c + take].any():
            break
    x, y = x[r : r + take, c : c + take], y[r : r + take, c : c + take]
    if take != size:
        # max-pooling style shrink keeps 1 px lines visible
        resample = Image.Resampling.BOX if take > size else Image.Resampling.BILINEAR
        x = np.asarray(Image.fromarray(x).resize((size, size), resample))
        y = np.asarray(Image.fromarray(y).resize((size, size), resample))
        if take > size:
            x = np.clip(x * take / size, 0, 1)  # BOX averages thin lines away
        y = (y > 0.25).astype(np.float32)
    k = random.randint(0, 3)
    x, y = np.rot90(x, k), np.rot90(y, k)
    if random.random() < 0.5:
        x, y = x[:, ::-1], y[:, ::-1]
    if augment:
        x, y = restyle(np.ascontiguousarray(x), np.ascontiguousarray(y))
    return np.ascontiguousarray(x), np.ascontiguousarray(y)


def iou(prob, mask):
    p = prob > 0.5
    union = (p | mask).sum()
    return (p & mask).sum() / union if union else 1.0


def train(
    folders,
    out,
    epochs=20,
    init=None,
    batch=8,
    lr=1e-3,
    crops_per_image=4,
    arch="unet16",
):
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
    if init:  # fine-tuning: keep the architecture of the model we start from
        arch, state = read_checkpoint(init)
        model = build_model(arch)
        model.load_state_dict(state)
    else:
        model = build_model(arch, pretrained=True)
    print(
        f"model: {arch}, {sum(p.numel() for p in model.parameters()) / 1e6:.1f} M weights"
    )
    model.to(dev)
    opt = torch.optim.AdamW(model.parameters(), lr=lr)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, epochs)
    bce = torch.nn.BCEWithLogitsLoss(pos_weight=torch.tensor(5.0, device=dev))
    # Small sets (CMHC) stay decoded in memory; big ones (FloorPlanCAD) are
    # read from disk each epoch so they fit in a laptop's or Colab's RAM.
    keep = len(data) + len(val) <= 300
    cache_ = {}

    def load(pair):
        if not keep:
            return read_pair(*pair)
        if pair not in cache_:
            cache_[pair] = read_pair(*pair)
        return cache_[pair]

    def cut(pair):
        x, y = load(pair)
        return [random_crop(x, y) for _ in range(crops_per_image)]

    pool = ThreadPoolExecutor(max(2, min(8, os.cpu_count() or 2)))

    def batches():
        """Each image is read once per epoch and cut into several crops;
        a few threads read and cut images side by side."""
        order = random.sample(data, len(data))
        crops = []
        for start in range(0, len(order), 16):
            for found in pool.map(cut, order[start : start + 16]):
                crops += found
            while len(crops) >= batch * 4:  # mix crops from several images
                random.shuffle(crops)
                yield crops[:batch]
                crops = crops[batch:]
        random.shuffle(crops)
        for i in range(0, len(crops), batch):
            yield crops[i : i + batch]

    fast = dev.type == "cuda"
    scaler = torch.amp.GradScaler("cuda", enabled=fast)
    best = -1.0
    for epoch in range(epochs):
        model.train()
        losses = []
        for chunk in batches():
            xs, ys = zip(*chunk)
            x = torch.from_numpy(np.stack(xs)[:, None]).to(dev)
            y = torch.from_numpy(np.stack(ys)[:, None]).to(dev)
            with torch.autocast("cuda", enabled=fast):  # half precision on GPUs
                logits = model(x).float()
            p = torch.sigmoid(logits)
            dice = 1 - (2 * (p * y).sum() + 1) / (p.sum() + y.sum() + 1)
            loss = bce(logits, y) + dice
            opt.zero_grad()
            scaler.scale(loss).backward()
            scaler.step(opt)
            scaler.update()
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
            torch.save({"arch": arch, "state": model.state_dict()}, out)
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
            def fmt(v):
                return f"{v:.1f}" if v else "-"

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
    t.add_argument("--batch", type=int, default=8)
    t.add_argument(
        "--arch", choices=ARCHS, default="unet16", help="ignored with --init"
    )
    t.add_argument(
        "--crops", type=int, default=4, help="random crops per image per epoch"
    )
    s = sub.add_parser("show")
    s.add_argument("pdf")
    s.add_argument("page", type=int, help="page number, from 1")
    s.add_argument("--out", default="data/out/wallnet.png")
    sub.add_parser("compare")
    e = sub.add_parser("export-onnx")
    e.add_argument("--model", default=str(MODEL_PATH))
    e.add_argument("--out", default=str(ONNX_PATH))
    args = ap.parse_args()
    if args.cmd == "train":
        train(
            args.data,
            args.out,
            args.epochs,
            args.init,
            lr=args.lr,
            batch=args.batch,
            crops_per_image=args.crops,
            arch=args.arch,
        )
    elif args.cmd == "show":
        show(args.pdf, args.page, args.out)
    elif args.cmd == "export-onnx":
        export_onnx(args.model, args.out)
    else:
        compare()
