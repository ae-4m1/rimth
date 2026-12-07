"""Root-zone soil water balance (daily bucket model).

W[t+1] = W[t] + rain + run-on + irrigation - drainage - uptake - soil evaporation

All volumes are litres for one plant's root-zone share of ground.
Status: implemented (Milestone 1). Units and default parameters are
literature-typical values for sandy Liwa soils, not field measurements.
"""
from dataclasses import dataclass


@dataclass
class RootZone:
    area_m2: float = 1.5          # ground area whose water the plant can reach
    depth_m: float = 0.6          # effective rooting depth
    theta_fc: float = 0.10        # field capacity of dune sand (m3/m3)
    water_l: float = 0.0          # current stored water (L)

    @property
    def capacity_l(self) -> float:
        return self.area_m2 * self.depth_m * self.theta_fc * 1000.0


def crop_demand_l(et0_mm: float, kc: float, canopy_m2: float) -> float:
    """FAO-56 style demand: ETc = Kc * ET0, over the canopy area (1 mm on 1 m2 = 1 L)."""
    return max(0.0, kc * et0_mm * canopy_m2)


def step(zone: RootZone, rain_mm: float, irrigation_l: float, et0_mm: float,
         kc: float, canopy_m2: float, runon_mm: float = 0.0, groundwater_l: float = 0.0) -> dict:
    """Advance one day. Returns the water fluxes and a 0..1 water-stress index."""
    inflow = (rain_mm + runon_mm) * zone.area_m2 + irrigation_l
    w = zone.water_l + inflow
    drainage = max(0.0, w - zone.capacity_l)          # excess percolates below the roots
    w -= drainage
    demand = crop_demand_l(et0_mm, kc, canopy_m2)
    uptake = min(w, max(0.0, demand - groundwater_l))
    w -= uptake
    # bare-soil evaporation falls as the profile dries
    evap = min(w, 0.25 * et0_mm * zone.area_m2 * (w / max(1.0, zone.capacity_l)))
    w -= evap
    zone.water_l = w
    stress = 0.0 if demand <= 0 else min(1.0, max(0.0, 1.0 - (uptake + groundwater_l) / demand))
    return {"inflow_l": inflow, "drainage_l": drainage, "uptake_l": uptake, "evap_l": evap, "stress": stress}
