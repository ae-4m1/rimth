"""Hydraulic network topology: spine-and-branch trees with spaced wells.

Hard rules applied to every new pipe or well:

* Well spacing >= 1,500 m. Closer wells overlap their drawdown cones, so a new
  well inside that radius is refused and a branch is laid from the network instead.
* Each new demand point connects to exactly ONE node: the nearest node that passes
  all checks (no parallel duplicate lines, no web-like meshes).
* Node degree <= 3 (one inlet plus two outlets: a T junction).
* No two pipes cross, and no branch leaves a node at a sharp angle (< 30 degrees).

A demand point within 300 m of an existing node reuses that node (tap point) instead
of adding a new pipe.

Network representation (plain data, no GIS dependency):
    nodes = {node_id: (x_m, y_m)}                     local metric coordinates
    segs  = [{"a": id, "b": id, "L": metres, "q": flow, "q_cap": capacity}, ...]
    wells = [(x_m, y_m), ...]

Status: implemented (Part 2). Mirrors the rules enforced in the Liwa / central twin.
"""
import math

WELL_SPACING_M = 1500.0
MAX_DEGREE = 3
MIN_BRANCH_ANGLE_DEG = 30.0
REUSE_RADIUS_M = 300.0
REFERENCE_HA_PER_KM = 2.0   # hydraulic efficiency reference: 2 irrigated ha per km of pipe = 1.0


def lonlat_to_xy(lat: float, lon: float, lat0: float) -> tuple:
    """Equirectangular projection to metres around reference latitude lat0 (fine at site scale)."""
    return (lon * 111320.0 * math.cos(math.radians(lat0)), lat * 110540.0)


def _orient(p, q, r) -> float:
    return (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])


def segments_cross(a, b, c, d) -> bool:
    """Proper crossing of segments ab and cd. Touching at a shared end point is not a crossing."""
    d1, d2, d3, d4 = _orient(c, d, a), _orient(c, d, b), _orient(a, b, c), _orient(a, b, d)
    return ((d1 > 0 > d2) or (d1 < 0 < d2)) and ((d3 > 0 > d4) or (d3 < 0 < d4))


def angle_at(p, a, b) -> float:
    """Angle (degrees) at vertex p between rays p->a and p->b; 180 for degenerate rays."""
    u, v = (a[0] - p[0], a[1] - p[1]), (b[0] - p[0], b[1] - p[1])
    nu, nv = math.hypot(*u), math.hypot(*v)
    if not nu or not nv:
        return 180.0
    c = max(-1.0, min(1.0, (u[0] * v[0] + u[1] * v[1]) / (nu * nv)))
    return math.degrees(math.acos(c))


def degrees(segs) -> dict:
    deg = {}
    for s in segs:
        deg[s["a"]] = deg.get(s["a"], 0) + 1
        deg[s["b"]] = deg.get(s["b"], 0) + 1
    return deg


def can_link(nodes, segs, a, pt, deg=None) -> tuple:
    """May a new pipe run from node a to point pt? Returns (ok, reason) with reason in
    {'ok', 'degree', 'angle', 'cross'}."""
    deg = degrees(segs) if deg is None else deg
    if deg.get(a, 0) >= MAX_DEGREE:
        return False, "degree"
    A = nodes[a]
    for s in segs:
        if a in (s["a"], s["b"]):
            other = nodes.get(s["b"] if s["a"] == a else s["a"])
            if other is not None and angle_at(A, other, pt) < MIN_BRANCH_ANGLE_DEG:
                return False, "angle"
            continue
        p, q = nodes.get(s["a"]), nodes.get(s["b"])
        if p is not None and q is not None and segments_cross(A, pt, p, q):
            return False, "cross"
    return True, "ok"


def nearest_valid(nodes, segs, pt, max_m=None, keep=None):
    """The single node a new demand point may connect to: nodes are tried by distance and
    the first that passes all hard rules wins. Returns {'id', 'd', 'reuse'} or None.

    keep: optional predicate node_id -> bool restricting candidate nodes.
    """
    deg = degrees(segs)
    cand = sorted((math.hypot(xy[0] - pt[0], xy[1] - pt[1]), nid) for nid, xy in nodes.items() if keep is None or keep(nid))
    for d, nid in cand:
        if max_m is not None and d > max_m:
            break
        if d < REUSE_RADIUS_M:
            return {"id": nid, "d": d, "reuse": True}
        if can_link(nodes, segs, nid, pt, deg)[0]:
            return {"id": nid, "d": d, "reuse": False}
    return None


