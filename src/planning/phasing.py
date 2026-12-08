"""Phased anti-desertification planning: Phase A -> B -> C per sector.

Each sector is laid out in a wind-aligned frame around a backbone centre:
``along`` is measured with the prevailing wind (positive = downwind) and
``across`` is perpendicular to it.

Phase A, infrastructure first
    2-3 wells spaced 2,000 m apart (never closer than 1,500 m) on a single main
    spine laid perpendicular to the wind, plus a central nursery. Tap points are
    placed every 500 m. Each leg runs to the midpoint between neighbouring wells,
    with an isolation valve 100 m short of that midpoint, and ends 1,200 m beyond
    the outer wells. No planting is allowed in this phase.

Phase B, windbreak belts
    Upwind of the spine (0.15-3 km), pioneer rows (Haloxylon/rimth, Panicum,
    Calligonum plus palm-frond fencing) are planted against mobile dunes. Trees
    such as Ghaf or Samr are NOT allowed on mobile (unstabilised) sand.

Phase C, sheltered infill
    Downwind of the spine (0.15-2.8 km), corridor and orchard trees are allowed
    only in cells that meet two conditions: an established belt lies upwind
    within the shelter reach, and water has actually arrived by pipe.

A sector moves A -> B once every planned well is drilled, every spine tap is
built and the nursery is placed. It moves B -> C once at least 6 belt cells are
stabilised (age >= 365 days, cover >= 3 %) and water delivery along the spine
reaches at least 85 %.

Status: implemented (Part 2). Grid-free: positions are local metric (x east, y north).
"""
from dataclasses import dataclass, field
import math

from . import topology

SPINE_GAP_M = 2000.0       # well spacing along the spine (>= topology.WELL_SPACING_M)
TAP_SPACING_M = 500.0      # branch (tap) points along the spine
END_EXTENSION_M = 1200.0   # spine extension beyond the outer wells
VALVE_OFFSET_M = 100.0     # isolation valve short of the midpoint between wells
BELT_UPWIND_M = (150.0, 3000.0)    # Phase B band upwind of the spine
INFILL_DOWNWIND_M = (150.0, 2800.0)  # Phase C band downwind of the spine
ZONE_MARGIN_M = 800.0      # lateral margin beyond the spine ends
SHELTER_ACROSS_M = 600.0   # a belt shelters cells within +-600 m across-wind
STAB_AGE_DAYS = 365
STAB_COVER = 0.03
MIN_STABLE_BELT_CELLS = 6
MIN_DELIVERY_FRACTION = 0.85

PIONEER, TREE = "pioneer", "tree"


def wind_frame(pt, centre, wind_to) -> tuple:
    """(along, across) of pt relative to centre; wind_to is a unit vector the wind blows towards."""
    x, y = pt[0] - centre[0], pt[1] - centre[1]
    return (x * wind_to[0] + y * wind_to[1], -x * wind_to[1] + y * wind_to[0])


def from_wind_frame(along, across, centre, wind_to) -> tuple:
    return (centre[0] + along * wind_to[0] - across * wind_to[1], centre[1] + along * wind_to[1] + across * wind_to[0])


@dataclass
class Sector:
    centre: tuple                 # (x, y) metres
    wind_to: tuple                # unit vector
    half_length_m: float          # half the spine length, across-wind
    planned_wells: list           # [(x, y)]
    phase: str = "A"
    drilled_wells: list = field(default_factory=list)
    built_taps: int = 0
    planned_taps: int = 0
    nursery: tuple = None
    history: list = field(default_factory=list)   # [(day, phase)]

    def zone_of(self, pt):
        """'B' (upwind belt band), 'C' (downwind infill band) or None."""
        along, across = wind_frame(pt, self.centre, self.wind_to)
        if abs(across) > self.half_length_m + ZONE_MARGIN_M:
            return None
        if -BELT_UPWIND_M[1] <= along <= -BELT_UPWIND_M[0]:
            return "B"
        if INFILL_DOWNWIND_M[0] <= along <= INFILL_DOWNWIND_M[1]:
            return "C"
        return None

    def sheltered(self, pt, belt_cells) -> bool:
        """An established belt cell lies upwind of pt, within reach and within +-600 m across-wind."""
        along, across = wind_frame(pt, self.centre, self.wind_to)
        reach = BELT_UPWIND_M[1] + INFILL_DOWNWIND_M[1]
        for b in belt_cells:
            ba, bc = wind_frame(b, self.centre, self.wind_to)
            if ba < along and along - ba <= reach and abs(bc - across) <= SHELTER_ACROSS_M:
                return True
        return False


