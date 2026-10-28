from pathlib import Path

import pytest

RAW = Path(__file__).resolve().parents[1] / "data/raw"


def pytest_configure(config):
    config.addinivalue_line("markers", "slow: reads a full drawing set (about 1 min)")


def drawings(name):
    """Path to a CMHC drawing set in data/raw, or skip if it isn't there.

    The CMHC files are not in git (licence), so these tests only run on a
    machine that has downloaded them.
    """
    found = [p for p in RAW.rglob(f"{name}_Drawings*.pdf") if "List" not in p.name]
    if not found:
        pytest.skip(f"{name} drawings not in data/raw")
    return str(found[0])
