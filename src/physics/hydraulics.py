"""Pipeline hydraulics: Darcy-Weisbach friction with the Swamee-Jain factor.

hf = f * (L / D) * v^2 / (2 g)
f  = 0.25 / [log10(eps / (3.7 D) + 5.74 / Re^0.9)]^2     (turbulent)
f  = 64 / Re                                             (laminar, Re < 2300)

Status: implemented for single pipes and straight-line elevation profiles
(Milestone 1). Network (tree) solving and booster placement are in progress.
"""
import math

G = 9.81
NU = 0.8e-6            # kinematic viscosity of water at ~30 C (m2/s)
EPS_HDPE = 0.007e-3    # absolute roughness of HDPE (m)
MIN_EMITTER_HEAD = 10.0  # m (1 bar) for pressure-compensating drippers

# HDPE PN10: (outer diameter mm, inner diameter mm)
PIPES = [(32, 28.0), (50, 44.0), (63, 55.4), (90, 79.2), (110, 96.8), (160, 141.0), (200, 176.2), (250, 220.4), (315, 277.6)]


def friction_factor(re: float, d: float, eps: float = EPS_HDPE) -> float:
    if re < 2300:
        return 64.0 / max(re, 1.0)
    return 0.25 / math.log10(eps / (3.7 * d) + 5.74 / re ** 0.9) ** 2


def head_loss(length_m: float, q_m3s: float, inner_mm: float) -> dict:
    """Friction head loss over a pipe; returns hf (m), velocity (m/s), Reynolds number and f."""
    d = inner_mm / 1000.0
    v = q_m3s / (math.pi * d * d / 4.0)
    re = v * d / NU
    f = friction_factor(re, d)
    return {"hf": f * (length_m / d) * v * v / (2 * G), "v": v, "re": re, "f": f}


def terminal_pressure(head_in_m: float, profile: list, q_m3s: float, inner_mm: float) -> dict:
    """Walk an elevation profile [(chainage_m, ground_z_m), ...] and return the pressure head at the end
    and the minimum pressure along the line (negative => air entry, flow cannot pass in full)."""
    j = head_loss(1.0, q_m3s, inner_mm)["hf"]
    hgl, p_min = head_in_m, head_in_m - profile[0][1]
    for (s0, _), (s1, z1) in zip(profile, profile[1:]):
        hgl -= j * (s1 - s0)
        p_min = min(p_min, hgl - z1)
    return {"p_end": hgl - profile[-1][1], "p_min": p_min, "hgl_end": hgl}


def emitter_fraction(pressure_head_m: float) -> float:
    """Orifice law below the compensating threshold: Q/Qn = sqrt(P / Pmin), 0 when P <= 0."""
    if pressure_head_m >= MIN_EMITTER_HEAD:
        return 1.0
    return math.sqrt(max(0.0, pressure_head_m) / MIN_EMITTER_HEAD)


def pump_energy_kwh(q_m3s: float, lift_m: float, hours: float, efficiency: float = 0.55) -> float:
    """Hydraulic energy E = rho g Q H / eta (kW) x hours."""
    return G * q_m3s * lift_m / efficiency * hours


def smallest_pipe(q_m3s: float, v_max: float = 1.5):
    """Smallest standard pipe whose velocity stays at or below v_max (m/s)."""
    for od, inner in PIPES:
        if q_m3s / (math.pi * (inner / 1000.0) ** 2 / 4.0) <= v_max:
            return od, inner
    return PIPES[-1]
