"""Which region's carbon factors a report uses.

The factor files in data/factors are Canadian. A region with its own EPD
data keeps overlay files in data/factors/<region>/ with the same names and
columns: a row there replaces the Canadian row of the same material, and a
material with no row keeps the Canadian factor (the report names those, so
nobody takes a Canadian number for a local one).
"""

import csv
from collections.abc import Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from pathlib import Path

REGIONS = {"CA": "Canada", "US": "United States", "EU": "Europe"}
_region: ContextVar[str] = ContextVar("region", default="CA")


def current() -> str:
    return _region.get()


@contextmanager
def use(code: str) -> Iterator[None]:
    """Everything read inside uses this region's factors."""
    if code not in REGIONS:
        raise ValueError(f"region must be one of {', '.join(REGIONS)}")
    token = _region.set(code)
    try:
        yield
    finally:
        _region.reset(token)


def overlay(path: Path) -> Path | None:
    """data/factors/materials.csv -> data/factors/us/materials.csv, when the region has that file."""
    local = path.parent / current().lower() / path.name
    return local if current() != "CA" and local.exists() else None


def rows(path: Path) -> list[dict[str, str]]:
    with open(path, newline="") as f:
        return list(csv.DictReader(f))


def local_keys(folder: Path) -> set[str]:
    """Materials (and "concrete") this region has its own factor for."""
    keys = set()
    for name in ("materials.csv", "steel.csv"):
        if (p := overlay(folder / name)):
            keys |= {r["material"] for r in rows(p)}
    if overlay(folder / "concrete.csv"):
        keys.add("concrete")
    return keys
