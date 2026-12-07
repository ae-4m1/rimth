"""Liwa terrain configuration — STUB.

Planned: a regular grid (~200 m cells) over the Liwa crescent with, per cell:
elevation (DEM), land class (mobile dune / stabilised dune / interdune / sabkha),
groundwater depth and salinity, soil field capacity, and a relative sand-drift index.

TODO(milestone-2): load open DEM + land-cover rasters and build the grid.
"""
from dataclasses import dataclass

LAND_CLASSES = ("mobile_dune", "stabilised_dune", "interdune", "sabkha")


@dataclass
class Cell:
    elevation_m: float
    land_class: str
    groundwater_depth_m: float
    groundwater_ec_ds_m: float
    theta_fc: float = 0.10
    drift_index: float = 1.0


# Illustrative placeholder values only — replaced by real rasters in Milestone 2.
EXAMPLE_CELLS = [
    Cell(110.0, "mobile_dune", 45.0, 12.0, 0.08, 1.6),
    Cell(85.0, "interdune", 18.0, 6.5, 0.11, 0.7),
    Cell(80.0, "sabkha", 2.0, 60.0, 0.20, 0.3),
]


def load_grid(*_args, **_kwargs):
    raise NotImplementedError("Terrain grid loading is planned for Milestone 2")