def plan_wells(centre, wind_to, candidate_ok=lambda pt: True) -> list:
    """Centre well plus one each side at SPINE_GAP_M across-wind, kept only if the site is suitable
    and the 1,500 m spacing rule holds."""
    wells = [centre]
    for across in (-SPINE_GAP_M, SPINE_GAP_M):
        w = from_wind_frame(0.0, across, centre, wind_to)
        if candidate_ok(w) and topology.well_clear(wells, w)["ok"]:
            wells.append(w)
    return sorted(wells, key=lambda w: wind_frame(w, centre, wind_to)[1])


def spine_plan(centre, wind_to, wells) -> dict:
    """Spine legs from each well towards both sides: to the isolation valve short of the midpoint with the
    neighbouring well, or END_EXTENSION_M beyond the outer wells. Returns legs with tap points and half length."""
    ac = [wind_frame(w, centre, wind_to)[1] for w in wells]
    legs = []
    for k, w in enumerate(wells):
        lo = (ac[k - 1] + ac[k]) / 2 + VALVE_OFFSET_M if k > 0 else ac[k] - END_EXTENSION_M
        hi = (ac[k] + ac[k + 1]) / 2 - VALVE_OFFSET_M if k < len(wells) - 1 else ac[k] + END_EXTENSION_M
        for sign, limit in ((-1, lo), (1, hi)):
            d = (-wind_to[1] * sign, wind_to[0] * sign)    # across-wind unit vector
            legs.append({"well": k, "dir": sign, "taps": topology.tap_points(w, d, abs(limit - ac[k]), TAP_SPACING_M)})
    half = max(abs(ac[0]), abs(ac[-1])) + END_EXTENSION_M
    return {"legs": legs, "half_length_m": half, "n_taps": sum(len(l["taps"]) for l in legs)}


def new_sector(centre, wind_to, candidate_ok=lambda pt: True) -> Sector:
    n = math.hypot(*wind_to)
    wind_to = (wind_to[0] / n, wind_to[1] / n)
    wells = plan_wells(centre, wind_to, candidate_ok)
    sp = spine_plan(centre, wind_to, wells)
    return Sector(centre=centre, wind_to=wind_to, half_length_m=sp["half_length_m"], planned_wells=wells, planned_taps=sp["n_taps"])


def advance_phase(s: Sector, day: int, belt_cohorts=(), delivery_fraction: float = 1.0) -> str:
    """Apply the gating rules. belt_cohorts: iterable of dicts {'pt', 'age_days', 'cover'} for Phase B plantings."""
    if s.phase == "A":
        if len(s.drilled_wells) >= len(s.planned_wells) and s.built_taps >= s.planned_taps and s.nursery is not None:
            s.phase = "B"
            s.history.append((day, "B"))
    elif s.phase == "B":
        stable = sum(1 for c in belt_cohorts
                     if c["age_days"] >= STAB_AGE_DAYS and c["cover"] >= STAB_COVER and s.zone_of(c["pt"]) == "B")
        if stable >= MIN_STABLE_BELT_CELLS and delivery_fraction >= MIN_DELIVERY_FRACTION:
            s.phase = "C"
            s.history.append((day, "C"))
    return s.phase


def planting_allowed(s: Sector, pt, kind: str, mobile_sand: bool, belt_cells=(), water_delivered: bool = False) -> tuple:
    """Hard planting gate. Returns (allowed, reason)."""
    if s.phase == "A":
        return False, "phase A: infrastructure first"
    zone = s.zone_of(pt)
    if zone == "B":
        if kind == TREE and mobile_sand:
            return False, "trees are not planted on mobile sand before it is stabilised"
        return True, "phase B windbreak belt"
    if zone == "C":
        if s.phase != "C":
            return False, "infill opens only in phase C"
        if kind != TREE:
            return True, "infill ground cover"
        if not s.sheltered(pt, belt_cells):
            return False, "no established belt upwind (exposed)"
        if not water_delivered:
            return False, "water has not arrived by pipe"
        return True, "sheltered infill"
    return False, "outside the sector's belt and infill bands"
