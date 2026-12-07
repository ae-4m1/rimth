"""Liwa climate configuration — STUB.

Planned: daily forcing (Tmax, Tmin, RH, rain, wind, reference ET0) from a public
reanalysis, plus multi-year stress windows (hottest / driest years) for testing.

TODO(milestone-2): data download + caching; FAO-56 Penman-Monteith ET0.
"""
from dataclasses import dataclass


@dataclass
class Day:
    date: str
    tmax_c: float
    tmin_c: float
    rh_pct: float
    rain_mm: float
    wind_10m_ms: float
    et0_mm: float


def hargreaves_et0(tmax: float, tmin: float, ra_mm: float) -> float:
    """Hargreaves-Samani ET0 (mm/day) — interim estimate until Penman-Monteith is wired in."""
    tmean = (tmax + tmin) / 2.0
    return 0.0023 * ra_mm * (tmean + 17.8) * max(0.0, tmax - tmin) ** 0.5


def load_weather(*_args, **_kwargs):
    raise NotImplementedError("Climate forcing is planned for Milestone 2")
