"""Wall model plumbing: drawing lines <-> pixels, and when the model is used."""

import numpy as np
import pymupdf
import pytest

from embodied_carbon import wallnet, walls


def plan_page(rotation=0, width=1.42):
    doc = pymupdf.open()
    page = doc.new_page(width=400, height=300)
    shape = page.new_shape()
    shape.draw_line((50, 50), (350, 50))  # a wall
    shape.finish(width=width, color=(0, 0, 0))
    shape.draw_line((50, 200), (350, 200))  # a dimension line
    shape.finish(width=0.2, color=(0, 0, 0))
    shape.commit()
    page.set_rotation(rotation)
    return doc, page


WALL = ((50.0, 50.0), (350.0, 50.0))


def need_torch():
    """torch, or skip; a half-installed torch imports as an empty package."""
    torch = pytest.importorskip("torch")
    if not hasattr(torch, "nn"):
        pytest.skip("torch is not fully installed (uv sync --reinstall-package torch)")
    return torch


@pytest.mark.parametrize("rotation", [0, 90])
def test_label_lands_on_rendered_line(rotation):
    _doc, page = plan_page(rotation)
    zoom = 1.5
    ink = wallnet.render(page, zoom) > 0.5
    mask = wallnet.label(page, zoom, [((50, 50), (350, 50))], 1.42)
    assert mask.any()
    assert (mask & ink).sum() / mask.sum() > 0.9


@pytest.mark.parametrize("rotation", [0, 90])
def test_pick_segments_keeps_only_painted_lines(rotation):
    _doc, page = plan_page(rotation)
    zoom = 1.0
    prob = wallnet.label(page, zoom, [((50, 50), (350, 50))], 4).astype(np.float32)
    picked = wallnet.pick_segments(page, zoom, prob)
    assert {tuple(sorted(seg)) for seg in picked} == {((50.0, 50.0), (350.0, 50.0))}


def test_rule_used_for_cmhc_weight_even_with_model(monkeypatch):
    _doc, page = plan_page()
    monkeypatch.setattr(wallnet, "available", lambda: True)
    monkeypatch.setattr(wallnet, "wall_segments", lambda *a: pytest.fail("model used"))
    assert {tuple(sorted(seg)) for seg in walls.wall_segments(page)} == {WALL}


def test_model_used_for_other_sets_when_asked(monkeypatch):
    _doc, page = plan_page(width=0.7)
    monkeypatch.setenv("EC_WALLNET", "auto")
    monkeypatch.setattr(wallnet, "available", lambda: True)
    monkeypatch.setattr(wallnet, "wall_segments", lambda *a: ["from model"])
    assert walls.wall_segments(page) == ["from model"]


def test_no_model_falls_back_to_rule(monkeypatch):
    _doc, page = plan_page(width=0.7)
    monkeypatch.setattr(wallnet, "available", lambda: False)
    assert {tuple(sorted(seg)) for seg in walls.wall_segments(page)} == {WALL}


def test_forced_rule_with_no_heavy_lines_raises(monkeypatch):
    _doc, page = plan_page(width=0.2)
    monkeypatch.setenv("EC_WALLNET", "0")
    with pytest.raises(ValueError, match="no heavy (or hatched )?wall lines"):
        walls.wall_segments(page)


def test_untrained_model_predicts_full_size_map():
    need_torch()
    model = wallnet.build_model().eval()
    image = np.zeros((700, 530), np.float32)
    prob = wallnet.predict(image, model)
    assert prob.shape == image.shape
    assert ((prob >= 0) & (prob <= 1)).all()


def test_augmented_crop_keeps_size_and_walls():
    pytest.importorskip("PIL")
    x = np.zeros((600, 700), np.float32)
    y = np.zeros_like(x)
    x[300:303, 50:650] = y[300:303, 50:650] = 1
    for _ in range(20):
        a, b = wallnet.random_crop(x, y, size=128)
        assert a.shape == b.shape == (128, 128)
        assert a.dtype == np.float32
        assert set(np.unique(b)) <= {0.0, 1.0}
        assert (a[b > 0] > 0).all()  # every wall pixel still has ink


@pytest.mark.parametrize("arch", ["unet16", "resnet34"])
def test_checkpoint_round_trip(tmp_path, arch):
    torch = need_torch()
    if arch != "unet16":
        pytest.importorskip("segmentation_models_pytorch")
    model = wallnet.build_model(arch).eval()
    path = tmp_path / "m.pt"
    torch.save({"arch": arch, "state": model.state_dict()}, path)
    loaded = wallnet.load_model(path)
    prob = wallnet.predict(np.zeros((530, 700), np.float32), loaded)
    assert prob.shape == (530, 700)


def test_first_models_load_as_unet16(tmp_path):
    torch = need_torch()
    path = tmp_path / "old.pt"
    torch.save(wallnet.build_model().state_dict(), path)
    assert wallnet.read_checkpoint(path)[0] == "unet16"


def test_model_off_by_default(monkeypatch):
    # trained on non-commercial data: never used unless EC_WALLNET asks
    _doc, page = plan_page(width=0.7)
    monkeypatch.delenv("EC_WALLNET", raising=False)
    monkeypatch.setattr(wallnet, "available", lambda: True)

    def used(*a):
        raise AssertionError("wall model used without EC_WALLNET")

    monkeypatch.setattr(wallnet, "wall_segments", used)
    assert {tuple(sorted(seg)) for seg in walls.wall_segments(page)} == {WALL}


def test_broken_model_falls_back_to_rule(monkeypatch):
    _doc, page = plan_page(width=0.7)
    monkeypatch.setenv("EC_WALLNET", "auto")
    monkeypatch.setattr(wallnet, "available", lambda: True)

    def broken(*a):
        raise RuntimeError("bad model file")

    monkeypatch.setattr(wallnet, "wall_segments", broken)
    assert {tuple(sorted(seg)) for seg in walls.wall_segments(page)} == {WALL}


def test_onnx_model_matches_torch(monkeypatch, tmp_path):
    """The server runs the exported ONNX model; it must paint the same walls."""
    torch = need_torch()
    pytest.importorskip("onnxruntime")
    pytest.importorskip("onnx")
    model = wallnet.build_model().eval()
    pt, onnx = tmp_path / "m.pt", tmp_path / "m.onnx"
    torch.save({"arch": "unet16", "state": model.state_dict()}, pt)
    wallnet.export_onnx(pt, onnx)
    monkeypatch.setattr(wallnet, "MODEL_PATH", tmp_path / "missing.pt")
    monkeypatch.setattr(wallnet, "ONNX_PATH", onnx)
    wallnet.onnx_session.cache_clear()
    image = np.random.default_rng(0).random((600, 530), dtype=np.float32)
    try:
        assert wallnet.available()
        via_onnx = wallnet.predict(image)
    finally:
        wallnet.onnx_session.cache_clear()
    via_torch = wallnet.predict(image, model=model.to(wallnet.device()))
    assert np.abs(via_onnx - via_torch).max() < 1e-4
