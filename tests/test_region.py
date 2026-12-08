"""Regional carbon factors: an overlay row wins, everything else stays Canadian."""

import pytest

from embodied_carbon import concrete, region
from embodied_carbon.envelope import load_factors

HEAD = "material,gwp_kgco2e,declared_unit,declared_volume_m3,module,geography,data_type,source,epd_id,program_operator,issued,valid_until,note\n"
MIX = "mix,strength_mpa,air,exposure,fly_ash_pct,gwp_kgco2e_per_m3,module,geography,data_type,source,epd_id,table,valid_until\n"


@pytest.fixture
def factors(tmp_path):
    (tmp_path / "materials.csv").write_text(HEAD + "osb,100,1 m3,1.0,A1-A3,Canada,x,CWC,1,ASTM,2025,2030,\nsoftwood_lumber,57,1 m3,1.0,A1-A3,Canada,x,CWC,2,ASTM,2025,2030,\n")
    (tmp_path / "steel.csv").write_text("material,gwp_kgco2e_per_tonne\nrebar,854\n")
    (tmp_path / "concrete.csv").write_text(MIX + "25 MPa,25,yes,,0,349,A1-A3,Alberta,x,CA,1,7,2027\n")
    (tmp_path / "us").mkdir()
    (tmp_path / "us" / "materials.csv").write_text(HEAD + "osb,180,1 m3,1.0,A1-A3,USA,x,AWC,9,UL,2025,2030,\n")
    (tmp_path / "us" / "concrete.csv").write_text(MIX + "3000 psi,21,,,0,240,A1-A3,USA,x,NRMCA,1,,2027\n4000 psi,28,,,0,290,A1-A3,USA,x,NRMCA,1,,2027\n")
    return tmp_path


def test_canada_is_untouched_by_default(factors):
    assert load_factors(factors)["osb"]["geography"] == "Canada"
    assert region.local_keys(factors) == set()


def test_a_regional_row_replaces_the_canadian_one_and_the_rest_stay(factors):
    with region.use("US"):
        f = load_factors(factors)
        assert (f["osb"]["gwp_kgco2e"], f["osb"]["geography"]) == ("180", "USA")
        assert f["softwood_lumber"]["geography"] == "Canada" and f["rebar"]["gwp_kgco2e_per_tonne"] == "854"
        assert region.local_keys(factors) == {"osb", "concrete"}
    assert region.current() == "CA"


def test_regional_concrete_is_matched_by_the_next_strength_up(factors):
    spec = {"strength_mpa": 25, "air": "yes", "exposure": "F-2"}
    assert concrete.match_factor(concrete.load_factors(factors / "concrete.csv"), spec)["mix"] == "25 MPa"
    with region.use("US"):
        mixes = concrete.load_factors(factors / "concrete.csv")
        assert concrete.match_factor(mixes, spec)["mix"] == "4000 psi"  # 28 MPa: the first class that is strong enough
        assert concrete.match_factor(mixes, spec | {"strength_mpa": 40})["mix"] == "4000 psi"  # none stronger on file


def test_unknown_region_is_refused():
    with pytest.raises(ValueError), region.use("MARS"):
        pass