def well_clear(wells, pt) -> dict:
    """Is a new well at pt at least WELL_SPACING_M from every existing well or desalination source?"""
    nearest = min((math.hypot(w[0] - pt[0], w[1] - pt[1]) for w in wells), default=math.inf)
    return {"ok": nearest >= WELL_SPACING_M, "nearest_m": nearest}


def tap_points(start, direction, length_m, spacing_m=500.0) -> list:
    """Branch (tap) points every spacing_m along a straight spine leg from start in a unit direction."""
    n = int(length_m // spacing_m)
    return [(start[0] + direction[0] * spacing_m * k, start[1] + direction[1] * spacing_m * k) for k in range(1, n + 1)]


def metrics(nodes, segs, wells, irrigated_ha: float) -> dict:
    """Cleanliness and efficiency of a network.

    Counts crossings, redundant parallel lines (both ends within 300 m of another line's ends),
    sharp branch angles, cycles (a clean network is a forest: edges = nodes - components),
    over-degree nodes, well-spacing violations and under-used lines (flow < 10 % of capacity).
    score in [0, 1] = min(1, ha_per_km / 2) * exp(-weighted violations per segment).
    """
    if not nodes:
        return {"km": 0.0, "ha_per_km": 0.0, "crossings": 0, "max_degree": 0, "over_degree": 0, "redundant": 0,
                "sharp": 0, "under_used": 0, "well_violations": 0, "cycles": 0, "score": 1.0}
    live = [s for s in segs if s["a"] in nodes and s["b"] in nodes]
    km = sum(s.get("L", 0.0) for s in segs) / 1000.0
    crossings = redundant = sharp = under_used = 0
    near = lambda p, q: math.hypot(p[0] - q[0], p[1] - q[1]) < REUSE_RADIUS_M
    for i, x in enumerate(live):
        xa, xb = nodes[x["a"]], nodes[x["b"]]
        for y in live[i + 1:]:
            ya, yb = nodes[y["a"]], nodes[y["b"]]
            shared = {x["a"], x["b"]} & {y["a"], y["b"]}
            if not shared and segments_cross(xa, xb, ya, yb):
                crossings += 1
            if (near(xa, ya) and near(xb, yb)) or (near(xa, yb) and near(xb, ya)):
                redundant += 1
    incident = {}
    for s in live:
        incident.setdefault(s["a"], []).append(nodes[s["b"]])
        incident.setdefault(s["b"], []).append(nodes[s["a"]])
    for nid, others in incident.items():
        for i in range(len(others)):
            for j in range(i + 1, len(others)):
                if angle_at(nodes[nid], others[i], others[j]) < MIN_BRANCH_ANGLE_DEG:
                    sharp += 1
    for s in segs:
        if s.get("q_cap", 0) > 0 and s.get("q") is not None and s["q"] < 0.1 * s["q_cap"]:
            under_used += 1
    parent = {n: n for n in nodes}

    def find(n):
        while parent[n] != n:
            parent[n] = parent[parent[n]]
            n = parent[n]
        return n

    cycles = 0
    for s in live:
        ra, rb = find(s["a"]), find(s["b"])
        if ra == rb:
            cycles += 1
        else:
            parent[ra] = rb
    well_violations = sum(1 for i in range(len(wells)) for j in range(i + 1, len(wells))
                          if math.hypot(wells[i][0] - wells[j][0], wells[i][1] - wells[j][1]) < WELL_SPACING_M)
    deg = degrees(segs)
    max_degree = max(deg.values(), default=0)
    over_degree = sum(1 for v in deg.values() if v > MAX_DEGREE)
    ha_per_km = irrigated_ha / km if km > 0 else 0.0
    n_s = max(1, len(segs))
    eff = min(1.0, ha_per_km / REFERENCE_HA_PER_KM)
    pen = math.exp(-(3 * crossings + 3 * redundant + 3 * cycles + 2 * over_degree + sharp + 3 * well_violations) / n_s
                   - 0.5 * under_used / n_s)
    return {"km": round(km, 2), "ha_per_km": round(ha_per_km, 3), "crossings": crossings, "max_degree": max_degree,
            "over_degree": over_degree, "redundant": redundant, "sharp": sharp, "under_used": under_used,
            "well_violations": well_violations, "cycles": cycles, "score": round(eff * pen, 4)}
