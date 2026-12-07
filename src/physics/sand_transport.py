"""Aeolian sand transport (Bagnold 1941) with vegetation sheltering.

q = C * sqrt(d / D) * (rho_air / g) * u*^3      for u* > u*t, else 0

q is the mass flux per unit width (kg/m/s). Upwind vegetation cover reduces
the flux exponentially (Okin 2008 style sheltering).

Status: implemented (Milestone 1). Burial-driven plant mortality is planned.
"""
import math

RHO_AIR = 1.2       # kg/m3
G = 9.81            # m/s2
KARMAN = 0.41
D_REF = 0.25e-3     # Bagnold reference grain diameter (m)


def friction_velocity(u_z: float, z: float = 10.0, z0: float = 1e-4) -> float:
    """Law of the wall: u* = k * u(z) / ln(z / z0)."""
    return KARMAN * u_z / math.log(z / z0)


def threshold_friction_velocity(d: float = 0.25e-3, rho_sand: float = 2650.0, a: float = 0.1) -> float:
    """Bagnold threshold: u*t = A * sqrt(g d (rho_s - rho_a) / rho_a)."""
    return a * math.sqrt(G * d * (rho_sand - RHO_AIR) / RHO_AIR)


def bagnold_flux(u_star: float, d: float = 0.25e-3, c: float = 1.8) -> float:
    """Mass flux q (kg/m/s). C = 1.8 for naturally graded dune sand."""
    ut = threshold_friction_velocity(d)
    if u_star <= ut:
        return 0.0
    return c * math.sqrt(d / D_REF) * (RHO_AIR / G) * u_star ** 3


def daily_flux(hourly_wind_10m: list, d: float = 0.25e-3) -> float:
    """Daily mass flux per metre width (kg/m/day) from 24 hourly 10 m wind speeds."""
    return sum(bagnold_flux(friction_velocity(u), d) * 3600.0 for u in hourly_wind_10m)


def sheltered_flux(q: float, upwind_cover: float, k: float = 3.5) -> float:
    """Reduce flux by upwind vegetation cover fraction (0..0.9)."""
    return q * math.exp(-k * min(0.9, max(0.0, upwind_cover)))


def dune_celerity(q_vol_m3_per_m_yr: float, dune_height_m: float) -> float:
    """Dune migration speed c = q / H (m/yr), used for burial and pipe-exposure estimates."""
    return q_vol_m3_per_m_yr / max(0.1, dune_height_m)
