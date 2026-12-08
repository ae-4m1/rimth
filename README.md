# rimth

**Autonomous Physics-Governed Desert Afforestation Digital Twin for Liwa, UAE**

> **Status: Early Stage — Actively Under Development**
> Part 1: Core Physics & Architecture · Part 2: Engineered Masterplan & Phased Anti-Desertification Logic · version `v0.2.0-alpha`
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

## Part 2: Engineered Masterplan & Phased Anti-Desertification Logic

Part 1 gives the physics. Part 2 decides **where** water infrastructure and planting go, and **in what order**. It lives in `src/planning/`.

**Hydraulic topology** (`topology.py`): every network is a clean spine-and-branch tree.
- Wells are at least **1,500 m** apart, so drawdown cones do not overlap. A new well inside that radius is refused, and a branch is laid from the network instead.
- Each new demand point links to exactly **one** node: the nearest node that passes every rule.
- A node takes at most **3 pipes**, as a T junction.
- No two pipes may cross.
- No branch may leave a node at an angle under **30°**.
- A demand point within 300 m of an existing node reuses that node as a tap point.

`metrics()` reports irrigated **hectares per km of pipe**, crossings, redundant lines, cycles, sharp angles and spacing violations.

**Phased planning, A → B → C** (`phasing.py`), laid out per sector in a wind-aligned frame:

| Phase | What happens | Gate to the next phase |
|---|---|---|
| **A: infrastructure first** | 2–3 wells, 2 km apart, on one main spine perpendicular to the wind; tap points every 500 m; isolation valves between wells; a central nursery. **No planting.** | All wells drilled, all taps built, nursery placed |
| **B: windbreak belts** | Pioneer rows (rimth / *Haloxylon*, *Panicum*, *Calligonum* + palm-frond fencing) **upwind** of the spine, against mobile dunes. Ghaf or Samr trees are refused on unstabilised sand. | ≥ 6 belt cells stabilised (≥ 1 year, ≥ 3 % cover), and ≥ 85 % water delivery along the spine |
| **C: sheltered infill** | Corridor and orchard trees **downwind**, only where an established belt lies upwind **and** water has arrived by pipe. | – |

**Shaped masterplan score** (`scoring.py`): a smooth multi-criteria signal for training planning controllers. Decision outputs pass through a soft ramp (0 at 0.3, 1 at 0.7), so a borderline mistake is partly penalised rather than ignored:

```
score = 0.25·eff + 0.20·belt + 0.30·shelter + 0.15·conn + 0.10·topo
        − 0.35·unstab − 0.30·exposed − 0.25·viol            (clamped to [−1, 1])
```

| Term | Meaning |
|---|---|
| `eff` | Hydraulic efficiency: ha per km vs a 2 ha/km reference |
| `belt` | Pioneer belts on the strongest-drift upwind cells |
| `shelter` | Watered, sheltered infill, unlocked progressively as the belts establish |
| `conn` | Share of plantings served by pipe |
| `topo` | Clean network growth |
| `unstab` | Penalty: trees on mobile sand |
| `exposed` | Penalty: unsheltered infill |
| `viol` | Penalty: spacing or single-link violations |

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
│   ├── planning/              # Part 2: engineered masterplan
│   │   ├── topology.py        # spine-and-branch rules, 1,500 m well spacing, network metrics
│   │   ├── phasing.py         # Phase A -> B -> C sectors, wind frame, planting gate
│   │   └── scoring.py         # shaped multi-criteria masterplan score
│   ├── environment/           # Liwa terrain & climate configuration (stubs)
│   ├── controller/            # NEAT decision controller (placeholder)
│   └── interface/             # web map interface (placeholder)
└── tests/
    ├── test_physics.py
    └── test_planning.py
```

## Getting Started

```bash
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
pytest -q
```

Parts 1 and 2 use only the Python standard library (plus `pytest` for tests).

## Progress & Roadmap

- [x] Initial repository setup and modular project structure
- [x] Root-zone soil water balance
- [x] Salinity mass balance and FAO leaching requirement
- [x] Bagnold aeolian sand transport with vegetation sheltering
- [x] Darcy-Weisbach pipe hydraulics, emitter pressure law and pump energy
- [x] Unit tests for the core equations
- [x] **Part 2:** spine-and-branch hydraulic topology (1,500 m well spacing, ≤ 3 pipes per node, no crossings, ≥ 30° branches)
- [x] **Part 2:** phased A → B → C afforestation planner (infrastructure first, upwind pioneer belts, sheltered infill)
- [x] **Part 2:** shaped masterplan score (ha/km efficiency, shelterbelts, succession penalties)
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
