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


def test_model_used_for_other_sets_when_installed(monkeypatch):
    _doc, page = plan_page(width=0.7)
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
    with pytest.raises(ValueError, match="no heavy wall lines"):
        walls.wall_segments(page)


def test_untrained_model_predicts_full_size_map():
    pytest.importorskip("torch")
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
    torch = pytest.importorskip("torch")
    if arch != "unet16":
        pytest.importorskip("segmentation_models_pytorch")
    model = wallnet.build_model(arch).eval()
    path = tmp_path / "m.pt"
    torch.save({"arch": arch, "state": model.state_dict()}, path)
    loaded = wallnet.load_model(path)
    prob = wallnet.predict(np.zeros((530, 700), np.float32), loaded)
    assert prob.shape == (530, 700)


def test_first_models_load_as_unet16(tmp_path):
    torch = pytest.importorskip("torch")
    path = tmp_path / "old.pt"
    torch.save(wallnet.build_model().state_dict(), path)
    assert wallnet.read_checkpoint(path)[0] == "unet16"
