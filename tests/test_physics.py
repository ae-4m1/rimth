import math
from src.physics import hydraulics, salinity, sand_transport, soil_water


def test_darcy_weisbach_turbulent_loss_positive():
    r = hydraulics.head_loss(1000.0, 0.002, 55.4)
    assert r["re"] > 4000 and r["hf"] > 0 and 0.01 < r["f"] < 0.05


def test_emitter_orifice_law():
    assert hydraulics.emitter_fraction(12) == 1.0
    assert math.isclose(hydraulics.emitter_fraction(2.5), 0.5)
    assert hydraulics.emitter_fraction(-1) == 0.0


def test_leaching_requirement():
    assert math.isclose(salinity.leaching_requirement(2.0, 4.0), 2.0 / 18.0)
    assert salinity.leaching_requirement(25.0, 4.0) == float("inf")


def test_bagnold_zero_below_threshold():
    assert sand_transport.bagnold_flux(0.1) == 0.0
    assert sand_transport.bagnold_flux(0.5) > 0.0


def test_soil_water_mass_balance():
    z = soil_water.RootZone()
    out = soil_water.step(z, rain_mm=0, irrigation_l=20, et0_mm=8, kc=0.4, canopy_m2=1)
    assert math.isclose(out["inflow_l"], out["drainage_l"] + out["uptake_l"] + out["evap_l"] + z.water_l)
