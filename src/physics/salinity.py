"""Root-zone salt mass balance and FAO leaching requirement.

Salt in  = irrigation volume x ECw (+ small aeolian/rain deposit)
Salt out = drainage volume x ECe of the soil solution
ECe      = salt mass / soil solution volume

Status: implemented (Milestone 1).
"""


def leaching_requirement(ec_water: float, ec_tolerance: float) -> float:
    """FAO-29 (Rhoades): LR = ECw / (5 * ECe_threshold - ECw).

    Returns a fraction of applied water; values >= 1 (or negative) mean the
    water cannot be used sustainably for that species.
    """
    denom = 5.0 * ec_tolerance - ec_water
    return float("inf") if denom <= 0 else ec_water / denom


def step(salt_mass: float, soil_water_l: float, capacity_l: float, irrigation_l: float,
         ec_water: float, drainage_l: float, rain_mm: float = 0.0, area_m2: float = 1.5) -> tuple:
    """Advance the salt store one day. Salt is tracked as (dS/m x L).

    Returns (new_salt_mass, ece) where ece is the soil-solution salinity in dS/m.
    """
    ece_before = salt_mass / max(50.0, soil_water_l + 0.3 * capacity_l)
    salt_in = irrigation_l * ec_water + 0.05 * rain_mm * area_m2
    salt_out = drainage_l * ece_before * 0.9          # 90% leaching efficiency
    salt_mass = max(0.0, salt_mass + salt_in - salt_out)
    ece = salt_mass / max(50.0, soil_water_l + 0.3 * capacity_l)
    return salt_mass, min(60.0, max(0.3, ece))


def osmotic_factor(ece: float, tolerance: float) -> float:
    """Uptake multiplier 0.15..1: no penalty below half the tolerance, linear decline above it."""
    excess = max(0.0, ece - 0.5 * tolerance)
    return min(1.0, max(0.15, 1.0 - excess / (1.5 * tolerance)))
