"""Shaped masterplan score: a smooth multi-criteria signal for training planning controllers.

Hard physical and topological rules stay hard in the simulation; planning mistakes are turned
into graded signals here so that an evolving controller gets a usable gradient instead of a cliff.
Decision outputs o in [0, 1] (0.5 = plant / do) enter through a soft ramp:

    ramp(o) = clamp((o - 0.3) / 0.4, 0, 1)        0 at 0.3 ... 1 at 0.7

Terms (each in [0, 1]):

    eff      irrigated hectares per km of pipe vs 2 ha/km, times a well-utilisation factor
    belt     planting drive for pioneer belts on the highest-drift upwind cells
    shelter  tree infill in sheltered cells x water by pipe x suitability, scaled by belt progress
    conn     share of plantings served by pipe (not tanker)
    topo     1 when the grown network is clean (no crossing / duplicate / cycle / over-degree / well violation)
    unstab   (penalty) drive to plant Ghaf/Samr trees on mobile, unstabilised sand
    exposed  (penalty) drive to plant infill trees with no established belt upwind
    viol     (penalty) share of connection proposals that broke the well-spacing or single-link rule

    score = 0.25 eff + 0.20 belt + 0.30 shelter + 0.15 conn + 0.10 topo
            - 0.35 unstab - 0.30 exposed - 0.25 viol           (clamped to [-1, 1])

Status: implemented (Part 2).
"""
from dataclasses import dataclass, asdict
import math

WEIGHTS = {"eff": 0.25, "belt": 0.20, "shelter": 0.30, "conn": 0.15, "topo": 0.10,
           "unstab": 0.35, "exposed": 0.30, "viol": 0.25}
PENALTIES = ("unstab", "exposed", "viol")
UNDER_SERVED_M3_DAY = 15.0


def clamp(x, lo, hi):
    return lo if x < lo else hi if x > hi else x


def ramp(o: float) -> float:
    o = o if (o is not None and math.isfinite(o)) else 0.0
    return clamp((o - 0.3) / 0.4, 0.0, 1.0)


@dataclass
class BeltCell:            # Phase B candidate (upwind of the spine)
    high_drift: bool       # among the strongest-drift half of the band
    mobile: bool           # mobile (unstabilised) sand
    o_pioneer: float       # controller's plant output for a pioneer species
    o_tree: float          # ... for Ghaf
    o_tree2: float = None  # ... for Samr (defaults to o_tree)


@dataclass
class InfillCell:          # Phase C candidate (downwind of the spine)
    sheltered: bool
    o_tree: float
    piped: bool = False    # water reached it by pipe
    suitability: float = 1.0


@dataclass
class Terms:
    eff: float = 0.0
    belt: float = 0.0
    shelter: float = 0.0
    conn: float = 0.0
    topo: float = 0.0
    unstab: float = 0.0
    exposed: float = 0.0
    viol: float = 0.0


def belt_terms(cells) -> dict:
    """belt (reward), unstab (penalty), the established belt count and its progress (0..1 at 25 % of the band)."""
    belt = unstab = 0.0
    n_belt = n_mob = established = 0
    for c in cells:
        o2 = c.o_tree if c.o_tree2 is None else c.o_tree2
        if c.mobile:
            n_mob += 1
            unstab += max(ramp(c.o_tree), ramp(o2))
        if c.high_drift:
            n_belt += 1
            belt += max(ramp(c.o_pioneer), 0.0 if c.mobile else ramp(c.o_tree))
        if c.o_pioneer > 0.5 or (c.o_tree > 0.5 and not c.mobile):
            established += 1
    cells = list(cells)
    progress = clamp(established / max(1.0, 0.25 * len(cells)), 0.0, 1.0)
    return {"belt": belt / n_belt if n_belt else 0.0, "unstab": unstab / n_mob if n_mob else 0.0,
            "established": established, "progress": progress}


def infill_terms(cells, belt_progress: float) -> dict:
    """shelter (progressive reward, unlocked by belt progress) and exposed (penalty)."""
    shel = exp = 0.0
    n_shel = n_exp = 0
    for c in cells:
        r = ramp(c.o_tree)
        if not c.sheltered:
            n_exp += 1
            exp += r
            continue
        n_shel += 1
        water = 1.0 if (c.o_tree > 0.5 and c.piped) else 0.4
        shel += r * water * (0.6 + 0.4 * clamp(c.suitability, 0.0, 1.0))
    return {"shelter": (shel / n_shel if n_shel else 0.0) * belt_progress, "exposed": exp / n_exp if n_exp else 0.0}


def network_terms(net_metrics: dict, served_by_source, n_planted: int, n_piped: int,
                  n_proposals: int, n_violations: int, grew: bool) -> dict:
    """eff, conn, topo and viol from topology.metrics() and connection bookkeeping.
    served_by_source: daily demand (m3/day) served per well; under-served wells reduce eff."""
    served = list(served_by_source)
    under = sum(1 for q in served if q < UNDER_SERVED_M3_DAY)
    util = math.exp(-0.5 * under / max(1, len(served)))
    m = net_metrics
    clean = m["crossings"] + m["redundant"] + m["cycles"] + m["over_degree"] + m["well_violations"] == 0
    return {"eff": clamp(m["ha_per_km"] / 2.0, 0.0, 1.0) * util,
            "conn": n_piped / n_planted if n_planted else 0.0,
            "topo": 1.0 if clean and grew else 0.0,
            "viol": n_violations / n_proposals if n_proposals else 0.0}


def score(t: Terms) -> float:
    d = asdict(t)
    s = sum(WEIGHTS[k] * d[k] for k in WEIGHTS if k not in PENALTIES) - sum(WEIGHTS[k] * d[k] for k in PENALTIES)
    return round(clamp(s, -1.0, 1.0), 4)


def evaluate(belt_cells, infill_cells, net_metrics, served_by_source, n_planted, n_piped,
             n_proposals=0, n_violations=0, grew=True) -> dict:
    """Full shaped score for one planning scenario. Returns {'score', 'terms'}."""
    b = belt_terms(belt_cells)
    i = infill_terms(infill_cells, b["progress"])
    n = network_terms(net_metrics, served_by_source, n_planted, n_piped, n_proposals, n_violations, grew)
    t = Terms(eff=n["eff"], belt=b["belt"], shelter=i["shelter"], conn=n["conn"], topo=n["topo"],
              unstab=b["unstab"], exposed=i["exposed"], viol=n["viol"])
    return {"score": score(t), "terms": {k: round(v, 3) for k, v in asdict(t).items()}}
