# rimth — Planned System Architecture

*Status: blueprint for v0.1.0-alpha. Sections marked **planned** are not implemented yet.*

## Design principles

1. **Physics first.** Every outcome (survival, salinity, burial, water delivered) comes from conservation laws. There are no hand-tuned success rules.
2. **Declared assumptions.** Every parameter is a named constant with a unit and a source class (literature value, estimate, or measurement).
3. **Modularity.** The physics engine knows nothing about the controller. The controller sees only sensors and emits decisions. The interface only reads state.
4. **Reproducibility.** Simulations are deterministic given a seed and a climate window.

## Layer 1 — Biophysical & Hydraulic Simulation Engine (Milestone 1)

| Module | Equation / model | Status |
|---|---|---|
| `physics/soil_water.py` | Daily root-zone bucket: inflow − drainage − uptake − evaporation; FAO-56 crop demand `ETc = Kc·ET0` | implemented |
| `physics/salinity.py` | Salt mass balance (irrigation × ECw in, drainage × ECe out); FAO-29 leaching requirement `LR = ECw / (5·ECe − ECw)`; osmotic uptake factor | implemented |
| `physics/sand_transport.py` | Bagnold flux `q = C·√(d/D)·(ρa/g)·u*³`, threshold `u*t`, law-of-the-wall `u*`, exponential sheltering by upwind cover, dune celerity `c = q/H` | implemented |
| `physics/hydraulics.py` | Darcy-Weisbach `hf = f·(L/D)·v²/2g` with Swamee-Jain `f`; pressure along an elevation profile; orifice law for emitters below 1 bar; pump energy `ρgQH/η` | implemented (single line) |
| `environment/terrain.py` | ~200 m grid: elevation, land class, groundwater depth & EC, field capacity, drift index | stub |
| `environment/climate.py` | Daily forcing and ET0 (Hargreaves interim → Penman-Monteith) | stub |

**Daily loop (planned wiring):** climate → sand flux → water balance (with irrigation decisions) → salt balance → growth / mortality → metrics.

## Layer 2 — Evolutionary Neural Decision Controller (planned)

- **Method:** NEAT (NeuroEvolution of Augmenting Topologies). Networks start minimal and grow structure through mutation. Speciation protects new ideas.
- **Sensors (draft):** soil water, root-zone salinity, local sand drift, weather forecast, plant stress, budget ratio, distance to water.
- **Decisions (draft):** whether and what to plant, surface vs. deep irrigation volumes, leaching events, sand fences, and later pipe routing and sizing.
- **Fitness (draft):** stabilised dune area and canopy cover per unit of water and cost, with hard constraints on survival and salinity.
- **Validation:** held-out climate windows (e.g. the hottest multi-year period) that are never used for training.

## Layer 3 — Geospatial Web Digital Twin Interface (planned)

- An interactive map of plantings, sand drift, groundwater and the water network.
- A timeline to scrub through simulated years.
- A readable log of every controller decision, with the physical reason for it.

## Data flow

```
climate + terrain ──► physics engine ──► sensors ──► controller
        ▲                    │                           │
        └──── decisions ◄────┴───────────────────────────┘
                             │
                             └──► state / metrics ──► web interface
```

## Milestones

| Milestone | Scope |
|---|---|
| **1 (current)** | Repository structure, core equations, unit tests, architecture blueprint |
| 2 | Terrain grid and climate forcing for Liwa; end-to-end daily simulation |
| 3 | NEAT controller, training and held-out validation |
| 4 | Web map interface and timeline |
| 5 | Multi-year stress tests and calibration against field data |
