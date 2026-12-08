import math
from src.planning import topology, phasing, scoring


def test_segments_cross_and_shared_end():
    assert topology.segments_cross((0, 0), (10, 10), (0, 10), (10, 0))
    assert not topology.segments_cross((0, 0), (10, 0), (10, 0), (20, 5))


def test_well_spacing_rule():
    wells = [(0.0, 0.0)]
    assert not topology.well_clear(wells, (1000.0, 0.0))["ok"]
    assert topology.well_clear(wells, (1600.0, 0.0))["ok"]


def test_degree_cap_and_no_crossing():
    nodes = {"w": (0, 0), "a": (1000, 0), "b": (0, 1000), "c": (-1000, 0)}
    segs = [{"a": "w", "b": "a", "L": 1000}, {"a": "w", "b": "b", "L": 1000}, {"a": "w", "b": "c", "L": 1000}]
    assert topology.can_link(nodes, segs, "w", (0, -1000)) == (False, "degree")
    nodes2 = {"p": (0, 0), "q": (1000, 1000), "r": (0, 1000)}
    assert topology.can_link(nodes2, [{"a": "p", "b": "q", "L": 1414}], "r", (1000, 0)) == (False, "cross")


def test_sharp_angle_refused():
    nodes = {"w": (0, 0), "a": (1000, 0)}
    segs = [{"a": "w", "b": "a", "L": 1000}]
    assert topology.can_link(nodes, segs, "w", (1000, 200)) == (False, "angle")


def test_nearest_valid_reuses_close_node():
    nodes = {"w": (0, 0), "t": (500, 0)}
    segs = [{"a": "w", "b": "t", "L": 500}]
    r = topology.nearest_valid(nodes, segs, (520, 100))
    assert r["id"] == "t" and r["reuse"]


def test_metrics_clean_tree():
    nodes = {"w": (0, 0), "a": (1000, 0), "b": (2000, 0), "c": (1000, 1000)}
    segs = [{"a": "w", "b": "a", "L": 1000}, {"a": "a", "b": "b", "L": 1000}, {"a": "a", "b": "c", "L": 1000}]
    m = topology.metrics(nodes, segs, [(0, 0)], irrigated_ha=6.0)
    assert m["crossings"] == m["cycles"] == m["redundant"] == 0 and m["max_degree"] == 3
    assert math.isclose(m["ha_per_km"], 2.0) and math.isclose(m["score"], 1.0)


def test_sector_wells_spaced_and_spine_taps():
    s = phasing.new_sector((0.0, 0.0), (1.0, 0.0))
    ws = s.planned_wells
    assert len(ws) == 3
    assert all(math.hypot(a[0] - b[0], a[1] - b[1]) >= topology.WELL_SPACING_M for i, a in enumerate(ws) for b in ws[i + 1:])
    assert s.planned_taps > 0 and s.half_length_m == phasing.SPINE_GAP_M + phasing.END_EXTENSION_M


def test_phase_gating_a_b_c():
    s = phasing.new_sector((0.0, 0.0), (1.0, 0.0))   # wind blows towards +x: upwind is -x
    upwind, downwind = (-1000.0, 0.0), (1000.0, 0.0)
    assert not phasing.planting_allowed(s, upwind, phasing.PIONEER, mobile_sand=True)[0]       # A: infrastructure first
    s.drilled_wells, s.built_taps, s.nursery = list(s.planned_wells), s.planned_taps, (0.0, 0.0)
    assert phasing.advance_phase(s, day=40) == "B"
    assert phasing.planting_allowed(s, upwind, phasing.PIONEER, mobile_sand=True)[0]
    assert not phasing.planting_allowed(s, upwind, phasing.TREE, mobile_sand=True)[0]          # no Ghaf on mobile sand
    assert not phasing.planting_allowed(s, downwind, phasing.TREE, False, [upwind], True)[0]   # C not open yet
    belts = [{"pt": (-1000.0, y), "age_days": 400, "cover": 0.05} for y in range(-1500, 1501, 600)]
    assert phasing.advance_phase(s, 500, belts, delivery_fraction=0.9) == "C"
    assert phasing.planting_allowed(s, downwind, phasing.TREE, False, [upwind], True)[0]
    assert not phasing.planting_allowed(s, (1000.0, 2500.0), phasing.TREE, False, [upwind], True)[0]   # exposed
    assert not phasing.planting_allowed(s, downwind, phasing.TREE, False, [upwind], False)[0]           # no water yet


def test_ramp_is_smooth():
    assert scoring.ramp(0.3) == 0.0 and math.isclose(scoring.ramp(0.7), 1.0) and math.isclose(scoring.ramp(0.5), 0.5)


def test_shaped_score_rewards_good_plan_and_penalises_ghaf_on_mobile_sand():
    net = {"ha_per_km": 2.0, "crossings": 0, "redundant": 0, "cycles": 0, "over_degree": 0, "well_violations": 0}
    good_b = [scoring.BeltCell(True, True, o_pioneer=0.9, o_tree=0.1) for _ in range(8)]
    bad_b = [scoring.BeltCell(True, True, o_pioneer=0.9, o_tree=0.9) for _ in range(8)]
    infill = [scoring.InfillCell(True, 0.9, piped=True) for _ in range(8)]
    good = scoring.evaluate(good_b, infill, net, [20, 20], 16, 16)
    bad = scoring.evaluate(bad_b, infill, net, [20, 20], 16, 16)
    assert good["terms"]["unstab"] == 0 and bad["terms"]["unstab"] == 1
    assert math.isclose(good["score"] - bad["score"], scoring.WEIGHTS["unstab"], abs_tol=1e-6)
    assert good["terms"]["shelter"] > 0.9
