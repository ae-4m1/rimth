# rimth

**Autonomous Physics-Governed Desert Afforestation Digital Twin for Liwa, UAE**

> **Status: Early Stage — Actively Under Development**
> Milestone 1: Core Physics & Architecture Setup · version `v0.1.0-alpha`
> APIs, file layout and parameter values will change. Not ready for operational use.

---

## Project Overview

Liwa, on the northern edge of the Rub' al Khali, sits among some of the tallest mobile dunes on Earth. Planting there often relies on fixed irrigation calendars and generic rules. These tend to fail in three ways:

- **Water is wasted** in cool months and runs short in summer heat waves.
- **Salt builds up** in the root zone when brackish groundwater is used without leaching.
- **Seedlings are buried or sand-blasted** where dunes are still mobile.

**rimth** takes a different approach. Every planting, irrigation and water-network decision is tested in a simulation governed by physical conservation laws (water mass, salt mass, sand flux, hydraulic energy) before it is trusted. The long-term goal is an autonomous controller that *learns* management strategies inside this physics, rather than following static rules.

## Problem Statement

- Desertification and dune encroachment threaten roads, farms and settlements around Liwa.
- Groundwater is deep, limited and often saline, so every litre and every dS/m matters.
- Field trials are slow (years) and expensive; a credible digital twin lets strategies be compared first.

## Planned System Architecture

The system is designed as three modular layers:

```mermaid
flowchart TB
    subgraph L3["3. Geospatial Web Digital Twin Interface  (planned / WIP)"]
        UI["Interactive map · timeline · decision log"]
    end
    subgraph L2["2. Evolutionary Neural Decision Controller  (planned / WIP)"]
        NEAT["NEAT population · speciation · fitness evaluation"]
    end
    subgraph L1["1. Biophysical & Hydraulic Simulation Engine  (Milestone 1)"]
        SW["Soil water balance"]
        SA["Salinity mass balance"]
        SD["Bagnold sand transport"]
        HY["Darcy-Weisbach hydraulics"]
        ENV["Terrain & climate configuration (stubs)"]
    end
    ENV --> SW & SA & SD & HY
    L1 -- "sensors: water, salt, drift, weather, budget" --> L2
    L2 -- "decisions: plant, irrigate, leach, fence, route pipes" --> L1
    L1 -- "state & metrics" --> L3
```

ASCII view:

```
+-----------------------------------------------------------+
| 3. Geospatial Web Digital Twin Interface      [planned]   |
+-----------------------------^-----------------------------+
                              | state / metrics
+-----------------------------+-----------------------------+
| 2. Evolutionary Neural Decision Controller    [planned]   |
+--------------+------------------------------^-------------+
     decisions |                              | sensors
+--------------v------------------------------+-------------+
| 1. Biophysical & Hydraulic Simulation Engine  [Milestone 1]|
|    soil water | salinity | sand transport | hydraulics     |
|    terrain & climate configuration (stubs)                 |
+-----------------------------------------------------------+
```

See [`docs/architecture.md`](docs/architecture.md) for the full blueprint.

## Repository Layout

```
rimth/
├── README.md
├── requirements.txt
├── docs/
│   └── architecture.md        # planned system blueprint
├── src/
│   ├── physics/               # Milestone 1: implemented equations
│   │   ├── soil_water.py      # root-zone water bucket (FAO-56 demand)
│   │   ├── salinity.py        # salt mass balance + FAO leaching requirement
│   │   ├── sand_transport.py  # Bagnold flux, threshold, vegetation sheltering
│   │   └── hydraulics.py      # Darcy-Weisbach / Swamee-Jain, emitter law, pump energy
│   ├── environment/           # Liwa terrain & climate configuration (stubs)
│   ├── controller/            # NEAT decision controller (placeholder)
│   └── interface/             # web map interface (placeholder)
└── tests/
    └── test_physics.py
```

## Getting Started

```bash
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
pytest -q
```

Milestone 1 uses only the Python standard library (plus `pytest` for tests).

## Progress & Roadmap

- [x] Initial repository setup and modular project structure
- [x] Root-zone soil water balance
- [x] Salinity mass balance and FAO leaching requirement
- [x] Bagnold aeolian sand transport with vegetation sheltering
- [x] Darcy-Weisbach pipe hydraulics, emitter pressure law and pump energy
- [x] Unit tests for the core equations
- [ ] **In progress:** Liwa terrain grid (DEM, land class, groundwater) and climate forcing
- [ ] **In progress:** pipe network (tree) solver with booster stations and storage tanks
- [ ] **Upcoming:** evolutionary neural controller (NEAT) integration
- [ ] **Upcoming:** geospatial web map visualisation
- [ ] **Upcoming:** multi-year climate stress-testing (hottest / driest windows)
- [ ] **Upcoming:** calibration against field observations

## Assumptions & Limitations

All parameter values are literature-typical defaults chosen for sandy desert soils. They are **not** calibrated field measurements. Results from this alpha should be treated as exploratory.

## Contributing

The project is at an early stage. Issues and discussion on the physics formulations are welcome.

## License

To be decided before the first public release.
